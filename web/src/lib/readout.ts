// What the ν cards, the joint card, the preview and P′ show: each edited view's ν as on screen
// (a pending local edit or the server's), and the joint readout for those ν's.

import type { Estimates, Marginal } from "../types";
import { jointReadout, normalize, type JointReadout } from "./jeffrey";

export type ShownReadout = JointReadout | { kind: "zero"; view: string };

/** A view's ν as drawn: its local edit (which need not sum to 1 while locked), or the server's. */
export function rawNu(m: Marginal, localNu: Record<string, number[]>): number[] {
  return localNu[m.view] ?? m.nu;
}

/** Each edited view's ν, normalized; a view whose locked ν is all 0 maps to null. */
export function shownNus(est: Estimates, localNu: Record<string, number[]>): Record<string, number[] | null> {
  return Object.fromEntries(est.marginals.map((m) => [m.view, m.view in localNu ? normalize(localNu[m.view]) : m.nu]));
}

let memo: { est: Estimates; localNu: Record<string, number[]>; out: ShownReadout } | null = null;

/**
 * The joint ν, ŵ, â and M for the ν's on screen. They are the server's while nothing is pending
 * here; while a bar is dragged, a view is locked, or a sent ν hasn't come back, they are computed
 * here with IPF, and the server's exact answer replaces them once it arrives.
 */
export function currentReadout(est: Estimates, localNu: Record<string, number[]>): ShownReadout {
  if (memo && memo.est === est && memo.localNu === localNu) return memo.out;
  let out: ShownReadout;
  if (Object.keys(localNu).length === 0 && !est.pending) {
    if (est.blocked.length) out = { kind: "blocked", blocked: est.blocked };
    else if (est.infeasible || !est.joint.nu || !est.joint.w || !est.joint.a || est.M === null) out = { kind: "infeasible" };
    else out = { kind: "ok", nu: est.joint.nu, w: est.joint.w, a: est.joint.a, M: est.M };
  } else {
    const nus = shownNus(est, localNu);
    const zero = est.marginals.find((m) => nus[m.view] === null);
    out = zero
      ? { kind: "zero", view: zero.view }
      : jointReadout(
          est.joint.p_hat,
          est.joint.shape,
          est.marginals.map((m) => ({ ...m, nu: nus[m.view]! })),
        );
  }
  memo = { est, localNu, out };
  return out;
}
