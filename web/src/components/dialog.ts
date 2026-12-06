import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => !e.hidden && e.offsetParent !== null);
}

/**
 * Dialog behavior for a popup: focus moves into it when it opens and back to what opened it when it closes,
 * Escape closes it, and either Tab stays inside (modal) or a click outside closes it (non-modal).
 */
export function useDialog(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
  { modal = false, returnTo }: { modal?: boolean; returnTo?: RefObject<HTMLElement | null> } = {},
) {
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const opener = returnTo?.current ?? (document.activeElement as HTMLElement | null);
    // Don't use autoFocus inside: it runs before this effect and would hide the opener. Mark the element
    // to focus first with data-autofocus instead.
    if (!el.contains(document.activeElement)) (el.querySelector<HTMLElement>("[data-autofocus]") ?? focusables(el)[0] ?? el).focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close.current();
      } else if (e.key === "Tab" && modal) {
        const items = focusables(el);
        if (items.length === 0) return e.preventDefault();
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (!modal && !el.contains(e.target as Node) && !opener?.contains(e.target as Node)) close.current();
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPointer, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPointer, true);
      // Return focus to the opener unless the user has already moved it somewhere else.
      const active = document.activeElement;
      if (opener?.isConnected && (active === document.body || active === null || el.contains(active))) opener.focus();
    };
  }, [ref, modal, returnTo]);
}
