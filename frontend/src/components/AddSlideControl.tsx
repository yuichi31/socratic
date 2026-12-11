import { useEffect, useRef, useState } from "react";
import { api, type ExtraSlideInfo } from "../api";
import { REDO_MAX_CHARS, REDO_POLL_MS, redoOutcome } from "../slideRedo";
import { newestExtraAfter } from "../extraSlides";
import { IconSparkles } from "./Icons";

/** Matches the server's minimum request length for an extra slide. */
export const EXTRA_MIN_CHARS = 3;

interface Props {
  projectId: string;
  /** The deck slide the new slide will follow (0-based). */
  index: number;
  /** Called once the extra is saved, with the newest extra after that slide. */
  onAdded: (extra: ExtraSlideInfo | undefined) => void;
}

/**
 * "Add a slide…": a popover asking what the new slide should show, then a background build that is polled
 * to the end (the same pattern as "Redo slide"). The finished extra is handed back so the viewer can open it.
 */
export function AddSlideControl({ projectId, index, onAdded }: Props) {
  const menuRef = useRef<HTMLDivElement>(null);
  const onAddedRef = useRef(onAdded);
  onAddedRef.current = onAdded;
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false; // stop polling when the viewer goes away
    };
  }, []);

  useEffect(() => {
    setOpen(false);
    setError(null);
  }, [index, projectId]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onEsc);
    };
  }, [open]);

  const start = async () => {
    setError(null);
    setBusy(true);
    try {
      const { generation_id } = await api.createExtra(projectId, index, request.trim());
      setOpen(false);
      setRequest("");
      for (;;) {
        await new Promise((resolve) => window.setTimeout(resolve, REDO_POLL_MS));
        if (!alive.current) return;
        const status = await api.generationStatus(generation_id);
        const outcome = redoOutcome(status);
        if (outcome === "running") continue;
        if (outcome === "failed") throw new Error(status.error || "Making the slide failed.");
        const project = await api.getProject(projectId);
        onAddedRef.current(newestExtraAfter(project.extra_slides ?? [], index));
        break;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="redo-menu-wrap" ref={menuRef}>
      <button
        type="button"
        className={open ? "ghost small toggle-pill on" : "ghost small toggle-pill"}
        aria-expanded={open}
        aria-haspopup="dialog"
        disabled={busy}
        onClick={() => {
          setOpen((o) => !o);
          setError(null);
        }}
        title="Make an extra slide after this one, e.g. another worked example"
      >
        <IconSparkles size={14} /> Add a slide…
      </button>
      {busy && (
        <span className="redo-status" role="status" aria-live="polite">
          Making an extra slide…
        </span>
      )}
      {open && (
        <form
          className="redo-popover glass-surface"
          role="dialog"
          aria-label="Add a slide"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          <label className="redo-label" htmlFor="extra-request">
            What should the slide show?
          </label>
          <textarea
            id="extra-request"
            className="redo-input"
            rows={3}
            maxLength={REDO_MAX_CHARS}
            value={request}
            placeholder='e.g. "another worked example with a put"'
            onChange={(e) => setRequest(e.target.value)}
          />
          {error && (
            <p className="redo-error" role="alert">
              {error}
            </p>
          )}
          <div className="redo-actions">
            <button type="button" className="ghost small" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="small" disabled={request.trim().length < EXTRA_MIN_CHARS}>
              Add
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
