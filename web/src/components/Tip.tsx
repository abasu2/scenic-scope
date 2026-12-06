import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { create } from "zustand";

// A tooltip that can hold math, which the browser's `title` can't. Spread tip()'s
// props onto the element, and render <TipLayer /> once.

const ID = "tip";
const DELAY = 350;
const MARGIN = 6;

interface Shown {
  content: ReactNode;
  anchor: Element;
  /** Shown for keyboard focus or pinned, so pointer movement elsewhere doesn't hide it (WCAG 1.4.13). */
  focus: boolean;
  /** Opened by a click on a help button: it stays until a click elsewhere or Escape. */
  pinned: boolean;
}

const useTip = create<{ shown: Shown | null }>(() => ({ shown: null }));

let timer: ReturnType<typeof setTimeout> | undefined;
/** Right after a tip hides, the next one shows at once, so moving along the bars of a chart reads them. */
let warmUntil = 0;
/** The focused element the shown tip describes, for screen readers. */
let described: Element | null = null;

function show(content: ReactNode, anchor: Element, focused?: Element, pinned = false) {
  clearTimeout(timer);
  if (!anchor.isConnected) return;
  described?.removeAttribute("aria-describedby");
  described = focused ?? null;
  described?.setAttribute("aria-describedby", ID);
  useTip.setState({ shown: { content, anchor, focus: focused !== undefined || pinned, pinned } });
}

function hide() {
  clearTimeout(timer);
  described?.removeAttribute("aria-describedby");
  described = null;
  if (useTip.getState().shown) {
    warmUntil = performance.now() + DELAY;
    useTip.setState({ shown: null });
  }
}

/** Props that show `content` as a tooltip above the element on hover or keyboard focus. */
export function tip(content: ReactNode) {
  return {
    onMouseEnter: (e: React.MouseEvent) => {
      const anchor = e.currentTarget;
      clearTimeout(timer);
      if (useTip.getState().shown?.focus) return; // keep the keyboard user's tip
      if (useTip.getState().shown || performance.now() < warmUntil) show(content, anchor);
      else timer = setTimeout(() => show(content, anchor), DELAY);
    },
    onMouseLeave: () => {
      if (!useTip.getState().shown?.focus) hide();
      else clearTimeout(timer);
    },
    onPointerDown: hide,
    onFocus: (e: React.FocusEvent) => {
      if (e.target.matches(":focus-visible")) show(content, e.currentTarget, e.target);
    },
    onBlur: hide,
  };
}

/**
 * Props for a help button: its longer explanation shows on hover or keyboard focus like a tip, and a click
 * pins it open (for touch, and for reading at leisure) until a click elsewhere, Escape, or another click.
 */
export function helpTip(content: ReactNode) {
  const t = tip(content);
  return {
    onMouseEnter: t.onMouseEnter,
    onMouseLeave: t.onMouseLeave,
    onFocus: t.onFocus,
    onBlur: () => {
      if (!useTip.getState().shown?.pinned) hide();
    },
    onClick: (e: React.MouseEvent) => {
      const shown = useTip.getState().shown;
      if (shown?.pinned && shown.anchor === e.currentTarget) hide();
      else show(content, e.currentTarget, e.currentTarget, true);
    },
  };
}

/** Update the tip shown for `anchor`, e.g. while a focused bar's value changes with the arrow keys. */
export function refreshTip(anchor: Element | null, content: ReactNode) {
  const shown = useTip.getState().shown;
  if (anchor && shown?.anchor === anchor) useTip.setState({ shown: { ...shown, content } });
}

export function TipLayer() {
  const shown = useTip((s) => s.shown);
  const box = useRef<HTMLDivElement>(null);

  const place = () => {
    const el = box.current;
    if (!shown || !el) return;
    const a = shown.anchor.getBoundingClientRect();
    const { width, height } = el.getBoundingClientRect();
    const left = Math.max(MARGIN, Math.min(a.left + a.width / 2 - width / 2, window.innerWidth - width - MARGIN));
    const above = a.top - height - MARGIN;
    el.style.left = `${left}px`;
    el.style.top = `${above >= MARGIN ? above : a.bottom + MARGIN}px`;
    el.style.visibility = "visible";
  };
  useLayoutEffect(place);

  // The anchor can re-render away or scroll off without a mouseleave.
  useEffect(() => {
    if (!shown) return;
    const onMove = (e: PointerEvent) => {
      if (!shown.anchor.isConnected) hide();
      else if (!shown.focus && !shown.anchor.contains(e.target as Node)) hide();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && hide();
    // A pinned tip closes on a click outside it and its button (a click on the button toggles it).
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (shown.pinned && !shown.anchor.contains(t) && !box.current?.contains(t)) hide();
    };
    const onScroll = () => {
      if (!shown.focus || !shown.anchor.isConnected) hide();
      else place();
    };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", hide);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", hide);
    };
  }, [shown]);

  if (!shown) return null;
  return (
    <div ref={box} id={ID} className={`tip${shown.pinned ? " pinned" : ""}`} role="tooltip">
      {shown.content}
    </div>
  );
}
