import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { pct } from "../lib/format";

/**
 * The narrowest a chart is drawn; in a narrower container it is scaled down to fit. Kept small so that at
 * ordinary window sizes the chart isn't scaled and its text stays the size of the rest of the UI.
 */
export const MIN_W = 360;
/** The narrowest column that still fits a horizontal x label. */
const MIN_COL = 48;
export const PAD = { l: 46, r: 10, t: 12 };

/**
 * The width to draw a chart at: its container's width in CSS pixels, so that one SVG unit is one pixel and the
 * chart's text and bar heights match the rest of the UI however wide the screen is. Attach the ref to an element
 * whose width is the chart's.
 */
export function useChartWidth() {
  const [width, setWidth] = useState(MIN_W);
  const ref = useCallback((el: Element | null) => {
    if (!el) return;
    const update = () => setWidth(Math.max(MIN_W, el.getBoundingClientRect().width));
    // Measuring now, during the commit, sizes the chart before its first paint.
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Whether K columns are too narrow for horizontal x labels. */
export function rotateLabels(K: number, width: number) {
  return (width - PAD.l - PAD.r) / K < MIN_COL;
}

/** The width each chart's base plot height was designed for. */
const BASE_W = 640;

/**
 * The plot height of a chart drawn `width` wide, given its height at BASE_W. A wider chart is taller in proportion,
 * so bars keep their shape as when the whole chart was scaled to fit, while text stays at the UI's size. A narrower
 * chart keeps the base height.
 */
export function plotHeight(basePH: number, width: number) {
  return Math.round((basePH * Math.max(width, BASE_W)) / BASE_W);
}

/**
 * A chart's ymax that holds still while the user is editing it: while hold is true it can grow, so that no bar is
 * cut off, but never shrink. Once hold is false it fits again.
 */
export function useHeldYMax(fit: number, hold: boolean): number {
  const held = useRef(fit);
  held.current = hold ? Math.max(held.current, fit) : fit;
  return held.current;
}

/**
 * target, eased over ms when it changes, for drawing bars against a new ymax. Tick labels should use target
 * itself: the grid lines stay put while the bars ease, so the change reads as one of scale, not of the data.
 */
export function useEasedNumber(target: number, ms = 200): number {
  const [shown, setShown] = useState(target);
  const current = useRef(target);
  useEffect(() => {
    const from = current.current;
    if (from === target) return;
    const set = (v: number) => {
      current.current = v;
      setShown(v);
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      set(target);
      return;
    }
    const t0 = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const f = Math.min(1, (now - t0) / ms);
      set(from + (target - from) * (1 - (1 - f) ** 3));
      if (f < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, ms]);
  return shown;
}

/** Horizontal grid lines and percentage ticks at 0, ymax/2 and ymax. */
export function YAxis({ ymax, top, height, width }: { ymax: number; top: number; height: number; width: number }) {
  return (
    <g>
      {[0, 0.5, 1].map((f) => {
        const y = top + height * (1 - f);
        return (
          <g key={f}>
            <line x1={PAD.l} x2={width - PAD.r} y1={y} y2={y} className={f === 0 ? "axis" : "grid"} />
            <text x={PAD.l - 6} y={y + 4} textAnchor="end" className="muted">
              {pct(ymax * f, ymax * f < 0.1 && f > 0 ? 1 : 0)}
            </text>
          </g>
        );
      })}
    </g>
  );
}

export function XLabel({ cx, y, text, rotate }: { cx: number; y: number; text: string; rotate: boolean }) {
  return rotate ? (
    <text x={cx} y={y} textAnchor="end" transform={`rotate(-40 ${cx} ${y})`}>
      {text}
    </text>
  ) : (
    <text x={cx} y={y} textAnchor="middle">
      {text}
    </text>
  );
}

export function Whisker({ cx, lo, hi, cap }: { cx: number; lo: number; hi: number; cap: number }) {
  return (
    <g className="whisker">
      <line x1={cx} x2={cx} y1={lo} y2={hi} />
      <line x1={cx - cap} x2={cx + cap} y1={lo} y2={lo} />
      <line x1={cx - cap} x2={cx + cap} y1={hi} y2={hi} />
    </g>
  );
}

export function Hatch({ id }: { id: string }) {
  return (
    <defs>
      <pattern id={id} patternUnits="userSpaceOnUse" width={6} height={6} patternTransform="rotate(45)">
        <line x1={0} y1={0} x2={0} y2={6} className="hatch" />
      </pattern>
    </defs>
  );
}

/** A muted line of math centered on cx, with its baseline at y. SVG text can't hold KaTeX's HTML. */
export function SvgMath({ cx, y, width, children }: { cx: number; y: number; width: number; children: ReactNode }) {
  return (
    <foreignObject x={cx - width / 2} y={y - 12} width={width} height={16}>
      <div className="svg-math">{children}</div>
    </foreignObject>
  );
}
