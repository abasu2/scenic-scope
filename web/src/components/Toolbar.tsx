import { useRef, useState, type ReactNode } from "react";
import { api } from "../api";
import { basename, duration, int } from "../lib/format";
import { announce, attempt, setStore, useStore } from "../store";
import { useDialog } from "./dialog";
import { M, MathText } from "./Math";
import { NumberField } from "./NumberField";
import { tip } from "./Tip";
import { applyViews } from "./ViewsPanel";

/** Sample P: n new scenes (fresh) or n more. Applies changed views first. */
export async function sample(fresh: boolean) {
  const { draftDirty, sampleN, seed } = useStore.getState();
  if (draftDirty) {
    if (!(await applyViews())) return;
    if (useStore.getState().job?.running) return; // applying new bindings already resamples
  }
  await attempt(() => api.sample(sampleN, fresh, seed));
}

export function focusAddView() {
  const el = document.getElementById("add-view");
  el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  el?.focus();
}

export function Toolbar() {
  const workspace = useStore((s) => s.workspace);
  const job = useStore((s) => s.job);
  const connected = useStore((s) => s.connected);
  const hasEstimates = useStore((s) => s.est !== null);
  const hasViews = useStore((s) => s.draft.views.length > 0);
  const n = useStore((s) => s.sampleN);
  const seed = useStore((s) => s.seed);
  const running = job?.running ?? false;
  const offline = !connected;
  // Without a view, Sample stays focusable (aria-disabled) so its tooltip can say why, and takes you to Add view.
  const noViews = !hasViews;

  return (
    <header className="toolbar">
      <span className="brand">
        scenic-scope <Connection connected={connected} />
      </span>

      <div className="group">
        <FileMenu running={running} offline={offline} />
        <label className="check" {...tip("Scenic's 2D mode (needed for driving programs)")}>
          <input
            type="checkbox"
            checked={workspace?.program.mode2D ?? false}
            disabled={offline}
            onChange={(e) => attempt(() => api.setProgram({ mode2D: e.target.checked }))}
          />
          <span className="hint">2D</span>
        </label>
      </div>

      <div className="group">
        <label>
          seed
          <NumberField className="num" integer value={seed} onChange={(v) => setStore({ seed: v })} />
        </label>
        <label>
          n
          <NumberField className="num wide-num" integer min={1} value={n} onChange={(v) => setStore({ sampleN: v })} />
        </label>
        {running ? (
          <button className="danger sample-btn" onClick={() => attempt(api.stop)}>
            Stop
          </button>
        ) : (
          <button
            id="sample"
            className="primary sample-btn"
            aria-disabled={noViews || undefined}
            disabled={offline}
            onClick={() => (noViews ? focusAddView() : sample(true))}
            {...(noViews ? tip("Add a view first") : {})}
          >
            Sample
          </button>
        )}
        <button onClick={() => sample(false)} disabled={running || !hasEstimates || offline}>
          + {int(n)} more
        </button>
      </div>

      <Progress />
    </header>
  );
}

/** A status dot; while disconnected, a banner under the toolbar says so in words. */
function Connection({ connected }: { connected: boolean }) {
  return (
    <span className="conn">
      <span className={`dot ${connected ? "ok" : "bad"}`} aria-hidden />
      <span className="sr-only">{connected ? "connected" : "disconnected"}</span>
    </span>
  );
}

function Progress() {
  const job = useStore((s) => s.job);
  if (!job) return <div className="progress" />;
  const what = (
    <>
      Sampling <M tex={job.kind === "sample" ? "P" : "P'"} />
    </>
  );
  if (job.running) {
    const eta = job.rate ? (job.target - job.done) / job.rate : NaN;
    return (
      <div className="progress">
        <div
          className="bar"
          role="progressbar"
          aria-label={job.kind === "sample" ? "Sampling P" : "Sampling P′"}
          aria-valuemin={0}
          aria-valuemax={job.target}
          aria-valuenow={job.done}
        >
          <div style={{ width: `${(100 * job.done) / job.target}%` }} />
        </div>
        <span className="progress-text">
          {job.note ? (
            `${job.note}…`
          ) : (
            <>
              {what}: {int(job.done)} / {int(job.target)}
              {job.rate && job.done ? ` · ${duration(eta)} left` : ""}
            </>
          )}
        </span>
      </div>
    );
  }
  if (job.error)
    return (
      <div className="progress bad">
        <span className="progress-text">{what} failed</span>
      </div>
    );
  return (
    <div className="progress muted">
      <span className="progress-text">
        {job.stopped ? "Stopped" : "Done"}: {int(job.done)} scenes in {duration(job.elapsed)}
      </span>
    </div>
  );
}

const UNSAVED_WARNING = "Unsaved changes will be lost.";

/** Opening, loading, saving and downloading, in one place, each saying where the file comes from or goes. */
function FileMenu({ running, offline }: { running: boolean; offline: boolean }) {
  const workspace = useStore((s) => s.workspace);
  const unsaved = useStore((s) => s.unsaved);
  const [menu, setMenu] = useState(false);
  const [popover, setPopover] = useState<"open" | "save" | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const path = workspace?.program.path ?? null;

  const loadFile = async (file: File) => {
    let data: unknown;
    try {
      data = JSON.parse(await file.text());
    } catch {
      setStore({ notice: { message: `Couldn't load ${file.name}: it isn't a JSON workspace saved by scenic-scope.` } });
      return;
    }
    setStore({ draftDirty: false });
    if ((await attempt(() => api.loadWorkspace({ workspace: data }))) !== undefined) {
      setStore({ unsaved: false, selection: null });
      announce(`Loaded ${file.name}`);
    }
  };

  const download = async () => {
    const data = await attempt(api.workspace);
    if (!data) return;
    const name = `${basename(path).replace(/\.scenic$/, "")}.dmp.json`;
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    setStore({ unsaved: false });
    announce(`Downloaded ${name}`);
  };

  const items: MenuItem[] = [
    {
      label: "Open program…",
      hint: "by path",
      disabled: running || offline,
      action: () => setPopover("open"),
    },
    {
      label: "Load workspace…",
      hint: "from a .json file",
      disabled: running || offline,
      action: () => {
        if (!unsaved || window.confirm(UNSAVED_WARNING)) fileInput.current?.click();
      },
    },
    {
      label: "Save workspace…",
      hint: "program, views and ν, to a file",
      disabled: offline,
      action: () => setPopover("save"),
    },
    { label: "Download workspace", hint: "as .json", disabled: offline, action: download },
  ];

  return (
    <>
      <span className="menu-anchor">
        <button
          ref={button}
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => {
            setPopover(null);
            setMenu(!menu);
          }}
        >
          File ▾
        </button>
        {menu && <Menu items={items} buttonRef={button} onClose={() => setMenu(false)} />}
      </span>
      <input
        ref={fileInput}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) loadFile(f);
          e.target.value = "";
        }}
      />
      {popover === "open" && (
        <PathPopover
          title="Open program"
          label="Path to a .scenic file"
          placeholder="/path/to/program.scenic"
          initial={path ?? ""}
          action="Open"
          busyAction="Opening…"
          warning={unsaved ? UNSAVED_WARNING : undefined}
          returnTo={button}
          onClose={() => setPopover(null)}
          onSubmit={async (p) => {
            const ok = (await attempt(() => api.openProgram(p))) !== undefined;
            if (ok) setStore({ unsaved: false, selection: null });
            return ok;
          }}
        />
      )}
      {popover === "save" && (
        <PathPopover
          title="Save workspace"
          label="Path to save to"
          placeholder="/path/to/workspace.dmp.json"
          initial={path ? path.replace(/\.scenic$/, ".dmp.json") : ""}
          action="Save"
          busyAction="Saving…"
          returnTo={button}
          onClose={() => setPopover(null)}
          onSubmit={async (p) => {
            const r = await attempt(() => api.saveWorkspace(p));
            if (r) setStore({ notice: { message: `Saved ${r.path}`, where: "info" }, unsaved: false });
            return r !== undefined;
          }}
        />
      )}
    </>
  );
}

interface MenuItem {
  label: string;
  hint: string;
  disabled: boolean;
  action: () => void;
}

function Menu({ items, buttonRef, onClose }: { items: MenuItem[]; buttonRef: React.RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, onClose, { returnTo: buttonRef });
  const move = (e: React.KeyboardEvent, by: number | "first" | "last") => {
    const all = [...(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
    if (all.length === 0) return;
    e.preventDefault();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = by === "first" ? 0 : by === "last" ? all.length - 1 : (at + by + all.length) % all.length;
    all[next].focus();
  };
  return (
    <div
      ref={ref}
      className="menu"
      role="menu"
      aria-label="File"
      onKeyDown={(e) => {
        if (e.key === "ArrowDown") move(e, 1);
        else if (e.key === "ArrowUp") move(e, -1);
        else if (e.key === "Home") move(e, "first");
        else if (e.key === "End") move(e, "last");
        else if (e.key === "Tab") onClose();
      }}
    >
      {items.map((it) => (
        <button
          key={it.label}
          role="menuitem"
          disabled={it.disabled}
          onClick={() => {
            onClose();
            it.action();
          }}
        >
          <span>{it.label}</span>
          <span className="muted small">{it.hint}</span>
        </button>
      ))}
    </div>
  );
}

function PathPopover(props: {
  title: ReactNode;
  label: string;
  placeholder: string;
  initial: string;
  action: string;
  busyAction: string;
  warning?: string;
  returnTo: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onSubmit: (path: string) => Promise<boolean>;
}) {
  const [path, setPath] = useState(props.initial);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLFormElement>(null);
  useDialog(ref, props.onClose, { returnTo: props.returnTo });
  const titleId = `popover-title-${props.action}`;
  const submit = async () => {
    if (!path.trim() || busy) return;
    setBusy(true);
    const ok = await props.onSubmit(path.trim());
    setBusy(false);
    if (ok) props.onClose();
  };
  return (
    <form
      ref={ref}
      className="popover"
      role="dialog"
      aria-labelledby={titleId}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div id={titleId} className="popover-title">
        {props.title}
      </div>
      <label className="field">
        <span className="sr-only">{props.label}</span>
        <input
          data-autofocus
          className="mono"
          value={path}
          placeholder={props.placeholder}
          onChange={(e) => setPath(e.target.value)}
          onFocus={(e) => e.target.select()}
        />
      </label>
      {props.warning && (
        <div className="banner warn">
          <MathText text={props.warning} />
        </div>
      )}
      <div className="buttons">
        <button type="submit" className="primary" disabled={!path.trim() || busy}>
          {busy ? props.busyAction : props.action}
        </button>
        <button type="button" onClick={props.onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
