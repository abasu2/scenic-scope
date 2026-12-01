"""A session: one program, the views f_1, ..., f_k whose nu is being edited, and preview views g.

With one edited view f, the session estimates f#mu and applies Jeffrey's update
for the nu the user gives it. With several, the user gives a nu_i for each f_i,
and the session works on the joint view f = (f_1, ..., f_k) (notes, "Multiple
Views"): its nu is the distribution with marginals nu_1, ..., nu_k that
minimizes KL(nu || f#mu_hat), found by iterative proportional fitting, and
Jeffrey's update on f then keeps mu's distribution within each combination of
values while giving each f_i its nu_i.
"""

import itertools
import math
import threading
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field

import numpy as np
from numpy.typing import ArrayLike

from . import estimate, jeffrey
from .program import Program
from .sampling import SampleSet
from .view import View, ViewError

# The most combinations of values a set of edited views may have: P′ gets a
# requirement per combination.
MAX_CELLS = 10_000


@dataclass
class Marginal:
    """One edited view f_i: f_i#mu_hat and the nu_i asked for it."""

    view: View
    labels: list[str]
    y_idx: np.ndarray  # per-scene index of f_i's value
    counts: np.ndarray
    p_hat: np.ndarray  # f_i#mu_hat
    ci: tuple[np.ndarray, np.ndarray]
    supported: np.ndarray  # bool per value: does any sample have it?
    nu: np.ndarray | None = None  # the edited nu_i, or f_i#mu_hat if it isn't edited
    nu_edited: bool = False
    blocked: list[str] = field(default_factory=list)  # labels where nu_i has mass but no samples

    @property
    def name(self) -> str:
        return self.view.name


class Session:
    """Estimate f#mu from samples of a program and hold the desired nu.

    f is the joint view of the edited views (just the one view when there is
    one), over the grid of their combined values, flattened in C order. labels,
    counts, p_hat, ci, supported, y_idx, nu, w, a and M describe f; each edited
    view's own estimates and nu_i are in `marginals`.

    Until nu_i is edited it follows f_i#mu_hat, also while samples stream in;
    reset_nu() returns to that. With several edited views, an unedited one
    holds its marginal where it is. An edited nu_i is the user's intent, so it
    survives re-estimation (sample_more, a new view fn) as long as the view's
    labels stay the same. It is kept per view name, so editing a different set
    of views and back doesn't lose an edit.

    The session is blocked, with w, a and M None, if some nu_i puts mass on a
    value with no samples, or (`infeasible`) if no distribution on the
    combinations P's samples have gives every view its nu_i. Then the joint nu
    is None too, except with one view, where it is nu_1.

    The session is thread-safe: `lock` guards its state, and sampling holds it
    only while appending a chunk of scenes and refreshing the estimates, so nu
    can be edited while sampling runs in another thread. Listeners are called
    (under the lock) after every change.
    """

    # The estimates of the joint view f, set by _refresh() once there are samples.
    shape: tuple[int, ...]  # (K_1, ..., K_k)
    labels: list[str]
    counts: np.ndarray
    p_hat: np.ndarray  # f#mu_hat
    ci: tuple[np.ndarray, np.ndarray]  # Wilson interval (lo, hi) per value
    supported: np.ndarray  # bool per value: does any sample have it?
    marginals: dict[str, Marginal]
    blocked: list[str]  # "view: label" (just "label" with one view) where nu_i has mass but no samples
    infeasible: bool
    w: np.ndarray | None
    a: np.ndarray | None
    M: float | None
    acceptance: float | None

    def __init__(
        self,
        program: Program,
        views: View | Sequence[View],
        also: Iterable[View] = (),
        *,
        seed: int = 0,
    ):
        self.program = program
        self.seed = seed
        self.samples: SampleSet | None = None
        self.lock = threading.RLock()
        self.listeners: list[Callable[[Session], None]] = []
        self._views = _views_map(views)
        self._also = _also_map(also)
        # view name -> (labels, edited nu); a view not here follows f#mu_hat
        self._nus: dict[str, tuple[tuple[str, ...], np.ndarray]] = {}
        # id(view) -> (view, samples, y_idx), so new scenes are classified once
        self._cls: dict[int, tuple[View, SampleSet, np.ndarray]] = {}
        self.y_idx: np.ndarray | None = None  # per-scene index of f's value
        self.nu: np.ndarray | None = None
        self.marginals = {}
        self.preview_name: str | None = None
        self._fix_preview_name()

    # --- configuration -----------------------------------------------------

    @property
    def views(self) -> list[View]:
        """The edited views f_1, ..., f_k."""
        return list(self._views.values())

    @property
    def also(self) -> list[View]:
        return list(self._also.values())

    def set_views(self, views: View | Sequence[View]) -> None:
        """Switch the edited views. Resamples only if they need new arguments."""
        self._configure(views=views)

    def set_view(self, view: View) -> None:
        """Edit just this view."""
        self.set_views([view])

    def set_also(self, views: Iterable[View]) -> None:
        self._configure(also=views)

    def needs_resample(
        self, views: View | Sequence[View] | None = None, also: Iterable[View] | None = None
    ) -> bool:
        """Whether these views need argument expressions the cached scenes lack."""
        if self.samples is None:
            return True
        views_map = self._views if views is None else _views_map(views)
        also_map = self._also if also is None else _also_map(also)
        return not self.samples.has(_arg_exprs(views_map, also_map))

    def _configure(
        self, views: View | Sequence[View] | None = None, also: Iterable[View] | None = None
    ) -> None:
        new_views = self._views if views is None else _views_map(views)
        new_also = self._also if also is None else _also_map(also)
        if self.samples is None:
            with self.lock:
                self._views, self._also = new_views, new_also
                self._fix_preview_name()
            return
        if self.samples.has(_arg_exprs(new_views, new_also)):
            with self.lock:
                old = (self._views, self._also, self.preview_name)
                self._views, self._also = new_views, new_also
                self._fix_preview_name()
                try:
                    self._refresh()
                except Exception:
                    self._views, self._also, self.preview_name = old
                    raise
        else:
            n = self.samples.n
            print(f"New view arguments: recompiling and resampling {n} scenes.")
            self.sample(n, views=list(new_views.values()), also=list(new_also.values()))

    def set_preview(self, name: str | None) -> None:
        with self.lock:
            if name is not None and name not in self._also:
                raise KeyError(name)
            self.preview_name = name
            self._push()

    def _fix_preview_name(self) -> None:
        if self.preview_name not in self._also:
            self.preview_name = next(iter(self._also), None)

    # --- sampling ----------------------------------------------------------

    def sample(
        self,
        n: int,
        max_iterations: int = 2000,
        *,
        program: Program | None = None,
        views: View | Sequence[View] | None = None,
        also: Iterable[View] | None = None,
        seed: int | None = None,
        on_progress: Callable[[int], None] | None = None,
        should_stop: Callable[[], bool] | None = None,
    ) -> "Session":
        """Compile the program with the views' arguments and draw n fresh scenes.

        program, views, also and seed replace the session's own once the first
        chunk of scenes is in, so until then the old estimates stay visible.
        """
        program = program or self.program
        views_map = self._views if views is None else _views_map(views)
        also_map = self._also if also is None else _also_map(also)
        seed = self.seed if seed is None else seed
        compiled = program.compile(_arg_exprs(views_map, also_map))
        new = SampleSet(compiled, seed)
        swapped = False

        def on_chunk(done: int) -> None:
            nonlocal swapped
            with self.lock:
                if not swapped:
                    old = self._snapshot()
                    self.program, self._views, self._also = program, views_map, also_map
                    self.samples, self.seed = new, seed
                    self._cls.clear()
                    self._fix_preview_name()
                    swapped = True
                    try:
                        self._refresh()
                    except Exception:
                        self._restore(old)
                        raise
                else:
                    self._refresh()
            if on_progress is not None:
                on_progress(done)

        new.extend(n, max_iterations, on_chunk=on_chunk, should_stop=should_stop)
        return self

    def sample_more(
        self,
        n: int,
        max_iterations: int = 2000,
        *,
        on_progress: Callable[[int], None] | None = None,
        should_stop: Callable[[], bool] | None = None,
    ) -> "Session":
        if self.samples is None:
            return self.sample(n, max_iterations, on_progress=on_progress, should_stop=should_stop)

        def on_chunk(done: int) -> None:
            with self.lock:
                self._refresh()
            if on_progress is not None:
                on_progress(done)

        self.samples.extend(
            n, max_iterations, on_chunk=on_chunk, should_stop=should_stop, lock=self.lock
        )
        return self

    def _snapshot(self) -> tuple:
        return (self.program, self._views, self._also, self.samples, self.seed, self.preview_name)

    def _restore(self, old: tuple) -> None:
        self.program, self._views, self._also, self.samples, self.seed, self.preview_name = old
        self._cls.clear()

    @property
    def n(self) -> int:
        """The number of scenes behind the current estimates."""
        if self.samples is None:
            return 0
        return self.samples.n if self.y_idx is None else len(self.y_idx)

    @property
    def mean_iterations(self) -> float:
        """P's own mean rejection-sampling iterations per accepted scene."""
        return float(np.mean(self.samples.iterations[: self.n]))

    # --- estimates ---------------------------------------------------------

    def _classify(self, view: View) -> np.ndarray:
        cached = self._cls.get(id(view))
        if cached is not None and cached[0] is view and cached[1] is self.samples:
            old = cached[2]
        else:
            old = np.empty(0, dtype=int)
        start = len(old)
        if start < self.samples.n:
            new = view.classify(self.samples.rows(view.args, start), start=start)
            idx = np.concatenate([old, new]).astype(int)
        else:
            idx = old
        self._cls[id(view)] = (view, self.samples, idx)
        return idx

    def _refresh(self) -> None:
        """Recompute every estimate from the samples. Commits nothing if a view fails."""
        views = list(self._views.values())
        idx = [self._classify(v) for v in views]
        g_idx = {name: self._classify(g) for name, g in self._also.items()}
        shape = tuple(v.K for v in views)
        size = math.prod(shape)
        if size > MAX_CELLS:
            names = ", ".join(repr(v.name) for v in views)
            raise ViewError(
                f"views {names} have {size} combinations of values, but at most {MAX_CELLS} "
                "can be edited together",
                "values",
            )
        y_idx = np.ravel_multi_index(tuple(idx), shape)
        n = len(y_idx)
        counts = estimate.counts(y_idx, size)
        marginals = {}
        for v, v_idx in zip(views, idx):
            c = estimate.counts(v_idx, v.K)
            marginals[v.name] = Marginal(
                view=v, labels=v.labels, y_idx=v_idx, counts=c, p_hat=c / n,
                ci=estimate.wilson(c, n), supported=c > 0,
            )
        joint = {}
        for name, g in self._also.items():
            table = np.zeros((size, g.K), dtype=int)
            np.add.at(table, (y_idx, g_idx[name]), 1)
            joint[name] = table
        live = {id(v) for v in views} | {id(g) for g in self._also.values()}
        self._cls = {k: v for k, v in self._cls.items() if k in live}

        self.shape = shape
        self.labels = joint_labels(views)
        self.y_idx = y_idx
        self.counts = counts
        self.p_hat = counts / n
        self.ci = estimate.wilson(counts, n)
        self.supported = counts > 0
        self.marginals = marginals
        self._g_idx = g_idx
        self._joint = joint
        for m in marginals.values():
            stored = self._nus.get(m.name)
            if stored is not None and list(stored[0]) != m.labels:
                del self._nus[m.name]
        self._update()

    def _update(self) -> None:
        single = len(self.marginals) == 1
        self.blocked = []
        for m in self.marginals.values():
            stored = self._nus.get(m.name)
            m.nu = stored[1] if stored is not None else m.p_hat.copy()
            m.nu_edited = stored is not None
            m.blocked = [m.labels[i] for i in np.flatnonzero((m.nu > 0) & ~m.supported)]
            self.blocked += m.blocked if single else [f"{m.name}: {label}" for label in m.blocked]
        nus = [m.nu for m in self.marginals.values()]
        self.nu = nus[0] if single else None
        self.infeasible = False
        self.w = self.a = self.M = self.acceptance = None
        if not self.blocked:
            nu = jeffrey.joint_nu(self.p_hat, self.shape, nus)
            if nu is None:
                self.infeasible = True
            else:
                self.nu = nu
                self.w = jeffrey.weights(nu, self.p_hat)
                self.a, self.M = jeffrey.acceptance_probs(self.w)
                self.acceptance = 1 / self.M
        self._push()

    @property
    def nu_edited(self) -> bool:
        """Whether any edited view's nu is edited."""
        return any(m.nu_edited for m in self.marginals.values())

    @property
    def projected_iterations(self) -> float | None:
        """Expected iterations per scene of the patched program: P's iterations times M."""
        return None if self.M is None else self.mean_iterations * self.M

    def preview(self, name: str | None = None) -> dict | None:
        """g#mu_hat and g#mu_hat' for preview view g, with the effective sample size."""
        with self.lock:
            name = name or self.preview_name
            if name is None:
                return None
            g = self._also[name]
            g_idx = self._g_idx[name]
            before = estimate.counts(g_idx, g.K) / self.n
            after = n_eff = None
            if self.w is not None:
                sample_weights = self.w[self.y_idx]
                after = jeffrey.reweighted_hist(g_idx, sample_weights, g.K)
                n_eff = jeffrey.n_eff(sample_weights)
            return {"name": name, "labels": g.labels, "before": before, "after": after, "n_eff": n_eff}

    def view_index(self, name: str) -> np.ndarray:
        """Per-scene value indices of an edited view f_i or a preview view g."""
        with self.lock:
            if name in self.marginals:
                return self.marginals[name].y_idx
            return self._g_idx[name]

    def labels_of(self, name: str) -> list[str]:
        """The labels of an edited view or a preview view."""
        if name in self._views:
            return self._views[name].labels
        return self._also[name].labels

    def marginal(self, name: str | None = None) -> Marginal:
        """An edited view's estimates and nu; the name may be left out if only one view is edited."""
        with self.lock:
            if not self.marginals:
                raise ValueError("sample the program first")
            if name is None:
                if len(self._views) != 1:
                    raise ValueError(
                        f"{len(self._views)} views are edited, so say which view's ν this is for"
                    )
                name = next(iter(self._views))
            m = self.marginals.get(str(name))
            if m is None:
                raise ValueError(f"{name!r} is not an edited view")
            return m

    # --- editing nu --------------------------------------------------------

    def set_nu(self, nu: ArrayLike | dict[str, float], view: str | None = None) -> None:
        """Set nu for an edited view from a sequence over its labels or a {label: prob} dict.

        view may be left out if only one view is edited. Values are normalized.
        Mass on a value with no samples is refused.
        """
        with self.lock:
            m = self.marginal(view)
            if isinstance(nu, dict):
                unknown = set(map(str, nu)) - set(m.labels)
                if unknown:
                    raise ValueError(f"unknown values of {m.name!r}: {sorted(unknown)}")
                by_label = {str(k): v for k, v in nu.items()}
                nu = [by_label.get(label, 0.0) for label in m.labels]
            nu = np.asarray(nu, dtype=float)
            if nu.shape != (len(m.labels),):
                raise ValueError(f"nu for {m.name!r} needs {len(m.labels)} entries, got {nu.shape}")
            if not np.all(np.isfinite(nu)) or np.any(nu < 0):
                raise ValueError("nu must be finite and nonnegative")
            bad = [m.labels[i] for i in np.flatnonzero((nu > 0) & ~m.supported)]
            if bad:
                raise ValueError(
                    f"no samples have these values of {m.name!r}, so nu must be 0 there: {bad}"
                )
            if nu.sum() <= 0:
                raise ValueError("nu must have positive total mass")
            self._nus[m.name] = (tuple(m.labels), nu / nu.sum())
            self._update()

    def drag(self, label: str, t: float, view: str | None = None) -> None:
        """Set nu(label) = t for an edited view, rescaling its other values proportionally."""
        with self.lock:
            m = self.marginal(view)
            nu = jeffrey.rescale(m.nu, m.labels.index(str(label)), t, m.supported)
            self.set_nu(nu, m.name)

    def reset_nu(self, view: str | None = None) -> None:
        """Make nu follow f#mu_hat again, for one edited view or (view=None) all of them."""
        with self.lock:
            names = list(self._views) if view is None else [self.marginal(view).name]
            for name in names:
                self._nus.pop(name, None)
            if self.marginals:
                self._update()

    def uniform_nu(self, view: str | None = None) -> None:
        with self.lock:
            m = self.marginal(view)
            self.set_nu(jeffrey.uniform(m.supported), m.name)

    def preset_nu(self, view_name: str, by_label: dict[str, float]) -> None:
        """Store nu for a view by label, to apply once its estimates match those labels."""
        with self.lock:
            labels = tuple(str(k) for k in by_label)
            self._nus[view_name] = (labels, np.array([float(v) for v in by_label.values()]))

    def nus_by_label(self) -> dict[str, dict[str, float]]:
        """Every edited nu as {view name: {label: prob}}."""
        with self.lock:
            return {
                name: {label: float(p) for label, p in zip(labels, nu)}
                for name, (labels, nu) in self._nus.items()
            }

    # --- display -----------------------------------------------------------

    def summary(self) -> str:
        """A plain-text table of each f_i#mu_hat and nu_i, and of f#mu_hat, nu, w and a."""
        with self.lock:
            names = ", ".join(repr(name) for name in self.marginals)
            single = len(self.marginals) == 1
            lines = [
                f"{'view' if single else 'views'} {names}: n = {self.n}, "
                f"P iterations/scene = {self.mean_iterations:.3g}"
            ]
            if self.blocked:
                lines.append(f"BLOCKED: nu has mass on values with no samples: {self.blocked}")
            elif self.infeasible:
                lines.append(
                    f"INFEASIBLE: no distribution on the sampled combinations of {names} "
                    "has these marginals"
                )
            else:
                lines.append(
                    f"M = {self.M:.4g}, acceptance 1/M = {self.acceptance:.4g}, "
                    f"P' iterations/scene ≈ {self.projected_iterations:.3g}"
                )
            for m in self.marginals.values():
                if not single:
                    lines.append(f"{m.name!r}:")
                width = max(len(label) for label in m.labels)
                for i, label in enumerate(m.labels):
                    row = (
                        f"  {label:<{width}}  {m.counts[i]:>7}/{self.n}  {m.p_hat[i]:7.2%} "
                        f"[{m.ci[0][i]:6.2%}, {m.ci[1][i]:6.2%}]  ν {m.nu[i]:7.2%}"
                    )
                    if single and self.w is not None:
                        row += f"  ŵ {self.w[i]:.4g}  â {self.a[i]:.4g}"
                    if not m.supported[i]:
                        row += "  (no samples)"
                    lines.append(row)
            if not single:
                lines.append(f"joint ({int(self.supported.sum())} of {len(self.labels)} combinations sampled):")
                width = max(len(label) for label in self.labels)
                for i in np.flatnonzero(self.supported):
                    row = f"  {self.labels[i]:<{width}}  {self.counts[i]:>7}/{self.n}  {self.p_hat[i]:7.2%}"
                    if self.w is not None:
                        row += f"  ν {self.nu[i]:7.2%}  ŵ {self.w[i]:.4g}  â {self.a[i]:.4g}"
                    lines.append(row)
            return "\n".join(lines)

    def state(self) -> dict:
        """Everything a front end needs to draw each f_i#mu_hat, nu_i, f's update and the previews, as plain JSON."""
        with self.lock:
            names = list(self._views)
            if self.samples is None or self.y_idx is None:
                return {"n": 0, "views": names, "seed": self.seed}
            previews = []
            for name, g in self._also.items():
                previews.append({
                    "name": name,
                    "labels": g.labels,
                    "counts": [int(k) for k in estimate.counts(self._g_idx[name], g.K)],
                    "joint": self._joint[name].tolist(),
                })
            marginals = [
                {
                    "view": m.name,
                    "labels": m.labels,
                    "counts": [int(k) for k in m.counts],
                    "p_hat": _floats(m.p_hat),
                    "ci_lo": _floats(m.ci[0]),
                    "ci_hi": _floats(m.ci[1]),
                    "supported": [bool(s) for s in m.supported],
                    "nu": _floats(m.nu),
                    "nu_edited": m.nu_edited,
                    "blocked": m.blocked,
                }
                for m in self.marginals.values()
            ]
            return {
                "n": self.n,
                "seed": self.seed,
                "views": names,
                "marginals": marginals,
                "joint": {
                    "shape": list(self.shape),
                    "counts": [int(k) for k in self.counts],
                    "p_hat": _floats(self.p_hat),
                    "nu": _floats(self.nu),
                    "w": _floats(self.w),
                    "a": _floats(self.a),
                },
                "M": _float(self.M),
                "acceptance": _float(self.acceptance),
                "mean_iters_P": self.mean_iterations,
                "blocked": self.blocked,
                "infeasible": self.infeasible,
                "nu_edited": self.nu_edited,
                "previews": previews,
                "preview_name": self.preview_name,
            }

    def _push(self) -> None:
        for listener in list(self.listeners):
            listener(self)


def joint_labels(views: Sequence[View]) -> list[str]:
    """Labels of the joint view's values, in the grid's C order: "y1 | y2 | ..."."""
    if len(views) == 1:
        return views[0].labels
    return [" | ".join(combo) for combo in itertools.product(*(v.labels for v in views))]


def _views_map(views: View | Iterable[View]) -> dict[str, View]:
    if isinstance(views, View):
        views = [views]
    out = {}
    for v in views:
        if v.name in out:
            raise ValueError(f"two edited views are named {v.name!r}")
        out[v.name] = v
    if not out:
        raise ValueError("edit at least one view")
    return out


def _also_map(views: Iterable[View]) -> dict[str, View]:
    out = {}
    for g in views:
        if g.name in out:
            raise ValueError(f"two preview views are named {g.name!r}")
        out[g.name] = g
    return out


def _arg_exprs(views_map: dict[str, View], also_map: dict[str, View]) -> list[str]:
    exprs = []
    for v in [*views_map.values(), *also_map.values()]:
        exprs.extend(v.args)
    return list(dict.fromkeys(exprs))


def _floats(xs: Iterable[float] | None) -> list[float] | None:
    return None if xs is None else [float(x) for x in xs]


def _float(x: float | None) -> float | None:
    return None if x is None else float(x)
