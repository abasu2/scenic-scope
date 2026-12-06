import { useEffect, useRef, useState, type CSSProperties } from "react";
import { connect } from "./api";
import { NuCards } from "./components/NuChart";
import { PreviewCard } from "./components/PreviewChart";
import { ProgramPane } from "./components/ProgramPane";
import { MathText } from "./components/Math";
import { SceneGallery } from "./components/SceneGallery";
import { Splitter, useSplit } from "./components/Splitter";
import { TipLayer } from "./components/Tip";
import { Toolbar } from "./components/Toolbar";
import { ValidationPanel } from "./components/ValidationPanel";
import { ViewsPanel } from "./components/ViewsPanel";
import { onMessage, setStore, useStore } from "./store";

export function App() {
  useEffect(() => connect(onMessage, (connected) => setStore({ connected })), []);
  const announcement = useStore((s) => s.announcement);
  const layout = useRef<HTMLElement>(null);
  const [split, setSplit] = useSplit();
  return (
    <div className="app">
      <Toolbar />
      <Disconnected />
      <Notice />
      <main
        className="layout"
        ref={layout}
        // Scaled by 100: once one column sits at its minimum, a flex factor under 1 wouldn't fill the rest.
        style={{ "--left": `${split * 100}fr`, "--right": `${(1 - split) * 100}fr` } as CSSProperties}
      >
        <ProgramPane />
        <Splitter container={layout} split={split} onChange={setSplit} />
        <div className="side">
          <ViewsPanel />
          <NuCards />
          <PreviewCard />
          <ValidationPanel />
          <SceneGallery />
        </div>
      </main>
      <TipLayer />
      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
    </div>
  );
}

/** A banner while the server can't be reached; a brief gap while the page first connects doesn't show it. */
function Disconnected() {
  const connected = useStore((s) => s.connected);
  const everConnected = useRef(false);
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (connected) everConnected.current = true;
    const t = setTimeout(() => setLate(true), 1500);
    return () => clearTimeout(t);
  }, [connected]);
  if (connected || !(everConnected.current || late)) return null;
  return (
    <div className="notice" role="alert">
      <span>
        <b>Disconnected from the server.</b> Reconnecting… The program editor is read-only until it's back.
      </span>
    </div>
  );
}

function Notice() {
  const notice = useStore((s) => s.notice);
  const info = notice?.where === "info";
  // Confirmations go away on their own; errors stay until dismissed or until something works.
  useEffect(() => {
    if (!info) return;
    const t = setTimeout(() => setStore((s) => (s.notice === notice ? { notice: null } : {})), 6000);
    return () => clearTimeout(t);
  }, [notice, info]);
  if (!notice) return null;
  const message = notice.message.charAt(0).toUpperCase() + notice.message.slice(1);
  return (
    <div className={`notice${info ? " info" : ""}`} role={info ? "status" : "alert"}>
      <span>
        <MathText text={message} />
      </span>
      <button className="icon" aria-label="Dismiss" onClick={() => setStore({ notice: null })}>
        ×
      </button>
    </div>
  );
}
