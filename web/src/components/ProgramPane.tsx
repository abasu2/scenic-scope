import { python } from "@codemirror/lang-python";
import { unifiedMergeView } from "@codemirror/merge";
import { lintGutter, setDiagnostics } from "@codemirror/lint";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api";
import { basename, iterations, pct } from "../lib/format";
import { normalize } from "../lib/jeffrey";
import { announce, markUnsaved, report, showProgramTab, useStore, type ProgramTab } from "../store";
import type { Patch } from "../types";
import { Hint } from "./Hint";
import { costTip, keepsTip } from "./JointCard";
import { M, MathText } from "./Math";
import { sample } from "./Toolbar";

const TABS: { id: ProgramTab; key: string }[] = [
  { id: "P", key: "p" },
  { id: "P'", key: "pprime" },
];

export function ProgramPane() {
  const tab = useStore((s) => s.programTab);
  const unseen = useStore((s) => s.patchUnseen);
  const dirty = useStore((s) => s.dirty);
  const running = useStore((s) => s.job?.running ?? false);
  const path = useStore((s) => s.workspace?.program.path);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const next = tab === "P" ? "P'" : "P";
    const to = e.key === "Home" ? "P" : e.key === "End" ? "P'" : next;
    showProgramTab(to);
    document.getElementById(`tab-${TABS.find((t) => t.id === to)!.key}`)?.focus();
  };

  return (
    <section className="program-pane" aria-label="Program">
      <div className="tabs" role="tablist" aria-label="Program" onKeyDown={onKeyDown}>
        <button
          id="tab-p"
          role="tab"
          aria-selected={tab === "P"}
          aria-controls="panel-p"
          tabIndex={tab === "P" ? 0 : -1}
          className={tab === "P" ? "on" : ""}
          onClick={() => showProgramTab("P")}
        >
          <M tex="P" /> <span className="muted">{basename(path)}</span>
        </button>
        <button
          id="tab-pprime"
          role="tab"
          aria-selected={tab === "P'"}
          aria-controls="panel-pprime"
          tabIndex={tab === "P'" ? 0 : -1}
          className={tab === "P'" ? "on" : ""}
          onClick={() => showProgramTab("P'")}
        >
          <M tex="P'" /> <span className="muted">patched</span>
          {unseen && (
            <span className="badge">
              updated<span className="sr-only"> since you last looked</span>
            </span>
          )}
        </button>
      </div>
      <div
        id="panel-p"
        role="tabpanel"
        aria-labelledby="tab-p"
        className="tab-panel"
        style={{ display: tab === "P" ? undefined : "none" }}
      >
        {dirty && (
          <div className="banner">
            Changed since the last sample.{" "}
            <button className="link" onClick={() => sample(true)} disabled={running}>
              Sample again
            </button>
          </div>
        )}
        <div className="editor-host">
          <ProgramEditor />
        </div>
      </div>
      {tab === "P'" && (
        <div id="panel-pprime" role="tabpanel" aria-labelledby="tab-pprime" className="tab-panel">
          <PatchView />
        </div>
      )}
    </section>
  );
}

const darkQuery = window.matchMedia?.("(prefers-color-scheme: dark)");

/** Whether the OS is in dark mode, following changes while the page is open. */
function useDark(): boolean {
  const [dark, setDark] = useState(darkQuery?.matches ?? false);
  useEffect(() => {
    if (!darkQuery) return;
    const onChange = (e: MediaQueryListEvent) => setDark(e.matches);
    darkQuery.addEventListener("change", onChange);
    return () => darkQuery.removeEventListener("change", onChange);
  }, []);
  return dark;
}

const base = EditorView.theme({
  "&": { height: "100%", fontSize: "13px" },
  ".cm-scroller": { fontFamily: "var(--mono)" },
});
const themeFor = (dark: boolean): Extension => (dark ? oneDark : []);
const themeSlot = new Compartment();
const editableSlot = new Compartment();
const editable = (on: boolean): Extension => [EditorState.readOnly.of(!on), EditorView.editable.of(on)];

/** Keep an editor's theme in step with the OS's light or dark mode. */
function useEditorTheme(view: React.RefObject<EditorView | null>) {
  const dark = useDark();
  useEffect(() => {
    view.current?.dispatch({ effects: themeSlot.reconfigure(themeFor(dark)) });
  }, [dark, view]);
  return dark;
}

function ProgramEditor() {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const rev = useRef(-1);
  const remote = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** An edit the server hasn't confirmed, with the program it was made to, to resend after reconnecting. */
  const unsent = useRef<{ source: string; path: string | null } | null>(null);
  const workspace = useStore((s) => s.workspace);
  const connected = useStore((s) => s.connected);
  const programError = useStore((s) => s.programError);
  const reveal = useStore((s) => s.reveal);
  const dark = useEditorTheme(view);

  const send = (source: string) => {
    const path = useStore.getState().workspace?.program.path ?? null;
    unsent.current = { source, path };
    api.setProgram({ source }).then(
      () => {
        if (unsent.current?.source === source) unsent.current = null;
      },
      (e) => {
        // While disconnected the banner says so and the edit is resent on reconnecting.
        if (useStore.getState().connected) report(e instanceof ApiError ? e.info : { message: String(e) });
      },
    );
  };

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: "",
        extensions: [
          basicSetup,
          python(),
          lintGutter(),
          base,
          themeSlot.of(themeFor(dark)),
          editableSlot.of(editable(useStore.getState().connected)),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": "Scenic program P" }),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged || remote.current) return;
            markUnsaved();
            clearTimeout(timer.current);
            const source = u.state.doc.toString();
            timer.current = setTimeout(() => send(source), 350);
          }),
        ],
      }),
    });
    view.current = v;
    return () => {
      clearTimeout(timer.current);
      v.destroy();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Read-only while the server can't be reached, so the editor and the server can't drift apart.
  useEffect(() => {
    view.current?.dispatch({ effects: editableSlot.reconfigure(editable(connected)) });
  }, [connected]);

  // Replace the text when the server opens or loads a program (not on our own edits).
  useEffect(() => {
    const v = view.current;
    if (!v || !workspace) return;
    if (workspace.source_rev !== rev.current) {
      if (unsent.current && rev.current !== -1) {
        report({ message: "The server has a different program now, so your last edit to the program wasn't kept." });
      }
      unsent.current = null;
      rev.current = workspace.source_rev;
      remote.current = true;
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: workspace.program.source } });
      remote.current = false;
      return;
    }
    // Back from a disconnection with an edit the server never got: send it, if it's still the same program.
    const pending = unsent.current;
    if (connected && pending && pending.source !== workspace.program.source) {
      if (pending.path === workspace.program.path) send(pending.source);
      else unsent.current = null;
    }
  }, [workspace, connected]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const diagnostics = [];
    if (programError?.line) {
      const doc = v.state.doc;
      const line = doc.line(Math.min(Math.max(programError.line, 1), doc.lines));
      const from = Math.min(line.from + Math.max((programError.column ?? 1) - 1, 0), line.to);
      diagnostics.push({ from, to: Math.max(line.to, from), severity: "error" as const, message: programError.message });
      v.dispatch({ effects: EditorView.scrollIntoView(from, { y: "center" }) });
    }
    v.dispatch(setDiagnostics(v.state, diagnostics));
  }, [programError]);

  // Select a line on request, e.g. a source view's `param view_<name> = ...`.
  useEffect(() => {
    const v = view.current;
    if (!v || !reveal) return;
    const doc = v.state.doc;
    const line = doc.line(Math.min(Math.max(reveal.line, 1), doc.lines));
    v.dispatch({
      selection: { anchor: line.from, head: line.to },
      effects: EditorView.scrollIntoView(line.from, { y: "center" }),
    });
    v.focus();
  }, [reveal]);

  return <div ref={host} className="editor" />;
}

/** The smallest single replacement that turns `a` into `b`, so text both share keeps its folds and scroll position. */
function minimalChange(a: string, b: string) {
  let start = 0;
  const max = Math.min(a.length, b.length);
  while (start < max && a.charCodeAt(start) === b.charCodeAt(start)) start++;
  let end = 0;
  while (end < max - start && a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)) end++;
  return { from: start, to: a.length - end, insert: b.slice(start, b.length - end) };
}

function PatchView() {
  const est = useStore((s) => s.est);
  const localNu = useStore((s) => s.localNu);
  const local = Object.keys(localNu).length > 0;
  const path = useStore((s) => s.workspace?.program.path);
  const [patch, setPatch] = useState<Patch | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"ok" | "failed" | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const original = useRef<string | null>(null);
  const dark = useEditorTheme(view);

  useEffect(() => {
    if (!est) {
      setPatch(null);
      setError("Sample P first.");
      return;
    }
    let cancelled = false;
    const t = setTimeout(
      async () => {
        try {
          let p: Patch;
          if (local) {
            // Bars edited separately need not sum to 1 until they are applied.
            const nus: Record<string, number[]> = {};
            for (const [view, raw] of Object.entries(localNu)) {
              const nu = normalize(raw);
              if (!nu) throw new Error(`ν for ${view} is 0 everywhere; give at least one value some probability.`);
              nus[view] = nu;
            }
            p = await api.previewPatch(nus);
          } else {
            p = await api.patch();
          }
          if (!cancelled) {
            setPatch(p);
            setError(null);
          }
        } catch (e) {
          if (!cancelled) setError((e as Error).message);
        }
      },
      local ? 50 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [est, localNu, local]);

  useEffect(() => {
    if (!patch || !host.current) return;
    if (view.current && original.current === patch.original) {
      // Change only what differs, so the folded unchanged lines and the scroll position stay put.
      const v = view.current;
      const doc = v.state.doc.toString();
      if (doc !== patch.source) v.dispatch({ changes: minimalChange(doc, patch.source) });
      return;
    }
    view.current?.destroy();
    original.current = patch.original;
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: patch.source,
        extensions: [
          basicSetup,
          python(),
          base,
          themeSlot.of(themeFor(dark)),
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": "Patched program P′, read-only" }),
          unifiedMergeView({
            original: patch.original,
            mergeControls: false,
            highlightChanges: false,
            collapseUnchanged: { margin: 3, minSize: 6 },
          }),
        ],
      }),
    });
    view.current = v;
    v.dispatch({ effects: EditorView.scrollIntoView(v.state.doc.length, { y: "end" }) });
  }, [patch]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => view.current?.destroy(), []);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 2500);
    return () => clearTimeout(t);
  }, [copied]);

  const copy = async () => {
    if (!patch) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(patch.source);
      ok = true;
    } catch {
      // navigator.clipboard is missing on plain-HTTP pages not on localhost; fall back to a selection copy.
      const ta = document.createElement("textarea");
      ta.value = patch.source;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      ta.remove();
    }
    setCopied(ok ? "ok" : "failed");
    announce(ok ? "Copied P′ to the clipboard" : "Couldn't copy. Select the text in the editor and copy it.");
  };

  const download = () => {
    if (!patch) return;
    const name = basename(path).replace(/\.scenic$/, "") + "_patched.scenic";
    const url = URL.createObjectURL(new Blob([patch.source], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    announce(`Downloaded ${name}`);
  };

  return (
    <>
      <div className="patch-head">
        {patch && !error ? (
          <span>
            <Hint tip={keepsTip(patch.M)}>Keeps {pct(1 / patch.M)} of scenes</Hint> ·{" "}
            <Hint tip={costTip(patch.M)}>≈ {iterations(patch.predicted_iters)}/scene</Hint>
            {local && <span className="muted"> · preview</span>}
          </span>
        ) : (
          <span className="muted">{error ? <MathText text={error} /> : "Loading…"}</span>
        )}
        <span className="buttons">
          <button disabled={!patch || !!error} onClick={copy}>
            {copied === "ok" ? "Copied ✓" : copied === "failed" ? "Couldn't copy" : "Copy"}
          </button>
          <button disabled={!patch || !!error} onClick={download}>
            Download
          </button>
        </span>
      </div>
      <div ref={host} className="editor patch" style={{ opacity: error ? 0.4 : 1 }} />
    </>
  );
}

