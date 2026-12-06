import { useEffect, useState } from "react";
import { api } from "../api";
import { niceBins } from "../lib/format";
import { attempt, draftOf, freshKey, markUnsaved, revealLine, setStore, useStore } from "../store";
import type { ViewErrorItem, ViewSpec } from "../types";
import { Hint } from "./Hint";
import { TrashIcon } from "./Icons";
import { M, MathText } from "./Math";
import { tip } from "./Tip";

const BINDINGS_HELP = (
  <>
    <p>
      Each binding names a quantity measured in a sampled scene, written as a Scenic expression. It can use anything
      the program defines, such as <code>ego</code> or <code>ped</code>.
    </p>
    <p>
      Examples: <code>d = distance from ego to ped</code>, <code>h = ped.heading</code>.
    </p>
    <p>Add one binding per quantity the view needs; its function uses them by name.</p>
  </>
);

const F_HELP = (
  <>
    <p>
      The view's definition. It computes the view value for one scene using Python syntax with the bindings. 
      It should give one of a few values, so round a number, compare it with a threshold, or test a condition.
    </p>
    <p>
      Examples: <code>round(d)</code>, <code>d &lt; 5</code>, <code>"near" if d &lt; 5 else "far"</code>.
    </p>
    <p>
      You can use abs, min, max, round, math functions such as sqrt, atan2 and isclose, and deg (degrees to radians,
      like Scenic's <code>90 deg</code>).
    </p>
  </>
);

/** A binding's name when it is left empty, shown as its placeholder: x, y, z, x4, … */
const argName = (j: number) => ["x", "y", "z"][j] ?? `x${j + 1}`;

function splitList(text: string): string[] {
  return text
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function parseBins(text: string): number[] {
  return text
    .split(/[\s,]+/)
    .filter((s) => s.length > 0)
    .map(Number);
}

/** A new view starts without a name: the programmer must give it one before it can be applied. */
function newView(): ViewSpec {
  return { name: "", bindings: [{ name: "", expr: "" }], expr: "", values: [] };
}

/** The greyed-out suggestion shown in the name of the view at `index` until it is named. */
function suggestedName(views: ViewSpec[], index: number): string {
  let i = index + 1;
  while (views.some((v) => v.name === `view${i}`)) i++;
  return `view${i}`;
}

/** Apply the draft views; the server reclassifies or resamples as needed. */
export async function applyViews(): Promise<boolean> {
  const { draft, workspace } = useStore.getState();
  const r = await attempt(() => api.setViews(draft.views, draft.edited, workspace?.preview ?? null));
  if (!r) return false;
  setStore({ draft: draftOf(r.views, r.edited, draft), draftDirty: false, viewErrors: [] });
  markUnsaved();
  return true;
}

export function ViewsPanel() {
  const draft = useStore((s) => s.draft);
  const draftDirty = useStore((s) => s.draftDirty);
  const viewErrors = useStore((s) => s.viewErrors);
  const workspace = useStore((s) => s.workspace);
  const running = useStore((s) => s.job?.running ?? false);

  const update = (views: ViewSpec[], edited = draft.edited, keys = draft.keys) =>
    setStore({ draft: { views, edited, keys }, draftDirty: true });

  // The edited views in the views' order; with none named, the server edits the first view.
  const named = draft.views.map((v) => v.name).filter((n) => draft.edited.includes(n));
  const edited = named.length ? named : draft.views.slice(0, 1).map((v) => v.name);

  const toggleEdited = async (name: string, on: boolean) => {
    const next = draft.views.map((v) => v.name).filter((n) => (n === name ? on : edited.includes(n)));
    if (next.length === 0) return;
    if (draftDirty) {
      update(draft.views, next);
      return;
    }
    setStore({ draft: { ...draft, edited: next } });
    const r = await attempt(() => api.setViews(draft.views, next, workspace?.preview ?? null));
    if (r) {
      setStore({ draft: draftOf(r.views, r.edited, draft) });
      markUnsaved();
    } else setStore({ draft });
  };

  const revert = () =>
    setStore({
      draft: draftOf(workspace?.views ?? [], workspace?.edited ?? [], draft),
      draftDirty: false,
      viewErrors: [],
    });

  return (
    <section className="card">
      <div className="card-head">
        <h2>Views</h2>
        <button
          id="add-view"
          className={draft.views.length === 0 ? "primary" : ""}
          onClick={() => update([...draft.views, newView()], draft.edited, [...draft.keys, freshKey()])}
          disabled={running}
        >
          + Add view
        </button>
      </div>
      {draft.views.length === 0 && (
        <p className="muted">
          Add a view, or define one in the program as <code>param view_&lt;name&gt; = …</code>
        </p>
      )}
      {draft.views.map((spec, i) => {
        const isEdited = edited.includes(spec.name);
        const common = {
          spec,
          isEdited,
          onlyEdited: isEdited && edited.length === 1,
          errors: viewErrors.filter((e) => e.index === i),
          disabled: running,
          onChange: (next: ViewSpec) => {
            const views = draft.views.slice();
            views[i] = next;
            update(
              views,
              edited.map((n) => (n === spec.name ? next.name : n)),
            );
          },
          onToggleEdited: (on: boolean) => toggleEdited(spec.name, on),
        };
        const key = draft.keys[i] ?? `${i}`;
        return spec.source ? (
          <SourceViewCard key={key} {...common} />
        ) : (
          <ViewCard
            key={key}
            {...common}
            placeholder={suggestedName(draft.views, i)}
            onRemove={() =>
              update(
                draft.views.filter((_, j) => j !== i),
                edited.filter((n) => n !== spec.name),
                draft.keys.filter((_, j) => j !== i),
              )
            }
          />
        );
      })}
      {draftDirty && (
        <div className="apply-bar" role="status">
          <span className="muted">Unapplied changes</span>
          <button className="primary" onClick={applyViews} disabled={running}>
            Apply
          </button>
          <button onClick={revert}>Revert</button>
        </div>
      )}
    </section>
  );
}

interface CardProps {
  spec: ViewSpec;
  isEdited: boolean;
  /** The only edited view, which can't be unchecked. */
  onlyEdited: boolean;
  errors: ViewErrorItem[];
  disabled: boolean;
  onChange: (spec: ViewSpec) => void;
  onToggleEdited: (on: boolean) => void;
}

/** The "edit ν" checkbox of a view card. */
function EditCheckbox({ spec, isEdited, onlyEdited, disabled, onToggleEdited }: CardProps) {
  // Edited views are tracked by name, so an unnamed view can't be toggled.
  const unnamed = !spec.name && !onlyEdited;
  const why = onlyEdited ? "At least one view must be edited" : unnamed ? "Give the view a name first" : null;
  return (
    <label className="radio" {...(why ? tip(why) : {})}>
      <input
        type="checkbox"
        checked={isEdited}
        onChange={(e) => onToggleEdited(e.target.checked)}
        disabled={disabled || onlyEdited || unnamed}
      />
      <span>
        edit <M tex="\nu" />
      </span>
    </label>
  );
}

/** A view defined in P as `param view_<name> = <expr>`; only its values or bins are edited here. */
function SourceViewCard(props: CardProps) {
  const { spec, isEdited, errors, disabled, onChange } = props;
  const messages = errors.map((e) => e.message);
  return (
    <div className={`view-card source${isEdited ? " is-f" : ""}${errors.length ? " has-error" : ""}`}>
      <div className="view-head">
        <span className="view-name static">{spec.name}</span>
        <span className="tag">from P</span>
        {spec.line ? (
          <button className="link" onClick={() => revealLine(spec.line!)}>
            line {spec.line}
          </button>
        ) : null}
        <EditCheckbox {...props} />
      </div>
      <Hint tip="Defined in the program; edit it there" className="source-line mono">
        param {spec.param} = {spec.expr}
      </Hint>
      <YRow spec={spec} onChange={onChange} disabled={disabled} />
      <Errors messages={messages} />
    </div>
  );
}

/** A view built in the form: bindings to Scenic expressions plus a Python expression. */
function ViewCard(props: CardProps & { placeholder: string; onRemove: () => void }) {
  const { spec, isEdited, errors, disabled, onChange, placeholder } = props;
  const bindings = spec.bindings ?? [];
  const err = (field: string) => errors.filter((e) => e.field === field).map((e) => e.message);
  const other = errors.filter((e) => !["name", "bindings", "expr", "values", "bins"].includes(e.field ?? ""));

  const setBinding = (j: number, key: "name" | "expr", value: string) => {
    onChange({ ...spec, bindings: bindings.map((b, i) => (i === j ? { ...b, [key]: value } : b)) });
  };

  const args = bindings.map((b, j) => b.name || argName(j));
  // The view's function is named after the view; until it has a name, after the suggested one.
  const fname = spec.name || placeholder;
  return (
    <div className={`view-card${isEdited ? " is-f" : ""}${errors.length ? " has-error" : ""}`}>
      <div className="view-head">
        <label className="view-name-field">
          <span className="field-name">Name</span>
          <input
            className="view-name"
            value={spec.name}
            placeholder={placeholder}
            onChange={(e) => onChange({ ...spec, name: e.target.value })}
            disabled={disabled}
            required
          />
        </label>
        <EditCheckbox {...props} />
        <button
          className="icon"
          onClick={props.onRemove}
          disabled={disabled}
          aria-label={`Remove view ${spec.name || placeholder}`}
          {...tip("Remove view")}
        >
          <TrashIcon />
        </button>
      </div>
      <Errors messages={err("name")} />

      <div className="field-label">
        <Hint tip={BINDINGS_HELP} className="field-name">
          Bindings
        </Hint>{" "}
        — what to measure (Scenic expression)
      </div>
      {bindings.map((b, j) => (
        <div className="binding" key={j}>
          <input
            className="mono bname"
            value={b.name}
            placeholder={argName(j)}
            onChange={(e) => setBinding(j, "name", e.target.value)}
            disabled={disabled}
            aria-label="Binding name"
          />
          <span>=</span>
          <input
            className="mono"
            value={b.expr}
            placeholder="e.g. distance from ego to ped"
            onChange={(e) => setBinding(j, "expr", e.target.value)}
            disabled={disabled}
            aria-label="Scenic expression"
          />
          <button
            className="icon"
            onClick={() => onChange({ ...spec, bindings: bindings.filter((_, i) => i !== j) })}
            disabled={disabled || bindings.length <= 1}
            aria-label={`Remove binding ${b.name || j + 1}`}
          >
            ×
          </button>
        </div>
      ))}
      <button
        className="link add-binding"
        onClick={() => onChange({ ...spec, bindings: [...bindings, { name: "", expr: "" }] })}
        disabled={disabled}
      >
        + binding
      </button>
      <Errors messages={err("bindings")} />

      <div className="field-label">
        <Hint tip={F_HELP} className="field-name">
          Definition
        </Hint>{" "}
        — the view's definition (Python expression with bindings)
      </div>
      <div className="function-row">
        <span className="mono">
          <span className={spec.name ? "" : "muted"}>{fname}</span>(
          {args.map((a, j) => (
            <span key={j} className={bindings[j].name ? "" : "muted"}>
              {j > 0 && ", "}
              {a}
            </span>
          ))}
          )
        </span>
        <span>=</span>
        <input
          className="mono"
          value={spec.expr}
          placeholder={args[0] ?? "x"}
          onChange={(e) => onChange({ ...spec, expr: e.target.value })}
          disabled={disabled}
          aria-label="View expression"
        />
      </div>
      <Errors messages={err("expr")} />

      <YRow spec={spec} onChange={onChange} disabled={disabled} />
      <Errors messages={[...err("values"), ...err("bins"), ...other.map((e) => e.message)]} />
    </div>
  );
}

/** A view's Y: declared values or bin edges, with Detect to fill them in from sampled scenes. */
function YRow({ spec, onChange, disabled }: { spec: ViewSpec; onChange: (s: ViewSpec) => void; disabled: boolean }) {
  const kind = spec.bins !== undefined ? "bins" : "values";
  const [valuesText, setValuesText] = useState((spec.values ?? []).join(", "));
  const [binsText, setBinsText] = useState((spec.bins ?? []).join(", "));
  const [detecting, setDetecting] = useState(false);

  // Follow changes from outside (apply, load, detection) without fighting the text being typed.
  useEffect(() => {
    if (splitList(valuesText).join("\n") !== (spec.values ?? []).join("\n")) setValuesText((spec.values ?? []).join(", "));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec.values]);
  useEffect(() => {
    if (parseBins(binsText).join("\n") !== (spec.bins ?? []).join("\n")) setBinsText((spec.bins ?? []).join(", "));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec.bins]);

  const { values: _v, bins: _b, ...rest } = spec;
  // An empty Y on a source view means "not set yet", which sampling detects.
  const withValues = (list: string[]) => (spec.source && list.length === 0 ? rest : { ...rest, values: list });
  const withBins = (edges: number[]) => (spec.source && edges.length === 0 ? rest : { ...rest, bins: edges });

  const setKind = (k: "values" | "bins") => {
    if (k === kind) return;
    onChange(k === "bins" ? withBins(parseBins(binsText)) : withValues(splitList(valuesText)));
  };

  const detect = async () => {
    setDetecting(true);
    const r = await attempt(() => api.detect(spec));
    setDetecting(false);
    if (!r) return;
    if (r.values) {
      setValuesText(r.values.join(", "));
      onChange({ ...rest, values: r.values });
    } else if (r.numeric && r.min !== undefined && r.max !== undefined) {
      const bins = niceBins(r.min, r.max);
      setBinsText(bins.join(", "));
      onChange({ ...rest, bins });
    } else {
      setStore({
        notice: {
          message: `Can't detect values for ${spec.name}: too many distinct non-numeric values. Type them in.`,
        },
      });
    }
  };

  return (
    <>
      <div className="field-label">
        <span className="field-name">Output values</span>
      </div>
      <div className="y-row">
        <div className="segmented" role="group" aria-label="Kind of values">
          <button
            className={kind === "values" ? "on" : ""}
            aria-pressed={kind === "values"}
            onClick={() => setKind("values")}
            disabled={disabled}
          >
            values
          </button>
          <button
            className={kind === "bins" ? "on" : ""}
            aria-pressed={kind === "bins"}
            onClick={() => setKind("bins")}
            disabled={disabled}
          >
            bins
          </button>
        </div>
        {kind === "values" ? (
          <input
            className="mono wide"
            value={valuesText}
            placeholder={spec.source ? "filled in when you sample" : "e.g. brake, continue"}
            onChange={(e) => {
              setValuesText(e.target.value);
              onChange(withValues(splitList(e.target.value)));
            }}
            disabled={disabled}
            aria-label="Values"
          />
        ) : (
          <input
            className="mono wide"
            value={binsText}
            placeholder={spec.source ? "filled in when you sample" : "e.g. 20, 25, 30, 35"}
            onChange={(e) => {
              setBinsText(e.target.value);
              onChange(withBins(parseBins(e.target.value)));
            }}
            disabled={disabled}
            aria-label="Bin edges"
          />
        )}
        <button onClick={detect} disabled={disabled || detecting}>
          {detecting ? "Detecting…" : "Detect"}
        </button>
      </div>
    </>
  );
}

function Errors({ messages }: { messages: string[] }) {
  if (messages.length === 0) return null;
  return (
    <div className="field-error">
      {messages.map((m, i) => (
        <div key={i}>
          <MathText text={m} />
        </div>
      ))}
    </div>
  );
}
