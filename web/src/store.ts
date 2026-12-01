import { create } from "zustand";
import { ApiError } from "./api";
import type { ErrorInfo, Estimates, Job, ServerMessage, Validation, ViewErrorItem, ViewSpec, Workspace } from "./types";

export interface Draft {
  views: ViewSpec[];
  edited: string[];
}

export interface Selection {
  view: string;
  value: number;
}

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
   * Per edited view, ν while a bar is dragged or while the view is locked, before it is sent to the server.
   * While locked it need not sum to 1; lib/readout.ts normalizes it.
   */
  localNu: Record<string, number[]>;
  /** Views whose bars are locked: each bar is edited on its own; unlocking rescales ν to sum to 1 and sends it. */
  nuLocked: string[];
  /** A view value picked by clicking a bar, which filters the scene gallery. */
  selection: Selection | null;
  notice: ErrorInfo | null;
  programError: ErrorInfo | null;
  /** A line of P to show in the editor; the nonce makes repeated requests for one line work. */
  reveal: { line: number; nonce: number } | null;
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
  draft: { views: [], edited: [] },
  draftDirty: false,
  viewErrors: [],
  localNu: {},
  nuLocked: [],
  selection: null,
  notice: null,
  programError: null,
  reveal: null,
}));

/** The labels of an edited or preview view, or undefined if there is none by that name. */
export function viewLabels(est: Estimates, view: string): string[] | undefined {
  return (est.marginals.find((m) => m.view === view) ?? est.previews.find((p) => p.name === view))?.labels;
}

export function revealLine(line: number) {
  setStore({ reveal: { line, nonce: Math.random() } });
}

export const setStore = useStore.setState;

export function onMessage(msg: ServerMessage) {
  const s = useStore.getState();
  switch (msg.type) {
    case "workspace":
      setStore({ workspace: msg.workspace });
      if (!s.draftDirty) setStore({ draft: { views: msg.workspace.views, edited: msg.workspace.edited }, viewErrors: [] });
      break;
    case "state": {
      const est = msg.state.n > 0 ? (msg.state as Estimates) : null;
      setStore({ est, dirty: msg.dirty, programId: msg.program_id });
      // Drop local and locked edits made for a view or set of values that is no longer edited.
      const labelsKey = (e: Estimates | null, view: string) =>
        e?.marginals.find((m) => m.view === view)?.labels.join("\u0000");
      const same = (view: string) => labelsKey(est, view) !== undefined && labelsKey(est, view) === labelsKey(s.est, view);
      const local = Object.keys(s.localNu);
      if (local.some((v) => !same(v)) || s.nuLocked.some((v) => !same(v))) {
        setStore({
          localNu: Object.fromEntries(Object.entries(s.localNu).filter(([v]) => same(v))),
          nuLocked: s.nuLocked.filter(same),
        });
      }
      // Forget a selected bar whose view or value no longer exists.
      const sel = s.selection;
      if (sel) {
        const labels = est && viewLabels(est, sel.view);
        if (!labels || sel.value >= labels.length) setStore({ selection: null });
      }
      break;
    }
    case "job": {
      const prev = s.job;
      const job = msg.job;
      setStore({ job });
      if (job?.running && !prev?.running) setStore({ programError: null });
      if (job && !job.running && prev?.running) setStore({ jobsFinished: s.jobsFinished + 1 });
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
    setStore({ programError: info });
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

/** Run a server command, reporting any error. Returns undefined on failure. */
export async function attempt<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    report(e instanceof ApiError ? e.info : { message: String(e) });
    return undefined;
  }
}
