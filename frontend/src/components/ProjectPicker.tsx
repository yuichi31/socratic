import { useEffect, useState, type ChangeEvent, type DragEvent } from "react";
import { api, type Health, type ProjectSummary } from "../api";

interface Props {
  health: Health | null;
  darkMode: boolean;
  onToggleDark: () => void;
  onOpen: (projectId: string) => void;
}

const VALID_EXT = /\.(pdf|pptx|ppt|odp)$/i;

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Intuitive Apple-OS inspired topics dashboard:
 *   - Glass topbar with search, "+ New Topic" multi-file composer, and appearance toggle
 *   - Continue Learning hero for quick resume
 *   - Instant multi-file dropzone + renameable/deletable topic cards
 */
export function ProjectPicker({ health, darkMode, onToggleDark, onOpen }: Props) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [staged, setStaged] = useState<File[]>([]);
  const [customTitle, setCustomTitle] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listProjects().then(setProjects).catch((e) => setError(String(e)));
  }, []);

  const uploadBatch = async (files: File[], title?: string) => {
    if (files.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.uploadProject(files, title);
      onOpen(created.project_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const quickUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (list.length === 0) return;
    await uploadBatch(list);
  };

  const onDrop = async (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragging(false);
    const list = Array.from(e.dataTransfer.files).filter((f) => VALID_EXT.test(f.name));
    if (list.length === 0) {
      setError("Drop .pdf or .pptx slide files.");
      return;
    }
    if (composerOpen) {
      setStaged((prev) => [...prev, ...list]);
    } else {
      await uploadBatch(list);
    }
  };

  const addStaged = (e: ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (list.length) setStaged((prev) => [...prev, ...list]);
  };

  const moveStaged = (idx: number, delta: -1 | 1) => {
    setStaged((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      [copy[idx], copy[target]] = [copy[target], copy[idx]];
      return copy;
    });
  };

  const startRename = (p: ProjectSummary) => {
    setEditingId(p.project_id);
    setDraftTitle(p.title);
    setConfirmDeleteId(null);
  };

  const commitRename = async (id: string) => {
    const clean = draftTitle.trim();
    setEditingId(null);
    if (!clean) return;
    try {
      const updated = await api.renameProject(id, clean);
      setProjects((prev) => prev?.map((item) => (item.project_id === id ? updated : item)) ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const removeTopic = async (id: string) => {
    try {
      await api.deleteProject(id);
      setConfirmDeleteId(null);
      setProjects((prev) => prev?.filter((item) => item.project_id !== id) ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const normalized = query.trim().toLowerCase();
  const filtered = projects?.filter((p) => p.title.toLowerCase().includes(normalized)) ?? [];
  const featured = !normalized && projects && projects.length > 0 ? projects[0] : null;
  const gridItems = featured ? filtered.slice(1) : filtered;

  return (
    <div className={darkMode ? "dashboard dark-app" : "dashboard"}>
      <header className="dash-bar glass-surface">
        <div className="dash-brand">
          <h1>Socratic</h1>
          <span className="muted small">Interactive Professor</span>
        </div>
        <input
          type="search"
          className="dash-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search topics…"
          aria-label="Search topics"
        />
        <div className="dash-actions">
          <button
            type="button"
            className={composerOpen ? "ghost small active-pill" : "small"}
            onClick={() => setComposerOpen((o) => !o)}
          >
            {composerOpen ? "Close composer" : "+ Compose topic"}
          </button>
          <button
            type="button"
            className="ghost small"
            aria-pressed={darkMode}
            onClick={onToggleDark}
            title={darkMode ? "Switch to light mode" : "Switch to dark mode"}
          >
            {darkMode ? "Light" : "Dark"}
          </button>
        </div>
      </header>

      <main className="dash-main">
        {health && !health.llm_configured && (
          <div className="banner">
            No Gemini key configured: slides and the whiteboard work locally, but live narration and auto-naming wait for GEMINI_API_KEY in <code>.env</code>.
          </div>
        )}
        {error && (
          <div className="banner error" role="alert">
            <span>{error}</span>
            <button type="button" className="ghost small" onClick={() => setError(null)}>Dismiss</button>
          </div>
        )}

        <section
          className={`dropzone glass-surface ${busy ? "busy" : ""} ${dragging ? "dragging" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => void onDrop(e)}
        >
          <label className="dropzone-label">
            <div className="dropzone-copy">
              <strong>{busy ? "Preparing your lecture slides…" : "Drop PDF or PPTX files to start a topic"}</strong>
              <span className="muted small">
                {busy
                  ? "Merging slides and suggesting a topic title"
                  : "Upload one deck or select multiple files at once — topics are named automatically from your content."}
              </span>
            </div>
            <span className="upload-cta">{busy ? "Uploading…" : "Choose files"}</span>
            <input
              type="file"
              accept=".pdf,.pptx,.ppt,.odp"
              multiple
              onChange={(e) => void quickUpload(e)}
              disabled={busy}
              hidden
            />
          </label>
        </section>

        {composerOpen && (
          <section className="composer-drawer glass-surface" aria-label="Multi-file topic composer">
            <div className="composer-head">
              <div>
                <h2>Compose a multi-file topic</h2>
                <p className="muted small">Combine multiple decks in order, optionally name the topic, or let Socratic name it automatically.</p>
              </div>
              <label className="ghost-btn small">
                + Add files
                <input type="file" accept=".pdf,.pptx,.ppt,.odp" multiple onChange={addStaged} disabled={busy} hidden />
              </label>
            </div>

            <div className="composer-title-row">
              <input
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="Topic name (optional — leave blank to auto-name from file contents)"
                aria-label="Custom topic name"
                disabled={busy}
              />
            </div>

            {staged.length > 0 ? (
              <ol className="staged-list">
                {staged.map((f, idx) => (
                  <li key={`${f.name}:${idx}`} className="staged-item">
                    <span className="staged-index muted small">{idx + 1}.</span>
                    <span className="staged-name">{f.name}</span>
                    <span className="muted small">{formatBytes(f.size)}</span>
                    <div className="staged-controls">
                      <button type="button" className="ghost small" onClick={() => moveStaged(idx, -1)} disabled={idx === 0 || busy} aria-label="Move up">↑</button>
                      <button type="button" className="ghost small" onClick={() => moveStaged(idx, 1)} disabled={idx === staged.length - 1 || busy} aria-label="Move down">↓</button>
                      <button type="button" className="ghost small" onClick={() => setStaged((s) => s.filter((_, i) => i !== idx))} disabled={busy} aria-label="Remove file">×</button>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="muted small">No files queued yet — drop files above or click "+ Add files".</p>
            )}

            <div className="composer-footer">
              <button type="button" className="ghost small" onClick={() => { setStaged([]); setCustomTitle(""); }} disabled={busy}>
                Clear
              </button>
              <button
                type="button"
                disabled={busy || staged.length === 0}
                onClick={() => void uploadBatch(staged, customTitle)}
              >
                {busy ? "Creating topic…" : `Create topic (${staged.length} ${staged.length === 1 ? "file" : "files"})`}
              </button>
            </div>
          </section>
        )}

        {featured && (
          <section className="hero-card glass-surface" aria-label="Continue studying">
            <button type="button" className="hero-thumb" onClick={() => onOpen(featured.project_id)} aria-label={`Resume ${featured.title}`}>
              {featured.total_slides > 0 && (
                <img src={api.slideUrl(featured.project_id, featured.last_slide_index)} alt="" loading="lazy" />
              )}
              <span className="slide-pill">{featured.total_slides} slides</span>
            </button>
            <div className="hero-body">
              <span className="eyebrow">Continue Lecture</span>
              {editingId === featured.project_id ? (
                <form
                  className="inline-rename"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void commitRename(featured.project_id);
                  }}
                >
                  <input
                    autoFocus
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    onKeyDown={(e) => e.key === "Escape" && setEditingId(null)}
                    aria-label="Rename topic"
                  />
                  <button type="submit" className="small">Save</button>
                </form>
              ) : (
                <div className="hero-title-row">
                  <h2>{featured.title}</h2>
                  <button type="button" className="ghost small" onClick={() => startRename(featured)} title="Rename topic">
                    Rename
                  </button>
                </div>
              )}
              <p className="muted small hero-summary">
                {featured.rolling_summary
                  ? featured.rolling_summary
                  : `Currently on slide ${featured.last_slide_index + 1} of ${featured.total_slides}.`}
              </p>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{ width: `${Math.round(((featured.last_slide_index + 1) / Math.max(1, featured.total_slides)) * 100)}%` }}
                />
              </div>
              <div className="hero-meta">
                <span>Slide {featured.last_slide_index + 1} / {featured.total_slides}</span>
                {Boolean(featured.chapters_total) && (
                  <span>{featured.chapters_mastered}/{featured.chapters_total} chapters mastered</span>
                )}
                {featured.target_depth && <span>{featured.target_depth}</span>}
                {Boolean(featured.open_misconceptions) && (
                  <span>{featured.open_misconceptions} open gap{featured.open_misconceptions === 1 ? "" : "s"}</span>
                )}
              </div>
              <div className="hero-cta">
                <button type="button" onClick={() => onOpen(featured.project_id)}>
                  Resume Lecture →
                </button>
              </div>
            </div>
          </section>
        )}

        <section className="library-section">
          {projects && projects.length > 0 && (
            <div className="section-head">
              <h2>{normalized ? `Matching topics (${filtered.length})` : gridItems.length > 0 ? "All Topics" : ""}</h2>
            </div>
          )}

          {projects === null && (
            <div className="decks-grid">
              <div className="skeleton-card" />
              <div className="skeleton-card" />
              <div className="skeleton-card" />
            </div>
          )}

          {projects !== null && filtered.length === 0 && (
            <p className="muted empty-state">
              {normalized ? `No topics match "${query}".` : "No topics yet — drop your slides above to begin."}
            </p>
          )}

          <ul className="decks-grid">
            {gridItems.map((p) => {
              const pct = Math.round(((p.last_slide_index + 1) / Math.max(1, p.total_slides)) * 100);
              return (
                <li key={p.project_id} className="topic-card glass-surface">
                  <button type="button" className="topic-thumb" onClick={() => onOpen(p.project_id)}>
                    {p.total_slides > 0 ? (
                      <img src={api.slideUrl(p.project_id, 0)} alt="" loading="lazy" />
                    ) : (
                      <span className="muted small">Empty deck</span>
                    )}
                    <span className="slide-pill">{p.total_slides} slides</span>
                  </button>
                  <div className="topic-body">
                    {editingId === p.project_id ? (
                      <form
                        className="inline-rename"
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
                        <button type="submit" className="small">Save</button>
                      </form>
                    ) : (
                      <button type="button" className="topic-title" onClick={() => onOpen(p.project_id)}>
                        {p.title}
                      </button>
                    )}

                    <div className="progress-track">
                      <div className="progress-fill" style={{ width: `${pct}%` }} />
                    </div>

                    <div className="topic-foot">
                      <span className="muted small">
                        Slide {p.last_slide_index + 1}/{p.total_slides}
                        {p.chapters_total ? ` · ${p.chapters_mastered}/${p.chapters_total} ch` : ""}
                      </span>
                      <div className="topic-actions">
                        <button type="button" className="ghost small" onClick={() => startRename(p)}>
                          Rename
                        </button>
                        {confirmDeleteId === p.project_id ? (
                          <button type="button" className="danger small" onClick={() => void removeTopic(p.project_id)}>
                            Confirm
                          </button>
                        ) : (
                          <button type="button" className="ghost small" onClick={() => setConfirmDeleteId(p.project_id)}>
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </main>
    </div>
  );
}
