"""Write src/lib/jeffrey.fixture.json: cases computed by the Python jeffrey module.

The vitest suite checks the TypeScript port against these, so the browser's
live drag feedback agrees with the server. Run with the project venv:
    npm run fixture
"""

import json
from pathlib import Path

import numpy as np

from scenic_scope import jeffrey

rng = np.random.default_rng(0)
cases = []
for k in [2, 3, 5, 8]:
    for _ in range(6):
        supported = rng.random(k) > 0.25
        supported[rng.integers(k)] = True
        p_hat = np.where(supported, rng.random(k), 0)
        p_hat /= p_hat.sum()
        nu = np.where(supported, rng.random(k), 0)
        nu /= nu.sum()
        y = int(rng.choice(np.flatnonzero(supported)))
        t = float(rng.choice([rng.random(), 0.0, 1.0, 1.3]))
        rescaled = jeffrey.rescale(nu, y, t, supported)
        w = jeffrey.weights(nu, p_hat)
        a, M = jeffrey.acceptance_probs(w)
        kg = int(rng.integers(2, 5))
        n = 400
        y_idx = rng.choice(k, size=n, p=p_hat)
        g_idx = rng.integers(0, kg, size=n)
        joint = np.zeros((k, kg), dtype=int)
        np.add.at(joint, (y_idx, g_idx), 1)
        counts = joint.sum(axis=1)
        p_emp = counts / n
        nu_emp = np.where(counts > 0, nu, 0)
        nu_emp /= nu_emp.sum()
        w_emp = jeffrey.weights(nu_emp, p_emp)
        sample_w = w_emp[y_idx]
        cases.append({
            "nu": nu.tolist(), "p_hat": p_hat.tolist(), "supported": supported.tolist(),
            "y": y, "t": t, "rescaled": rescaled.tolist(),
            "w": w.tolist(), "a": a.tolist(), "M": float(M),
            "joint": joint.tolist(), "n": n, "p_emp": p_emp.tolist(), "nu_emp": nu_emp.tolist(),
            "after": jeffrey.reweighted_hist(g_idx, sample_w, kg).tolist(),
            "n_eff": float(jeffrey.n_eff(sample_w)),
        })

# IPF on joint tables with structural zeros: marginals taken from a random table on supp(q), so
# feasible, and the same marginals for a q that can't meet them, so infeasible.
ipf_cases = []
for shape in [(2, 2), (3, 4), (2, 3, 2), (4, 3)]:
    size = int(np.prod(shape))
    for _ in range(4):
        q = rng.random(size) * (rng.random(size) > 0.3)
        q[rng.integers(size)] += 0.1
        q /= q.sum()
        target = rng.random(size) * (q > 0)
        target /= target.sum()
        marginals = jeffrey.marginals_of(target, shape)
        p, r = jeffrey.ipf(q, shape, marginals, max_iter=1000)
        nu = jeffrey.joint_nu(q, shape, marginals)
        ipf_cases.append({
            "q": q.tolist(), "shape": list(shape), "marginals": [m.tolist() for m in marginals],
            "p": p.tolist(), "residual": r, "joint_nu": None if nu is None else nu.tolist(),
        })
# P forces the views to agree: diagonal support with different marginals.
q = np.diag([0.2, 0.3, 0.5]).ravel()
marginals = [np.array([0.2, 0.3, 0.5]), np.array([0.5, 0.3, 0.2])]
p, r = jeffrey.ipf(q, (3, 3), marginals, max_iter=1000)
assert jeffrey.joint_nu(q, (3, 3), marginals) is None
ipf_cases.append({
    "q": q.tolist(), "shape": [3, 3], "marginals": [m.tolist() for m in marginals],
    "p": p.tolist(), "residual": r, "joint_nu": None,
})

# Feasible only on the boundary: (0, 1) must be 0, which IPF approaches like 1/t.
q = np.array([1.0, 1.0, 0.0, 1.0]) / 3
marginals = [np.array([0.5, 0.5]), np.array([0.5, 0.5])]
p, r = jeffrey.ipf(q, (2, 2), marginals, max_iter=1000)
ipf_cases.append({
    "q": q.tolist(), "shape": [2, 2], "marginals": [m.tolist() for m in marginals],
    "p": p.tolist(), "residual": r, "joint_nu": jeffrey.joint_nu(q, (2, 2), marginals).tolist(),
})

out = Path(__file__).parent.parent / "src" / "lib" / "jeffrey.fixture.json"
out.write_text(json.dumps({"cases": cases, "ipf": ipf_cases}))
print(f"wrote {len(cases)} + {len(ipf_cases)} cases to {out}")
