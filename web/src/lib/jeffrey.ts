// Jeffrey's update on a finite view, mirroring src/scenic_scope/jeffrey.py so the
// browser can give immediate feedback while ν is dragged. The server stays the
// source of truth: ν is sent there on release.

export interface Readout {
  w: number[];
  a: number[];
  M: number;
}

/** Set nu[y] = t and rescale the other supported values proportionally (Jeffrey's rule on {y, not y}). */
export function rescale(nu: number[], y: number, t: number, supported: boolean[]): number[] {
  const out = nu.map(() => 0);
  const others = supported.map((s, i) => s && i !== y);
  const nOthers = others.filter(Boolean).length;
  if (nOthers === 0) {
    out[y] = 1;
    return out;
  }
  t = Math.min(1, Math.max(0, t));
  out[y] = t;
  let rest = 0;
  others.forEach((o, i) => {
    if (o) rest += nu[i];
  });
  others.forEach((o, i) => {
    if (o) out[i] = rest > 0 ? (nu[i] * (1 - t)) / rest : (1 - t) / nOthers;
  });
  return out;
}

/** Set nu[y] = t (clamped to [0, 1]) and leave every other value alone, so nu may no longer sum to 1. */
export function setOne(nu: number[], y: number, t: number, supported: boolean[]): number[] {
  const out = nu.slice();
  if (supported[y]) out[y] = Math.min(1, Math.max(0, t));
  return out;
}

/** nu scaled to sum to 1, or null if it sums to 0. */
export function normalize(nu: number[]): number[] | null {
  const total = nu.reduce((a, b) => a + b, 0);
  return total > 0 ? nu.map((x) => x / total) : null;
}

/**
 * ŵ, â and M for nu, or null if nu puts mass on a value with no samples.
 * A value with no samples gets ŵ = 1, so the patch leaves its scenes alone.
 */
export function readout(nu: number[], pHat: number[], supported: boolean[]): Readout | null {
  for (let i = 0; i < nu.length; i++) if (nu[i] > 0 && !supported[i]) return null;
  const w = nu.map((v, i) => (supported[i] ? v / pHat[i] : 1));
  const M = Math.max(...w);
  return { w, a: w.map((x) => x / M), M };
}

/** g#μ̂′ from the joint (f, g) count table and the Jeffrey weights of f's values. */
export function previewAfter(joint: number[][], w: number[]): number[] {
  const kg = joint[0]?.length ?? 0;
  const out = new Array<number>(kg).fill(0);
  let total = 0;
  joint.forEach((row, y) => {
    row.forEach((c, z) => {
      out[z] += w[y] * c;
      total += w[y] * c;
    });
  });
  return total > 0 ? out.map((x) => x / total) : out;
}

/** Kish's effective sample size of the reweighted cache: n / Σ ν(y)² / f#μ̂(y) (notes.tex). */
export function nEff(nu: number[], pHat: number[], n: number): number {
  let s = 0;
  nu.forEach((v, i) => {
    if (pHat[i] > 0) s += (v * v) / pHat[i];
  });
  return s > 0 ? n / s : 0;
}

export function uniform(supported: boolean[]): number[] {
  const m = supported.filter(Boolean).length;
  return supported.map((s) => (s ? 1 / m : 0));
}

// --- several views: the joint ν with given marginals (jeffrey.py, joint_nu) ---

/** Each axis's marginal of a distribution p over the flattened (C-order) grid of `shape`. */
export function marginalsOf(p: number[], shape: number[]): number[][] {
  const out = shape.map((K) => new Array<number>(K).fill(0));
  const coords = gridCoords(shape);
  p.forEach((x, c) => coords[c].forEach((y, i) => (out[i][y] += x)));
  return out;
}

const coordCache = new Map<string, number[][]>();

/** Each grid cell's coordinates, in C order. */
function gridCoords(shape: number[]): number[][] {
  const key = shape.join(",");
  let coords = coordCache.get(key);
  if (!coords) {
    const size = shape.reduce((a, b) => a * b, 1);
    coords = [];
    for (let c = 0; c < size; c++) {
      const xs = new Array<number>(shape.length);
      let r = c;
      for (let i = shape.length - 1; i >= 0; i--) {
        xs[i] = r % shape[i];
        r = Math.floor(r / shape[i]);
      }
      coords.push(xs);
    }
    if (coordCache.size > 16) coordCache.clear();
    coordCache.set(key, coords);
  }
  return coords;
}

/**
 * Iterative proportional fitting of q to the marginals, as jeffrey.ipf: each sweep rescales the table
 * along every axis in turn. Cells where q is 0 stay 0. Returns p and the largest L1 distance between a
 * marginal of p and its target.
 */
export function ipf(
  q: number[],
  shape: number[],
  marginals: number[][],
  tol = 1e-10,
  maxIter = 5000,
): { p: number[]; residual: number } {
  const coords = gridCoords(shape);
  const total = q.reduce((a, b) => a + b, 0);
  let p = q.map((x) => x / total);
  const residual = () =>
    Math.max(
      ...marginalsOf(p, shape).map((m, i) => m.reduce((s, x, y) => s + Math.abs(x - marginals[i][y]), 0)),
    );
  let r = residual();
  for (let it = 0; it < maxIter && r > tol; it++) {
    shape.forEach((K, i) => {
      const m = new Array<number>(K).fill(0);
      p.forEach((x, c) => (m[coords[c][i]] += x));
      const ratio = m.map((x, y) => (x > 0 ? marginals[i][y] / x : 0));
      p = p.map((x, c) => x * ratio[coords[c][i]]);
    });
    r = residual();
  }
  return { p, residual: r };
}

/** IPF's residual above which the browser treats the ν's as unable to hold together. */
export const INFEASIBLE_RESIDUAL = 1e-3;

export type JointReadout =
  | ({ kind: "ok"; nu: number[] } & Readout)
  | { kind: "blocked"; blocked: string[] }
  | { kind: "infeasible" };

/**
 * ν, ŵ, â and M for the joint view of the edited views, given each view's ν. With one view this is
 * readout(). With several, ν comes from IPF on the joint f#μ̂; the server decides feasibility exactly
 * (by LP) once ν is sent, so here ν's that IPF can't fit within INFEASIBLE_RESIDUAL are reported
 * infeasible, and a feasible ν on the boundary is approximated.
 */
export function jointReadout(
  pHat: number[],
  shape: number[],
  views: { view: string; labels: string[]; supported: boolean[]; nu: number[] }[],
  maxIter = 1000,
): JointReadout {
  const blocked = views.flatMap((v) =>
    v.labels
      .filter((_, i) => v.nu[i] > 0 && !v.supported[i])
      .map((label) => (views.length === 1 ? label : `${v.view}: ${label}`)),
  );
  if (blocked.length) return { kind: "blocked", blocked };
  if (views.length === 1) return { kind: "ok", nu: views[0].nu, ...readout(views[0].nu, pHat, views[0].supported)! };
  const { p, residual } = ipf(
    pHat,
    shape,
    views.map((v) => v.nu),
    1e-10,
    maxIter,
  );
  if (residual > INFEASIBLE_RESIDUAL) return { kind: "infeasible" };
  const ro = readout(
    p,
    pHat,
    pHat.map((x) => x > 0),
  )!;
  return { kind: "ok", nu: p, ...ro };
}
