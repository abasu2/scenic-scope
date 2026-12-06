import type { ReactNode } from "react";
import { helpTip } from "./Tip";

/**
 * Text with a dotted underline that shows `tip` on hover or keyboard focus. A click (or tap) keeps it open
 * until a click elsewhere or Escape.
 */
export function Hint({ tip, className, children }: { tip: ReactNode; className?: string; children: ReactNode }) {
  return (
    <span className={`hint${className ? ` ${className}` : ""}`} tabIndex={0} {...helpTip(<div className="help-text">{tip}</div>)}>
      {children}
    </span>
  );
}
