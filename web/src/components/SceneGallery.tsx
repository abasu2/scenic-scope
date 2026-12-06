import { useEffect, useId, useMemo, useRef, useState } from "react";
import { api, type ScenesSource } from "../api";
import { int } from "../lib/format";
import { setStore, useStore, viewLabels } from "../store";
import type { MapData, Scene, SceneObject } from "../types";
import { useDialog } from "./dialog";
import { M, MathText } from "./Math";
import { tip } from "./Tip";

const MAP_ID = "dmp-map";
const LAYER_CLASS: Record<string, string> = {
  roadRegion: "road",
  intersectionRegion: "intersection",
  shoulderRegion: "shoulder",
  sidewalkRegion: "sidewalk",
  crossingRegion: "crossing",
};

const SOURCES = [
  ["mu", "Original", <>From <M tex="P" /></>],
  ["muprime", "Reweighted", <>From <M tex="P" />, reweighted to preview <M tex="P'" /></>],
  ["pprime", "Patched", <>From <M tex="P'" /> (Check <M tex="P'" />)</>],
] as const;

/** Example scenes for a selected view value, from μ̂, μ̂′ (reweighted) or P′'s own samples. */
export function SceneGallery() {
  const est = useStore((s) => s.est);
  const selection = useStore((s) => s.selection);
  const programId = useStore((s) => s.programId);
  const jobsFinished = useStore((s) => s.jobsFinished);
  const hasValidation = useStore((s) => s.validation !== null);
  const [source, setSource] = useState<ScenesSource>("mu");
  const [shuffle, setShuffle] = useState(0);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [map, setMap] = useState<MapData | null>(null);
  const [open, setOpen] = useState<Scene | null>(null);
  const filterId = useId();

  const nuKey = source === "muprime" ? est?.joint.w?.join(",") : "";
  const ready = est !== null;
  const unchecked = source === "pprime" && !hasValidation;

  useEffect(() => {
    if (!programId) return;
    api.map().then(
      (r) => setMap(r.map),
      () => setMap(null),
    );
  }, [programId]);

  useEffect(() => {
    if (!ready) return;
    if (unchecked) {
      setScenes([]);
      setTotal(0);
      setError(null);
      return;
    }
    let cancelled = false;
    api
      .scenes({ source, view: selection?.view, value: selection?.value, count: 12, seed: shuffle })
      .then(
        (r) => {
          if (cancelled) return;
          setScenes(r.scenes);
          setTotal(r.total);
          setError(null);
        },
        (e) => !cancelled && setError((e as Error).message),
      );
    return () => {
      cancelled = true;
    };
  }, [ready, source, selection?.view, selection?.value, shuffle, programId, jobsFinished, nuKey, unchecked]);

  const classes = useMemo(() => {
    const seen = new Map<string, boolean>();
    for (const s of scenes) for (const o of s.objects) seen.set(o.ego ? `ego: ${o.cls}` : o.cls, o.ego);
    return [...seen].sort(([, a], [, b]) => Number(b) - Number(a));
  }, [scenes]);

  if (!est) return null;
  const filterViews = [
    ...est.marginals.map((m) => ({ view: m.view, labels: m.labels })),
    ...est.previews.map((p) => ({ view: p.name, labels: p.labels })),
  ];
  const selKey = selection && viewLabels(est, selection.view) ? `${selection.view}\u0000${selection.value}` : "";

  return (
    <section className="card" aria-labelledby="scenes-title">
      <div className="card-head">
        <h2 id="scenes-title">Example scenes</h2>
        <div className="buttons">
          <div className="segmented" role="group" aria-label="Which scenes">
            {SOURCES.map(([key, label, title]) => (
              <button
                key={key}
                className={source === key ? "on" : ""}
                aria-pressed={source === key}
                {...tip(title)}
                onClick={() => setSource(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <button onClick={() => setShuffle(shuffle + 1)}>
            Shuffle
          </button>
        </div>
      </div>
      <div className="gallery-filter">
        <label htmlFor={filterId} className="muted">
          Show
        </label>
        <select
          id={filterId}
          value={selKey}
          onChange={(e) => {
            const [view, value] = e.target.value.split("\u0000");
            setStore({ selection: e.target.value ? { view, value: Number(value) } : null });
          }}
        >
          <option value="">all scenes</option>
          {filterViews.map((f) => (
            <optgroup key={f.view} label={f.view}>
              {f.labels.map((l, k) => (
                <option key={k} value={`${f.view}\u0000${k}`}>
                  {f.view} = {l}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {!error && !unchecked && <span className="muted count">{int(total)} matching</span>}
      </div>
      {unchecked && (
        <div className="muted">
          Run <b>Check P′</b> first.
        </div>
      )}
      {error && (
        <div className="muted">
          <MathText text={error} />
        </div>
      )}
      {classes.length > 0 && !unchecked && !error && <ObjectLegend classes={classes} />}
      {map && <MapDefs map={map} />}
      <div className="gallery">
        {scenes.map((scene) => (
          <button
            key={`${source}-${scene.index}`}
            className="thumb"
            aria-label={`Scene ${scene.index}: ${valuesText(scene, ", ")}. Open`}
            onClick={() => setOpen(scene)}
          >
            <SceneSvg scene={scene} hasMap={map !== null} />
            <div className="thumb-label" aria-hidden>
              {valuesText(scene, " · ")}
            </div>
          </button>
        ))}
      </div>
      {open && <SceneModal scene={open} hasMap={map !== null} onClose={() => setOpen(null)} />}
    </section>
  );
}

function valuesText(scene: Scene, sep: string) {
  return Object.entries(scene.values)
    .map(([k, v]) => `${k} = ${v}`)
    .join(sep);
}

/** Which color is which kind of object in the scene drawings. */
function ObjectLegend({ classes }: { classes: [string, boolean][] }) {
  return (
    <div className="legend scene-legend" aria-label="Legend">
      {classes.map(([name, ego]) => (
        <span key={name} className="legend-item">
          <span className="swatch obj-swatch" style={{ color: ego ? "var(--accent)" : classColor(name) }} />
          {name}
        </span>
      ))}
    </div>
  );
}

function SceneModal({ scene, hasMap, onClose }: { scene: Scene; hasMap: boolean; onClose: () => void }) {
  const body = useRef<HTMLDivElement>(null);
  useDialog(body, onClose, { modal: true });
  const titleId = useId();
  const classes = useMemo(() => {
    const seen = new Map<string, boolean>();
    for (const o of scene.objects) seen.set(o.ego ? `ego: ${o.cls}` : o.cls, o.ego);
    return [...seen].sort(([, a], [, b]) => Number(b) - Number(a));
  }, [scene]);
  return (
    <div className="modal" onClick={onClose}>
      <div
        className="modal-body"
        ref={body}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="card-head">
          <h2 id={titleId}>Scene {scene.index}</h2>
          <button className="icon" aria-label="Close" onClick={onClose} data-autofocus>
            ×
          </button>
        </div>
        <ObjectLegend classes={classes} />
        <SceneSvg scene={scene} hasMap={hasMap} large />
        <table className="kv">
          <tbody>
            {Object.entries(scene.values).map(([k, v]) => (
              <tr key={`v-${k}`}>
                <th scope="row">{k}</th>
                <td>{v}</td>
              </tr>
            ))}
            {Object.entries(scene.args).map(([k, v]) => (
              <tr key={`a-${k}`}>
                <th scope="row" className="mono">
                  {k}
                </th>
                <td className="mono">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** The map's polygons, defined once and referenced by every scene drawing. */
function MapDefs({ map }: { map: MapData }) {
  const paths = useMemo(
    () =>
      Object.entries(map.layers).map(([name, polys]) => {
        let d = "";
        for (const rings of polys) {
          for (const ring of rings) {
            for (let i = 0; i < ring.length; i += 2) d += `${i === 0 ? "M" : "L"}${ring[i]} ${ring[i + 1]}`;
            d += "Z";
          }
        }
        return { name, d };
      }),
    [map],
  );
  return (
    <svg width={0} height={0} style={{ position: "absolute" }} aria-hidden>
      <defs>
        <g id={MAP_ID}>
          {paths.map(({ name, d }) => (
            <path key={name} d={d} className={`map ${LAYER_CLASS[name] ?? ""}`} fillRule="evenodd" />
          ))}
        </g>
      </defs>
    </svg>
  );
}

const PALETTE = ["#d97706", "#059669", "#7c3aed", "#db2777", "#0891b2", "#65a30d"];

function classColor(cls: string): string {
  let h = 0;
  for (const c of cls) h = (h * 31 + c.charCodeAt(0)) | 0;
  return PALETTE[Math.abs(h) % PALETTE.length];
}

function describe(o: SceneObject) {
  const deg = ((o.heading * 180) / Math.PI).toFixed(0);
  return `${o.ego ? "ego " : ""}${o.cls} at (${o.x.toFixed(1)}, ${o.y.toFixed(1)}), heading ${deg}°`;
}

/** A top-down drawing, framed on the objects. Scenic's y points up, so the drawing is flipped. */
function SceneSvg({ scene, hasMap, large }: { scene: Scene; hasMap: boolean; large?: boolean }) {
  const xs = scene.objects.flatMap((o) => o.footprint.map((p) => p[0]));
  const ys = scene.objects.flatMap((o) => o.footprint.map((p) => p[1]));
  // A scene with nothing to draw gets a small empty frame instead of an Infinity/NaN viewBox.
  let [x0, x1, y0, y1] = xs.length ? [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)] : [-5, 5, -5, 5];
  const size = Math.max(x1 - x0, y1 - y0, 3);
  const pad = Math.max(1, size * 0.15);
  const aspect = 4 / 3;
  let w = x1 - x0 + 2 * pad;
  let h = y1 - y0 + 2 * pad;
  if (w / h < aspect) w = h * aspect;
  else h = w / aspect;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  [x0, x1, y0, y1] = [cx - w / 2, cx + w / 2, cy - h / 2, cy + h / 2];
  const a11y = large
    ? { role: "img", "aria-label": scene.objects.length ? scene.objects.map(describe).join("; ") : "No objects" }
    : { "aria-hidden": true };
  return (
    <svg className={`scene${large ? " large" : ""}`} viewBox={`${x0} ${-y1} ${w} ${h}`} {...a11y}>
      <g transform="scale(1,-1)">
        {hasMap && <use href={`#${MAP_ID}`} />}
        {scene.objects.map((o, i) => (
          <SceneObj key={i} o={o} />
        ))}
      </g>
    </svg>
  );
}

function SceneObj({ o }: { o: SceneObject }) {
  const hx = -Math.sin(o.heading);
  const hy = Math.cos(o.heading);
  const r = o.length / 2;
  const deg = ((o.heading * 180) / Math.PI).toFixed(1);
  return (
    <g className={`obj${o.ego ? " ego" : ""}`} style={o.ego ? undefined : { color: classColor(o.cls) }}>
      <title>{`${o.ego ? "ego: " : ""}${o.cls}\n(${o.x.toFixed(2)}, ${o.y.toFixed(2)}), heading ${deg}°\n${o.width} × ${o.length}`}</title>
      <polygon points={o.footprint.map((p) => p.join(",")).join(" ")} vectorEffect="non-scaling-stroke" />
      <line x1={o.x} y1={o.y} x2={o.x + hx * r} y2={o.y + hy * r} vectorEffect="non-scaling-stroke" />
    </g>
  );
}
