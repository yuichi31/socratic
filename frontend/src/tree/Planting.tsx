// The wait while a tree is planned.

import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { IconArrowLeft } from "../components/Icons";
import { NEW } from "../home/parts";
import { useView, useWorld } from "../world/World";

export function Planting({ goal, folderId = null, onBack, onReady }: { goal: string; folderId?: string | null; onBack: () => void; onReady: (treeId: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  const world = useWorld();
  useEffect(() => { world?.meet({ id: NEW, title: goal, tree: true, share: 0, open: 0, mended: 0 }); world?.promise(NEW, 1); }, [world, goal]);
  useView({ kind: "close", id: NEW });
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
    <main className={world ? "intake hall" : "intake"}>
      <header className="intake-head">
        <button type="button" className="icon-btn" aria-label="Back" onClick={onBack}><IconArrowLeft size={18} /></button>
        <span className="intake-topic">{goal}</span>
      </header>
      <div className="home-main">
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
              <h1 role="status">Working out what this rests on</h1>
              <p className="thinking big" aria-hidden="true"><i /><i /><i /></p>
            </>
          )}
        </div>
      </div>
      {world && <div className="colossus" data-stands={NEW} aria-hidden="true" />}
      </div>
    </main>
  );
}
