import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { REDO_MAX_CHARS, REDO_POLL_MS, redoOutcome } from "../slideRedo";
import { IconRedo } from "./Icons";

interface Props {
  projectId: string;
  index: number;
  /** Called once the redrawn slide is saved on the server, with that slide's index. */
  onRedrawn: (index: number) => void;
}

/** A redo in progress: which slide, and the generation to poll until it finishes. */
interface RedoRun {
  index: number;
  generationId: string;
}

/**
 * The "Redo slide" dock control: a small popover for an optional note ("what should change?"), then a
 * background redraw that is polled to the end. The redraw keeps going if the student turns to another
 * slide, and reports back through ``onRedrawn`` when it is saved.
 */
export function RedoSlideControl({ projectId, index, onRedrawn }: Props) {
  const menuRef = useRef<HTMLDivElement>(null);
  const onRedrawnRef = useRef(onRedrawn);
  onRedrawnRef.current = onRedrawn;
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [run, setRun] = useState<RedoRun | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  useEffect(() => {
    if (!run) return;
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const status = await api.generationStatus(run.generationId);
        if (cancelled) return;
        const outcome = redoOutcome(status);
        if (outcome === "running") {
          timer = window.setTimeout(poll, REDO_POLL_MS);
          return;
        }
        setRun(null);
        if (outcome === "done") onRedrawnRef.current(run.index);
        else setError(status.error || "Redrawing the slide failed.");
      } catch (err) {
        if (cancelled) return;
        setRun(null);
        setError(err instanceof Error ? err.message : String(err));
      }
    };
    timer = window.setTimeout(poll, REDO_POLL_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [run]);

  const start = async () => {
    setError(null);
    try {
      const { generation_id } = await api.redoSlide(projectId, index, note.trim());
      setOpen(false);
      setNote("");
      setRun({ index, generationId: generation_id });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="redo-menu-wrap" ref={menuRef}>
      <button
        type="button"
        className={open ? "ghost small toggle-pill on" : "ghost small toggle-pill"}
        aria-expanded={open}
        aria-haspopup="dialog"
        disabled={run !== null}
        onClick={() => {
          setOpen((o) => !o);
          setError(null);
        }}
        title="Draw this slide again, avoiding the problems the checks found"
      >
        <IconRedo size={14} /> Redo slide
      </button>
      {run && (
        <span className="redo-status" role="status" aria-live="polite">
          {run.index === index ? "Redrawing slide…" : `Redrawing slide ${run.index + 1}…`}
        </span>
      )}
      {open && (
        <form
          className="redo-popover glass-surface"
          role="dialog"
          aria-label="Redo this slide"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          <label className="redo-label" htmlFor="redo-request">
            What should change? <span className="muted">(optional)</span>
          </label>
          <textarea
            id="redo-request"
            className="redo-input"
            rows={3}
            maxLength={REDO_MAX_CHARS}
            value={note}
            placeholder='e.g. "simpler" or "use a different example"'
            onChange={(e) => setNote(e.target.value)}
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
            <button type="submit" className="small">
              Redo
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
