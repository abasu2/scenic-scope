import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../api";
import { normalize, rescale, setOne, type Readout } from "../lib/jeffrey";
import { int, niceMax, pct, sig } from "../lib/format";
import { currentReadout, rawNu, type ShownReadout } from "../lib/readout";
import { texText } from "../lib/tex";
import { announce, attempt, markUnsaved, setStore, showProgramTab, useStore } from "../store";
import type { Estimates, Marginal } from "../types";
import {
  Hatch,
  PAD,
  plotHeight,
  rotateLabels,
  SvgMath,
  useChartWidth,
  useEasedNumber,
  useHeldYMax,
  Whisker,
  XLabel,
  YAxis,
} from "./chart";
import { ResetIcon, UndoIcon } from "./Icons";
import { JointCard, ReadoutLine } from "./JointCard";
import { M } from "./Math";
import { refreshTip, tip } from "./Tip";

/** The plot height of a chart up to 640 wide; a wider chart is taller in proportion (see plotHeight). */
const BASE_PH = 190;
/** How far (px) a press must move up or down before it's a drag rather than a click. */
const DRAG_THRESHOLD = 5;
/** How long after the last arrow key a keyboard edit is sent to the server. */
const KEY_COMMIT_DELAY = 600;
const HISTORY = 50;
const UNDO_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘Z" : "Ctrl+Z";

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

/** What Undo goes back to for a view: its ν now, or null if ν follows f#μ̂. */
function undoEntry(view: string): number[] | null | undefined {
  const m = useStore.getState().est?.marginals.find((x) => x.view === view);
  return m ? (m.nu_edited ? m.nu.slice() : null) : undefined;
}

function remember(view: string, entry: number[] | null | undefined) {
  if (entry === undefined) return;
  setStore((s) => ({ nuHistory: { ...s.nuHistory, [view]: [...(s.nuHistory[view] ?? []).slice(-(HISTORY - 1)), entry] } }));
}

/** Send a view's ν to the server, keeping it on screen until the server's state catches up. */
async function commit(view: string, nu: number[], { record = true } = {}) {
  const total = nu.reduce((a, b) => a + b, 0);
  const normalized = nu.map((x) => x / total);
  if (record) remember(view, undoEntry(view));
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
  markUnsaved({ patch: true });
  await attempt(() => api.setNu(view, normalized));
}

/** Make a view's ν follow f#μ̂ again, remembering it for Undo. */
export function resetNu(view?: string) {
  const views = view ? [view] : (useStore.getState().est?.marginals.map((m) => m.view) ?? []);
  for (const v of views) {
    const entry = undoEntry(v);
    if (entry) remember(v, entry);
  }
  setStore((s) =>
    view
      ? { nuLocked: s.nuLocked.filter((v) => v !== view), localNu: without(s.localNu, view) }
      : { nuLocked: [], localNu: {} },
  );
  markUnsaved({ patch: true });
  attempt(() => api.resetNu(view));
}

function undo(view: string) {
  const h = useStore.getState().nuHistory[view];
  if (!h?.length) return;
  const prev = h[h.length - 1];
  setStore((s) => ({ nuHistory: { ...s.nuHistory, [view]: h.slice(0, -1) } }));
  if (prev === null) {
    markUnsaved({ patch: true });
    attempt(() => api.resetNu(view));
  } else commit(view, prev, { record: false });
  announce(`Undid the last change to ν for ${view}`);
}

/** Start editing a view's bars separately, from its current ν. */
function lock(view: string, nu: number[]) {
  setStore((s) => ({ nuLocked: [...s.nuLocked, view], localNu: { ...s.localNu, [view]: nu.slice() } }));
}

/** Stop editing a view's bars separately, rescaling its ν to sum to 1 and sending it. */
function unlock(view: string) {
  const local = useStore.getState().localNu[view];
  setStore((s) => ({ nuLocked: s.nuLocked.filter((v) => v !== view) }));
  if (local && normalize(local)) commit(view, local);
  else setStore((s) => ({ localNu: without(s.localNu, view) }));
}

/** Stop editing a view's bars separately without keeping the edits. */
function discardLocked(view: string) {
  setStore((s) => ({ nuLocked: s.nuLocked.filter((v) => v !== view), localNu: without(s.localNu, view) }));
}

/**
 * Handlers for the element around a view's ν chart that keep nuEngaged naming the view while the pointer is over
 * it or keyboard focus is in it. Focus from a mouse click doesn't count, or a clicked bar would hold the axis
 * after the pointer had left.
 */
function useEngaged(view: string) {
  const pointer = useRef(false);
  const focus = useRef(false);
  const sync = () => {
    const on = pointer.current || focus.current;
    const cur = useStore.getState().nuEngaged;
    if (on && cur !== view) setStore({ nuEngaged: view });
    else if (!on && cur === view) setStore({ nuEngaged: null });
  };
  useEffect(
    () => () => {
      if (useStore.getState().nuEngaged === view) setStore({ nuEngaged: null });
    },
    [view],
  );
  return {
    onPointerEnter: () => {
      pointer.current = true;
      sync();
    },
    onPointerLeave: () => {
      pointer.current = false;
      sync();
    },
    onFocus: (e: React.FocusEvent) => {
      focus.current = e.target.matches(":focus-visible");
      sync();
    },
    onBlur: (e: React.FocusEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      focus.current = false;
      sync();
    },
  };
}

/** A ν card per edited view, after a card for their joint view when there are several. */
export function NuCards() {
  const est = useStore((s) => s.est);
  const localNu = useStore((s) => s.localNu);
  const job = useStore((s) => s.job);
  if (!est) {
    return (
      <section className="card" id="nu-cards" tabIndex={-1} aria-labelledby="nu-empty-title">
        <h2 id="nu-empty-title">
          Desired distribution <M tex="\nu" />
        </h2>
        <p className="muted">
          {job?.running ? "Sampling…" : "Sample P to see your view's distribution here."}
        </p>
      </section>
    );
  }
  const ro = currentReadout(est, localNu);
  const single = est.marginals.length === 1;
  return (
    <>
      {!single && <JointCard est={est} ro={ro} />}
      {est.marginals.map((m, i) => (
        <NuCard key={m.view} est={est} m={m} ro={ro} single={single} first={i === 0 && single} />
      ))}
    </>
  );
}

function NuCard({ est, m, ro, single, first }: { est: Estimates; m: Marginal; ro: ShownReadout; single: boolean; first: boolean }) {
  const localNu = useStore((s) => s.localNu);
  const locked = useStore((s) => s.nuLocked.includes(m.view));
  const history = useStore((s) => s.nuHistory[m.view]?.length ?? 0);
  // While locked, the bars show raw values that may not sum to 1; everything derived from ν uses them normalized.
  const raw = rawNu(m, localNu);
  const sum = raw.reduce((a, b) => a + b, 0);
  // With one view, its values are the joint view's, so ŵ and â belong under its bars.
  const barRo: Readout | null = single && ro.kind === "ok" ? ro : null;
  const unsampled = m.labels.filter((_, i) => raw[i] > 0 && !m.supported[i]);
  const titleId = useId();
  const canUndo = history > 0 && !locked;
  const engaged = useEngaged(m.view);

  return (
    <section
      className={`card${locked ? " nu-locked" : ""}`}
      id={first ? "nu-cards" : undefined}
      tabIndex={first ? -1 : undefined}
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        const typing = (e.target as HTMLElement).closest("input, textarea, select, .cm-editor");
        if (!typing && canUndo && (e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
          e.preventDefault();
          undo(m.view);
        }
      }}
    >
      <div className="card-head">
        <h2 id={titleId}>
          Desired distribution <M tex="\nu" /> of <code>{m.view}</code>
        </h2>
        <div className="buttons">
          <button className="icon" aria-label="Undo" disabled={!canUndo} onClick={() => undo(m.view)} {...tip(`Undo (${UNDO_KEY})`)}>
            <UndoIcon />
          </button>
          <button
            className="icon"
            aria-label="Reset to P's distribution"
            onClick={() => resetNu(m.view)}
            {...tip(<>Reset to <M tex="P" />'s distribution</>)}
          >
            <ResetIcon />
          </button>
          {locked ? (
            <>
              <button onClick={() => discardLocked(m.view)}>Discard</button>
              <button className="primary" disabled={!(sum > 0)} onClick={() => unlock(m.view)}>
                Rescale &amp; apply
              </button>
            </>
          ) : (
            <button onClick={() => lock(m.view, raw)} {...tip("Change one bar without rescaling the others")}>
              Edit bars separately
            </button>
          )}
        </div>
      </div>
      {locked && <LockedStatus sum={sum} />}
      {single ? (
        <ReadoutLine est={est} ro={ro} />
      ) : (
        unsampled.length > 0 && (
          <div className="status bad" role="status">
            <M tex="P" /> has no samples of {unsampled.join(", ")}: drag {unsampled.length === 1 ? "it" : "them"} to 0.
          </div>
        )
      )}
      <div className="legend">
        <span className="swatch ghost" />
        <span>
          In <M tex="P" /> (95% CI)
        </span>
        <span className="swatch nu" />
        <span>
          Desired <M tex="\nu" />
        </span>
      </div>
      <div {...engaged}>
        <NuChart est={est} m={m} nu={raw} ro={barRo} locked={locked} single={single} />
        {locked && <ProbInputs m={m} nu={raw} />}
      </div>
      {est.nu_edited && (
        <div className="card-foot">
          <button className="link" onClick={() => showProgramTab("P'")}>
            See the patched program <M tex="P'" /> →
          </button>
        </div>
      )}
    </section>
  );
}

function LockedStatus({ sum }: { sum: number }) {
  if (!(sum > 0)) {
    return (
      <div className="status bad" role="status">
        All bars are at 0%.
      </div>
    );
  }
  return (
    <div className="banner" role="status">
      Bars sum to <b>{pct(sum)}</b>
    </div>
  );
}

/** One number box per value, for typing probabilities while the bars are edited separately. */
function ProbInputs({ m, nu }: { m: Marginal; nu: number[] }) {
  return (
    <div className="prob-inputs">
      {m.labels.map((label, k) => (
        <label key={k} className={m.supported[k] ? "" : "muted"}>
          <span className="prob-label" {...tip(label)}>
            {label}
          </span>
          <ProbInput
            value={nu[k]}
            disabled={!m.supported[k]}
            label={`${m.view} = ${label}, percent`}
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
function ProbInput({
  value,
  disabled,
  label,
  onChange,
}: {
  value: number;
  disabled: boolean;
  label: string;
  onChange: (p: number) => void;
}) {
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
      aria-label={label}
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
 * Each bar is a slider for keyboard and screen-reader users.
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
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const lastClick = useRef<{ k: number; t: number } | null>(null);
  const keyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [editor, setEditor] = useState<{ k: number; text: string } | null>(null);
  const [focusedK, setFocusedK] = useState<number | null>(null);
  const hatchId = useId().replace(/:/g, "") + "hatch";
  const [chartRef, W] = useChartWidth();
  const PH = plotHeight(BASE_PH, W);

  const K = m.labels.length;
  const rows = !rotateLabels(K, W);
  const H = PAD.t + PH + (rows ? (single ? 54 : 24) : 72);
  const bw = (W - PAD.l - PAD.r) / K;
  // While the chart is being edited its axis doesn't shrink, and while a bar is dragged it doesn't change at all, so
  // the bars don't rescale under the pointer. ymax labels the axis; the bars ease to it.
  const engaged = useStore((s) => s.nuEngaged === m.view);
  const held = useHeldYMax(niceMax(Math.max(...m.ci_hi, ...nu) * 1.1), engaged || !!drag.current?.active);
  const ymax = drag.current?.active ? drag.current.ymax : held;
  const shownYmax = useEasedNumber(ymax);
  const base = PAD.t + PH;
  const yOf = (p: number) => PAD.t + PH * (1 - Math.min(p, shownYmax) / shownYmax);
  const activeK = drag.current?.active ? drag.current.k : null;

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

  /** Set bar k to t: on its own while locked, else rescaling the others. */
  const setBar = (k: number, t: number) => {
    const cur = useStore.getState().localNu[m.view] ?? nu;
    setStore((s) => ({ localNu: { ...s.localNu, [m.view]: (locked ? setOne : rescale)(cur, k, t, m.supported) } }));
  };

  const flushKeys = () => {
    if (keyTimer.current === undefined) return;
    clearTimeout(keyTimer.current);
    keyTimer.current = undefined;
    const local = useStore.getState().localNu[m.view];
    if (local && !locked) commit(m.view, local);
  };
  useEffect(() => () => clearTimeout(keyTimer.current), []);

  const onBarKey = (e: React.KeyboardEvent, k: number) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (m.supported[k]) setEditor({ k, text: (100 * nu[k]).toFixed(1) });
      return;
    }
    if (!m.supported[k]) return;
    const cur = (useStore.getState().localNu[m.view] ?? nu)[k];
    const step = e.shiftKey ? 0.001 : 0.01;
    const targets: Record<string, number> = {
      ArrowUp: cur + step,
      ArrowRight: cur + step,
      ArrowDown: cur - step,
      ArrowLeft: cur - step,
      PageUp: cur + 0.1,
      PageDown: cur - 0.1,
      Home: 0,
      End: 1,
    };
    if (!(e.key in targets)) return;
    e.preventDefault();
    setBar(k, Math.round(Math.min(1, Math.max(0, targets[e.key])) * 1000) / 1000);
    if (!locked) {
      clearTimeout(keyTimer.current);
      keyTimer.current = setTimeout(flushKeys, KEY_COMMIT_DELAY);
    }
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
    // A press that wobbles a little is still a click: only a deliberate vertical move edits ν.
    if (!d.active && Math.abs(e.clientY - d.sy) < DRAG_THRESHOLD) return;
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
      // While locked, edits stay local until they're applied.
      if (!locked) commit(m.view, local);
      return;
    }
    if (e.type !== "pointerup") return;
    // A double-click opens the box for typing the bar's value.
    const now = performance.now();
    if (lastClick.current && lastClick.current.k === d.k && now - lastClick.current.t < 400) {
      lastClick.current = null;
      if (m.supported[d.k]) setEditor({ k: d.k, text: (100 * nu[d.k]).toFixed(1) });
    } else {
      lastClick.current = { k: d.k, t: now };
    }
  };

  const tipFor = (k: number): ReactNode => (
    <>
      <div>
        {m.labels[k]}: {int(m.counts[k])} of {int(est.n)} scenes in <M tex="P" /> ({pct(m.p_hat[k])}), 95% CI [
        {pct(m.ci_lo[k])}, {pct(m.ci_hi[k])}]
      </div>
      <div>
        Desired <M tex="\nu =" /> {pct(nu[k])}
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
          No samples in <M tex="P" />, so this value can't be changed
        </div>
      )}
    </>
  );

  // Keep a keyboard user's tooltip in step with the value the arrow keys change.
  useEffect(() => {
    if (focusedK === null) return;
    refreshTip(svgRef.current?.querySelector(`[data-k="${focusedK}"]`) ?? null, tipFor(focusedK));
  });

  return (
    <div className="chart" ref={chartRef}>
      <svg
        ref={svgRef}
        className="chart-svg draggable"
        viewBox={`0 0 ${W} ${H}`}
        role="group"
        aria-label={`Desired distribution of ${m.view}: a slider per value`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <Hatch id={hatchId} />
        <YAxis ymax={ymax} top={PAD.t} height={PH} width={W} />
        {m.labels.map((label, k) => {
          const cx = PAD.l + bw * (k + 0.5);
          const active = activeK === k;
          const gw = bw * 0.8;
          const nw = bw * 0.46;
          const showValue = m.supported[k] && (rows || active || focusedK === k);
          const valueY = Math.max(11, Math.min(yOf(nu[k]), yOf(m.ci_hi[k])) - 5);
          return (
            <g
              key={k}
              data-k={k}
              className={`col${m.supported[k] ? "" : " unsupported"}${active ? " active" : ""}`}
              role="slider"
              tabIndex={0}
              aria-label={`${m.view} = ${label}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(1000 * nu[k]) / 10}
              aria-valuetext={`${pct(nu[k])}${m.supported[k] ? "" : ", no samples so fixed at 0"}`}
              aria-disabled={!m.supported[k] || undefined}
              onKeyDown={(e) => onBarKey(e, k)}
              {...tip(tipFor(k))}
              onFocus={(e) => {
                setFocusedK(k);
                tip(tipFor(k)).onFocus(e);
              }}
              onBlur={() => {
                setFocusedK(null);
                flushKeys();
                tip(null).onBlur();
              }}
            >
              <rect x={PAD.l + bw * k} y={PAD.t} width={bw} height={PH} className="hit" />
              {m.supported[k] ? (
                <>
                  <rect x={cx - gw / 2} y={yOf(m.p_hat[k])} width={gw} height={base - yOf(m.p_hat[k])} className="ghost" />
                  <rect x={cx - nw / 2} y={yOf(nu[k])} width={nw} height={base - yOf(nu[k])} className="nu" />
                  <Whisker cx={cx} lo={yOf(m.ci_lo[k])} hi={yOf(m.ci_hi[k])} cap={Math.min(6, bw * 0.15)} />
                  {showValue && (
                    <text x={cx} y={valueY} textAnchor="middle" className="value-label">
                      {pct(nu[k])}
                    </text>
                  )}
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
        <BarEditor
          key={editor.k}
          label={m.labels[editor.k]}
          view={m.view}
          initial={editor.text}
          centerFraction={(PAD.l + bw * (editor.k + 0.5)) / W}
          onDone={(v, refocus) => {
            const k = editor.k;
            setEditor(null);
            if (v !== null) {
              if (locked) setStore((s) => ({ localNu: { ...s.localNu, [m.view]: setOne(nu, k, v / 100, m.supported) } }));
              else commit(m.view, rescale(nu, k, v / 100, m.supported));
            }
            if (refocus) (svgRef.current?.querySelector(`[data-k="${k}"]`) as SVGElement | null)?.focus();
          }}
        />
      )}
    </div>
  );
}

/**
 * The box for typing a bar's probability. Enter or clicking away applies it; Escape cancels. It is kept inside
 * the chart even for the first and last bars.
 */
function BarEditor(props: {
  label: string;
  view: string;
  initial: string;
  centerFraction: number;
  /** The percentage typed, or null if cancelled; refocus when closed from the keyboard. */
  onDone: (percent: number | null, refocus: boolean) => void;
}) {
  const [text, setText] = useState(props.initial);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useLayoutEffect(() => {
    const el = box.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    const pw = parent.clientWidth;
    const w = el.offsetWidth;
    el.style.left = `${Math.max(0, Math.min(props.centerFraction * pw - w / 2, pw - w))}px`;
    input.current?.focus();
    input.current?.select();
  }, [props.centerFraction]);

  const finish = (apply: boolean, refocus: boolean) => {
    if (done.current) return;
    done.current = true;
    const v = parseFloat(text);
    props.onDone(apply && Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : null, refocus);
  };

  return (
    <div className="bar-editor" ref={box}>
      <M tex={`\\nu(${texText(props.label)}) =`} />{" "}
      <input
        ref={input}
        type="number"
        min={0}
        max={100}
        step={0.1}
        value={text}
        aria-label={`Desired probability of ${props.view} = ${props.label}, in percent`}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") finish(true, true);
          if (e.key === "Escape") {
            e.stopPropagation();
            finish(false, true);
          }
        }}
        onBlur={() => finish(true, false)}
      />{" "}
      %
    </div>
  );
}
