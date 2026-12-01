"""Jeffrey's update on a finite view, estimated from samples.

Everything here works on arrays indexed by view value y (0..K-1) or by sample,
and knows nothing about Scenic.
"""

import numpy as np
from numpy.typing import ArrayLike


def weights(nu: ArrayLike, p_hat: ArrayLike) -> np.ndarray:
    """Jeffrey weights w(y) = nu(y) / p_hat(y) on supported y, 1 elsewhere.

    A value with no samples may still have (f#mu)(y) > 0, so it gets weight 1:
    the patch leaves its scenes alone rather than forbidding them (notes.tex,
    "Program Patch"). This never sets M, since the weights on supported values
    average to 1 under p_hat, so their max is at least 1.

    Raises if nu puts mass on a y with p_hat(y) = 0: reweighting can't create it.
    """
    nu = np.asarray(nu, dtype=float)
    p_hat = np.asarray(p_hat, dtype=float)
    supported = p_hat > 0
    if np.any(nu[~supported] > 0):
        raise ValueError("nu puts mass on view values with no samples")
    w = np.ones_like(p_hat)
    w[supported] = nu[supported] / p_hat[supported]
    return w


def acceptance_probs(w: ArrayLike) -> tuple[np.ndarray, float]:
    """Per-value acceptance probabilities a(y) = w(y) / M, and M = max w."""
    w = np.asarray(w, dtype=float)
    M = w.max()
    return w / M, M


def reweighted_hist(g_idx: ArrayLike, sample_weights: ArrayLike, K: int) -> np.ndarray:
    """Distribution of a second view g under the reweighted samples."""
    sample_weights = np.asarray(sample_weights, dtype=float)
    hist = np.bincount(np.asarray(g_idx, dtype=int), weights=sample_weights, minlength=K)
    return hist / sample_weights.sum()


def n_eff(sample_weights: ArrayLike) -> float:
    """Kish effective sample size (sum w)^2 / sum w^2."""
    sample_weights = np.asarray(sample_weights, dtype=float)
    return sample_weights.sum() ** 2 / (sample_weights**2).sum()


def rescale(nu: ArrayLike, y: int, t: float, supported: ArrayLike) -> np.ndarray:
    """Set nu(y) = t and rescale the other supported values proportionally.

    This is Jeffrey's rule on the partition {y, not y}: the other values keep
    their ratios. Unsupported values are forced to 0. If the other supported
    values sum to 0, the remaining 1 - t is spread over them uniformly.
    """
    nu = np.asarray(nu, dtype=float)
    supported = np.asarray(supported, dtype=bool)
    if not supported[y]:
        raise ValueError("cannot put mass on a view value with no samples")
    others = supported.copy()
    others[y] = False
    out = np.zeros_like(nu)
    if not others.any():
        out[y] = 1.0
        return out
    t = float(np.clip(t, 0.0, 1.0))
    out[y] = t
    rest = nu[others].sum()
    if rest > 0:
        out[others] = nu[others] * (1 - t) / rest
    else:
        out[others] = (1 - t) / others.sum()
    return out


def uniform(supported: ArrayLike) -> np.ndarray:
    """The uniform distribution over the supported view values."""
    supported = np.asarray(supported, dtype=bool)
    return supported / supported.sum()


# --- several views: the joint nu with given marginals ---


def marginals_of(p: ArrayLike, shape: tuple[int, ...]) -> list[np.ndarray]:
    """The marginal of each axis of a joint distribution over the flattened grid `shape`."""
    t = np.asarray(p, dtype=float).reshape(shape)
    k = len(shape)
    return [t.sum(axis=tuple(j for j in range(k) if j != i)) for i in range(k)]


def ipf(
    q: ArrayLike,
    shape: tuple[int, ...],
    marginals: list[ArrayLike],
    *,
    tol: float = 1e-10,
    max_iter: int = 5000,
) -> tuple[np.ndarray, float]:
    """Iterative proportional fitting of q to the given marginals.

    q is a distribution over the flattened (C-order) grid Y_1 x ... x Y_k of
    `shape`, and marginals[i] is the desired distribution of the i-th
    coordinate. Each sweep rescales the table along every axis in turn so that
    axis matches its marginal. Cells where q is 0 stay 0, so supp(p) is within
    supp(q). When some p with these marginals and supp(p) within supp(q)
    exists, the iterates converge to the one minimizing KL(p || q).

    Returns (p, residual): p flattened, and the largest L1 distance between a
    marginal of p and its target. Stops once residual <= tol or after max_iter
    sweeps. Starting from a previous p continues the same iteration.
    """
    shape = tuple(int(s) for s in shape)
    targets = [np.asarray(m, dtype=float) for m in marginals]
    k = len(shape)
    p = np.asarray(q, dtype=float).reshape(shape)
    p = p / p.sum()

    def residual() -> float:
        return max(float(np.abs(m - t).sum()) for m, t in zip(marginals_of(p, shape), targets))

    r = residual()
    for _ in range(max_iter):
        if r <= tol:
            break
        for i, t in enumerate(targets):
            m = p.sum(axis=tuple(j for j in range(k) if j != i))
            ratio = np.divide(t, m, out=np.zeros_like(t), where=m > 0)
            p = p * ratio.reshape([-1 if j == i else 1 for j in range(k)])
        r = residual()
    return p.ravel(), r


def feasible_support(
    q: ArrayLike, shape: tuple[int, ...], marginals: list[ArrayLike]
) -> np.ndarray | None:
    """The cells some distribution with these marginals and support within supp(q) can make positive.

    Returns a boolean mask over the grid, or None if no such distribution
    exists. One linear program decides both. Its variables are p_c >= 0 and
    0 <= t_c <= p_c, t_c <= 1, for each cell c where q > 0, and a scale
    s >= 1, constrained by "p's marginals are s times the targets". It is
    feasible exactly when the targets are. Scaling p up costs nothing, so
    maximizing sum t_c reaches t_c = 1 on every cell that can be positive in
    some solution (they all are at once in a mixture of solutions) and 0 on
    the cells every solution leaves empty.
    """
    from scipy.optimize import linprog
    from scipy.sparse import coo_matrix, hstack, identity

    shape = tuple(int(x) for x in shape)
    q = np.asarray(q, dtype=float)
    cells = np.flatnonzero(q > 0)
    C = len(cells)
    coords = np.unravel_index(cells, shape)
    offsets = np.concatenate([[0], np.cumsum(shape)[:-1]])
    rows = np.concatenate([off + c for off, c in zip(offsets, coords)])
    cols = np.tile(np.arange(C), len(shape))
    A = coo_matrix((np.ones(len(rows)), (rows, cols)), shape=(sum(shape), C))
    b = np.concatenate([np.asarray(m, dtype=float) for m in marginals]).reshape(-1, 1)
    # Variables [p, t, s]: A p - b s = 0, and t - p <= 0.
    A_eq = hstack([A, coo_matrix((sum(shape), C)), coo_matrix(-b)])
    A_ub = hstack([-identity(C), identity(C), coo_matrix((C, 1))])
    cost = np.concatenate([np.zeros(C), -np.ones(C), [0.0]])
    bounds = [(0, None)] * C + [(0, 1)] * C + [(1, None)]
    res = linprog(cost, A_ub=A_ub, b_ub=np.zeros(C), A_eq=A_eq, b_eq=np.zeros(sum(shape)),
                  bounds=bounds, method="highs")
    if res.status != 0:
        return None
    mask = np.zeros(q.shape, dtype=bool)
    mask[cells] = res.x[C : 2 * C] > 0.5
    return mask


def joint_nu(
    q: ArrayLike,
    shape: tuple[int, ...],
    marginals: list[ArrayLike],
    *,
    tol: float = 1e-10,
    max_iter: int = 5000,
) -> np.ndarray | None:
    """The nu over the grid with these marginals that minimizes KL(nu || q), or None if none exists.

    With one view this is the marginal itself. Otherwise IPF runs briefly. If
    it hasn't converged, an LP (feasible_support) decides whether the
    marginals are feasible on supp(q) at all, and if they are, which cells of
    supp(q) every solution must leave empty. The KL minimizer then lies on
    that boundary, where IPF converges only like 1/t; restricted to the cells
    that can be positive it converges quickly to the same minimizer.
    """
    shape = tuple(int(s) for s in shape)
    q = np.asarray(q, dtype=float)
    if len(shape) == 1:
        nu = np.asarray(marginals[0], dtype=float)
        return None if np.any((nu > 0) & (q <= 0)) else nu.copy()
    p, r = ipf(q, shape, marginals, tol=tol, max_iter=100)
    if r <= tol:
        return p
    mask = feasible_support(q, shape, marginals)
    if mask is None:
        return None
    p, r = ipf(np.where(mask, q, 0), shape, marginals, tol=tol, max_iter=max_iter)
    return p
