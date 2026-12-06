import { int, iterations, pct, sig } from "../lib/format";
import type { ShownReadout } from "../lib/readout";
import type { Estimates } from "../types";
import { Hint } from "./Hint";
import { ResetIcon } from "./Icons";
import { M } from "./Math";
import { resetNu } from "./NuChart";
import { tip } from "./Tip";

/** What an iteration is, and why P′ needs more of them per scene than P. */
export function costTip(ratio: number) {
  return (
    <>
      Scenic samples a scene by drawing candidates until one meets the program's requirements; each draw is an
      iteration. <M tex="P'" /> also rejects some of <M tex="P" />'s scenes to reach your <M tex="\nu" />, so it needs
      about {sig(ratio)}× as many iterations per scene as <M tex="P" />.
    </>
  );
}

/** What "keeps" means. */
export function keepsTip(ratio: number) {
  return (
    <>
      <M tex="P'" /> adds some rejections to <M tex="P" /> such that the kept scenes follow <M tex="\nu" />; on average
      it keeps {pct(1 / ratio)} of scenes.
    </>
  );
}

/** The most combinations the table lists; the rest are summarized. */
const MAX_ROWS = 400;

/** The readout of the patch for the ν's on screen: its cost, or why there is no patch. */
export function ReadoutLine({ est, ro }: { est: Estimates; ro: ShownReadout }) {
  // An all-zero locked ν is reported by the locked card itself.
  if (ro.kind === "zero") return null;
  if (ro.kind === "blocked") {
    return (
      <div className="status bad" role="status">
        No patch: <M tex="P" /> has no samples of {ro.blocked.join(", ")}. Drag {ro.blocked.length === 1 ? "it" : "them"}{" "}
        to 0.
      </div>
    );
  }
  if (ro.kind === "infeasible") {
    return (
      <div className="status bad" role="status">
        No patch: these <M tex="\nu" />s can't all hold on the combinations <M tex="P" /> sampled. Change one of them.
      </div>
    );
  }
  return (
    <div className="readout">
      <span>
        <b>{int(est.n)}</b> scenes
      </span>
      <Hint tip={keepsTip(ro.M)}>
        Patch keeps <b>{pct(1 / ro.M)}</b> of scenes
      </Hint>
      <Hint tip={costTip(ro.M)}>
        <M tex="P'" />: ≈ <b>{iterations(est.mean_iters_P * ro.M)}</b>/scene{" "}
        <span className="muted">
          (<M tex="P" />: {iterations(est.mean_iters_P)})
        </span>
      </Hint>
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
  return (
    <section className="card">
      <div className="card-head">
        <h2>
          Joint distribution of <code>({est.views.join(", ")})</code>
        </h2>
        <div className="buttons">
          <button
            className="icon"
            aria-label="Reset all to P's distribution"
            onClick={() => resetNu()}
            {...tip(<>Reset all to <M tex="P" />'s distribution</>)}
          >
            <ResetIcon />
          </button>
        </div>
      </div>
      <ReadoutLine est={est} ro={ro} />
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
                    {int(unsampled)} unsampled {unsampled === 1 ? "combination" : "combinations"}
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
