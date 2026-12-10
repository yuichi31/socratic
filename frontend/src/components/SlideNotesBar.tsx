import { useEffect, useState, type FormEvent } from "react";
import type { NotesMode } from "../protocol";
import {
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconFileText,
  IconPencil,
  IconPlus,
  IconTrash,
  IconX,
} from "./Icons";

interface Props {
  slideIndex: number;
  totalSlides: number;
  bullets: string[];
  notesMode: NotesMode;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onSaveBullets: (bullets: string[]) => Promise<void> | void;
  onChangeNotesMode: (mode: NotesMode) => void;
  onEditingChange?: (editing: boolean) => void;
}

/**
 * Per-slide point-form notes docked directly below the slide stage, plus a
 * quick toggle between Auto AI note-taking and Manual note-taking.
 * Avoids the `.badge` class so topbar mode indicators stay unique in tests.
 */
export function SlideNotesBar({
  slideIndex,
  totalSlides,
  bullets,
  notesMode,
  collapsed,
  onToggleCollapsed,
  onSaveBullets,
  onChangeNotesMode,
  onEditingChange,
}: Props) {
  const [draft, setDraft] = useState("");
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft("");
    setEditingIdx(null);
    setEditText("");
    onEditingChange?.(false);
  }, [slideIndex, onEditingChange]);

  const commit = async (next: string[]) => {
    setSaving(true);
    try {
      await onSaveBullets(next);
    } finally {
      setSaving(false);
    }
  };

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = draft.trim().replace(/^[-•*]\s+/, "").trim();
    if (!cleaned || saving) return;
    setDraft("");
    await commit([...bullets, cleaned]);
  };

  const startEdit = (idx: number) => {
    setEditingIdx(idx);
    setEditText(bullets[idx] ?? "");
    onEditingChange?.(true);
  };

  const cancelEdit = () => {
    setEditingIdx(null);
    setEditText("");
    onEditingChange?.(false);
  };

  const saveEdit = async (idx: number) => {
    const cleaned = editText.trim().replace(/^[-•*]\s+/, "").trim();
    setEditingIdx(null);
    setEditText("");
    onEditingChange?.(false);
    if (!cleaned) {
      await commit(bullets.filter((_, i) => i !== idx));
      return;
    }
    if (cleaned === bullets[idx]) return;
    await commit(bullets.map((b, i) => (i === idx ? cleaned : b)));
  };

  const deleteBullet = async (idx: number) => {
    if (saving) return;
    if (editingIdx === idx) cancelEdit();
    await commit(bullets.filter((_, i) => i !== idx));
  };

  if (totalSlides <= 0) return null;

  return (
    <section
      className={`slide-notes-card glass-surface ${collapsed ? "collapsed" : ""}`}
      aria-label={`Slide ${slideIndex + 1} notes`}
    >
      <div className="slide-notes-head">
        <button
          type="button"
          className="slide-notes-toggle"
          onClick={onToggleCollapsed}
          aria-expanded={!collapsed}
        >
          <IconFileText size={13} />
          <span>Slide {slideIndex + 1} notes</span>
          <span className="notes-count-pill">{bullets.length}</span>
          {collapsed ? <IconChevronDown size={13} /> : <IconChevronUp size={13} />}
        </button>

        <div className="notes-mode-switch" role="group" aria-label="Note-taking mode">
          <button
            type="button"
            className={notesMode === "auto" ? "on" : ""}
            aria-pressed={notesMode === "auto"}
            onClick={() => onChangeNotesMode("auto")}
            title="Auto AI note-taking: summarize takeaways into slide bullets as you study"
          >
            Auto AI
          </button>
          <button
            type="button"
            className={notesMode === "manual" ? "on" : ""}
            aria-pressed={notesMode === "manual"}
            onClick={() => onChangeNotesMode("manual")}
            title="Manual note-taking: pause AI Scribe calls so you can write your own notes"
          >
            Manual
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="slide-notes-body">
          {bullets.length > 0 ? (
            <ul className="slide-notes-list">
              {bullets.map((bullet, i) => (
                <li key={i} className="slide-note-item">
                  <span className="slide-note-dot" aria-hidden="true">•</span>
                  {editingIdx === i ? (
                    <form
                      className="slide-note-edit-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveEdit(i);
                      }}
                    >
                      <input
                        type="text"
                        value={editText}
                        autoFocus
                        aria-label={`Edit slide note ${i + 1}`}
                        onChange={(e) => setEditText(e.target.value)}
                        onFocus={() => onEditingChange?.(true)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            e.preventDefault();
                            cancelEdit();
                          }
                        }}
                      />
                      <button type="submit" className="icon-btn ghost small" aria-label="Save note">
                        <IconCheck size={12} />
                      </button>
                      <button type="button" className="icon-btn ghost small" aria-label="Cancel edit" onClick={cancelEdit}>
                        <IconX size={12} />
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="slide-note-text"
                        onClick={() => startEdit(i)}
                        title="Click to edit note"
                      >
                        {bullet}
                      </button>
                      <div className="slide-note-actions">
                        <button
                          type="button"
                          className="slide-note-act"
                          aria-label={`Edit bullet ${i + 1}`}
                          onClick={() => startEdit(i)}
                        >
                          <IconPencil size={11} />
                        </button>
                        <button
                          type="button"
                          className="slide-note-del"
                          aria-label={`Delete bullet ${i + 1}`}
                          onClick={() => void deleteBullet(i)}
                        >
                          <IconTrash size={11} />
                        </button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="slide-notes-empty muted small">
              {notesMode === "manual"
                ? "Manual mode — auto AI note-taking is off. Add your own bullet points below."
                : "No notes on this slide yet — add a bullet below or let the tutor summarize key takeaways."}
            </p>
          )}

          <form className="slide-notes-add" onSubmit={(e) => void handleAdd(e)}>
            <input
              type="text"
              value={draft}
              placeholder={`Add bullet note for slide ${slideIndex + 1}…`}
              aria-label={`Add bullet note for slide ${slideIndex + 1}`}
              onChange={(e) => setDraft(e.target.value)}
              onFocus={() => onEditingChange?.(true)}
              onBlur={() => {
                if (editingIdx === null) onEditingChange?.(false);
              }}
            />
            <button type="submit" className="ghost small" disabled={!draft.trim() || saving}>
              <IconPlus size={12} /> Add
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
