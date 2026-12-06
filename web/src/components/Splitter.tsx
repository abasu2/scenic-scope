import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";

/** The program pane's share of the layout's width before the user drags (matches the old 1fr : 1.15fr). */
export const DEFAULT_SPLIT = 1 / 2.15;
const STORAGE_KEY = "scenic-scope.split";
// Keep in step with .layout's minmax() column minimums in styles.css.
const MIN_LEFT = 340;
const MIN_RIGHT = 420;
const KEY_STEP = 0.02;

function loadSplit(): number {
  try {
    const v = Number(localStorage.getItem(STORAGE_KEY));
    if (v > 0 && v < 1) return v;
  } catch {
    // Storage can be unavailable (privacy modes); fall back to the default.
  }
  return DEFAULT_SPLIT;
}

function saveSplit(v: number) {
  try {
    localStorage.setItem(STORAGE_KEY, String(v));
  } catch {
    // Not worth surfacing: the split just won't persist.
  }
}

/** The program pane's share of the layout, remembered across visits. */
export function useSplit() {
  const [split, setSplitState] = useState(loadSplit);
  const setSplit = useCallback((v: number) => {
    setSplitState(v);
    saveSplit(v);
  }, []);
  return [split, setSplit] as const;
}

/**
 * The bar between the program pane and the side column. Drag it, or focus it and use the arrow keys,
 * to move the split; double-click (or Enter) puts it back.
 */
export function Splitter({
  container,
  split,
  onChange,
}: {
  container: RefObject<HTMLElement | null>;
  split: number;
  onChange: (v: number) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const bar = useRef<HTMLDivElement>(null);

  /** The share range the column minimums allow at the container's current width. */
  const bounds = useCallback(() => {
    const el = container.current;
    const barWidth = bar.current?.offsetWidth ?? 0;
    if (!el) return { lo: 0.1, hi: 0.9, left: 0, width: 1 };
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const padL = parseFloat(style.paddingLeft) || 0;
    const padR = parseFloat(style.paddingRight) || 0;
    const width = Math.max(1, rect.width - padL - padR - barWidth);
    const lo = Math.min(MIN_LEFT / width, 0.5);
    const hi = Math.max(1 - MIN_RIGHT / width, 0.5);
    return { lo, hi: Math.max(lo, hi), left: rect.left + padL, width };
  }, [container]);

  const clamp = useCallback(
    (v: number) => {
      const { lo, hi } = bounds();
      return Math.min(hi, Math.max(lo, v));
    },
    [bounds],
  );

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const { left, width } = bounds();
    const barHalf = (bar.current?.offsetWidth ?? 0) / 2;
    onChange(clamp((e.clientX - left - barHalf) / width));
  };
  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    setDragging(false);
  };

  // While dragging, keep the resize cursor everywhere and stop the drag from selecting text.
  useEffect(() => {
    if (!dragging) return;
    document.body.classList.add("splitting");
    return () => document.body.classList.remove("splitting");
  }, [dragging]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? KEY_STEP * 4 : KEY_STEP;
    let next: number | null = null;
    if (e.key === "ArrowLeft") next = split - step;
    else if (e.key === "ArrowRight") next = split + step;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = 1;
    else if (e.key === "Enter") next = DEFAULT_SPLIT;
    if (next === null) return;
    e.preventDefault();
    onChange(clamp(next));
  };

  return (
    <div
      ref={bar}
      className={`splitter${dragging ? " dragging" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize program editor and views"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(split * 100)}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={() => onChange(clamp(DEFAULT_SPLIT))}
      onKeyDown={onKeyDown}
    />
  );
}
