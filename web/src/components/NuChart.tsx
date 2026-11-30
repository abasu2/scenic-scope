import { useEffect, useId, useRef, useState } from "react";
import { api } from "../api";
import { normalize, readout, rescale, setOne, uniform, type Readout } from "../lib/jeffrey";
import { int, niceMax, pct, sig } from "../lib/format";
import { texText } from "../lib/tex";
import { attempt, setStore, useStore } from "../store";
import type { Estimates } from "../types";
import { Hatch, PAD, SvgMath, W, Whisker, XLabel, YAxis } from "./chart";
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

/** Send ν to the server, keeping it on screen until the server's state catches up. */
async function commit(nu: number[]) {
  const total = nu.reduce((a, b) => a + b, 0);
  const normalized = nu.map((x) => x / total);
  setStore((s) => ({
    localNu: null,
    est: s.est ? { ...s.est, nu: normalized, nu_edited: true } : s.est,
  }));
  await attempt(() => api.setNu(normalized));
}

/** Start editing bars independently, from the current ν. */
function lock(nu: number[]) {
  setStore({ nuLocked: true, localNu: nu.slice() });
}

/** Stop editing bars independently, rescaling ν to sum to 1 and sending it. */
function unlock() {
  const { localNu } = useStore.getState();
  setStore({ nuLocked: false });
  if (localNu && normalize(localNu)) commit(localNu);
  else setStore({ localNu: null });
}

/** Leave lock mode without keeping its edits. */
function discardLocked() {
  setStore({ nuLocked: false, localNu: null });
}

export function NuCard() {
  const est = useStore((s) => s.est);
  const localNu = useStore((s) => s.localNu);
  const locked = useStore((s) => s.nuLocked);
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
  // While locked, the bars show raw values that may not sum to 1; everything derived from ν uses them normalized.
  const raw = localNu ?? est.nu;
  const nu = locked ? normalize(raw) : raw;
  const ro = nu && readout(nu, est.p_hat, est.supported);
  const sum = raw.reduce((a, b) => a + b, 0);
  return (
    <section className={`card${locked ? " nu-locked" : ""}`}>
      <div className="card-head">
        <h2>
          <M tex="\nu" /> for <code>{est.view}</code>
        </h2>
        <div className="buttons">
          <button
            onClick={() => {
              discardLocked();
              attempt(api.resetNu);
            }}
            {...tip(
              <>
                Make <M tex="\nu" /> follow <M tex="f_\#\hat\mu" /> again (no change to <M tex="P" />)
                {locked && ", discarding locked edits"}
              </>,
            )}
          >
            Reset <M tex="\nu = f_\#\hat\mu" />
          </button>
          <button
            onClick={() =>
              locked ? setStore({ localNu: uniform(est.supported) }) : commit(uniform(est.supported))
            }
          >
            Uniform
          </button>
          {locked ? (
            <>
              <button onClick={discardLocked} {...tip("Unlock and throw away the edits made while locked")}>
                Discard
              </button>
              <button
                className="primary"
                disabled={!(sum > 0)}
                onClick={unlock}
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
              onClick={() => lock(raw)}
              {...tip("Edit each bar on its own, without rescaling the others; unlocking rescales them to sum to 100%")}
            >
              Lock bars
            </button>
          )}
        </div>
      </div>
      {locked && <LockedStatus sum={sum} />}
      <ReadoutLine est={est} ro={ro} nu={raw} />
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
      <NuChart est={est} nu={raw} ro={ro} locked={locked} />
      {locked && <ProbInputs est={est} nu={raw} />}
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
function ProbInputs({ est, nu }: { est: Estimates; nu: number[] }) {
  return (
    <div className="prob-inputs">
      {est.labels.map((label, k) => (
        <label key={k} className={est.supported[k] ? "" : "muted"}>
          <span className="prob-label" title={label}>
            {label}
          </span>
          <ProbInput
            value={nu[k]}
            disabled={!est.supported[k]}
            onChange={(p) => {
              const cur = useStore.getState().localNu ?? nu;
              setStore({ localNu: setOne(cur, k, p, est.supported) });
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

function ReadoutLine({ est, ro, nu }: { est: Estimates; ro: Readout | null; nu: number[] }) {
  // An all-zero ν (possible only while locked) is reported by LockedStatus.
  if (!ro && !nu.some((x) => x > 0)) return null;
  if (!ro) {
    const bad = est.labels.filter((_, i) => nu[i] > 0 && !est.supported[i]);
    return (
      <div className="status bad">
        <M tex="\nu" /> puts mass on values with no samples: {bad.join(", ")}. Drag a bar, or use Reset or Uniform.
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

/** ν's bars. While locked, nu need not sum to 1 and ro is the readout of nu rescaled to do so. */
function NuChart({ est, nu, ro, locked }: { est: Estimates; nu: number[]; ro: Readout | null; locked: boolean }) {
  const selection = useStore((s) => s.selection);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const lastClick = useRef<{ k: number; t: number } | null>(null);
  const [editor, setEditor] = useState<{ k: number; text: string } | null>(null);
  const hatchId = useId().replace(/:/g, "") + "hatch";

  const K = est.labels.length;
  const rows = K <= 12;
  const H = PAD.t + PH + (rows ? 54 : 72);
  const bw = (W - PAD.l - PAD.r) / K;
  const ymax = drag.current?.active ? drag.current.ymax : niceMax(Math.max(...est.ci_hi, ...nu) * 1.1);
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
    if (!d || e.pointerId !== d.id || !est.supported[d.k]) return;
    if (!d.active && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 3) return;
    d.active = true;
    const t = ((base - toLocal(e).y) / PH) * d.ymax;
    setStore({ localNu: (locked ? setOne : rescale)(d.base, d.k, t, est.supported) });
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    drag.current = null;
    const local = useStore.getState().localNu;
    if (d.active && local) {
      lastClick.current = null;
      // While locked, edits stay local until unlocking.
      if (!locked) commit(local);
      return;
    }
    if (e.type !== "pointerup") return;
    // A click selects the value for the scene gallery; a second click opens the editor.
    const now = performance.now();
    if (lastClick.current && lastClick.current.k === d.k && now - lastClick.current.t < 400) {
      lastClick.current = null;
      if (est.supported[d.k]) setEditor({ k: d.k, text: (100 * nu[d.k]).toFixed(1) });
    } else {
      lastClick.current = { k: d.k, t: now };
      const sel = useStore.getState().selection;
      const same = sel && sel.view === est.view && sel.value === d.k;
      setStore({ selection: same ? null : { view: est.view, value: d.k } });
    }
  };

  const submitEditor = () => {
    if (!editor) return;
    const v = parseFloat(editor.text);
    setEditor(null);
    if (!Number.isFinite(v)) return;
    if (locked) setStore({ localNu: setOne(nu, editor.k, v / 100, est.supported) });
    else commit(rescale(nu, editor.k, v / 100, est.supported));
  };

  return (
    <div className="chart">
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
        <YAxis ymax={ymax} top={PAD.t} height={PH} />
        {est.labels.map((label, k) => {
          const cx = PAD.l + bw * (k + 0.5);
          const selected = selection?.view === est.view && selection.value === k;
          const active = drag.current?.active && drag.current.k === k;
          const tipContent = (
            <>
              <div>
                {label}: {est.counts[k]} of {est.n} ({pct(est.p_hat[k])}), 95% CI [{pct(est.ci_lo[k])},{" "}
                {pct(est.ci_hi[k])}]
              </div>
              <div>
                <M tex="\nu =" /> {pct(nu[k])}
                {locked && ro && est.supported[k] && Math.abs(ro.w[k] * est.p_hat[k] - nu[k]) > 5e-4 && (
                  <> ({pct(ro.w[k] * est.p_hat[k])} after rescaling)</>
                )}
              </div>
              {ro && (
                <div>
                  <M tex="\hat w =" /> {sig(ro.w[k])}, <M tex="\hat a =" /> {sig(ro.a[k])}
                </div>
              )}
              {!est.supported[k] && (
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
              className={`col${est.supported[k] ? "" : " unsupported"}${active ? " active" : ""}${selected ? " selected" : ""}`}
              {...tip(tipContent)}
            >
              <rect x={PAD.l + bw * k} y={PAD.t} width={bw} height={PH} className="hit" />
              {est.supported[k] ? (
                <>
                  <rect x={cx - gw / 2} y={yOf(est.p_hat[k])} width={gw} height={base - yOf(est.p_hat[k])} className="ghost" />
                  <rect x={cx - nw / 2} y={yOf(nu[k])} width={nw} height={base - yOf(nu[k])} className="nu" />
                  <Whisker cx={cx} lo={yOf(est.ci_lo[k])} hi={yOf(est.ci_hi[k])} cap={Math.min(6, bw * 0.15)} />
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
          <M tex={`\\nu(${texText(est.labels[editor.k])}) =`} />{" "}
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
