// Note lines for one slide: add, edit in place, remove. Used in the Notes panel and under the slide.

import { useEffect, useRef, useState } from "react";
import { IconX } from "../components/Icons";

const clean = (text: string) => text.trim().replace(/^[-•*]\s+/, "").trim();

export function SlideNotes({ slideIndex, bullets, onSave, onEditing }: {
  slideIndex: number;
  bullets: string[];
  onSave: (bullets: string[]) => Promise<void> | void;
  /** True while the student is writing, so the lesson doesn't move on. */
  onEditing?: (editing: boolean) => void;
}) {
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{ at: number; text: string } | null>(null);
  const editingRef = useRef(onEditing);
  editingRef.current = onEditing;

  useEffect(() => {
    setDraft("");
    setEditing(null);
    return () => editingRef.current?.(false);
  }, [slideIndex]);

  const commitEdit = () => {
    if (!editing) return;
    const text = clean(editing.text);
    const { at } = editing;
    setEditing(null);
    if (text !== bullets[at]) void onSave(text ? bullets.map((b, i) => (i === at ? text : b)) : bullets.filter((_, i) => i !== at));
  };

  return (
    <div className="slide-notes" onFocus={() => onEditing?.(true)} onBlur={() => onEditing?.(false)}>
      {bullets.length > 0 && (
        <ul className="bullets">
          {bullets.map((b, i) => (
            <li key={`${i}:${b}`}>
              {editing?.at === i ? (
                <input
                  autoFocus className="field" value={editing.text} aria-label={`Edit note ${i + 1}`}
                  onChange={(e) => setEditing({ at: i, text: e.target.value })} onBlur={commitEdit}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitEdit();
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      setEditing(null);
                    }
                  }}
                />
              ) : (
                <>
                  <button type="button" className="note-text" title="Edit" onClick={() => setEditing({ at: i, text: b })}>{b}</button>
                  <button type="button" className="icon-btn note-remove" aria-label={`Remove note ${i + 1}`} onClick={() => void onSave(bullets.filter((_, x) => x !== i))}>
                    <IconX size={14} />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <input
        className="field" value={draft} placeholder={`Add a note to slide ${slideIndex + 1}`} aria-label={`Add a note to slide ${slideIndex + 1}`}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !clean(draft)) return;
          e.preventDefault();
          void onSave([...bullets, clean(draft)]);
          setDraft("");
        }}
      />
    </div>
  );
}
