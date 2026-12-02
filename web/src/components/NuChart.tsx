import { useEffect, useId, useRef, useState } from "react";
import { api } from "../api";
import { normalize, rescale, setOne, uniform, type Readout } from "../lib/jeffrey";
import { int, niceMax, pct, sig } from "../lib/format";
import { currentReadout, rawNu, type ShownReadout } from "../lib/readout";
import { texText } from "../lib/tex";
import { attempt, setStore, useStore } from "../store";
import type { Estimates, Marginal } from "../types";
import { Hatch, PAD, rotateLabels, SvgMath, useChartWidth, Whisker, XLabel, YAxis } from "./chart";
import { JointCard, ReadoutLine } from "./JointCard";
import { M } from "./Math";
import { tip } from "./Tip";

const PH = 190;

interface Drag {
  k: number;
  base: number[];
  ymax: number;
  sx: number;
  sy: number;
  active: boolean;
  id: number;
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _, ...rest } = record;
  return rest;
}

/** Send a view's ν to the server, keeping it on screen until the server's state catches up. */
async function commit(view: string, nu: number[]) {
  const total = nu.reduce((a, b) => a + b, 0);
  const normalized = nu.map((x) => x / total);
  setStore((s) => ({
    localNu: without(s.localNu, view),
    est: s.est
      ? {
          ...s.est,
          pending: true,
          marginals: s.est.marginals.map((m) => (m.view === view ? { ...m, nu: normalized, nu_edited: true } : m)),
        }
      : s.est,
  }));
  await attempt(() => api.setNu(view, normalized));
}

/** Start editing a view's bars independently, from its current ν. */
function lock(view: string, nu: number[]) {
  setStore((s) => ({ nuLocked: [...s.nuLocked, view], localNu: { ...s.localNu, [view]: nu.slice() } }));
}

/** Stop editing a view's bars independently, rescaling its ν to sum to 1 and sending it. */
function unlock(view: string) {
  const local = useStore.getState().localNu[view];
  setStore((s) => ({ nuLocked: s.nuLocked.filter((v) => v !== view) }));
  if (local && normalize(local)) commit(view, local);
  else setStore((s) => ({ localNu: without(s.localNu, view) }));
}

/** Leave lock mode for a view without keeping its edits. */
function discardLocked(view: string) {
  setStore((s) => ({ nuLocked: s.nuLocked.filter((v) => v !== view), localNu: without(s.localNu, view) }));
}

/** A ν card per edited view, after a card for their joint view when there are several. */
export function NuCards() {
  const est = useStore((s) => s.est);
  const localNu = useStore((s) => s.localNu);
  const job = useStore((s) => s.job);
  if (!est) {
    return (
      <section className="card">
        <h2>
          Desired distribution <M tex="\nu" />
        </h2>
        <p className="muted">
          {job?.running ? (
            "Sampling…"
          ) : (
            <>
              Define a view and sample the program to see <M tex="f_\#\hat\mu" /> and edit <M tex="\nu" />.
            </>
          )}
        </p>
      </section>
    );
  }
  const ro = currentReadout(est, localNu);
  const single = est.marginals.length === 1;
  return (
    <>
      {!single && <JointCard est={est} ro={ro} />}
      {est.marginals.map((m) => (
        <NuCard key={m.view} est={est} m={m} ro={ro} single={single} />
      ))}
    </>
  );
}

function NuCard({ est, m, ro, single }: { est: Estimates; m: Marginal; ro: ShownReadout; single: boolean }) {
  const localNu = useStore((s) => s.localNu);
  const locked = useStore((s) => s.nuLocked.includes(m.view));
  // While locked, the bars show raw values that may not sum to 1; everything derived from ν uses them normalized.
  const raw = rawNu(m, localNu);
  const sum = raw.reduce((a, b) => a + b, 0);
  // With one view, its values are the joint view's, so ŵ and â belong under its bars.
  const barRo: Readout | null = single && ro.kind === "ok" ? ro : null;
  const unsampled = m.labels.filter((_, i) => raw[i] > 0 && !m.supported[i]);
  return (
    <section className={`card${locked ? " nu-locked" : ""}`}>
      <div className="card-head">
        <h2>
          <M tex="\nu" /> for <code>{m.view}</code>
        </h2>
        <div className="buttons">
          <button
            onClick={() => {
              discardLocked(m.view);
              attempt(() => api.resetNu(m.view));
            }}
            {...tip(
              <>
                Make <M tex="\nu" /> follow <M tex="f_\#\hat\mu" /> again
                {single ? (
                  <>
                    {" "}
                    (no change to <M tex="P" />)
                  </>
                ) : (
                  ", holding this view's distribution where it is in P"
                )}
                {locked && ", discarding locked edits"}
              </>,
            )}
          >
            Reset <M tex="\nu = f_\#\hat\mu" />
          </button>
          <button
            onClick={() =>
              locked
                ? setStore((s) => ({ localNu: { ...s.localNu, [m.view]: uniform(m.supported) } }))
                : commit(m.view, uniform(m.supported))
            }
          >
            Uniform
          </button>
          {locked ? (
            <>
              <button onClick={() => discardLocked(m.view)} {...tip("Unlock and throw away the edits made while locked")}>
                Discard
              </button>
              <button
                className="primary"
                disabled={!(sum > 0)}
                onClick={() => unlock(m.view)}
                {...tip(
                  sum > 0 ? (
                    <>
                      Unlock, rescaling <M tex="\nu" /> to sum to 100%
                    </>
                  ) : (
                    "Give at least one bar some probability first"
                  ),
                )}
              >
                Unlock
              </button>
            </>
          ) : (
            <button
              onClick={() => lock(m.view, raw)}
              {...tip("Edit each bar on its own, without rescaling the others; unlocking rescales them to sum to 100%")}
            >
              Lock bars
            </button>
          )}
        </div>
      </div>
      {locked && <LockedStatus sum={sum} />}
      {single ? (
        <ReadoutLine est={est} ro={ro} />
      ) : (
        unsampled.length > 0 && (
          <div className="status bad">
            <M tex="\nu" /> puts mass on values with no samples: {unsampled.join(", ")}. Drag a bar, or use Reset or
            Uniform.
          </div>
        )
      )}
      <div className="legend">
        <span className="swatch ghost" />
        <span>
          <M tex="f_\#\hat\mu" /> with 95% CI
        </span>
        <span className="swatch nu" />
        <span>
          <M tex="\nu" /> (drag)
        </span>
      </div>
      <NuChart est={est} m={m} nu={raw} ro={barRo} locked={locked} single={single} />
      {locked && <ProbInputs m={m} nu={raw} />}
      <p className="muted small">
        {locked ? (
          <>
            Locked: drag a bar or type a probability to set it without changing the others. Unlock to rescale{" "}
            <M tex="\nu" /> to sum to 100% and apply it. Click a bar to see its scenes.
          </>
        ) : (
          <>
            Drag a bar to set <M tex="\nu" />; the others rescale proportionally. Double-click to type a value. Click a bar to
            see its scenes. Lock the bars to edit each one on its own.
          </>
        )}
      </p>
    </section>
  );
}

function LockedStatus({ sum }: { sum: number }) {
  if (!(sum > 0)) {
    return (
      <div className="status bad">
        Locked. All bars are at 0%; give at least one some probability before unlocking.
      </div>
    );
  }
  const off = Math.abs(sum - 1) > 5e-4;
  return (
    <div className="banner">
      Locked. The bars sum to <b>{pct(sum)}</b>
      {off ? <>; unlocking rescales them proportionally to 100%.</> : "."} The readout and previews use the rescaled{" "}
      <M tex="\nu" />.
    </div>
  );
}

/** One number box per value, for typing probabilities while ν is locked. */
function ProbInputs({ m, nu }: { m: Marginal; nu: number[] }) {
  return (
    <div className="prob-inputs">
      {m.labels.map((label, k) => (
        <label key={k} className={m.supported[k] ? "" : "muted"}>
          <span className="prob-label" title={label}>
            {label}
          </span>
          <ProbInput
            value={nu[k]}
            disabled={!m.supported[k]}
            onChange={(p) => {
              const cur = useStore.getState().localNu[m.view] ?? nu;
              setStore((s) => ({ localNu: { ...s.localNu, [m.view]: setOne(cur, k, p, m.supported) } }));
            }}
          />
          %
        </label>
      ))}
    </div>
  );
}

/** A percentage box that keeps what is typed while focused and shows the stored value otherwise. */
function ProbInput({ value, disabled, onChange }: { value: number; disabled: boolean; onChange: (p: number) => void }) {
  const shown = (100 * value).toFixed(1);
  const [text, setText] = useState(shown);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(shown);
  }, [shown]);
  return (
    <input
      type="number"
      className="num"
      min={0}
      max={100}
      step={0.1}
      value={text}
      disabled={disabled}
      onFocus={(e) => {
        focused.current = true;
        e.target.select();
      }}
      onBlur={() => {
        focused.current = false;
        setText(shown);
      }}
      onChange={(e) => {
        setText(e.target.value);
        const v = parseFloat(e.target.value);
        if (Number.isFinite(v)) onChange(v / 100);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}

/**
 * A view's ν bars. While locked, nu need not sum to 1. When this is the one edited view (single),
 * ro is the readout of nu rescaled to sum to 1, and ŵ and â are shown under the bars.
 */
function NuChart({
  est,
  m,
  nu,
  ro,
  locked,
  single,
}: {
  est: Estimates;
  m: Marginal;
  nu: number[];
  ro: Readout | null;
  locked: boolean;
  single: boolean;
}) {
  const selection = useStore((s) => s.selection);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const lastClick = useRef<{ k: number; t: number } | null>(null);
  const [editor, setEditor] = useState<{ k: number; text: string } | null>(null);
  const hatchId = useId().replace(/:/g, "") + "hatch";
  const [chartRef, W] = useChartWidth();

  const K = m.labels.length;
  const rows = !rotateLabels(K, W);
  const H = PAD.t + PH + (rows ? (single ? 54 : 24) : 72);
  const bw = (W - PAD.l - PAD.r) / K;
  const ymax = drag.current?.active ? drag.current.ymax : niceMax(Math.max(...m.ci_hi, ...nu) * 1.1);
  const base = PAD.t + PH;
  const yOf = (p: number) => PAD.t + PH * (1 - Math.min(p, ymax) / ymax);

  const toLocal = (e: React.PointerEvent) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    return pt.matrixTransform(svg.getScreenCTM()!.inverse());
  };

  const columnAt = (e: React.PointerEvent) => {
    const p = toLocal(e);
    if (p.y < PAD.t - 8 || p.y > base + 4) return -1;
    const k = Math.floor((p.x - PAD.l) / bw);
    return k >= 0 && k < K ? k : -1;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const k = columnAt(e);
    if (k < 0) return;
    drag.current = { k, base: nu.slice(), ymax, sx: e.clientX, sy: e.clientY, active: false, id: e.pointerId };
    svgRef.current!.setPointerCapture(e.pointerId);
    e.preventDefault();
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id || !m.supported[d.k]) return;
    if (!d.active && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 3) return;
    d.active = true;
    const t = ((base - toLocal(e).y) / PH) * d.ymax;
    const next = (locked ? setOne : rescale)(d.base, d.k, t, m.supported);
    setStore((s) => ({ localNu: { ...s.localNu, [m.view]: next } }));
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    drag.current = null;
    const local = useStore.getState().localNu[m.view];
    if (d.active && local) {
      lastClick.current = null;
      // While locked, edits stay local until unlocking.
      if (!locked) commit(m.view, local);
      return;
    }
    if (e.type !== "pointerup") return;
    // A click selects the value for the scene gallery; a second click opens the editor.
    const now = performance.now();
    if (lastClick.current && lastClick.current.k === d.k && now - lastClick.current.t < 400) {
      lastClick.current = null;
      if (m.supported[d.k]) setEditor({ k: d.k, text: (100 * nu[d.k]).toFixed(1) });
    } else {
      lastClick.current = { k: d.k, t: now };
      const sel = useStore.getState().selection;
      const same = sel && sel.view === m.view && sel.value === d.k;
      setStore({ selection: same ? null : { view: m.view, value: d.k } });
    }
  };

  const submitEditor = () => {
    if (!editor) return;
    const v = parseFloat(editor.text);
    setEditor(null);
    if (!Number.isFinite(v)) return;
    if (locked) setStore((s) => ({ localNu: { ...s.localNu, [m.view]: setOne(nu, editor.k, v / 100, m.supported) } }));
    else commit(m.view, rescale(nu, editor.k, v / 100, m.supported));
  };

  return (
    <div className="chart" ref={chartRef}>
      <svg
        ref={svgRef}
        className="chart-svg draggable"
        viewBox={`0 0 ${W} ${H}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <Hatch id={hatchId} />
        <YAxis ymax={ymax} top={PAD.t} height={PH} width={W} />
        {m.labels.map((label, k) => {
          const cx = PAD.l + bw * (k + 0.5);
          const selected = selection?.view === m.view && selection.value === k;
          const active = drag.current?.active && drag.current.k === k;
          const tipContent = (
            <>
              <div>
                {label}: {m.counts[k]} of {est.n} ({pct(m.p_hat[k])}), 95% CI [{pct(m.ci_lo[k])},{" "}
                {pct(m.ci_hi[k])}]
              </div>
              <div>
                <M tex="\nu =" /> {pct(nu[k])}
                {locked && m.supported[k] && normalize(nu) && Math.abs(normalize(nu)![k] - nu[k]) > 5e-4 && (
                  <> ({pct(normalize(nu)![k])} after rescaling)</>
                )}
              </div>
              {ro && (
                <div>
                  <M tex="\hat w =" /> {sig(ro.w[k])}, <M tex="\hat a =" /> {sig(ro.a[k])}
                </div>
              )}
              {!m.supported[k] && (
                <div>
                  No samples, so <M tex="\nu" /> is locked at 0 and <M tex="\hat w = 1" />: <M tex="P'" /> leaves these
                  scenes alone.
                </div>
              )}
            </>
          );
          const gw = bw * 0.8;
          const nw = bw * 0.46;
          return (
            <g
              key={k}
              className={`col${m.supported[k] ? "" : " unsupported"}${active ? " active" : ""}${selected ? " selected" : ""}`}
              {...tip(tipContent)}
            >
              <rect x={PAD.l + bw * k} y={PAD.t} width={bw} height={PH} className="hit" />
              {m.supported[k] ? (
                <>
                  <rect x={cx - gw / 2} y={yOf(m.p_hat[k])} width={gw} height={base - yOf(m.p_hat[k])} className="ghost" />
                  <rect x={cx - nw / 2} y={yOf(nu[k])} width={nw} height={base - yOf(nu[k])} className="nu" />
                  <Whisker cx={cx} lo={yOf(m.ci_lo[k])} hi={yOf(m.ci_hi[k])} cap={Math.min(6, bw * 0.15)} />
                </>
              ) : (
                <>
                  <rect x={cx - bw * 0.4} y={PAD.t} width={bw * 0.8} height={PH} fill={`url(#${hatchId})`} />
                  <text x={cx} y={base - 6} textAnchor="middle" className="muted">
                    0 of {int(est.n)}
                  </text>
                </>
              )}
              <XLabel cx={cx} y={base + 15} text={label} rotate={!rows} />
              {rows && ro && (
                <>
                  <SvgMath cx={cx} y={base + 31} width={bw}>
                    <M tex="\hat w" /> {sig(ro.w[k])}
                  </SvgMath>
                  <SvgMath cx={cx} y={base + 46} width={bw}>
                    <M tex="\hat a" /> {sig(ro.a[k])}
                  </SvgMath>
                </>
              )}
            </g>
          );
        })}
      </svg>
      {editor && (
        <div className="bar-editor" style={{ left: `${((PAD.l + bw * (editor.k + 0.5)) / W) * 100}%` }}>
          <M tex={`\\nu(${texText(m.labels[editor.k])}) =`} />{" "}
          <input
            autoFocus
            type="number"
            min={0}
            max={100}
            step={0.1}
            value={editor.text}
            onChange={(e) => setEditor({ ...editor, text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitEditor();
              if (e.key === "Escape") setEditor(null);
            }}
            onBlur={() => setEditor(null)}
          />{" "}
          %
        </div>
      )}
    </div>
  );
}
