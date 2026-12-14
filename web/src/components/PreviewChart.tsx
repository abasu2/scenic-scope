import { api } from "../api";
import { nEff, previewAfter } from "../lib/jeffrey";
import { int, niceMax, pct } from "../lib/format";
import { currentReadout } from "../lib/readout";
import { attempt, setStore, useStore } from "../store";
import type { Estimates } from "../types";
import { PAD, plotHeight, rotateLabels, useChartWidth, useEasedNumber, useHeldYMax, XLabel, YAxis } from "./chart";
import { Hint } from "./Hint";
import { M } from "./Math";
import { tip } from "./Tip";

/** The plot height of a chart up to 640 wide; a wider chart is taller in proportion (see plotHeight). */
const BASE_PH = 120;

/** How a second view g changes under μ̂′, recomputed live from the (f, g) count table while ν is dragged. */
export function PreviewCard() {
  const est = useStore((s) => s.est);
  if (!est || est.previews.length === 0) return null;
  return <Preview est={est} />;
}

function Preview({ est }: { est: Estimates }) {
  const localNu = useStore((s) => s.localNu);
  const editingNu = useStore((s) => s.nuEngaged !== null);
  const [chartRef, W] = useChartWidth();
  const PH = plotHeight(BASE_PH, W);
  const preview = est.previews.find((p) => p.name === est.preview_name) ?? est.previews[0];
  // Reweighting by the joint view's ŵ, for the ν's on screen (locked edits rescaled to sum to 1).
  const shown = currentReadout(est, localNu);
  const ro = shown.kind === "ok" ? shown : null;
  const n = preview.counts.reduce((a, b) => a + b, 0);
  const before = preview.counts.map((c) => c / n);
  const after = ro ? previewAfter(preview.joint, ro.w) : null;
  const neff = ro ? nEff(ro.nu, est.joint.p_hat, est.n) : null;

  const K = preview.labels.length;
  const rotate = rotateLabels(K, W);
  const H = PAD.t + PH + (rotate ? 52 : 24);
  const bw = (W - PAD.l - PAD.r) / K;
  // While a ν chart is being edited the axis doesn't shrink, so it doesn't rescale as the bars follow the drag.
  const ymax = useHeldYMax(niceMax(Math.max(...before, ...(after ?? [0])) * 1.1), editingNu);
  const shownYmax = useEasedNumber(ymax);
  const base = PAD.t + PH;
  const yOf = (v: number) => PAD.t + PH * (1 - Math.min(v, shownYmax) / shownYmax);

  const choose = (name: string) => {
    setStore({ est: { ...est, preview_name: name } });
    attempt(() => api.setPreview(name));
  };

  return (
    <section className="card">
      <div className="card-head">
        <h2>
          How{" "}
          <select aria-label="View to preview" value={preview.name} onChange={(e) => choose(e.target.value)}>
            {est.previews.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>{" "}
          changes in <M tex="P'" />
        </h2>
        <Hint
          className="muted"
          tip={
            neff !== null ? (
              <>
                Effective sample size. The prediction reweights the {int(est.n)} scenes sampled from <M tex="P" />,
                which tells you about as much as {int(neff)} scenes sampled from <M tex="P'" /> would. The lower it is,
                the noisier the prediction; sample more scenes to raise it.
              </>
            ) : (
              <>
                There is no patch for the <M tex="\nu" /> on screen, so there is no prediction.
              </>
            )
          }
        >
          {neff !== null ? (
            <>
              <M tex="n_{\text{eff}} =" /> {int(neff)} of {int(est.n)}
            </>
          ) : (
            <>
              <M tex="\nu" /> {shown.kind === "infeasible" ? "is infeasible" : "is blocked"}
            </>
          )}
        </Hint>
      </div>
      <div className="legend">
        <span className="swatch ghost-solid" />
        <span>
          In <M tex="P" />
        </span>
        <span className="swatch nu" />
        <span>
          Predicted in <M tex="P'" />
        </span>
      </div>
      <svg
        ref={chartRef}
        className="chart-svg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${preview.name} in P and predicted in P′: ${preview.labels
          .map((l, k) => `${l}: ${pct(before[k])}${after ? ` → ${pct(after[k])}` : ""}`)
          .join("; ")}`}
      >
        <YAxis ymax={ymax} top={PAD.t} height={PH} width={W} />
        {preview.labels.map((label, k) => {
          const cx = PAD.l + bw * (k + 0.5);
          const w = bw * 0.38;
          return (
            <g
              key={k}
              className="col"
              {...tip(
                <>
                  {label}: {pct(before[k])}
                  {after && <> → {pct(after[k])}</>}
                </>,
              )}
            >
              <rect x={PAD.l + bw * k} y={PAD.t} width={bw} height={PH} className="hit" />
              <rect x={cx - w} y={yOf(before[k])} width={w} height={base - yOf(before[k])} className="ghost-solid" />
              {after && <rect x={cx} y={yOf(after[k])} width={w} height={base - yOf(after[k])} className="nu" />}
              <XLabel cx={cx} y={base + 15} text={label} rotate={rotate} />
            </g>
          );
        })}
      </svg>
    </section>
  );
}
