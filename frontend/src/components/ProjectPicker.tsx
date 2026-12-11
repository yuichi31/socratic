import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { LAST_PROJECT_KEY } from "../App";
import {
  api,
  DEPTHS,
  type Depth,
  type GenerationStatus,
  type Health,
  type LectureLength,
  type ProjectSummary,
} from "../api";
import {
  IconArrowRight,
  IconFilePlus,
  IconPaperclip,
  IconSparkles,
  IconUpload,
  IconX,
} from "./Icons";
import { Sidebar } from "./Sidebar";
import { ModelProfilePill } from "./ModelProfilePill";
import { LECTURE_READY_SLIDES } from "../progressive";

interface Props {
  health: Health | null;
  darkMode: boolean;
  onToggleDark: () => void;
  onOpen: (projectId: string) => void;
}

const SLIDE_EXT = /\.(pdf|pptx|ppt|odp)$/i;
/** The student picks a length; the professor picks the exact slide count within it. */
const LENGTHS: ReadonlyArray<{ id: LectureLength; label: string; hint: string }> = [
  { id: "short", label: "Short", hint: "5–10 slides · the essential idea and one real case" },
  { id: "medium", label: "Medium", hint: "10–20 slides · full lecture with context and real-world examples" },
  { id: "long", label: "Long", hint: "20–30 slides · history, connections, a case study per chapter" },
];
const GENERATION_POLL_MS = 1500;
const GENERATION_STEPS: ReadonlyArray<{ stage: GenerationStatus["stage"]; label: string }> = [
  { stage: "planning", label: "Plan: why, prerequisites, objectives" },
  { stage: "writing", label: "Write, draw and check each slide" },
  { stage: "saving", label: "Assemble the course" },
];

/** Where a lecture build is: the three stages, the current one's count, and elapsed time. */
function GenerationProgress({ status }: { status: GenerationStatus | null }) {
  const stage = status?.stage ?? "planning";
  const current = GENERATION_STEPS.findIndex((s) => s.stage === stage);
  const pct = status && status.total > 0 && stage === "writing" ? Math.round((status.done / status.total) * 100) : null;
  return (
    <div className="generation-progress" role="status" aria-live="polite">
      <ol className="generation-steps">
        {GENERATION_STEPS.map((step, i) => (
          <li key={step.stage} className={i < current ? "done" : i === current ? "active" : ""}>
            {step.label}
            {i === current && pct !== null && (
              <span className="muted">
                {" "}
                · {status?.done}/{status?.total}
              </span>
            )}
          </li>
        ))}
      </ol>
      {pct !== null && (
        <div className="generation-bar" aria-hidden="true">
          <span style={{ width: `${pct}%` }} />
        </div>
      )}
      <p className="tiny muted">
        {status?.message || "Designing the lecture"}
        {status ? ` · ${Math.round(status.elapsed_s)} s` : ""} · the lecture opens once its first {LECTURE_READY_SLIDES}{" "}
        slides are ready, and the rest are drawn while you learn
      </p>
    </div>
  );
}
const NOTES_EXT = /\.(md|markdown|txt)$/i;

const STARTER_PROMPTS: ReadonlyArray<{ label: string; prompt: string; depth: Depth }> = [
  {
    label: "Black-Scholes & Delta Hedging",
    depth: "math",
    prompt:
      "Explain the Black-Scholes option pricing intuition, dynamic delta-gamma hedging, and how implied volatility relates to realized variance.",
  },
  {
    label: "Transformer KV Cache & Decode",
    depth: "implementation",
    prompt:
      "Teach me Transformer causal self-attention, why KV caching removes redundant work during decode, and the memory-bandwidth tradeoff.",
  },
  {
    label: "Gradient Descent & Convexity",
    depth: "intuition",
    prompt:
      "Walk me through convex optimization, why L-smoothness caps step size at 2/L, and how condition numbers stretch convergence.",
  },
];

const SAMPLE_NOTES_TITLE = "Option Greeks & Delta Hedging";
const SAMPLE_NOTES_MD = `# Option Greeks & Dynamic Hedging

## Call & Put Payoff Structure
- European call payoff at expiry: max(S_T - K, 0)
- Put-Call Parity links C - P = S_0 - K * exp(-rT)
- Intrinsic value captures immediate exercise profit; time value captures optionality

## Delta & Gamma Risk
- Delta = dV / dS measures sensitivity to spot price changes
- Gamma = d^2V / dS^2 measures curvature and how fast Delta shifts
- Delta-neutral portfolios remain exposed to large moves via positive or negative Gamma

## Volatility Smile & Vega
- Vega measures sensitivity to implied volatility sigma
- Real-world equity markets exhibit skew because crash protection commands a premium
- Comparing implied volatility against realized volatility drives dispersion and gamma scalping

## Theta Decay Tradeoff
- Theta measures time decay as expiry approaches
- Under Black-Scholes neutrality, long Gamma benefits from big moves while paying daily Theta
- At-the-money options exhibit peak Gamma and steepest Theta right before expiration`;

function readLastProjectId(): string | null {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}

/**
 * Chat-app home page with persistent ~28-30% left topics sidebar,
 * central one-shot deck/notes generator omnibox, quick slide upload,
 * starter prompt chips, and Continue Lecture banner.
 */
export function ProjectPicker({ health, darkMode, onToggleDark, onOpen }: Props) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [prompt, setPrompt] = useState("");
  const [notes, setNotes] = useState("");
  const [notesOpen, setNotesOpen] = useState(false);
  const [customTitle, setCustomTitle] = useState("");
  const [depth, setDepth] = useState<Depth>("intuition");
  const [length, setLength] = useState<LectureLength>("medium");
  const [generation, setGeneration] = useState<GenerationStatus | null>(null);
  const mounted = useRef(true);
  const [busyMode, setBusyMode] = useState<"upload" | "generate" | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  const busy = busyMode !== null;

  useEffect(() => {
    api.listProjects().then(setProjects).catch((e) => setError(String(e)));
  }, []);

  const ACTIVE_GEN_KEY = "socratic:activeGeneration";
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  const pollGeneration = async (generationId: string, immediate = false) => {
    setBusyMode("generate");
    setError(null);
    sessionStorage.setItem(ACTIVE_GEN_KEY, generationId);
    try {
      let first = immediate;
      while (mounted.current) {
        if (!first) {
          await new Promise((resolve) => setTimeout(resolve, GENERATION_POLL_MS));
        }
        first = false;
        const status = await api.generationStatus(generationId);
        if (!mounted.current) return;
        setGeneration(status);
        // Open as soon as the first slides are saved; the rest keep being drawn while the student learns.
        if (status.ready && status.project_id) {
          sessionStorage.removeItem(ACTIVE_GEN_KEY);
          onOpenRef.current(status.project_id);
          return;
        }
        if (status.stage === "failed") {
          sessionStorage.removeItem(ACTIVE_GEN_KEY);
          throw new Error(status.error || "Generation failed");
        }
      }
    } catch (err) {
      sessionStorage.removeItem(ACTIVE_GEN_KEY);
      if (mounted.current) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mounted.current) {
        setBusyMode(null);
        setGeneration(null);
      }
    }
  };

  useEffect(() => {
    mounted.current = true;
    const activeId = sessionStorage.getItem(ACTIVE_GEN_KEY);
    if (activeId) {
      void pollGeneration(activeId, true);
    }
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const uploadBatch = async (files: File[], title?: string) => {
    if (files.length === 0) return;
    setBusyMode("upload");
    setError(null);
    try {
      const created = await api.uploadProject(files, title);
      onOpen(created.project_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMode(null);
    }
  };

  const quickUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (list.length === 0) return;
    await uploadBatch(list, customTitle.trim() || undefined);
  };

  const loadNotesFiles = async (files: File[]) => {
    if (files.length === 0) return;
    try {
      const contents = await Promise.all(files.map((f) => f.text()));
      const merged = contents.map((c) => c.trim()).filter(Boolean).join("\n\n");
      setNotes((prev) => (prev.trim() ? `${prev.trim()}\n\n${merged}` : merged));
      setNotesOpen(true);
      if (!customTitle.trim()) {
        const stem = files[0].name.replace(NOTES_EXT, "").replace(/[_-]+/g, " ").trim();
        if (stem) setCustomTitle(stem);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const onNotesInput = async (e: ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    await loadNotesFiles(list);
  };

  const onDrop = async (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragging(false);
    const dropped = Array.from(e.dataTransfer.files);
    const slideFiles = dropped.filter((f) => SLIDE_EXT.test(f.name));
    const noteFiles = dropped.filter((f) => NOTES_EXT.test(f.name));

    if (noteFiles.length > 0) {
      await loadNotesFiles(noteFiles);
    }
    if (slideFiles.length > 0) {
      await uploadBatch(slideFiles, customTitle.trim() || undefined);
      return;
    }
    if (slideFiles.length === 0 && noteFiles.length === 0) {
      setError("Drop .pdf / .pptx slide files or .md / .txt study notes.");
    }
  };

  const handleGenerate = async () => {
    const cleanPrompt = prompt.trim();
    const cleanNotes = notes.trim();
    if (!cleanPrompt && !cleanNotes) return;
    setBusyMode("generate");
    setError(null);
    try {
      const { generation_id } = await api.generateProject({
        prompt: cleanPrompt || undefined,
        notes: cleanNotes || undefined,
        title: customTitle.trim() || undefined,
        depth,
        length,
      });
      await pollGeneration(generation_id);
    } catch (err) {
      sessionStorage.removeItem(ACTIVE_GEN_KEY);
      if (mounted.current) {
        setError(err instanceof Error ? err.message : String(err));
        setBusyMode(null);
        setGeneration(null);
      }
    }
  };

  const handleRename = async (id: string, cleanTitle: string) => {
    try {
      const updated = await api.renameProject(id, cleanTitle);
      setProjects((prev) => prev?.map((item) => (item.project_id === id ? updated : item)) ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteProject(id);
      setProjects((prev) => prev?.filter((item) => item.project_id !== id) ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const resetDraft = () => {
    setPrompt("");
    setNotes("");
    setCustomTitle("");
    setNotesOpen(false);
    setError(null);
    promptRef.current?.focus();
  };

  const lastProjectId = readLastProjectId();
  const featured =
    projects && projects.length > 0
      ? (projects.find((p) => p.project_id === lastProjectId) ?? projects[0])
      : null;

  return (
    <div className={darkMode ? "app-shell dark-app" : "app-shell"}>
      <Sidebar
        projects={projects}
        activeId={null}
        lastProjectId={lastProjectId}
        darkMode={darkMode}
        onToggleDark={onToggleDark}
        onSelect={onOpen}
        onNewTopic={resetDraft}
        onRename={handleRename}
        onDelete={handleDelete}
        searchRef={searchRef}
      />

      <main
        className={`home-canvas ${dragging ? "dragging" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragging(false);
        }}
        onDrop={(e) => void onDrop(e)}
      >
        <div className="home-container">
          {health && !health.llm_configured && (
            <div className="banner">
              <span>
                No Gemini key configured: you can still upload <strong>PDF / PPTX decks</strong>; building a
                lecture from a topic or notes needs <code>GEMINI_API_KEY</code> in <code>.env</code>.
              </span>
            </div>
          )}

          {error && (
            <div className="banner error" role="alert">
              <span>{error}</span>
              <button type="button" className="ghost small" onClick={() => setError(null)}>
                Dismiss
              </button>
            </div>
          )}

          <header className="home-hero">
            <span className="eyebrow">Interactive Seminar Studio</span>
            <ModelProfilePill health={health} />
            <h1 className="home-title">What do you want to master today?</h1>
            <p className="home-sub muted">
              Build a lecture from a topic or your notes (why it matters, what you need to know first, worked
              examples and diagrams), or upload PDF / PPTX slides for a live Socratic seminar.
            </p>
          </header>

          <section className="omnibox-card glass-surface" aria-label="Create or generate a study seminar">
            <textarea
              ref={promptRef}
              className="omnibox-textarea"
              rows={3}
              value={prompt}
              disabled={busy}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && (prompt.trim() || notes.trim()) && !busy) {
                  e.preventDefault();
                  void handleGenerate();
                }
              }}
              placeholder="Ask Socratic to build a deck on any topic (e.g. 'Black-Scholes delta-gamma hedging'), or paste notes / upload slides below…"
              aria-label="Topic prompt for slide generation"
            />

            {notesOpen && (
              <div className="omnibox-notes-box">
                <div className="omnibox-notes-head">
                  <span className="small muted">Markdown / plain-text study notes</span>
                  <div className="omnibox-notes-actions">
                    <label className="omnibox-notes-file" title="Load .md or .txt notes file">
                      <IconUpload size={12} />
                      <span>Load .md / .txt</span>
                      <input
                        type="file"
                        accept=".md,.markdown,.txt"
                        multiple
                        onChange={(e) => void onNotesInput(e)}
                        disabled={busy}
                        hidden
                      />
                    </label>
                    <button
                      type="button"
                      className="ghost icon-btn tiny"
                      aria-label="Close notes input"
                      onClick={() => setNotesOpen(false)}
                    >
                      <IconX size={13} />
                    </button>
                  </div>
                </div>

                <input
                  className="omnibox-title-input"
                  value={customTitle}
                  disabled={busy}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="Topic title (optional — auto-inferred from notes or prompt)"
                  aria-label="Custom topic title"
                />

                <textarea
                  className="omnibox-notes-textarea mono"
                  rows={5}
                  value={notes}
                  disabled={busy}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={"# Core Section\n- Key principle or formula\n- Worked intuition or common pitfall"}
                  aria-label="Study notes content"
                />
              </div>
            )}

            <div className="omnibox-toolbar">
              <div className="omnibox-toolbar-left">
                <label className="omnibox-attach-btn" title="Upload one or more PDF / PPTX files">
                  <IconPaperclip size={14} />
                  <span>{busyMode === "upload" ? "Uploading…" : "Upload PDF / PPTX"}</span>
                  <input
                    type="file"
                    accept=".pdf,.pptx,.ppt,.odp"
                    multiple
                    onChange={(e) => void quickUpload(e)}
                    disabled={busy}
                    hidden
                  />
                </label>

                <button
                  type="button"
                  className={notesOpen ? "ghost small toggle-pill on" : "ghost small toggle-pill"}
                  aria-pressed={notesOpen}
                  disabled={busy}
                  onClick={() => setNotesOpen((v) => !v)}
                >
                  <IconFilePlus size={13} /> Paste notes
                </button>

                <label className="omnibox-select-wrap" title="Target depth">
                  <span className="muted tiny">Depth</span>
                  <select
                    value={depth}
                    disabled={busy}
                    onChange={(e) => setDepth(e.target.value as Depth)}
                    aria-label="Target depth"
                  >
                    {DEPTHS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="length-picker" role="radiogroup" aria-label="Lecture length">
                  {LENGTHS.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      role="radio"
                      aria-checked={length === l.id}
                      className={length === l.id ? "active" : ""}
                      title={l.hint}
                      disabled={busy}
                      onClick={() => setLength(l.id)}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                className="omnibox-submit"
                disabled={busy || (!prompt.trim() && !notes.trim())}
                onClick={() => void handleGenerate()}
              >
                <IconSparkles size={14} />
                <span>{busyMode === "generate" ? "Building lecture…" : "Build lecture"}</span>
                <IconArrowRight size={14} />
              </button>
            </div>

            {busyMode === "generate" && <GenerationProgress status={generation} />}
          </section>

          <div className="starter-chips" aria-label="Example topics">
            {STARTER_PROMPTS.map((item) => (
              <button
                key={item.label}
                type="button"
                className="ghost small starter-chip"
                disabled={busy}
                onClick={() => {
                  setPrompt(item.prompt);
                  setDepth(item.depth);
                  promptRef.current?.focus();
                }}
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              className="ghost small starter-chip notes-chip"
              disabled={busy}
              onClick={() => {
                setCustomTitle(SAMPLE_NOTES_TITLE);
                setNotes(SAMPLE_NOTES_MD);
                setNotesOpen(true);
              }}
            >
              Try sample Markdown notes
            </button>
          </div>

          {featured && (
            <section className="continue-strip glass-surface" aria-label="Continue studying">
              <button
                type="button"
                className="continue-thumb"
                onClick={() => onOpen(featured.project_id)}
                aria-label={`Resume ${featured.title}`}
              >
                {featured.total_slides > 0 && (
                  <img src={api.slideUrl(featured.project_id, featured.last_slide_index)} alt="" loading="lazy" />
                )}
                <span className="thumb-progress" aria-hidden="true">
                  <span
                    className="thumb-progress-fill"
                    style={{
                      width: `${Math.round(((featured.last_slide_index + 1) / Math.max(1, featured.total_slides)) * 100)}%`,
                    }}
                  />
                </span>
              </button>

              <div className="hero-body">
                <span className="eyebrow">Continue Lecture</span>
                <div className="hero-title-row">
                  <h2>{featured.title}</h2>
                </div>
                <div className="hero-meta mono">
                  <span>
                    Slide {featured.last_slide_index + 1}/{featured.total_slides}
                  </span>
                  {Boolean(featured.chapters_total) && (
                    <span>
                      {featured.chapters_mastered}/{featured.chapters_total} ch ·{" "}
                      {featured.readiness_score ?? featured.mastery_score ?? 0}% ready
                    </span>
                  )}
                  {featured.target_depth && <span className="meta-pill">{featured.target_depth}</span>}
                  {Boolean(featured.open_misconceptions) && (
                    <span className="meta-pill warn">
                      {featured.open_misconceptions} open gap{featured.open_misconceptions === 1 ? "" : "s"}
                    </span>
                  )}
                </div>
              </div>

              <button type="button" className="hero-resume-btn" onClick={() => onOpen(featured.project_id)}>
                Resume Lecture <IconArrowRight size={15} />
              </button>
            </section>
          )}
        </div>

        {dragging && (
          <div className="home-drop-overlay" aria-hidden="true">
            <div className="home-drop-badge glass-surface">
              <IconUpload size={20} />
              <span>Drop PDF / PPTX slides or .md / .txt notes</span>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
