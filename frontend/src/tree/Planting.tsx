// The wait while a tree is planned.

import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { IconArrowLeft } from "../components/Icons";

export function Planting({ goal, folderId = null, onBack, onReady }: { goal: string; folderId?: string | null; onBack: () => void; onReady: (treeId: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  const plant = useCallback(() => {
    let wanted = true;
    setError(null);
    api.plantTree(goal, folderId).then((t) => wanted && onReady(t.tree_id)).catch((e) => wanted && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      wanted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onReady is a new function on every render
  }, [goal]);
  useEffect(() => {
    let undo: (() => void) | undefined;
    const soon = window.setTimeout(() => (undo = plant()), 0); // StrictMode mounts twice; plan it once
    return () => {
      window.clearTimeout(soon);
      undo?.();
    };
  }, [plant]);
  return (
    <main className="intake">
      <header className="intake-head">
        <button type="button" className="icon-btn" aria-label="Back" onClick={onBack}><IconArrowLeft size={18} /></button>
        <span className="intake-topic">{goal}</span>
      </header>
      <div className="intake-body">
        <div className="intake-stage">
          {error ? (
            <>
              <h1>The tree wasn't planned.</h1>
              <p className="lead">{error}</p>
              <button type="button" className="btn primary large" onClick={plant}>Try again</button>
            </>
          ) : (
            <>
              <svg className="seedling" viewBox="0 0 120 96" aria-hidden="true">
                <path d="M8 90c30-3 74 2 104-1" />
                <path className="stem" pathLength={1} d="M60 89C58 68 64 54 60 30" />
                <g transform="translate(60 52)"><path className="leaflet" d="M0 0C6-14 24-18 38-10 28 4 12 8 0 0Z" /></g>
                <g transform="translate(60.500 40) scale(-1 1)"><path className="leaflet two" d="M0 0C6-14 22-18 34-11 25 3 11 7 0 0Z" /></g>
              </svg>
              <h1 className="plan-line" role="status">Working out what this rests on.</h1>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
