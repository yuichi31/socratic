import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { ReviewSession } from "./ReviewSession";

/** The deck's review entry points: cards due for this deck, and the Anki export. */
export function DeckReviewLinks({ projectId, title }: { projectId: string; title: string }) {
  const [due, setDue] = useState<number | null>(null);
  const [open, setOpen] = useState(false);

  const refresh = useCallback(() => {
    api
      .reviewSummary()
      .then((summary) => setDue(summary.by_project[projectId] ?? 0))
      .catch(() => setDue(null));
  }, [projectId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return (
    <div className="deck-review">
      <button type="button" className="ghost small" disabled={!due} onClick={() => setOpen(true)}>
        {due ? `Review ${due} due card${due === 1 ? "" : "s"}` : "No cards due"}
      </button>
      <a className="ghost-btn small" href={api.ankiUrl(projectId)} download>
        Export to Anki (.tsv)
      </a>
      {open && <ReviewSession projectId={projectId} title={title} onClose={() => setOpen(false)} onChanged={refresh} />}
    </div>
  );
}
