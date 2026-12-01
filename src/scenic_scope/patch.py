"""Write the Jeffrey update for a view into a patched program P′, and check P′ by sampling it.

P′ is P with a block appended (notes.tex, "Program Patch"). For each view value
y with acceptance probability â(y) < 1 it adds

    require not (f(s) == y) or u < â(y)

where u = Range(0, 1) is drawn afresh on every rejection-sampling iteration, so
a scene with f(s) = y is kept with probability â(y). A value with no samples
has ŵ(y) = 1, so â(y) = 1/M: P′ leaves its scenes alone instead of forbidding
them, and when ν = f#μ̂ (M = 1) it adds no requirement at all. (Scenic's soft
requirements, `require[p]`, are no substitute: Scenic decides which ones are
active once per generated scene, outside the rejection loop.)

f is the view's expression, written as a Python function in P′. The helpers it
uses (isclose, deg, ...) are imported under prefixed names so they can't clash
with the program's own names.

With several edited views f_1, ..., f_k, y is a combination of their values,
the condition is `f_1(s) == y_1 and ... and f_k(s) == y_k`, and ν is the joint
ν found by iterative proportional fitting (notes, "Multiple Views"). Every
combination gets its own requirement, including those with no samples.
"""

import ast
import re
from collections.abc import Callable, Sequence

import numpy as np
from numpy.typing import ArrayLike

from . import estimate, jeffrey
from .sampling import SampleSet
from .session import Session, joint_labels
from .view import HELPERS, View, free_names

PREFIX = "__dmp_"


class PatchError(ValueError):
    pass


def session_patch(session: Session, nus: dict[str, ArrayLike] | None = None) -> dict:
    """P′ for the session's edited views and ν, or for trial ν's that aren't committed.

    nus maps some edited views' names to a trial ν; the others keep their own.
    Returns {"views", "source", "block", "first_line", "nu", "M", "predicted_iters"}:
    the full P′ source, the appended block alone, the 1-based line where it
    starts, and the joint ν over every combination of the views' values.
    """
    with session.lock:
        if session.samples is None or session.y_idx is None:
            raise PatchError("sample the program first")
        marginals = list(session.marginals.values())
        names = ", ".join(m.name for m in marginals)
        if nus is None:
            nu, w, a, M = session.nu, session.w, session.a, session.M
            blocked, infeasible = session.blocked, session.infeasible
        else:
            unknown = sorted(set(nus) - set(session.marginals))
            if unknown:
                raise PatchError(f"not edited views: {', '.join(unknown)}")
            trial, blocked = [], []
            for m in marginals:
                nu_i = np.asarray(nus.get(m.name, m.nu), dtype=float)
                if nu_i.shape != m.p_hat.shape or not np.all(np.isfinite(nu_i)) \
                        or np.any(nu_i < 0) or nu_i.sum() <= 0:
                    raise PatchError(
                        f"ν for {m.name} must be nonnegative, with one entry per value of the view"
                    )
                nu_i = nu_i / nu_i.sum()
                bad = [m.labels[i] for i in np.flatnonzero((nu_i > 0) & ~m.supported)]
                blocked += bad if len(marginals) == 1 else [f"{m.name}: {b}" for b in bad]
                trial.append(nu_i)
            infeasible = False
            if not blocked:
                nu = jeffrey.joint_nu(session.p_hat, session.shape, trial)
                infeasible = nu is None
                if not infeasible:
                    w = jeffrey.weights(nu, session.p_hat)
                    a, M = jeffrey.acceptance_probs(w)
        if blocked:
            raise PatchError(
                f"ν puts mass on values with no samples ({', '.join(blocked)}), "
                "so there is no patch"
            )
        if infeasible:
            raise PatchError(
                f"no distribution on the combinations of {names} that P's samples have "
                "gives each of them its ν, so there is no patch"
            )
        views = [m.view for m in marginals]
        for view in views:
            if view.spec is None:
                raise PatchError(f"view {view.name!r} has no expression source to write into P′")
        block = patch_block(views, nu=nu, p_hat=session.p_hat, w=w, a=a, M=M, n=session.n)
        source = session.program.source
        text, first_line = append_block(source, block)
        return {
            "views": [v.name for v in views],
            "source": text,
            "block": block,
            "first_line": first_line,
            "nu": [float(x) for x in nu],
            "M": float(M),
            "predicted_iters": float(session.mean_iterations * M),
        }


def append_block(source: str, block: str) -> tuple[str, int]:
    head = source.rstrip("\n") + "\n\n"
    return head + block + "\n", head.count("\n") + 1


def patch_block(
    views: View | Sequence[View],
    *,
    nu: np.ndarray,
    p_hat: np.ndarray,
    w: np.ndarray,
    a: np.ndarray,
    M: float,
    n: int,
) -> str:
    """The lines appended to P for the Jeffrey update on the joint view of `views`.

    nu, p_hat, w and a are over the combinations of the views' values, in the
    C order of joint_labels(views). With one view that is just its values.
    """
    views = [views] if isinstance(views, View) else list(views)
    single = len(views) == 1
    shape = tuple(v.K for v in views)
    labels = joint_labels(views)

    calls, fnames = [], {}  # fnames: form view name -> its function's name in P′
    for view in views:
        spec = view.spec
        if spec.get("source"):
            # The view is defined in P, so the patch calls P's own expression.
            calls.append(spec["expr"] if _is_simple(spec["expr"]) else f"({spec['expr']})")
            continue
        fname = PREFIX + "view_" + _identifier(view.name)
        while fname in fnames.values():  # names that differ only in punctuation
            fname += "_"
        fnames[view.name] = fname
        calls.append(f"{fname}({', '.join(f'({b})' for b in view.args)})")

    width = max(len(label) for label in labels)
    if single:
        lines = [
            f"# --- Added by scenic-scope: Jeffrey update for view {views[0].name!r} ---",
            f"# f#μ̂ estimated from n = {n} scenes of P. A scene with view value y is kept with",
            "# probability â(y) = ŵ(y) / M, where ŵ(y) = ν(y) / f#μ̂(y), or 1 if y has no samples.",
        ]
    else:
        names = ", ".join(repr(v.name) for v in views)
        lines = [
            f"# --- Added by scenic-scope: Jeffrey update for views {names} ---",
            f"# f = ({', '.join(v.name for v in views)}) is the joint view. Its ν has the ν you gave each view as",
            "# marginals and is otherwise as close to f#μ̂ as it can be (least KL divergence, found by",
            "# iterative proportional fitting), so P′ keeps P's distribution within each combination y.",
            f"# f#μ̂ estimated from n = {n} scenes of P. A scene with values y is kept with",
            "# probability â(y) = ŵ(y) / M, where ŵ(y) = ν(y) / f#μ̂(y), or 1 if y has no samples.",
        ]
    unsampled = 0
    for i, label in enumerate(labels):
        if not single and p_hat[i] == 0:
            unsampled += 1
            continue
        row = f"#   {label:<{width}}  f#μ̂ {p_hat[i]:7.2%}  ν {nu[i]:7.2%}  ŵ {w[i]:.4g}  â {a[i]:.4g}"
        if p_hat[i] == 0:
            row += "  (no samples)"
        lines.append(row)
    if unsampled:
        lines.append(
            f"#   ({unsampled} other combination{'s have' if unsampled != 1 else ' has'} no samples: "
            f"ŵ 1, â {1 / M:.4g})"
        )
    lines.append(
        f"# M = {M:.4g}: P′ needs about {M:.3g}× as many iterations per scene as P "
        f"(acceptance 1/M = {1 / M:.1%})."
    )

    requires = []
    for i, label in enumerate(labels):
        if a[i] >= 1 - 1e-9:
            continue
        coords = np.unravel_index(i, shape)
        cond = " and ".join(
            _condition(view, int(j), call) for view, j, call in zip(views, coords, calls)
        )
        if a[i] <= 0:
            requires.append(f"require not ({cond})  # {label}: ν = 0, never kept")
        elif p_hat[i] == 0:
            requires.append(
                f"require not ({cond}) or {PREFIX}u < {a[i]:.6g}  # {label}: no samples, so ŵ = 1"
            )
        else:
            requires.append(f"require not ({cond}) or {PREFIX}u < {a[i]:.6g}  # {label}")

    if not requires:
        lines.append("# ν = f#μ̂, so no requirement is needed.")
        return "\n".join(lines)
    forms = [view for view in views if view.name in fnames]
    if not forms:
        lines.append(f"{PREFIX}u = Range(0, 1)")
        lines.extend(requires)
        return "\n".join(lines)

    defs, used = [], set()
    for view in forms:
        tree = ast.parse(view.spec["expr"], mode="eval")
        renamable = (free_names(tree) & set(HELPERS)) - set(view.binding_names)
        renamer = _Rename(renamable)
        body = _scenic_unparse(renamer.visit(tree))
        used |= renamer.used
        defs.append(f"def {fnames[view.name]}({', '.join(view.binding_names)}):")
        defs.append(f"    return {body}")
    if used:
        imports = ", ".join(
            f"{'radians' if h == 'deg' else h} as {PREFIX}{h}" for h in sorted(used)
        )
        lines.append(f"from math import {imports}")
    lines.extend(defs)
    if any(f"{PREFIX}u <" in r for r in requires):
        lines.append(f"{PREFIX}u = Range(0, 1)")
    lines.extend(requires)
    return "\n".join(lines)


def _condition(view: View, i: int, call: str) -> str:
    if view.values is not None:
        return f"{call} == {view.values[i]!r}"
    e = view.bins
    K = len(e)
    if i == 0:
        return f"{call} < {_num(e[0])}"
    if i == K:
        return f"{call} >= {_num(e[-1])}"
    return f"{_num(e[i - 1])} <= {call} < {_num(e[i])}"


def _is_simple(expr: str) -> bool:
    """Whether a Scenic expression can go in a comparison without parentheses."""
    try:
        node = ast.parse(expr, mode="eval").body
    except SyntaxError:  # Scenic syntax such as `distance from a to b`
        return False
    return isinstance(node, (ast.Call, ast.Name, ast.Attribute, ast.Subscript))


def _num(x: float) -> str:
    x = float(x)
    return str(int(x)) if x.is_integer() else repr(x)


def _identifier(name: str) -> str:
    ident = re.sub(r"\W", "_", name)
    return ident if ident and not ident[0].isdigit() else "_" + ident


class _Rename(ast.NodeTransformer):
    def __init__(self, names: set[str]):
        self.names = names
        self.used: set[str] = set()

    def visit_Name(self, node: ast.Name) -> ast.Name:
        if isinstance(node.ctx, ast.Load) and node.id in self.names:
            self.used.add(node.id)
            return ast.copy_location(ast.Name(PREFIX + node.id, node.ctx), node)
        return node


def _scenic_unparse(tree: ast.AST) -> str:
    """ast.unparse, with the parentheses that Scenic needs and Python doesn't.

    Scenic's grammar takes no conditional right after `else`, so Python's
    `a if p else b if q else c` must be written `a if p else (b if q else c)`,
    and ast.unparse leaves those parentheses out. Each such conditional is
    held out under a placeholder name, unparsed on its own, and put back in
    parentheses.
    """
    holder = _HoldElse()
    text = ast.unparse(holder.visit(tree))
    for name, node in reversed(holder.held):  # outer ones first: their text holds inner names
        text = re.sub(rf"\b{name}\b", lambda _: f"({ast.unparse(node)})", text, count=1)
    return text


class _HoldElse(ast.NodeTransformer):
    def __init__(self):
        self.held: list[tuple[str, ast.expr]] = []  # (placeholder name, held-out node)

    def visit_IfExp(self, node: ast.IfExp) -> ast.IfExp:
        self.generic_visit(node)
        if isinstance(node.orelse, ast.IfExp):
            name = f"{PREFIX}else_{len(self.held)}"
            self.held.append((name, node.orelse))
            node.orelse = ast.Name(name, ast.Load())
        return node


# --- checking P′ ---------------------------------------------------------------


def validate(
    session: Session,
    n: int,
    *,
    seed: int | None = None,
    max_iterations: int = 2000,
    on_progress: Callable[[dict], None] | None = None,
    should_stop: Callable[[], bool] | None = None,
) -> tuple[dict, SampleSet]:
    """Sample P′ and compare each edited view's f_i#μ̂_{P′} with its ν_i.

    Returns (result, samples). result["views"] holds, per edited view,
    f_i#μ̂_{P′} with Wilson 95% CIs and whether each ν_i(y) lies in its CI;
    result also has P′'s measured iterations per scene against the prediction
    (P's iterations x M), and each view's per-scene value indices under
    "y_idx". on_progress(result) is called after every chunk with the partial
    result.
    """
    patch = session_patch(session)
    with session.lock:
        marginals = list(session.marginals.values())
        views = [m.view for m in marginals]
        nus = [m.nu.copy() for m in marginals]
        supported = [m.supported.copy() for m in marginals]
        checked_cells = session.supported.copy()
        shape = session.shape
        program = session.program.with_source(patch["source"])
        seed = session.seed + 1 if seed is None else seed
    compiled = program.compile(list(dict.fromkeys(a for v in views for a in v.args)))
    samples = SampleSet(compiled, seed)
    result = None

    def summarize() -> dict:
        idx = [v.classify(samples.rows(v.args)) for v in views]
        k = len(idx[0])
        in_checked = checked_cells[np.ravel_multi_index(tuple(idx), shape)]
        k_checked = int(in_checked.sum())
        per_view = []
        for view, v_idx, nu, checked in zip(views, idx, nus, supported):
            # A checked value counts P′'s checked scenes; an unchecked one counts them all.
            counts = np.where(
                checked, estimate.counts(v_idx[in_checked], view.K), estimate.counts(v_idx, view.K)
            )
            total = np.where(checked, k_checked, k)
            p_hat = np.divide(counts, total, out=np.zeros(view.K), where=total > 0)
            lo, hi = np.zeros(view.K), np.ones(view.K)
            lo[checked], hi[checked] = estimate.wilson(counts[checked], k_checked)
            lo[~checked], hi[~checked] = estimate.wilson(counts[~checked], k)
            per_view.append({
                "view": view.name,
                "labels": view.labels,
                "counts": [int(c) for c in counts],
                "checked": [bool(c) for c in checked],
                "p_hat": [float(p) for p in p_hat],
                "ci_lo": [float(x) for x in lo],
                "ci_hi": [float(x) for x in hi],
                "nu": [float(x) for x in nu],
                "nu_in_ci": [
                    bool(lo[i] <= nu[i] <= hi[i]) if checked[i] else None for i in range(view.K)
                ],
            })
        return {
            "views": per_view,
            "n": k,
            "n_checked": k_checked,
            "target": n,
            "mean_iters": float(np.mean(samples.iterations)),
            "predicted_iters": patch["predicted_iters"],
            "M": patch["M"],
            "source": patch["source"],
            "y_idx": {view.name: v_idx for view, v_idx in zip(views, idx)},
        }

    def on_chunk(_done: int) -> None:
        nonlocal result
        result = summarize()
        if on_progress is not None:
            on_progress(result)

    samples.extend(n, max_iterations, on_chunk=on_chunk, should_stop=should_stop)
    if result is None:
        raise PatchError("P′ produced no scenes")
    return result, samples
