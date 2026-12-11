import { lazy, Suspense, useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import {
  api, type ExtraSlideInfo, type Health, type ItemSubmission, type ProjectSummary, type PublicAssignment,
} from "../api";
import type { NotesMode } from "../protocol";
import { useProject } from "../session/useProject";
import { useTutorSession, VOICE_OPTIONS } from "../session/useTutorSession";
import { AssignmentPanel } from "./assignment/AssignmentPanel";
import { Composer } from "./Composer";
import { CoursePanel } from "./CoursePanel";
import {
  IconArrowLeft,
  IconBook,
  IconFileText,
  IconKeyboard,
  IconMessage,
  IconMic,
  IconMinimize,
  IconMoon,
  IconPencil,
  IconSidebar,
  IconSparkles,
  IconSun,
  IconVolume,
  IconX,
  SoundWave,
} from "./Icons";
import { JobChips, StatsBadge } from "./SessionMeters";
import { Sidebar } from "./Sidebar";
import { SlideNotesBar } from "./SlideNotesBar";
import { SlideViewer } from "./SlideViewer";
import { BuildStatusLine } from "./BuildStatusLine";
import { BUILD_POLL_MS, isPending, shouldPollBuild } from "../progressive";
import { TranscriptPanel } from "./TranscriptPanel";
import { WhiteboardDrawer } from "./WhiteboardDrawer";
import { ModelProfilePill } from "./ModelProfilePill";

// The Notes tab pulls in a Markdown renderer; load it on first use.
const NotesPanel = lazy(() => import("./NotesPanel").then((m) => ({ default: m.NotesPanel })));

const MODE_LABEL: Record<string, string> = {
  CALIBRATE: "Getting to know you",
  EXPLAIN: "Explaining",
  SOCRATIC_PROBE: "Asking you",
  WHITEBOARD_CRITIQUE: "Reviewing your sketch",
  ASSIGNMENT_DEBRIEF: "Debriefing",
};

const SPLIT_KEY = "socratic:splitPct";
const DEFAULT_SPLIT = 60;

function readSplitPct(): number {
  try {
    const val = Number(localStorage.getItem(SPLIT_KEY));
    if (Number.isFinite(val) && val >= 42 && val <= 76) return val;
  } catch {
    /* ignore */
  }
  return DEFAULT_SPLIT;
}

type Tab = "conversation" | "course" | "notes" | "assignment";

interface Props {
  projectId: string;
  health: Health | null;
  darkMode: boolean;
  onToggleDark: () => void;
  onBack: () => void;
  onSelectProject?: (projectId: string) => void;
}

function formatRate(rate: number): string {
  return `${rate.toFixed(2).replace(/\.00$/, ".0").replace(/(\.\d)0$/, "$1")}×`;
}

function formatDuration(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

const SHORTCUTS: ReadonlyArray<{ keys: string[]; label: string }> = [
  { keys: ["Hold Space"], label: "Push to talk (mic stays off until held)" },
  { keys: ["←", "→"], label: "Previous / next slide" },
  { keys: ["L"], label: "Toggle professor-led Auto-flip" },
  { keys: ["G"], label: "Toggle slide filmstrip" },
  { keys: ["A"], label: "Annotate directly on slide" },
  { keys: ["W"], label: "Open / close Excalidraw whiteboard" },
  { keys: ["M"], label: "Toggle hands-free mic (VAD)" },
  { keys: ["/"], label: "Focus question bar" },
  { keys: ["F"], label: "Focus mode (expand slides)" },
  { keys: ["D"], label: "Switch Obsidian dark / light mode" },
  { keys: ["?"], label: "Show or hide this shortcuts guide" },
  { keys: ["Esc"], label: "Cancel voice / close active overlay" },
];

/**
 * Editorial Academic Studio study workspace:
 *   - Streamlined topbar with voice+speed+auto audio cluster, connection state, and shortcuts
 *   - Collapsible slide-over topics sidebar
 *   - Resizable split workspace (slide stage + per-slide notes on left, glass seminar workspace on right)
 *   - Slide-scoped Excalidraw & bi-directional Zoom-style annotation overlay
 */
export function StudyView({ projectId, health, darkMode, onToggleDark, onBack, onSelectProject }: Props) {
  const [tab, setTab] = useState<Tab>("conversation");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [boardOpen, setBoardOpen] = useState(false);
  const [annotating, setAnnotating] = useState(false);
  const [filmstripOpen, setFilmstripOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [splitPct, setSplitPct] = useState<number>(readSplitPct);
  const [resizing, setResizing] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [hideSlide, setHideSlide] = useState(false);
  const [assignmentRecording, setAssignmentRecording] = useState(false);
  const [notesCollapsed, setNotesCollapsed] = useState(false);
  const [editingSlideNotes, setEditingSlideNotes] = useState(false);
  const [slideNotesOverride, setSlideNotesOverride] = useState<Record<string, string[]> | null>(null);
  const [notesModeOverride, setNotesModeOverride] = useState<NotesMode | null>(null);
  const [pttSeconds, setPttSeconds] = useState(0);
  const [titleOverride, setTitleOverride] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const panesRef = useRef<HTMLElement>(null);
  const composerInputRef = useRef<HTMLInputElement>(null);

  const autoFlipPaused =
    annotating || boardOpen || sidebarOpen || shortcutsOpen || tab === "assignment" || editingSlideNotes || hideSlide;
  // Recap quizzes are due at breakpoints; ``holdForward`` is read through a ref because the
  // gate needs course data, which is loaded after the session hook.
  const holdForwardRef = useRef<(from: number) => boolean>(() => false);
  const holdForward = useCallback((from: number) => holdForwardRef.current(from), []);
  const session = useTutorSession(projectId, {
    llmConfigured: Boolean(health?.llm_configured),
    autoFlipPaused,
    holdForward,
  });
  const course = useProject(projectId);
  const { view } = session;

  const open: PublicAssignment | undefined = course.assignments.find((a) => a.assignment_id === openId);

  // --- recap gate: at a breakpoint, the next move opens that span's recap quiz first ---
  const recapsSeen = useRef<Set<number>>(new Set()); // breakpoints already opened this visit
  const [recapWait, setRecapWait] = useState<number | null>(null); // breakpoint whose recap is still being written
  const [recapError, setRecapError] = useState<string | null>(null);
  // Slides still being drawn: a move to one is held, and continues when it is saved.
  const pendingSlides = course.project?.pending_slides;
  const [waitingSlide, setWaitingSlide] = useState<number | null>(null);
  const breakpoints = new Set((course.project?.syllabus ?? []).flatMap((c) => c.recap_after ?? []));
  const recapAt = (slide: number) =>
    course.assignments.filter((a) => a.kind === "recap" && a.slide_range?.[1] === slide).at(-1);
  const latestRecapJob = [...view.jobs].reverse().find((j) => j.kind === "prepare_recap");
  const recapPreparing = latestRecapJob?.status === "dispatched";
  const recapJobFailed = latestRecapJob?.status === "failed" || latestRecapJob?.status === "cancelled";
  const holdForRecap = (from: number): boolean => {
    if (!breakpoints.has(from) || recapsSeen.current.has(from)) return false;
    const recap = recapAt(from);
    if (recap && recap.status === "open") {
      recapsSeen.current.add(from);
      setOpenId(recap.assignment_id);
      setTab("assignment");
      return true;
    }
    if (!recap && recapPreparing) {
      recapsSeen.current.add(from);
      setRecapError(null);
      setRecapWait(from);
      setOpenId(null);
      setTab("assignment");
      return true;
    }
    return false;
  };
  const holdForUnbuiltSlide = (from: number): boolean => {
    if (!isPending(from + 1, pendingSlides)) return false;
    setWaitingSlide(from + 1);
    return true;
  };
  // The recap gate runs first, then the drawing gate.
  holdForwardRef.current = (from: number) => holdForRecap(from) || holdForUnbuiltSlide(from);
  // The slide the student was held on is saved: continue there (with auto-flip on), or just drop the notice.
  useEffect(() => {
    if (waitingSlide === null) return;
    if (view.slideIndex !== waitingSlide - 1) {
      setWaitingSlide(null); // the student moved elsewhere in the meantime
      return;
    }
    if (isPending(waitingSlide, pendingSlides)) return;
    setWaitingSlide(null);
    if (session.autoFlip) session.goToSlide(waitingSlide);
  }, [waitingSlide, pendingSlides, view.slideIndex, session.autoFlip, session.goToSlide]);
  const waitingRecap = recapWait === null ? undefined : recapAt(recapWait);
  const { refresh: refreshCourse } = course;
  useEffect(() => {
    if (recapWait === null) return;
    if (waitingRecap) {
      setRecapError(null);
      setOpenId(waitingRecap.assignment_id);
      setRecapWait(null);
      return;
    }
    if (recapJobFailed) {
      setRecapError("The recap questions couldn't be written.");
      return;
    }
    if (recapPreparing) return;
    let cancelled = false;
    void (async () => {
      try {
        await refreshCourse();
        const list = await api.listAssignments(projectId);
        if (cancelled) return;
        const found = list.filter((a) => a.kind === "recap" && a.slide_range?.[1] === recapWait).at(-1);
        if (found) {
          setRecapError(null);
          setOpenId(found.assignment_id);
          setRecapWait(null);
        } else {
          setRecapError("The recap questions couldn't be written.");
        }
      } catch {
        if (!cancelled) setRecapError("The recap questions couldn't be written.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [recapWait, waitingRecap, recapPreparing, recapJobFailed, projectId, refreshCourse]);
  const retryRecap = async (slide: number) => {
    setRecapError(null);
    try {
      const recap = await api.createRecap(projectId, slide);
      await course.refresh();
      setOpenId(recap.assignment_id);
      setRecapWait(null);
    } catch (err) {
      setRecapError(err instanceof Error ? err.message : String(err));
    }
  };
  // The professor finished the last slide: its recap (if any) opens without a next move.
  const lastSlide = view.totalSlides > 0 && view.slideIndex === view.totalSlides - 1;
  const turnsAtArrival = useRef(0);
  useEffect(() => {
    turnsAtArrival.current = view.turnsCompleted;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the slide changes
  }, [view.slideIndex]);
  useEffect(() => {
    const taughtHere = view.turnsCompleted > turnsAtArrival.current;
    if (lastSlide && taughtHere && !view.thinking && !session.speaking) holdForwardRef.current(view.slideIndex);
  }, [lastSlide, view.turnsCompleted, view.thinking, session.speaking, view.slideIndex]);
  const displayTitle = titleOverride ?? (view.title || "…");
  const activeVoiceLabel = VOICE_OPTIONS.find((v) => v.id === session.voice)?.label ?? session.voice;

  useEffect(() => {
    if (!sidebarOpen) return;
    api.listProjects().then(setProjects).catch(() => undefined);
  }, [sidebarOpen]);

  // The tutor's tools and background jobs change calibration, depth, misconceptions,
  // notes and fact-checks: refresh after each turn and each finished job.
  const { refresh } = course;
  useEffect(() => {
    if (view.turnsCompleted > 0 || view.jobsFinished > 0) refresh().catch(() => undefined);
  }, [view.turnsCompleted, view.jobsFinished, refresh]);

  // A lecture still being drawn: refresh its slides until the build ends (the last refresh clears it).
  const building = shouldPollBuild(course.project);
  useEffect(() => {
    if (!building) return;
    const timer = window.setInterval(() => {
      refresh().catch(() => undefined);
    }, BUILD_POLL_MS);
    return () => window.clearInterval(timer);
  }, [building, refresh]);
  // --- extra slides: the one the student has open (it belongs to a deck slide and closes when they move) ---
  const [openExtraId, setOpenExtraId] = useState<string | null>(null);
  const openExtra = course.project?.extra_slides?.find((e) => e.extra_id === openExtraId) ?? null;
  useEffect(() => {
    if (openExtra && openExtra.after_index !== view.slideIndex) setOpenExtraId(null);
  }, [openExtra, view.slideIndex]);
  const openExtraSlide = useCallback((extraId: string) => {
    setOpenExtraId(extraId);
    session.viewExtra(extraId);
  }, [session]);
  const closeExtraSlide = useCallback(() => {
    setOpenExtraId(null);
    session.viewExtra(null);
  }, [session]);
  // The tutor's background job made an extra: refresh the deck's list and open it if it follows this slide.
  const { latestExtra } = view;
  useEffect(() => {
    if (!latestExtra) return;
    void refreshCourse().then(() => {
      if (latestExtra.afterIndex === view.slideIndex) openExtraSlide(latestExtra.extraId);
    }).catch(() => undefined);
    // only react to new announcements, not to later slide moves
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestExtra]);
  const extraAdded = useCallback((extra: ExtraSlideInfo | undefined) => {
    void refreshCourse().catch(() => undefined);
    if (extra) openExtraSlide(extra.extra_id);
  }, [openExtraSlide, refreshCourse]);

  useEffect(() => {
    setSlideNotesOverride(null);
    setNotesModeOverride(null);
  }, [course.project]);

  const effectiveNotesMode: NotesMode = notesModeOverride ?? course.project?.notes_mode ?? "auto";
  const effectiveSlideNotes: Record<string, string[]> = slideNotesOverride ?? course.project?.slide_notes ?? {};
  const activeSlideBullets: string[] = effectiveSlideNotes[String(view.slideIndex)] ?? [];

  const handleSaveSlideBullets = useCallback(async (bullets: string[]) => {
    const idx = view.slideIndex;
    setSlideNotesOverride((prev) => ({
      ...(prev ?? course.project?.slide_notes ?? {}),
      [String(idx)]: bullets,
    }));
    try {
      const res = await api.saveSlideNotes(projectId, idx, bullets);
      setSlideNotesOverride(res.slide_notes);
      void refresh().catch(() => undefined);
    } catch {
      setSlideNotesOverride(null);
    }
  }, [course.project?.slide_notes, projectId, refresh, view.slideIndex]);

  const handleNotesModeChange = useCallback(async (nextMode: NotesMode) => {
    setNotesModeOverride(nextMode);
    session.setNotesModePreference(nextMode);
    try {
      await api.setNotesMode(projectId, nextMode);
      void refresh().catch(() => undefined);
    } catch {
      setNotesModeOverride(null);
    }
  }, [projectId, refresh, session]);

  // Sketching puts the tutor in WHITEBOARD_CRITIQUE; opening the board to show a
  // tutor diagram doesn't.
  const [critiquing, setCritiquing] = useState(false);
  const openBoard = useCallback(() => {
    setAnnotating(false);
    setBoardOpen(true);
    setCritiquing(true);
    session.setMode("WHITEBOARD_CRITIQUE");
  }, [session]);
  const closeBoard = useCallback(() => {
    setBoardOpen(false);
    if (critiquing) session.setMode("EXPLAIN");
    setCritiquing(false);
  }, [session, critiquing]);
  const toggleAnnotate = useCallback(() => {
    setAnnotating((prev) => {
      const next = !prev;
      if (next) {
        setBoardOpen(false);
        setCritiquing(false);
        session.setMode("WHITEBOARD_CRITIQUE");
      } else {
        session.setMode("EXPLAIN");
      }
      return next;
    });
  }, [session]);

  useEffect(() => {
    if (view.pendingDiagrams.length > 0) {
      setAnnotating(false);
      setBoardOpen(true);
    }
  }, [view.pendingDiagrams.length]);
  useEffect(() => {
    if (tab !== "assignment") {
      setHideSlide(false);
      setAssignmentRecording(false);
    }
  }, [tab]);

  useEffect(() => {
    if (session.ptt !== "recording") {
      setPttSeconds(0);
      return;
    }
    const started = Date.now();
    const id = window.setInterval(() => {
      setPttSeconds(Math.floor((Date.now() - started) / 1000));
    }, 200);
    return () => window.clearInterval(id);
  }, [session.ptt]);

  const { isPttHeld, startPushToTalk, stopPushToTalk, cancelPushToTalk, toggleMic, autoFlip, setAutoFlip } = session;

  // Global keyboard shortcuts & Space push-to-talk (disabled while typing or while Excalidraw owns the canvas).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing =
        t instanceof HTMLInputElement ||
        t instanceof HTMLTextAreaElement ||
        t instanceof HTMLSelectElement ||
        Boolean(t?.isContentEditable);

      if (e.key === "Escape") {
        if (isPttHeld()) {
          e.preventDefault();
          cancelPushToTalk();
        } else if (sidebarOpen) {
          setSidebarOpen(false);
        } else if (shortcutsOpen) {
          setShortcutsOpen(false);
        } else if (annotating) {
          toggleAnnotate();
        } else if (boardOpen) {
          closeBoard();
        } else if (filmstripOpen) {
          setFilmstripOpen(false);
        }
        return;
      }

      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.code === "Space" || e.key === " ") {
        if (!boardOpen && !shortcutsOpen && !sidebarOpen && !assignmentRecording && view.connected) {
          e.preventDefault();
          if (!e.repeat) void startPushToTalk();
        }
        return;
      }

      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((s) => !s);
        return;
      }
      if (boardOpen || sidebarOpen) return;

      if (e.key === "/") {
        e.preventDefault();
        setFocusMode(false);
        composerInputRef.current?.focus();
      } else if (e.key === "l" || e.key === "L") {
        e.preventDefault();
        setAutoFlip(!autoFlip);
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        if (view.connected) void toggleMic();
      } else if (e.key === "a" || e.key === "A") {
        e.preventDefault();
        if (view.totalSlides > 0) toggleAnnotate();
      } else if (e.key === "w" || e.key === "W") {
        e.preventDefault();
        if (view.connected) openBoard();
      } else if (e.key === "g" || e.key === "G") {
        e.preventDefault();
        if (view.totalSlides > 1) setFilmstripOpen((f) => !f);
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        setFocusMode((f) => !f);
      } else if (e.key === "d" || e.key === "D") {
        e.preventDefault();
        onToggleDark();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if ((e.code === "Space" || e.key === " ") && isPttHeld()) {
        e.preventDefault();
        void stopPushToTalk();
      }
    };
    const onBlur = () => {
      if (isPttHeld()) cancelPushToTalk();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [
    sidebarOpen,
    shortcutsOpen,
    annotating,
    boardOpen,
    filmstripOpen,
    assignmentRecording,
    view.connected,
    view.totalSlides,
    toggleAnnotate,
    closeBoard,
    openBoard,
    isPttHeld,
    startPushToTalk,
    stopPushToTalk,
    cancelPushToTalk,
    toggleMic,
    autoFlip,
    setAutoFlip,
    onToggleDark,
  ]);

  const onResizerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setResizing(true);
  };
  const onResizerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!resizing || !panesRef.current) return;
    const rect = panesRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const rawPct = ((e.clientX - rect.left) / rect.width) * 100;
    const clamped = Math.max(42, Math.min(76, Math.round(rawPct * 10) / 10));
    setSplitPct(clamped);
  };
  const onResizerUp = () => {
    if (!resizing) return;
    setResizing(false);
    try {
      localStorage.setItem(SPLIT_KEY, String(splitPct));
    } catch {
      /* ignore */
    }
  };
  const resetSplit = () => {
    setSplitPct(DEFAULT_SPLIT);
    try {
      localStorage.setItem(SPLIT_KEY, String(DEFAULT_SPLIT));
    } catch {
      /* ignore */
    }
  };

  const showAssignment = (id: string | undefined) => {
    if (!id) return;
    setOpenId(id);
    setTab("assignment");
  };

  const commitRename = async () => {
    const clean = draftTitle.trim();
    setRenaming(false);
    if (!clean || clean === displayTitle) return;
    try {
      const updated = await api.renameProject(projectId, clean);
      setTitleOverride(updated.title);
    } catch {
      /* ignore transient rename errors */
    }
  };

  const submit = async (answers: Record<string, ItemSubmission>) => {
    if (!open) return;
    const graded = await api.submit(projectId, open.assignment_id, answers);
    await course.refresh();
    if (graded.kind === "recap") return; // the graded card stays open with its feedback; no spoken debrief
    setTab("conversation");
    await session.debrief(graded.assignment_id);
  };

  const errors = [...view.errors, ...(course.error ? [course.error] : [])];
  const panesStyle = focusMode
    ? undefined
    : ({ "--split-left": `${splitPct}%` } as CSSProperties);

  return (
    <div className={darkMode ? "study dark-app" : "study"}>
      <header className="topbar glass-surface">
        <button
          type="button"
          className="ghost icon-btn"
          aria-label="Toggle topics sidebar"
          title="Topics sidebar"
          onClick={() => setSidebarOpen((o) => !o)}
        >
          <IconSidebar size={15} />
        </button>
        <button className="ghost back-btn" onClick={onBack}>
          <IconArrowLeft size={14} /> Library
        </button>
        <span className="topbar-sep" aria-hidden="true">/</span>

        {renaming ? (
          <form
            className="inline-rename topbar-rename"
            onSubmit={(e) => {
              e.preventDefault();
              void commitRename();
            }}
          >
            <input
              autoFocus
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              onBlur={() => void commitRename()}
              onKeyDown={(e) => e.key === "Escape" && setRenaming(false)}
              aria-label="Rename topic"
            />
          </form>
        ) : (
          <div className="title-cluster">
            <h1
              className="editable-title"
              title="Click to rename topic"
              onClick={() => {
                setDraftTitle(displayTitle);
                setRenaming(true);
              }}
            >
              {displayTitle}
            </h1>
            <button
              type="button"
              className="ghost icon-btn title-edit-trigger"
              aria-label="Rename topic"
              title="Rename topic"
              onClick={() => {
                setDraftTitle(displayTitle);
                setRenaming(true);
              }}
            >
              <IconPencil size={12} />
            </button>
          </div>
        )}

        <span className={`badge mode-${view.mode} ${view.thinking ? "thinking" : ""}`}>
          {session.speaking && <SoundWave className="mini" />}
          {MODE_LABEL[view.mode] ?? view.mode}
        </span>

        <ModelProfilePill health={health} />

        {view.mode === "SOCRATIC_PROBE" && view.probeAttempts > 0 && (
          <span className="pill-attempt mono small">attempt {view.probeAttempts + 1}</span>
        )}

        <div className="audio-cluster glass-pill">
          <IconVolume size={13} className="muted" />
          <select
            className="voice-select small"
            value={session.voice}
            onChange={(e) => session.setVoice(e.target.value)}
            aria-label="Professor voice"
            title="Choose professor voice"
          >
            {VOICE_OPTIONS.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
          <span className="cluster-sep" aria-hidden="true" />
          <label className="speed-control" title="Tutor speech speed">
            <span className="muted small">Speed</span>
            <input
              type="range"
              min={0.75}
              max={2}
              step={0.05}
              value={session.playbackRate}
              onChange={(e) => session.setPlaybackRate(Number(e.target.value))}
              aria-label="Tutor speech speed"
            />
            <span className="speed-val small mono">{formatRate(session.playbackRate)}</span>
          </label>
          <span className="cluster-sep" aria-hidden="true" />
          <button
            type="button"
            className={session.autoNarrate ? "ghost small toggle-pill on" : "ghost small toggle-pill"}
            aria-pressed={session.autoNarrate}
            onClick={() => session.setAutoNarrate(!session.autoNarrate)}
            title="Automatically narrate each slide when you flip to it (off = browse silently, click Narrate when ready)"
          >
            <IconSparkles size={12} /> Auto-narrate
          </button>
          <button
            type="button"
            className={session.autoFlip ? "ghost small toggle-pill on" : "ghost small toggle-pill"}
            aria-pressed={session.autoFlip}
            onClick={() => session.setAutoFlip(!session.autoFlip)}
            title="Professor-led Auto-flip: advance to the next slide automatically after each explanation (L)"
          >
            Auto-flip
          </button>
        </div>

        <StatsBadge stats={view.stats} />

        <button
          type="button"
          className="ghost icon-btn"
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts (?)"
          onClick={() => setShortcutsOpen(true)}
        >
          <IconKeyboard size={15} />
        </button>

        <span className={`conn ${view.connected ? "on" : "off"}`}>
          <span className="conn-dot" aria-hidden="true" />
          {view.connected ? "connected" : "offline"}
        </span>
        {!view.connected && (
          <button className="ghost small" onClick={session.reconnect}>Reconnect</button>
        )}
      </header>
      <JobChips jobs={view.jobs} />

      {health && !health.llm_configured && (
        <div className="banner">
          <span>
            No Gemini key configured: slides and the whiteboard work, but the tutor, outline and grading can&apos;t run yet.
            Add <code>GEMINI_API_KEY</code> to <code>.env</code> and restart the server.
          </span>
        </div>
      )}
      {errors.length > 0 && (
        <div className="banner error" role="alert">
          <span>{errors[errors.length - 1]}</span>
          {view.retryText && !course.error && <button onClick={() => void session.retry()}>Try again</button>}
          <button className="ghost" onClick={() => { session.dismissErrors(); course.clearError(); }}>Dismiss</button>
        </div>
      )}

      <main
        ref={panesRef}
        className={`panes ${focusMode ? "focus-mode" : ""} ${resizing ? "is-resizing" : ""}`}
        style={panesStyle}
      >
        <div className="slide-pane">
          {focusMode && (
            <button
              type="button"
              className="focus-exit-pill glass-pill small"
              onClick={() => setFocusMode(false)}
            >
              <IconMinimize size={13} /> Show conversation
            </button>
          )}
          <SlideViewer
            projectId={projectId}
            index={view.slideIndex}
            total={view.totalSlides}
            chapters={course.project?.syllabus}
            slidesMeta={course.project?.slides}
            hasPdf={course.project?.has_pdf}
            hasHtmlDeck={course.project?.has_html_deck}
            professorAnnotations={view.slideAnnotations[view.slideIndex] ?? []}
            annotating={annotating}
            boardOpen={boardOpen}
            filmstripOpen={filmstripOpen}
            focusMode={focusMode}
            autoFlipCountdown={session.autoFlipCountdown}
            onCancelAutoFlip={session.cancelAutoFlip}
            onAdvanceNow={session.advanceNow}
            onNavigate={session.goToSlide}
            onNarrate={health?.llm_configured ? session.narrateCurrentSlide : undefined}
            onToggleAnnotate={toggleAnnotate}
            onSendAnnotation={session.sendWhiteboard}
            onClearProfessorAnnotations={() => session.clearProfessorAnnotations(view.slideIndex)}
            onToggleFilmstrip={() => setFilmstripOpen((f) => !f)}
            onToggleFocus={() => setFocusMode((f) => !f)}
            onSlideRebuilt={() => void refreshCourse().catch(() => undefined)}
            pendingSlides={pendingSlides}
            extras={course.project?.extra_slides}
            openExtra={openExtra}
            onOpenExtra={(extra) => openExtraSlide(extra.extra_id)}
            onCloseExtra={closeExtraSlide}
            onExtraAdded={extraAdded}
          />
          {hideSlide && <div className="slide-cover">Slide hidden: answer from memory.</div>}
          {!hideSlide && <BuildStatusLine project={course.project} waitingSlide={waitingSlide} />}
          {!hideSlide && (
            <SlideNotesBar
              slideIndex={view.slideIndex}
              totalSlides={view.totalSlides}
              bullets={activeSlideBullets}
              notesMode={effectiveNotesMode}
              collapsed={notesCollapsed}
              onToggleCollapsed={() => setNotesCollapsed((c) => !c)}
              onSaveBullets={handleSaveSlideBullets}
              onChangeNotesMode={(m) => void handleNotesModeChange(m)}
              onEditingChange={setEditingSlideNotes}
            />
          )}
          <WhiteboardDrawer
            open={boardOpen}
            onClose={closeBoard}
            onSend={(png) => session.sendWhiteboard(png)}
            pending={view.pendingDiagrams}
            onPlaced={session.diagramsPlaced}
          />
        </div>

        {!focusMode && (
          <>
            <div
              className="pane-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize slide and conversation panels"
              onPointerDown={onResizerDown}
              onPointerMove={onResizerMove}
              onPointerUp={onResizerUp}
              onPointerCancel={onResizerUp}
              onDoubleClick={resetSplit}
              title="Drag to resize · Double-click to reset"
            >
              <span className="resizer-grip" aria-hidden="true" />
            </div>

            <div className={darkMode ? "side dark-chat" : "side"}>
              <div className="tabs-bar">
                <nav className="tabs segmented" role="tablist">
                  <button role="tab" aria-selected={tab === "conversation"} onClick={() => setTab("conversation")}>
                    <IconMessage size={13} /> Conversation
                  </button>
                  <button role="tab" aria-selected={tab === "course"} onClick={() => setTab("course")}>
                    <IconBook size={13} /> Course
                  </button>
                  <button role="tab" aria-selected={tab === "notes"} onClick={() => setTab("notes")}>
                    <IconFileText size={13} /> Notes
                  </button>
                  {open && (
                    <button role="tab" aria-selected={tab === "assignment"} onClick={() => setTab("assignment")}>
                      {open.kind === "final_exam" ? "Exam" : open.kind === "recap" ? "Recap" : "Checkpoint"}
                    </button>
                  )}
                </nav>
                <button
                  type="button"
                  className="ghost small theme-toggle"
                  aria-pressed={darkMode}
                  onClick={onToggleDark}
                  title={darkMode ? "Switch chat panel to light mode (D)" : "Switch chat panel to dark mode (D)"}
                >
                  {darkMode ? <IconSun size={13} /> : <IconMoon size={13} />}
                  {darkMode ? "Light" : "Dark"}
                </button>
              </div>
              {tab === "conversation" && (
                <TranscriptPanel
                  entries={view.transcript}
                  thinking={view.thinking}
                  speaking={session.speaking}
                  voiceLabel={activeVoiceLabel}
                  playbackRate={session.playbackRate}
                  autoNarrate={session.autoNarrate}
                  onStopSpeaking={session.stopSpeaking}
                  onQuickPrompt={session.sendText}
                  onGoToSlide={session.goToSlide}
                  onPinDiagram={(d) => void session.showDiagram(d.format, d.source, d.title, d.caption)}
                  canPrompt={view.connected}
                />
              )}
              {tab === "course" && course.project && (
                <CoursePanel
                  project={course.project}
                  assignments={course.assignments}
                  slideIndex={view.slideIndex}
                  busy={course.busy}
                  onBuildOutline={() => course.run("outline", () => api.buildSyllabus(projectId))}
                  onCalibrate={async (d, b) => {
                    if (await course.run("calibrate", () => api.calibrate(projectId, d, b))) session.setMode("EXPLAIN");
                  }}
                  onSetDepth={(c, d) => course.run("depth", () => api.setDepth(projectId, c, d))}
                  onGoToSlide={session.goToSlide}
                  onCheckpoint={async (c) => showAssignment((await course.run(`checkpoint:${c}`, () => api.createCheckpoint(projectId, c)))?.assignment_id)}
                  onExam={async (force) => showAssignment((await course.run("exam", () => api.createExam(projectId, force)))?.assignment_id)}
                  onOpenAssignment={showAssignment}
                  onDrillConcept={(prompt, slideIdx) => {
                    if (typeof slideIdx === "number") session.goToSlide(slideIdx);
                    setTab("conversation");
                    void session.sendText(prompt);
                  }}
                  onResolveMisconception={async (mid, resolved) => {
                    await api.resolveMisconception(projectId, mid, resolved);
                    await course.refresh();
                  }}
                />
              )}
              {tab === "notes" && course.project && (
                <Suspense fallback={<p className="muted notes-loading">Loading notes…</p>}>
                  <NotesPanel
                    projectId={projectId}
                    notes={course.project.notes_markdown ?? ""}
                    citations={course.project.citations ?? []}
                    diagrams={course.project.diagrams ?? []}
                    slideNotes={effectiveSlideNotes}
                    notesMode={effectiveNotesMode}
                    onChangeNotesMode={(m) => void handleNotesModeChange(m)}
                    onGoToSlide={session.goToSlide}
                    onShowDiagram={(d) => void session.showDiagram(d.format, d.source, d.title, d.caption)}
                  />
                </Suspense>
              )}
              {tab === "assignment" && !open && recapWait !== null && (
                <section className="assignment recap-preparing">
                  <h2>Recap</h2>
                  {recapError ? (
                    <>
                      <p className="error">{recapError}</p>
                      <button onClick={() => void retryRecap(recapWait)}>Try again</button>
                    </>
                  ) : (
                    <p className="muted">Writing your recap questions on what we just covered (about 30 seconds)…</p>
                  )}
                  <button className="ghost" onClick={() => { setRecapWait(null); setTab("conversation"); }}>
                    Skip for now
                  </button>
                </section>
              )}
              {tab === "assignment" && open && (
                <AssignmentPanel
                  key={open.assignment_id + open.status}
                  assignment={open}
                  onSubmit={submit}
                  onDebrief={() => { setTab("conversation"); void session.debrief(open.assignment_id); }}
                  onClose={() => { setOpenId(null); setTab(open.kind === "recap" ? "conversation" : "course"); }}
                  onHideSlide={setHideSlide}
                  onRecordingChange={(recording) => {
                    setAssignmentRecording(recording);
                    if (recording) void session.stopMic();
                  }}
                />
              )}
            </div>
          </>
        )}
      </main>

      {session.audioBlocked && (
        <div className="audio-unlock-bar">
          <button type="button" className="audio-unlock" onClick={() => void session.unlockAudio()}>
            <IconVolume size={14} /> Click to enable professor voice
          </button>
        </div>
      )}

      {(session.ptt !== "idle" || session.pttHint) && (
        <div
          className={
            session.ptt !== "idle"
              ? `ptt-hud glass-pill ${session.ptt}`
              : "ptt-hud glass-pill hint"
          }
          role="status"
          aria-live="polite"
        >
          {session.ptt !== "idle" ? (
            <>
              <span className="ptt-dot" aria-hidden="true" />
              <SoundWave className="mini ptt-wave" />
              <span className="ptt-hud-label">
                {session.ptt === "starting" ? "Opening mic…" : "Listening — release Space to send"}
              </span>
              {session.ptt === "recording" && (
                <span className="ptt-timer mono small">{formatDuration(pttSeconds)}</span>
              )}
              <span className="ptt-esc muted small">Esc to cancel</span>
            </>
          ) : (
            <>
              <IconMic size={13} />
              <span>{session.pttHint}</span>
            </>
          )}
        </div>
      )}

      <Composer
        mic={view.mic}
        ptt={session.ptt}
        disabled={!view.connected}
        dark={darkMode}
        inputRef={composerInputRef}
        onToggleMic={session.toggleMic}
        onStartPtt={session.startPushToTalk}
        onStopPtt={session.stopPushToTalk}
        onCancelPtt={session.cancelPushToTalk}
        onSend={session.sendText}
        onOpenWhiteboard={openBoard}
      />

      {shortcutsOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Keyboard shortcuts"
          onClick={() => setShortcutsOpen(false)}
        >
          <div className="shortcuts-modal glass-surface" onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <span className="eyebrow">Studio Controls</span>
                <h2>Keyboard shortcuts</h2>
              </div>
              <button type="button" className="ghost icon-btn" aria-label="Close shortcuts" onClick={() => setShortcutsOpen(false)}>
                <IconX size={16} />
              </button>
            </header>
            <dl className="shortcuts-list">
              {SHORTCUTS.map((s) => (
                <div key={s.label} className="shortcut-row">
                  <dt>{s.label}</dt>
                  <dd>
                    {s.keys.map((k) => (
                      <kbd key={k}>{k}</kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      )}

      {sidebarOpen && (
        <div className="sidebar-drawer-backdrop" onClick={() => setSidebarOpen(false)}>
          <div className="sidebar-drawer-panel" onClick={(e) => e.stopPropagation()}>
            <Sidebar
              projects={projects}
              activeId={projectId}
              lastProjectId={projectId}
              darkMode={darkMode}
              onToggleDark={onToggleDark}
              onSelect={(id) => {
                setSidebarOpen(false);
                if (id !== projectId) {
                  if (onSelectProject) onSelectProject(id);
                  else location.hash = id;
                }
              }}
              onNewTopic={() => {
                setSidebarOpen(false);
                onBack();
              }}
              onRename={async (id, title) => {
                const updated = await api.renameProject(id, title);
                setProjects((prev) => prev?.map((p) => (p.project_id === id ? updated : p)) ?? null);
                if (id === projectId) setTitleOverride(updated.title);
              }}
              onDelete={async (id) => {
                await api.deleteProject(id);
                setProjects((prev) => prev?.filter((p) => p.project_id !== id) ?? null);
                if (id === projectId) {
                  setSidebarOpen(false);
                  onBack();
                }
              }}
              onClose={() => setSidebarOpen(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
