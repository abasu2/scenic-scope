import { describe, expect, it } from "vitest";
import fixture from "./jeffrey.fixture.json";
import {
  INFEASIBLE_RESIDUAL,
  ipf,
  jointReadout,
  marginalsOf,
  nEff,
  normalize,
  previewAfter,
  readout,
  rescale,
  setOne,
} from "./jeffrey";

const { cases, ipf: ipfCases } = fixture;

// Cases come from the Python jeffrey module (scripts/jeffrey_fixture.py).
const close = (a: number[], b: number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 10));

describe("jeffrey.ts agrees with jeffrey.py", () => {
  it("rescale", () => {
    for (const c of cases) close(rescale(c.nu, c.y, c.t, c.supported), c.rescaled);
  });

  it("readout", () => {
    for (const c of cases) {
      const r = readout(c.nu, c.p_hat, c.supported)!;
      close(r.w, c.w);
      close(r.a, c.a);
      expect(r.M).toBeCloseTo(c.M, 10);
    }
  });

  it("preview and n_eff from the joint table", () => {
    for (const c of cases) {
      const supported = c.p_emp.map((p) => p > 0);
      const r = readout(c.nu_emp, c.p_emp, supported)!;
      close(previewAfter(c.joint, r.w), c.after);
      expect(nEff(c.nu_emp, c.p_emp, c.n)).toBeCloseTo(c.n_eff, 6);
    }
  });

  it("readout is null when ν has mass without samples", () => {
    expect(readout([0.5, 0.5], [1, 0], [true, false])).toBeNull();
  });
});

describe("IPF agrees with jeffrey.py", () => {
  it("ipf gives the same table and residual", () => {
    for (const c of ipfCases) {
      const { p, residual } = ipf(c.q, c.shape, c.marginals, 1e-10, 1000);
      p.forEach((x, i) => expect(x).toBeCloseTo(c.p[i], 8));
      expect(residual).toBeCloseTo(c.residual, 8);
    }
  });

  it("jointReadout fits feasible marginals and flags infeasible ones", () => {
    for (const c of ipfCases) {
      const views = c.marginals.map((nu, i) => ({
        view: `v${i}`,
        labels: nu.map((_, y) => String(y)),
        supported: marginalsOf(c.q, c.shape)[i].map((x) => x > 0),
        nu,
      }));
      const r = jointReadout(c.q, c.shape, views);
      if (c.joint_nu === null) {
        expect(r.kind).toBe("infeasible");
      } else {
        expect(r.kind).toBe("ok");
        if (r.kind !== "ok") continue;
        // An interior solution matches exactly; one on the boundary comes within the residual.
        const tol = c.residual > 1e-6 ? INFEASIBLE_RESIDUAL : 1e-8;
        r.nu.forEach((x, i) => expect(Math.abs(x - c.joint_nu![i])).toBeLessThan(tol));
        r.nu.forEach((x, i) => expect(x === 0 || c.q[i] > 0).toBe(true));
      }
    }
  });

  it("jointReadout with one view is readout", () => {
    const views = [{ view: "f", labels: ["a", "b"], supported: [true, true], nu: [0.5, 0.5] }];
    const r = jointReadout([0.35, 0.65], [2], views);
    expect(r.kind).toBe("ok");
    if (r.kind === "ok") close(r.w, [10 / 7, 10 / 13]);
  });

  it("jointReadout reports mass without samples per view", () => {
    const views = [
      { view: "f", labels: ["a", "b"], supported: [true, false], nu: [0.5, 0.5] },
      { view: "g", labels: ["x"], supported: [true], nu: [1] },
    ];
    expect(jointReadout([1, 0], [2, 1], views)).toEqual({ kind: "blocked", blocked: ["f: b"] });
  });
});

describe("locked editing", () => {
  it("setOne changes one value and clamps it", () => {
    const supported = [true, true, false];
    expect(setOne([0.5, 0.5, 0], 0, 0.2, supported)).toEqual([0.2, 0.5, 0]);
    expect(setOne([0.5, 0.5, 0], 1, 1.7, supported)).toEqual([0.5, 1, 0]);
    expect(setOne([0.5, 0.5, 0], 0, -1, supported)).toEqual([0, 0.5, 0]);
    expect(setOne([0.5, 0.5, 0], 2, 0.3, supported)).toEqual([0.5, 0.5, 0]);
  });

  it("normalize rescales proportionally, and refuses an all-zero ν", () => {
    close(normalize([0.2, 0.6, 0])!, [0.25, 0.75, 0]);
    expect(normalize([0, 0])).toBeNull();
  });
});
