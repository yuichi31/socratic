import { useCallback, useEffect, useState, type RefObject } from "react";
import { api, type ProjectSummary, type ReviewSummary } from "../api";
import {
  BrandMark,
  IconCheck,
  IconDownload,
  IconMoon,
  IconPencil,
  IconPlus,
  IconSearch,
  IconSun,
  IconTrash,
  IconX,
} from "./Icons";
import { ReviewSession } from "./ReviewSession";
import { hasThumbnail } from "../progressive";

interface Props {
  projects: ProjectSummary[] | null;
  activeId?: string | null;
  lastProjectId?: string | null;
  darkMode: boolean;
  onToggleDark: () => void;
  onSelect: (projectId: string) => void;
  onNewTopic: () => void;
  onRename: (projectId: string, title: string) => Promise<void> | void;
  onDelete: (projectId: string) => Promise<void> | void;
  onClose?: () => void;
  searchRef?: RefObject<HTMLInputElement>;
}

/**
 * Persistent ~28-30% chat-style left sidebar listing past study topics, readiness badges, search, and topic actions.
 */
export function Sidebar({
  projects,
  activeId,
  lastProjectId,
  darkMode,
  onToggleDark,
  onSelect,
  onNewTopic,
  onRename,
  onDelete,
  onClose,
  searchRef,
}: Props) {
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [dueTotal, setDueTotal] = useState<number | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);

  const refreshDue = useCallback(() => {
    api
      .reviewSummary()
      .then((summary: ReviewSummary) => setDueTotal(summary.due_total))
      .catch(() => setDueTotal(null));
  }, []);

  useEffect(() => {
    refreshDue();
  }, [refreshDue]);

  const normalized = query.trim().toLowerCase();
  const ordered = projects
    ? [...projects].sort((a, b) => {
        const focus = activeId || lastProjectId;
        if (focus) {
          if (a.project_id === focus && b.project_id !== focus) return -1;
          if (b.project_id === focus && a.project_id !== focus) return 1;
        }
        return 0;
      })
    : null;
  const filtered = ordered?.filter((p) => p.title.toLowerCase().includes(normalized)) ?? [];

  const totalOpenGaps = projects?.reduce((acc, p) => acc + (p.open_misconceptions ?? 0), 0) ?? 0;
  const rated = projects?.filter((p) => (p.chapters_total ?? 0) > 0) ?? [];
  const avgReadiness = rated.length
    ? Math.round(rated.reduce((acc, p) => acc + (p.readiness_score ?? p.mastery_score ?? 0), 0) / rated.length)
    : null;

  const startRename = (p: ProjectSummary) => {
    setEditingId(p.project_id);
    setDraftTitle(p.title);
    setConfirmDeleteId(null);
  };

  const commitRename = async (id: string) => {
    const clean = draftTitle.trim();
    setEditingId(null);
    if (!clean) return;
    await onRename(id, clean);
  };

  return (
    <aside className="studio-sidebar glass-surface" aria-label="Study topics sidebar">
      <div className="sidebar-top">
        <button type="button" className="sidebar-brand" onClick={onNewTopic} title="Go to Socratic home">
          <span className="brand-mark-wrap">
            <BrandMark size={20} />
          </span>
          <span className="sidebar-brand-name">Socratic</span>
        </button>

        <div className="sidebar-top-actions">
          <button
            type="button"
            className="ghost icon-btn theme-btn"
            aria-pressed={darkMode}
            onClick={onToggleDark}
            title={darkMode ? "Switch to light mode" : "Switch to dark mode"}
          >
            {darkMode ? <IconSun size={14} /> : <IconMoon size={14} />}
          </button>
          {onClose && (
            <button type="button" className="ghost icon-btn" onClick={onClose} aria-label="Close sidebar">
              <IconX size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="sidebar-new-row">
        <button type="button" className="sidebar-new-btn" onClick={onNewTopic}>
          <IconPlus size={14} /> New topic
        </button>
      </div>

      {dueTotal !== null && (
        <div className="sidebar-new-row">
          <button
            type="button"
            className={dueTotal > 0 ? "sidebar-due-pill due" : "sidebar-due-pill"}
            onClick={() => setReviewOpen(true)}
            title="Review the cards that are due across all topics"
          >
            Due today · {dueTotal}
          </button>
        </div>
      )}

      {reviewOpen && (
        <ReviewSession projectId={null} title="All topics" onClose={() => setReviewOpen(false)} onChanged={refreshDue} />
      )}

      <div className="sidebar-search-wrap">
        <IconSearch size={13} className="search-icon" />
        <input
          ref={searchRef}
          type="search"
          className="sidebar-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setQuery("");
              e.currentTarget.blur();
            }
          }}
          placeholder="Search topics…"
          aria-label="Search topics"
        />
        {!query && <kbd className="search-kbd" aria-hidden="true">/</kbd>}
      </div>

      {projects && projects.length > 0 && (
        <div className="sidebar-summary mono small">
          <span>{projects.length} topic{projects.length === 1 ? "" : "s"}</span>
          {avgReadiness !== null && <span className="sidebar-summary-pill ok">{avgReadiness}% ready</span>}
          {totalOpenGaps > 0 && <span className="sidebar-summary-pill warn">{totalOpenGaps} gap{totalOpenGaps === 1 ? "" : "s"}</span>}
        </div>
      )}

      <div className="sidebar-list-wrap">
        {projects === null && (
          <div className="sidebar-skeletons">
            <div className="skeleton-row" />
            <div className="skeleton-row" />
            <div className="skeleton-row" />
          </div>
        )}

        {projects !== null && filtered.length === 0 && (
          <p className="muted small sidebar-empty">
            {normalized ? `No topics matching "${query}"` : "No topics yet. Start in the prompt box on the right."}
          </p>
        )}

        <ul className="sidebar-list">
          {filtered.map((p) => {
            const isActive = p.project_id === activeId;
            const score = p.readiness_score ?? p.mastery_score ?? 0;
            const hasOutline = (p.chapters_total ?? 0) > 0;
            return (
              <li key={p.project_id} className={isActive ? "sidebar-item active" : "sidebar-item"}>
                {editingId === p.project_id ? (
                  <form
                    className="inline-rename sidebar-rename"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void commitRename(p.project_id);
                    }}
                  >
                    <input
                      autoFocus
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      onKeyDown={(e) => e.key === "Escape" && setEditingId(null)}
                      aria-label="Rename topic"
                    />
                    <button type="submit" className="icon-btn small" aria-label="Save title">
                      <IconCheck size={13} />
                    </button>
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      className="sidebar-item-main"
                      onClick={() => onSelect(p.project_id)}
                      aria-current={isActive ? "page" : undefined}
                    >
                      <span className="sidebar-thumb">
                        {hasThumbnail(p) ? (
                          <img src={api.slideUrl(p.project_id, p.last_slide_index)} alt="" loading="lazy" />
                        ) : (
                          <span className="mono tiny">0</span>
                        )}
                      </span>
                      <span className="sidebar-item-copy">
                        <span className="sidebar-item-title">{p.title}</span>
                        <span className="sidebar-item-meta mono">
                          <span>Slide {p.last_slide_index + 1}/{p.total_slides}</span>
                          {p.building_total != null && (
                            <span className="mini-score mid">Building {p.building_ready ?? 0}/{p.building_total}</span>
                          )}
                          {hasOutline && (
                            <span className={score >= 80 ? "mini-score ok" : score > 0 ? "mini-score mid" : "mini-score"}>
                              {score}%
                            </span>
                          )}
                          {(p.open_misconceptions ?? 0) > 0 && (
                            <span className="mini-score warn">{p.open_misconceptions} gap</span>
                          )}
                        </span>
                      </span>
                    </button>

                    <span className="sidebar-item-actions">
                      {p.total_slides > 0 && (
                        <a
                          className="ghost-btn icon-btn tiny"
                          href={api.exportDeckPdfUrl(p.project_id)}
                          download
                          aria-label={`Download ${p.title} PDF`}
                          title="Download slides PDF"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <IconDownload size={12} />
                        </a>
                      )}
                      <button
                        type="button"
                        className="ghost icon-btn tiny"
                        onClick={() => startRename(p)}
                        aria-label={`Rename ${p.title}`}
                        title="Rename"
                      >
                        <IconPencil size={12} />
                      </button>
                      {confirmDeleteId === p.project_id ? (
                        <button
                          type="button"
                          className="danger small sidebar-del-confirm"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            void onDelete(p.project_id);
                          }}
                        >
                          Del
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="ghost icon-btn tiny"
                          onClick={() => setConfirmDeleteId(p.project_id)}
                          aria-label={`Delete ${p.title}`}
                          title="Delete"
                        >
                          <IconTrash size={12} />
                        </button>
                      )}
                    </span>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </aside>
  );
}
