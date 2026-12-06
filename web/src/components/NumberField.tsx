import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";

/**
 * A number box that keeps what is typed and only reports valid numbers, so clearing the box and retyping
 * works (no "1" appears when it's empty). An invalid entry is marked and reverts to the last valid value on blur.
 */
export function NumberField({
  value,
  onChange,
  min,
  max,
  integer = false,
  ...rest
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  integer?: boolean;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "min" | "max" | "type">) {
  const [text, setText] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(String(value));
  }, [value]);

  const parse = (t: string): number | null => {
    if (t.trim() === "") return null;
    const v = Number(t);
    if (!Number.isFinite(v) || (integer && !Number.isInteger(v))) return null;
    if ((min !== undefined && v < min) || (max !== undefined && v > max)) return null;
    return v;
  };
  const invalid = parse(text) === null;

  return (
    <input
      {...rest}
      type="number"
      inputMode={integer ? "numeric" : "decimal"}
      min={min}
      max={max}
      step={integer ? 1 : rest.step}
      value={text}
      aria-invalid={invalid || undefined}
      onFocus={(e) => {
        focused.current = true;
        rest.onFocus?.(e);
      }}
      onBlur={(e) => {
        focused.current = false;
        if (invalid) setText(String(value));
        rest.onBlur?.(e);
      }}
      onChange={(e) => {
        setText(e.target.value);
        const v = parse(e.target.value);
        if (v !== null) onChange(v);
      }}
    />
  );
}
