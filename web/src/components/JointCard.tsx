import { api } from "../api";
import { int, pct, sig } from "../lib/format";
import type { ShownReadout } from "../lib/readout";
import { attempt, setStore } from "../store";
import type { Estimates } from "../types";
import { M } from "./Math";
import { tip } from "./Tip";

/** The most combinations the table lists; the rest are summarized. */
const MAX_ROWS = 400;

/** The readout of the patch for the ν's on screen: its cost, or why there is no patch. */
export function ReadoutLine({ est, ro }: { est: Estimates; ro: ShownReadout }) {
  // An all-zero locked ν is reported by the locked card itself.
  if (ro.kind === "zero") return null;
  if (ro.kind === "blocked") {
    return (
      <div className="status bad">
        <M tex="\nu" /> puts mass on values with no samples: {ro.blocked.join(", ")}. Drag a bar, or use Reset or Uniform.
      </div>
    );
  }
  if (ro.kind === "infeasible") {
    return (
      <div className="status bad">
        No distribution on the combinations of {est.views.join(", ")} that <M tex="P" />
        's samples have gives each of these views its <M tex="\nu" />, so there is no patch. Change one of them, or Reset
        it.
      </div>
    );
  }
  return (
    <div className="readout">
      <span>
        <M tex="n =" /> <b>{int(est.n)}</b>
      </span>
      <span>
        <M tex="P" />: <b>{sig(est.mean_iters_P)}</b> iterations/scene
      </span>
      <span {...tip(<M tex="M = \max_y \hat w(y)" />)}>
        <M tex="M =" /> <b>{sig(ro.M)}</b>
      </span>
      <span
        {...tip(
          <>
            The fraction of <M tex="P" />'s scenes the patch keeps
          </>,
        )}
      >
        acceptance <M tex="1/M =" /> <b>{pct(1 / ro.M)}</b>
      </span>
      <span
        {...tip(
          <>
            <M tex="P" />'s iterations per scene <M tex="\times M" />
          </>,
        )}
      >
        <M tex="P' \approx" /> <b>{sig(est.mean_iters_P * ro.M)}</b> iterations/scene
      </span>
    </div>
  );
}

/** Several edited views: the readout of their joint update, and the joint ν over their combinations. */
export function JointCard({ est, ro }: { est: Estimates; ro: ShownReadout }) {
  const { shape, p_hat, counts } = est.joint;
  const labels = est.marginals.map((m) => m.labels);
  const sampled = p_hat.flatMap((p, c) => (p > 0 ? [c] : []));
  const unsampled = p_hat.length - sampled.length;
  const ok = ro.kind === "ok" ? ro : null;
  const coords = (c: number) => {
    const out = new Array<number>(shape.length);
    for (let i = shape.length - 1; i >= 0; i--) {
      out[i] = c % shape[i];
      c = Math.floor(c / shape[i]);
    }
    return out;
  };
  const f = `f = (${est.views.join(", ")})`;
  return (
    <section className="card">
      <div className="card-head">
        <h2>
          Joint <M tex="\nu" /> for <code>({est.views.join(", ")})</code>
        </h2>
        <div className="buttons">
          <button
            onClick={() => {
              setStore({ nuLocked: [], localNu: {} });
              attempt(() => api.resetNu());
            }}
            {...tip(
              <>
                Make every view's <M tex="\nu" /> follow <M tex="f_\#\hat\mu" /> again (no change to <M tex="P" />)
              </>,
            )}
          >
            Reset all
          </button>
        </div>
      </div>
      <ReadoutLine est={est} ro={ro} />
      <p className="muted small">
        The <M tex="\nu" /> you set for each view below is a marginal of the joint view <code>{f}</code>. Its{" "}
        <M tex="\nu" /> is the distribution with those marginals that is closest to <M tex="f_\#\hat\mu" /> (least KL
        divergence, by iterative proportional fitting), so <M tex="P'" /> keeps <M tex="P" />
        's distribution within each combination of values. A view you don't drag keeps its distribution in{" "}
        <M tex="P" />.
      </p>
      <details className="joint">
        <summary>
          Combinations ({int(sampled.length)} of {int(p_hat.length)} sampled)
        </summary>
        <div className="table-scroll">
          <table className="joint-table">
            <thead>
              <tr>
                {est.views.map((v) => (
                  <th key={v}>
                    <code>{v}</code>
                  </th>
                ))}
                <th className="num">
                  <M tex="f_\#\hat\mu" />
                </th>
                <th className="num">
                  <M tex="\nu" />
                </th>
                <th className="num">
                  <M tex="\hat w" />
                </th>
                <th className="num">
                  <M tex="\hat a" />
                </th>
              </tr>
            </thead>
            <tbody>
              {sampled.slice(0, MAX_ROWS).map((c) => (
                <tr key={c} {...tip(<>{int(counts[c])} of {int(est.n)} scenes</>)}>
                  {coords(c).map((y, i) => (
                    <td key={i}>{labels[i][y]}</td>
                  ))}
                  <td className="num">{pct(p_hat[c])}</td>
                  <td className="num">{ok ? pct(ok.nu[c]) : "–"}</td>
                  <td className="num">{ok ? sig(ok.w[c]) : "–"}</td>
                  <td className="num">{ok ? sig(ok.a[c]) : "–"}</td>
                </tr>
              ))}
              {sampled.length > MAX_ROWS && (
                <tr className="muted">
                  <td colSpan={est.views.length + 4}>… and {int(sampled.length - MAX_ROWS)} more sampled combinations</td>
                </tr>
              )}
              {unsampled > 0 && (
                <tr className="muted">
                  <td colSpan={est.views.length + 2}>
                    {int(unsampled)} {unsampled === 1 ? "combination has" : "combinations have"} no samples; P′ leaves
                    them alone
                  </td>
                  <td className="num">1</td>
                  <td className="num">{ok ? sig(1 / ok.M) : "–"}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
