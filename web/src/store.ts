import { create } from "zustand";
import { ApiError } from "./api";
import type { ErrorInfo, Estimates, Job, ServerMessage, Validation, ViewErrorItem, ViewSpec, Workspace } from "./types";

export interface Draft {
  views: ViewSpec[];
  edited: string[];
  /** A stable React key per view, so removing a card doesn't hand its local state to the next one. */
  keys: string[];
}

export interface Selection {
  view: string;
  value: number;
}

export type ProgramTab = "P" | "P'";

interface Store {
  connected: boolean;
  workspace: Workspace | null;
  est: Estimates | null;
  dirty: boolean;
  programId: string | null;
  job: Job | null;
  /** Increments whenever a job finishes, so panels can refetch. */
  jobsFinished: number;
  validation: Validation | null;
  /** The views being edited; applied to the server with "Apply". */
  draft: Draft;
  draftDirty: boolean;
  viewErrors: ViewErrorItem[];
  /**
   * Per edited view, ν while a bar is dragged or while the view's bars are edited separately, before it is sent
   * to the server. While edited separately it need not sum to 1; lib/readout.ts normalizes it.
   */
  localNu: Record<string, number[]>;
  /** Views whose bars are edited separately: each bar on its own; applying rescales ν to sum to 1 and sends it. */
  nuLocked: string[];
  /** Per edited view, the ν's it had before each change, most recent last, for Undo; null when ν followed f#μ̂. */
  nuHistory: Record<string, (number[] | null)[]>;
  /**
   * The view whose ν chart is being edited (pointer over it, or keyboard focus in it). While set, the y axes of
   * that chart and of the P′ preview don't shrink, so they don't rescale under the user.
   */
  nuEngaged: string | null;
  /** A view value picked in the scene gallery's Show menu, which filters the gallery. */
  selection: Selection | null;
  notice: ErrorInfo | null;
  programError: ErrorInfo | null;
  /** A line of P to show in the editor; the nonce makes repeated requests for one line work. */
  reveal: { line: number; nonce: number } | null;
  /** Which program tab is shown, and whether P′ changed since it was last shown. */
  programTab: ProgramTab;
  patchUnseen: boolean;
  /** Work (program edits, views, ν) not saved or downloaded since the last open, load or save. */
  unsaved: boolean;
  /** The n and seed of the next Sample. */
  sampleN: number;
  seed: number;
  /** A short message for screen readers (job progress, copies), read by a polite live region. */
  announcement: string;
}

let nextKey = 0;
const newKey = () => `v${nextKey++}`;

/** A draft of these views, reusing the keys of same-named views in prev so their cards keep their state. */
export function draftOf(views: ViewSpec[], edited: string[], prev?: Draft): Draft {
  const free = new Map<string, string>();
  prev?.views.forEach((v, i) => free.has(v.name) || free.set(v.name, prev.keys[i]));
  const keys = views.map((v) => {
    const k = free.get(v.name);
    free.delete(v.name);
    return k ?? newKey();
  });
  return { views, edited, keys };
}

/** A key for a view added in the UI. */
export const freshKey = newKey;

const UNSAVED_KEY = "scenic-scope:unsaved";

/** Whether this tab had unsaved work before a reload (the server keeps the work across reloads; this keeps the flag). */
function unsavedBeforeReload(): boolean {
  try {
    return sessionStorage.getItem(UNSAVED_KEY) === "1";
  } catch {
    return false;
  }
}

export const useStore = create<Store>(() => ({
  connected: false,
  workspace: null,
  est: null,
  dirty: false,
  programId: null,
  job: null,
  jobsFinished: 0,
  validation: null,
  draft: { views: [], edited: [], keys: [] },
  draftDirty: false,
  viewErrors: [],
  localNu: {},
  nuLocked: [],
  nuHistory: {},
  nuEngaged: null,
  selection: null,
  notice: null,
  programError: null,
  reveal: null,
  programTab: "P",
  patchUnseen: false,
  unsaved: unsavedBeforeReload(),
  sampleN: 1000,
  seed: 0,
  announcement: "",
}));

useStore.subscribe((s, prev) => {
  if (s.unsaved === prev.unsaved) return;
  try {
    sessionStorage.setItem(UNSAVED_KEY, s.unsaved ? "1" : "0");
  } catch {
    // Storage can be unavailable (private windows, blocked site data); the flag just won't survive a reload.
  }
});

/** The labels of an edited or preview view, or undefined if there is none by that name. */
export function viewLabels(est: Estimates, view: string): string[] | undefined {
  return (est.marginals.find((m) => m.view === view) ?? est.previews.find((p) => p.name === view))?.labels;
}

export function revealLine(line: number) {
  setStore({ reveal: { line, nonce: Math.random() }, programTab: "P" });
}

export function showProgramTab(tab: ProgramTab) {
  setStore(tab === "P'" ? { programTab: tab, patchUnseen: false } : { programTab: tab });
}

export const setStore = useStore.setState;

export function announce(message: string) {
  // Clearing first makes a repeated message (e.g. "Copied") be read again.
  setStore({ announcement: "" });
  setTimeout(() => setStore({ announcement: message }), 50);
}

/** Note a change to the program, views or ν: it isn't saved, and P′ (if not on screen) has changed. */
export function markUnsaved({ patch = false } = {}) {
  const s = useStore.getState();
  if (!s.unsaved) setStore({ unsaved: true });
  if (patch && s.programTab !== "P'" && !s.patchUnseen) setStore({ patchUnseen: true });
}

/** Clear an error notice (not an info one), e.g. once the user does something that works. */
function clearErrorNotice() {
  const n = useStore.getState().notice;
  if (n && n.where !== "info") setStore({ notice: null });
}

export function onMessage(msg: ServerMessage) {
  const s = useStore.getState();
  switch (msg.type) {
    case "workspace": {
      const ws = msg.workspace;
      setStore({ workspace: ws });
      if (!s.draftDirty) setStore({ draft: draftOf(ws.views, ws.edited, s.draft), viewErrors: [] });
      if (!s.workspace || ws.seed !== s.workspace.seed) setStore({ seed: ws.seed });
      if (ws.n && (!s.workspace || ws.n !== s.workspace.n)) setStore({ sampleN: ws.n });
      break;
    }
    case "state": {
      const est = msg.state.n > 0 ? (msg.state as Estimates) : null;
      setStore({ est, dirty: msg.dirty, programId: msg.program_id });
      // Drop local, separately edited and undo state for a view or set of values that is no longer edited.
      const labelsKey = (e: Estimates | null, view: string) =>
        e?.marginals.find((m) => m.view === view)?.labels.join("\u0000");
      const same = (view: string) => labelsKey(est, view) !== undefined && labelsKey(est, view) === labelsKey(s.est, view);
      const local = Object.keys(s.localNu);
      const history = Object.keys(s.nuHistory);
      if (local.some((v) => !same(v)) || s.nuLocked.some((v) => !same(v)) || history.some((v) => !same(v))) {
        setStore({
          localNu: Object.fromEntries(Object.entries(s.localNu).filter(([v]) => same(v))),
          nuLocked: s.nuLocked.filter(same),
          nuHistory: Object.fromEntries(Object.entries(s.nuHistory).filter(([v]) => same(v))),
        });
      }
      if (s.nuEngaged !== null && !same(s.nuEngaged)) setStore({ nuEngaged: null });
      // Forget a selected bar whose view or value no longer exists.
      const sel = s.selection;
      if (sel) {
        const labels = est && viewLabels(est, sel.view);
        if (!labels || sel.value >= labels.length) setStore({ selection: null });
      }
      // P′ changes when an edited ν does (e.g. a workspace was loaded); flag the tab if it isn't showing. Not on
      // the first state after the page loads: nothing has changed since the user last saw it.
      const nuKey = (e: Estimates | null) => JSON.stringify(e?.marginals.map((m) => (m.nu_edited ? m.nu : null)) ?? null);
      if (s.est && est?.nu_edited && nuKey(est) !== nuKey(s.est) && s.programTab !== "P'") setStore({ patchUnseen: true });
      break;
    }
    case "job": {
      const prev = s.job;
      const job = msg.job;
      setStore({ job });
      const what = job?.kind === "validate" ? "P′" : "P";
      if (job?.running && !prev?.running) {
        setStore({ programError: null });
        clearErrorNotice();
        announce(`Sampling ${what}…`);
      }
      if (job && !job.running && prev?.running) {
        setStore({ jobsFinished: s.jobsFinished + 1 });
        if (!job.error) announce(`${job.stopped ? "Stopped" : "Done"} sampling ${what}: ${job.done.toLocaleString()} scenes.`);
      }
      if (job && !job.running && job.error && (prev?.running || prev === null)) report(job.error);
      break;
    }
    case "validation":
      setStore({ validation: msg.validation });
      break;
  }
}

/** Show an error where it belongs: the editor, the view cards, or the notice bar. */
export function report(info: ErrorInfo) {
  if (info.where === "program" && info.line) {
    setStore({ programError: info, programTab: "P" });
  } else if (info.where === "views" && (info.errors?.length || info.view)) {
    const draft = useStore.getState().draft;
    const errors = info.errors?.length
      ? info.errors
      : [{ index: draft.views.findIndex((v) => v.name === info.view), view: info.view ?? null, field: info.field ?? null, message: info.message }];
    setStore({ viewErrors: errors });
  } else {
    setStore({ notice: info });
  }
}

/**
 * Run a server command, reporting any error. Returns undefined on failure. A success clears an error left
 * by an earlier command, which would otherwise linger after the user has fixed it.
 */
export async function attempt<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    const r = await fn();
    clearErrorNotice();
    return r;
  } catch (e) {
    report(e instanceof ApiError ? e.info : { message: String(e) });
    return undefined;
  }
}
