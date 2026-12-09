import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { api, type Health, type ItemSubmission, type PublicAssignment } from "../api";
import { useProject } from "../session/useProject";
import { useTutorSession } from "../session/useTutorSession";
import { AssignmentPanel } from "./assignment/AssignmentPanel";
import { Composer } from "./Composer";
import { CoursePanel } from "./CoursePanel";
import { JobChips, StatsBadge } from "./SessionMeters";
import { SlideViewer } from "./SlideViewer";
import { TranscriptPanel } from "./TranscriptPanel";
import { WhiteboardDrawer } from "./WhiteboardDrawer";

// The Notes tab pulls in a Markdown renderer; load it on first use.
const NotesPanel = lazy(() => import("./NotesPanel").then((m) => ({ default: m.NotesPanel })));

const MODE_LABEL: Record<string, string> = {
  CALIBRATE: "Getting to know you",
  EXPLAIN: "Explaining",
  SOCRATIC_PROBE: "Asking you",
  WHITEBOARD_CRITIQUE: "Reviewing your sketch",
  ASSIGNMENT_DEBRIEF: "Debriefing",
};

type Tab = "conversation" | "course" | "notes" | "assignment";

interface Props {
  projectId: string;
  health: Health | null;
  onBack: () => void;
}

/**
 * Slide on the left; on the right, tabs for the conversation, the course
 * (outline, depth, checkpoints, exam), notes (Scribe notes, fact-checks,
 * diagrams) and the open assignment. Whiteboard drawer on top; tutor diagrams
 * open it and land beside the student's drawing.
 */
export function StudyView({ projectId, health, onBack }: Props) {
  const session = useTutorSession(projectId);
  const course = useProject(projectId);
  const { view } = session;
  const [tab, setTab] = useState<Tab>("conversation");
  const [boardOpen, setBoardOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [hideSlide, setHideSlide] = useState(false);
  const open: PublicAssignment | undefined = course.assignments.find((a) => a.assignment_id === openId);

  // The tutor's tools and background jobs change calibration, depth, misconceptions,
  // notes and fact-checks: refresh after each turn and each finished job.
  const { refresh } = course;
  useEffect(() => {
    if (view.turnsCompleted > 0 || view.jobsFinished > 0) refresh().catch(() => undefined);
  }, [view.turnsCompleted, view.jobsFinished, refresh]);

  // Sketching puts the tutor in WHITEBOARD_CRITIQUE; opening the board to show a
  // tutor diagram doesn't.
  const [critiquing, setCritiquing] = useState(false);
  const openBoard = useCallback(() => {
    setBoardOpen(true);
    setCritiquing(true);
    session.setMode("WHITEBOARD_CRITIQUE");
  }, [session]);
  const closeBoard = useCallback(() => {
    setBoardOpen(false);
    if (critiquing) session.setMode("EXPLAIN");
    setCritiquing(false);
  }, [session, critiquing]);
  useEffect(() => {
    if (view.pendingDiagrams.length > 0) setBoardOpen(true);
  }, [view.pendingDiagrams.length]);
  useEffect(() => {
    if (tab !== "assignment") setHideSlide(false);
  }, [tab]);

  const showAssignment = (id: string | undefined) => {
    if (!id) return;
    setOpenId(id);
    setTab("assignment");
  };

  const submit = async (answers: Record<string, ItemSubmission>) => {
    if (!open) return;
    const graded = await api.submit(projectId, open.assignment_id, answers); // errors surface in the panel
    await course.refresh();
    // Spec: grading injects the exact mistakes into the tutor's next turn.
    setTab("conversation");
    await session.debrief(graded.assignment_id);
  };

  const errors = [...view.errors, ...(course.error ? [course.error] : [])];

  return (
    <div className="study">
      <header className="topbar">
        <button className="ghost" onClick={onBack}>← Decks</button>
        <h1>{view.title || "…"}</h1>
        <span className={`badge mode-${view.mode}`}>{MODE_LABEL[view.mode] ?? view.mode}</span>
        {view.mode === "SOCRATIC_PROBE" && view.probeAttempts > 0 && (
          <span className="badge muted">attempt {view.probeAttempts + 1}</span>
        )}
        <StatsBadge stats={view.stats} />
        <span className={`conn ${view.connected ? "on" : "off"}`}>{view.connected ? "connected" : "offline"}</span>
        {!view.connected && (
          <button className="ghost small" onClick={session.reconnect}>Reconnect</button>
        )}
      </header>
      <JobChips jobs={view.jobs} />

      {health && !health.llm_configured && (
        <div className="banner">
          No Gemini key configured: slides and the whiteboard work, but the tutor, outline and grading can't run yet.
          Add GEMINI_API_KEY to <code>.env</code> and restart the server.
        </div>
      )}
      {errors.length > 0 && (
        <div className="banner error" role="alert">
          {errors[errors.length - 1]}
          {view.retryText && !course.error && <button onClick={() => void session.retry()}>Try again</button>}
          <button className="ghost" onClick={() => { session.dismissErrors(); course.clearError(); }}>Dismiss</button>
        </div>
      )}

      <main className="panes">
        <div className="slide-pane">
          <SlideViewer projectId={projectId} index={view.slideIndex} total={view.totalSlides} onNavigate={session.goToSlide} />
          {hideSlide && <div className="slide-cover">Slide hidden: answer from memory.</div>}
        </div>
        <div className="side">
          <nav className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === "conversation"} onClick={() => setTab("conversation")}>Conversation</button>
            <button role="tab" aria-selected={tab === "course"} onClick={() => setTab("course")}>Course</button>
            <button role="tab" aria-selected={tab === "notes"} onClick={() => setTab("notes")}>Notes</button>
            {open && <button role="tab" aria-selected={tab === "assignment"} onClick={() => setTab("assignment")}>
              {open.kind === "final_exam" ? "Exam" : "Checkpoint"}
            </button>}
          </nav>
          {tab === "conversation" && <TranscriptPanel entries={view.transcript} thinking={view.thinking} />}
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
            />
          )}
          {tab === "notes" && course.project && (
            <Suspense fallback={<p className="muted">Loading notes…</p>}>
            <NotesPanel
              notes={course.project.notes_markdown ?? ""}
              citations={course.project.citations ?? []}
              diagrams={course.project.diagrams ?? []}
              onGoToSlide={session.goToSlide}
              onShowDiagram={(d) => void session.showDiagram(d.format, d.source, d.title, d.caption)}
            />
            </Suspense>
          )}
          {tab === "assignment" && open && (
            <AssignmentPanel
              key={open.assignment_id + open.status}
              assignment={open}
              onSubmit={submit}
              onDebrief={() => { setTab("conversation"); void session.debrief(open.assignment_id); }}
              onClose={() => { setOpenId(null); setTab("course"); }}
              onHideSlide={setHideSlide}
              onRecordingChange={(recording) => recording && session.stopMic()}
            />
          )}
        </div>
      </main>

      <Composer mic={view.mic} disabled={!view.connected} onToggleMic={session.toggleMic} onSend={session.sendText} onOpenWhiteboard={openBoard} />
      <WhiteboardDrawer
        open={boardOpen}
        onClose={closeBoard}
        onSend={(png) => session.sendWhiteboard(png)}
        pending={view.pendingDiagrams}
        onPlaced={session.diagramsPlaced}
      />
    </div>
  );
}
