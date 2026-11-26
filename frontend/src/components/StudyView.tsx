import { useCallback, useState } from "react";
import type { Health } from "../api";
import { useTutorSession } from "../session/useTutorSession";
import { Composer } from "./Composer";
import { SlideViewer } from "./SlideViewer";
import { TranscriptPanel } from "./TranscriptPanel";
import { WhiteboardDrawer } from "./WhiteboardDrawer";

const MODE_LABEL: Record<string, string> = {
  CALIBRATE: "Getting to know you",
  EXPLAIN: "Explaining",
  SOCRATIC_PROBE: "Asking you",
  WHITEBOARD_CRITIQUE: "Reviewing your sketch",
  ASSIGNMENT_DEBRIEF: "Debrief",
};

interface Props {
  projectId: string;
  health: Health | null;
  onBack: () => void;
}

/** Split screen: slide on the left, conversation on the right, whiteboard drawer on top. */
export function StudyView({ projectId, health, onBack }: Props) {
  const { view, sendText, toggleMic, goToSlide, setMode, sendWhiteboard, dismissErrors } = useTutorSession(projectId);
  const [boardOpen, setBoardOpen] = useState(false);

  const openBoard = useCallback(() => {
    setBoardOpen(true);
    setMode("WHITEBOARD_CRITIQUE");
  }, [setMode]);
  const closeBoard = useCallback(() => {
    setBoardOpen(false);
    setMode("EXPLAIN");
  }, [setMode]);

  return (
    <div className="study">
      <header className="topbar">
        <button className="ghost" onClick={onBack}>
          ← Decks
        </button>
        <h1>{view.title || "…"}</h1>
        <span className={`badge mode-${view.mode}`}>{MODE_LABEL[view.mode] ?? view.mode}</span>
        {view.mode === "SOCRATIC_PROBE" && view.probeAttempts > 0 && (
          <span className="badge muted">attempt {view.probeAttempts + 1}</span>
        )}
        <span className={`conn ${view.connected ? "on" : "off"}`}>{view.connected ? "connected" : "offline"}</span>
      </header>

      {health && !health.llm_configured && (
        <div className="banner">
          No Gemini key configured: slides and the whiteboard work, but the tutor can't answer yet. Add
          GEMINI_API_KEY to <code>.env</code> and restart the server.
        </div>
      )}
      {view.errors.length > 0 && (
        <div className="banner error" role="alert">
          {view.errors[view.errors.length - 1]}
          <button className="ghost" onClick={dismissErrors}>
            Dismiss
          </button>
        </div>
      )}

      <main className="panes">
        <SlideViewer projectId={projectId} index={view.slideIndex} total={view.totalSlides} onNavigate={goToSlide} />
        <TranscriptPanel entries={view.transcript} thinking={view.thinking} />
      </main>

      <Composer
        mic={view.mic}
        disabled={!view.connected}
        onToggleMic={toggleMic}
        onSend={sendText}
        onOpenWhiteboard={openBoard}
      />
      <WhiteboardDrawer open={boardOpen} onClose={closeBoard} onSend={(png) => sendWhiteboard(png)} />
    </div>
  );
}
