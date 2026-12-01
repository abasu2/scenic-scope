// Shapes of the server's JSON (src/scenic_scope/server.py, Session.state()).

export interface Binding {
  name: string;
  expr: string;
}

/** A view: a form view (bindings + Python expression) or a source view (`param view_<name> = <expr>` in P). */
export interface ViewSpec {
  name: string;
  /** Form views only. */
  bindings?: Binding[];
  /** The Python expression of a form view, or the Scenic expression of a source view. */
  expr: string;
  values?: string[];
  bins?: number[];
  /** Source views only: defined in the program, at this param and line. */
  source?: boolean;
  param?: string;
  line?: number | null;
}

export interface Workspace {
  program: { source: string; path: string | null; mode2D: boolean; params: Record<string, unknown> };
  source_rev: number;
  views: ViewSpec[];
  /** The views whose ν is edited; the joint view of these is what P′ updates. */
  edited: string[];
  preview: string | null;
  seed: number;
  n: number;
}

export interface PreviewData {
  name: string;
  labels: string[];
  counts: number[];
  /** Counts of (f, g): one row per value of the joint view f (C order over its grid), one column per g value. */
  joint: number[][];
}

/** One edited view f_i: its f_i#μ̂ and the ν_i asked for it. */
export interface Marginal {
  view: string;
  labels: string[];
  counts: number[];
  p_hat: number[];
  ci_lo: number[];
  ci_hi: number[];
  supported: boolean[];
  /** The edited ν_i, or f_i#μ̂ while it isn't edited. */
  nu: number[];
  nu_edited: boolean;
  /** Labels where ν_i has mass but there are no samples. */
  blocked: string[];
}

/** The joint view f = (f_1, ..., f_k) over the grid of its values, flattened in C order. */
export interface Joint {
  shape: number[];
  counts: number[];
  p_hat: number[];
  /** The ν with every ν_i as marginal that is closest to f#μ̂; null when blocked or infeasible (k ≥ 2). */
  nu: number[] | null;
  w: number[] | null;
  a: number[] | null;
}

/** Session.state() once there are samples. */
export interface Estimates {
  n: number;
  seed: number;
  /** The edited views, in order. */
  views: string[];
  marginals: Marginal[];
  joint: Joint;
  M: number | null;
  acceptance: number | null;
  mean_iters_P: number;
  /** "view: label" (just "label" with one view) where some ν_i has mass but no samples. */
  blocked: string[];
  /** No distribution on the sampled combinations has every ν_i as marginal. */
  infeasible: boolean;
  nu_edited: boolean;
  previews: PreviewData[];
  preview_name: string | null;
  /** Client-side: a ν was sent and the joint fields above are from before it. */
  pending?: boolean;
}

export interface ViewErrorItem {
  index: number;
  view: string | null;
  field: string | null;
  message: string;
}

export interface ErrorInfo {
  message: string;
  where?: string;
  line?: number | null;
  column?: number | null;
  view?: string | null;
  field?: string | null;
  errors?: ViewErrorItem[];
}

export interface Job {
  kind: "sample" | "validate";
  running: boolean;
  done: number;
  target: number;
  elapsed: number;
  rate: number | null;
  stopped: boolean;
  error: ErrorInfo | null;
  /** What the job is doing before sampling, e.g. detecting a view's values. */
  note: string | null;
}

/** f_i#μ̂_{P′} for one edited view against its ν_i. */
export interface ValidationView {
  view: string;
  labels: string[];
  /** P′'s checked scenes with each value, or all its scenes for a value that isn't checked. */
  counts: number[];
  /** Whether the value had samples in P. p_hat and its CI are out of n_checked if so, else out of n. */
  checked: boolean[];
  p_hat: number[];
  ci_lo: number[];
  ci_hi: number[];
  nu: number[];
  /** null for a value that isn't checked. */
  nu_in_ci: (boolean | null)[];
}

export interface Validation {
  views: ValidationView[];
  n: number;
  /** P′'s scenes whose combination of values had samples in P: the ones compared with ν. */
  n_checked: number;
  target: number;
  mean_iters: number;
  predicted_iters: number;
  M: number;
}

export interface Patch {
  views: string[];
  source: string;
  block: string;
  first_line: number;
  nu: number[];
  M: number;
  predicted_iters: number;
  original: string;
}

export interface SceneObject {
  cls: string;
  x: number;
  y: number;
  heading: number;
  width: number;
  length: number;
  footprint: [number, number][];
  ego: boolean;
}

export interface Scene {
  index: number;
  objects: SceneObject[];
  args: Record<string, string>;
  values: Record<string, string>;
}

export interface MapData {
  layers: Record<string, number[][][]>;
  bounds: [number, number, number, number];
}

export type ServerMessage =
  | { type: "workspace"; workspace: Workspace }
  | { type: "state"; state: Estimates | { n: 0 }; dirty: boolean; program_id: string | null }
  | { type: "job"; job: Job | null }
  | { type: "validation"; validation: Validation | null };
