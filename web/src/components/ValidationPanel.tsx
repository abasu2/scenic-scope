import { useState } from "react";
import { api } from "../api";
import { int, iterations, niceMax, pct } from "../lib/format";
import { attempt, useStore } from "../store";
import type { ValidationView } from "../types";
import { PAD, plotHeight, rotateLabels, useChartWidth, Whisker, XLabel, YAxis } from "./chart";
import { Hint } from "./Hint";
import { M } from "./Math";
import { NumberField } from "./NumberField";
import { tip } from "./Tip";

/** The plot height of a chart up to 640 wide; a wider chart is taller in proportion (see plotHeight). */
const BASE_PH = 130;

/** Sample P′ itself and compare each edited view's f#μ̂_{P′} with its ν, and the cost with the prediction. */
export function ValidationPanel() {
  const est = useStore((s) => s.est);
  const validation = useStore((s) => s.validation);
  const job = useStore((s) => s.job);
  const [n, setN] = useState(2000);
  if (!est) return null;

  const running = job?.running ?? false;
  const checking = running && job?.kind === "validate";
  const blocked = est.blocked.length > 0 || est.infeasible;
  // Until ν is edited, P′ is P: there is nothing to check.
  const unedited = !est.nu_edited;
  const stale =
    validation !== null &&
    (validation.views.map((v) => v.view).join("\u0000") !== est.views.join("\u0000") ||
      validation.views.some((v, j) => {
        const nu = est.marginals[j].nu;
        return v.nu.length !== nu.length || v.nu.some((x, i) => Math.abs(x - nu[i]) > 1e-9);
      }));
  const allIn = validation?.views.every((v) => v.nu_in_ci.every((x) => x !== false));
  const several = (validation?.views.length ?? 0) > 1;
  const unchecked = validation ? validation.n - validation.n_checked : 0;

  return (
    <section className="card">
      <div className="card-head">
        <h2>
          <Hint
            tip={
              <>
                Samples <M tex="P'" /> itself to confirm your view comes out with the distribution you set, and measures
                how long <M tex="P'" /> takes to sample.
              </>
            }
          >
            Check <M tex="P'" />
          </Hint>
        </h2>
        <div className="buttons">
          <label>
            n <NumberField className="num wide-num" integer min={10} value={n} onChange={setN} />
          </label>
          <button
            className="primary"
            aria-disabled={unedited || undefined}
            disabled={running || blocked}
            onClick={() => !unedited && n >= 10 && attempt(() => api.validate(n))}
            {...(unedited ? tip(<>Edit <M tex="\nu" /> first</>) : blocked ? tip("No patch for this ν") : {})}
          >
            {checking ? "Checking…" : "Check"}
          </button>
        </div>
      </div>
      {validation && (
        <>
          {stale && !checking && (
            <div className="banner" role="status">
              <M tex="\nu" /> or the views changed since this check.
            </div>
          )}
          <div className="readout">
            <span>
              <b>{int(validation.n)}</b>
              {validation.n < validation.target ? ` of ${int(validation.target)}` : ""} scenes
            </span>
            <Hint
              tip={
                <>
                  Iterations per scene measured while sampling <M tex="P'" />, and the estimate made from <M tex="P" />
                  's scenes. Each iteration is one candidate scene that Scenic draws and may reject.
                </>
              }
            >
              <M tex="P'" />: <b>{iterations(validation.mean_iters)}</b>/scene (predicted {iterations(validation.predicted_iters)})
            </Hint>
            <span className={allIn ? "good" : "bad"}>
              {allIn ? "✓ " : "✗ "}
              <M tex="\nu" /> {allIn ? "is inside every 95% CI" : "is outside some 95% CIs"}
            </span>
            {unchecked > 0 && (
              <Hint
                className="muted"
                tip={
                  <>
                    {several ? "Combinations" : "Values"} that never came up when sampling <M tex="P" /> can't be
                    reweighted, so <M tex="P'" /> makes them at about the same rate as <M tex="P" />. These scenes are
                    left out when <M tex="P'" /> is compared with <M tex="\nu" />.
                  </>
                }
              >
                {int(unchecked)} {unchecked === 1 ? "scene" : "scenes"} with unsampled{" "}
                {several ? "combinations" : "values"}, not checked
              </Hint>
            )}
          </div>
          <div className="legend">
            <span className="swatch nu-light" />
            <span>
              Desired <M tex="\nu" />
            </span>
            <span className="swatch point" />
            <span>
              In <M tex="P'" /> (95% CI)
            </span>
          </div>
          {validation.views.map((v) => (
            <div key={v.view}>
              {several && (
                <div className="field-label">
                  <code>{v.view}</code>
                </div>
              )}
              <ValidationChart v={v} />
            </div>
          ))}
        </>
      )}
    </section>
  );
}

function ValidationChart({ v }: { v: ValidationView }) {
  const [chartRef, W] = useChartWidth();
  const PH = plotHeight(BASE_PH, W);
  const K = v.labels.length;
  const rotate = rotateLabels(K, W);
  const H = PAD.t + PH + (rotate ? 52 : 24);
  const bw = (W - PAD.l - PAD.r) / K;
  const ymax = niceMax(Math.max(...v.ci_hi, ...v.nu) * 1.1);
  const base = PAD.t + PH;
  const yOf = (p: number) => PAD.t + PH * (1 - Math.min(p, ymax) / ymax);
  return (
    <svg
      ref={chartRef}
      className="chart-svg"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`${v.view} in P′ against ν: ${v.labels
        .map((l, k) =>
          v.checked[k]
            ? `${l}: ${pct(v.p_hat[k])} (95% CI ${pct(v.ci_lo[k])} to ${pct(v.ci_hi[k])}), wanted ${pct(v.nu[k])}${v.nu_in_ci[k] ? "" : ", outside the CI"}`
            : `${l}: not checked`,
        )
        .join("; ")}`}
    >
      <YAxis ymax={ymax} top={PAD.t} height={PH} width={W} />
      {v.labels.map((label, k) => {
        const cx = PAD.l + bw * (k + 0.5);
        const w = bw * 0.6;
        const ci = `[${pct(v.ci_lo[k])}, ${pct(v.ci_hi[k])}]`;
        return (
          <g
            key={k}
            className={`col${!v.checked[k] ? " unchecked" : v.nu_in_ci[k] ? "" : " outside"}`}
            {...tip(
              v.checked[k] ? (
                <>
                  {label}: <M tex="\nu =" /> {pct(v.nu[k])}, <M tex="P'" />: {pct(v.p_hat[k])} {ci}
                </>
              ) : (
                <>
                  {label}: not checked (no samples in <M tex="P" />). <M tex="P'" />: {pct(v.p_hat[k])} {ci}
                </>
              ),
            )}
          >
            <rect x={cx - w / 2} y={yOf(v.nu[k])} width={w} height={base - yOf(v.nu[k])} className="nu-light" />
            <Whisker cx={cx} lo={yOf(v.ci_lo[k])} hi={yOf(v.ci_hi[k])} cap={Math.min(6, bw * 0.15)} />
            <circle cx={cx} cy={yOf(v.p_hat[k])} r={3.5} className="point" />
            <XLabel cx={cx} y={base + 15} text={label} rotate={rotate} />
          </g>
        );
      })}
    </svg>
  );
}
