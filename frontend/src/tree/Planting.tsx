// The wait while a tree is planned.

import { useCallback, useEffect, useState, type CSSProperties } from "react";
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
              <svg className="seedling" viewBox="0 0 120 84" aria-hidden="true">
                <path d="M4 80H116" />
                <path className="stem" pathLength={1} d="M24 80V66M24 54V50Q24 44 30 44H54Q60 44 60 38V34M96 80V66M96 54V50Q96 44 90 44H66Q60 44 60 38M60 80V66M60 54V34" />
                {[[24, 60], [60, 60], [96, 60], [60, 28]].map(([x, y], i) => <rect key={i} style={{ "--n": i } as CSSProperties} x={x - 6} y={y - 6} width={12} height={12} />)}
              </svg>
              <h1 className="plan-line" role="status">Working out what this rests on.</h1>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
