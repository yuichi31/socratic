// From a topic to a lecture: a short conversation about what the student already knows, the plan it leads
// to, and the wait while the first slides are drawn.

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { api, DEPTHS, type Depth, type IntakeStep, type IntakeTurn, type LectureLength, type SkillRef } from "../api";
import { IconArrowLeft, IconArrowUp } from "../components/Icons";
import { RichText } from "../text/RichText";
import { useSettings } from "../settings/SettingsContext";
import { Choice } from "../ui/controls";
import { Marker } from "../ui/Marker";
import { moveTo } from "../ui/motion";
import { NEW } from "./parts";
import { WayPicker } from "./WayPicker";
import { useWorld, YOU } from "../world/World";
import type { LectureBuild } from "./useLectureBuild";

export const LENGTHS: readonly { id: LectureLength; label: string; title: string }[] = [
  { id: "short", label: "Short", title: "5 to 10 slides" },
  { id: "medium", label: "Medium", title: "10 to 20 slides" },
  { id: "long", label: "Long", title: "20 to 30 slides" },
];
const DEPTH_LABEL: Record<Depth, string> = { intuition: "The idea", implementation: "How it's built", math: "The maths" };
export const DEPTH_OPTIONS = DEPTHS.map((id) => ({ id, label: DEPTH_LABEL[id] }));

export interface Topic {
  prompt: string;
  notes: string;
  title: string;
  /** A skill of a tree: a short lecture, and the server knows what goes into it. */
  skill?: SkillRef;
  /** Where to keep it. */
  folderId?: string | null;
}

interface Props {
  topic: Topic;
  /** Ask first (true), or go straight to building. */
  ask: boolean;
  build: LectureBuild;
  onBack: () => void;
  onOpen: (projectId: string) => void;
}

export function Intake({ topic, ask, build, onBack, onOpen }: Props) {
  const { settings } = useSettings(), world = useWorld();
  const [turns, setTurns] = useState<IntakeTurn[]>([]);
  const [step, setStep] = useState<IntakeStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [met, setMet] = useState(settings.onboarded); // the first time, one question about them comes first
  const asking = ask && !build.running && !build.error; // a build that failed is shown where it was being waited for
  const subject = topic.title || topic.prompt || "your notes";

  const next = useCallback(async (soFar: IntakeTurn[]) => {
    try {
      const found = await api.intake(topic.prompt, topic.notes, soFar);
      moveTo("step", () => setStep(found));
    } catch (err) {
      moveTo("step", () => setError(err instanceof Error ? err.message : String(err)));
    }
  }, [topic]);

  const begun = useRef(false);
  const start = (student: string, depth: Depth, length: LectureLength) =>
    moveTo("step", () => build.start({ prompt: topic.prompt || undefined, notes: topic.notes || undefined, title: topic.title || undefined, depth, length: topic.skill ? "short" : length, student, skill: topic.skill, folder_id: topic.folderId ?? undefined }));
  useEffect(() => {
    if (begun.current || build.running || (!met && !ask)) return;
    begun.current = true; // the first question is thought of while they answer the one about themselves
    if (ask) void next([]);
    else start("", settings.lecture.depth, settings.lecture.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once
  }, [met]);

  const reply = (text: string) => {
    if (!step || !text.trim()) return;
    const soFar = [...turns, { question: step.question, answer: text.trim() }];
    moveTo("step", () => {
      setTurns(soFar);
      setAnswer("");
      setStep(null);
      setError(null);
    });
    void next(soFar);
  };
  // The lecture's own block stands there as soon as there is a plan, and its cracks light up as slides get done.
  const planned = build.plan?.title, done = doneOf(build);
  useEffect(() => { if (planned) { world?.meet({ id: NEW, title: planned, tree: false, share: 0, open: 0, mended: 0 }); world?.promise(NEW, 0.15 + 0.85 * done); } }, [world, planned, done]);
  useEffect(() => { if (turns.length) world?.strike(YOU, 0, 2); }, [world, turns.length]);
  const skip = () => start(turns.map((t) => `Asked "${t.question}", the student said: "${t.answer}".`).join(" "), settings.lecture.depth, settings.lecture.length);

  // Socrates asks. Then it is the lecture's own form that comes out of its planes while the slides are drawn.
  const drawing = !asking && !build.error && build.plan !== null;
  return (
    <main className={world ? "intake hall" : "intake"}>
      <header className="intake-head">
        <button type="button" className="icon-btn" aria-label="Back" onClick={onBack}><IconArrowLeft size={18} /></button>
        <span className="intake-topic">{subject}</span>
      </header>
      <div className="home-main">

      <div className="intake-body">
        {!met ? (
          <WayPicker onPicked={() => moveTo("step", () => setMet(true))} />
        ) : !asking ? (
          <Building build={build} onOpen={onOpen} onRetry={build.retry} />
        ) : error ? (
          <div className="intake-stage">
            <h1>Let's just start.</h1>
            <p className="lead">{error}</p>
            <div className="row-actions">
              <button type="button" className="btn primary large" onClick={skip}>Build the lecture</button>
              <button type="button" className="btn large" onClick={() => { moveTo("step", () => setError(null)); void next(turns); }}>Try the questions again</button>
            </div>
          </div>
        ) : !step ? (
          <div className="intake-stage"><p className="thinking big" role="status" aria-label="Thinking of a question"><i /><i /><i /></p></div>
        ) : step.done ? (
          <Plan step={step} onBuild={start} />
        ) : (
          <div className="intake-stage" key={turns.length}>
            <h1 className="markable"><Marker on={!world} wait={420}><RichText text={step.question} /></Marker></h1>
            <div className="intake-choices">
              {step.choices.map((c, i) => <button key={c} type="button" style={{ "--n": i } as CSSProperties} onClick={() => reply(c)}><RichText text={c} /></button>)}
            </div>
            <form className="intake-answer" onSubmit={(e) => { e.preventDefault(); reply(answer); }}>
              <input autoFocus value={answer} placeholder="Or in your own words" aria-label="Your answer" onChange={(e) => setAnswer(e.target.value)} />
              <button type="submit" className="send-btn" aria-label="Answer" disabled={!answer.trim()}><IconArrowUp size={18} strokeWidth={2.2} /></button>
            </form>
            <button type="button" className="link" onClick={skip}>Skip to the lecture</button>
          </div>
        )}
        {met && asking && turns.length > 0 && !step?.done && (
          <ul className="intake-sofar" aria-label="Your answers so far">
            {turns.map((t) => <li key={t.question}><span className="muted">{t.question}</span> <span className="yours">{t.answer}</span></li>)}
          </ul>
        )}
      </div>
      {world && <div className="colossus" data-stands={drawing ? NEW : YOU} aria-hidden="true" />}
      </div>
    </main>
  );
}

function Plan({ step, onBuild }: { step: IntakeStep; onBuild: (student: string, depth: Depth, length: LectureLength) => void }) {
  const [depth, setDepth] = useState(step.depth);
  const [length, setLength] = useState(step.length);
  const [student, setStudent] = useState(step.student);
  return (
    <div className="intake-stage">
      <h1 className="plan-line">{step.plan || "I know where to start."}</h1>
      <div className="plan-rows">
        <div><span>Length</span><Choice label="Length" value={length} onChange={setLength} options={LENGTHS} /></div>
        <div><span>Teach it through</span><Choice label="Depth" value={depth} onChange={setDepth} options={DEPTH_OPTIONS} /></div>
        <details>
          <summary>What I know about you</summary>
          <textarea className="field" rows={4} value={student} aria-label="What the tutor keeps in mind" onChange={(e) => setStudent(e.target.value)} />
        </details>
      </div>
      <button type="button" className="btn primary large" onClick={() => onBuild(student, depth, length)}>Build the lecture</button>
    </div>
  );
}

const STAGE_LINE: Record<string, string> = {
  queued: "Getting ready", planning: "Working out the order", writing: "Drawing the slides", saving: "Putting it together", done: "Ready", failed: "Stopped",
};

/** How far it is. Planning is about a third of the wait, and the first slides the rest. */
function doneOf({ status }: LectureBuild): number {
  if (status?.project_id && (status.ready || status.stage === "done")) return 1;
  return status?.stage === "writing" ? 0.35 + 0.6 * Math.min(1, (status.ready_slides ?? 0) / 3) : Math.min(0.32, ((status?.elapsed_s ?? 0) / 60) * 0.32);
}

function Building({ build, onOpen, onRetry }: { build: LectureBuild; onOpen: (projectId: string) => void; onRetry: () => void }) {
  const { status, plan, error } = build;
  const ready = Boolean(status?.project_id && (status.ready || status.stage === "done"));
  const share = doneOf(build);

  if (error) {
    return (
      <div className="intake-stage">
        <h1>The lecture wasn't built.</h1>
        <p className="lead">{error}</p>
        <button type="button" className="btn primary large" onClick={onRetry}>Try again</button>
      </div>
    );
  }
  const refreshers = plan?.brief?.prerequisites ?? [];
  return (
    <div className="intake-stage">
      <h1>{plan?.title ?? "Planning your lecture"}</h1>
      {plan?.brief?.big_idea && <p className="lead">{plan.brief.big_idea}</p>}
      <button
        type="button" className={ready ? "go ready" : "go"} disabled={!ready}
        onClick={() => status?.project_id && onOpen(status.project_id)}
      >
        <i style={{ transform: `scaleX(${share})` }} />
        <span role="status">{ready ? "Let's go" : `${STAGE_LINE[status?.stage ?? "queued"]}${status?.stage === "writing" ? `, ${status.done} of ${status.total}` : ""}`}</span>
      </button>
      {!ready && <p className="muted">You can start after three slides.</p>}
      {plan && plan.syllabus.length > 0 && (
        <ol className="plan-chapters">{plan.syllabus.map((c) => <li key={c.chapter_id}><strong>{c.title}</strong></li>)}</ol>
      )}
      {refreshers.length > 0 && (
        <section className="refreshers">
          <h2>Can you answer these?</h2>
          {refreshers.map((r) => (
            <details key={r.concept}>
              <summary>{r.check_question || r.concept}</summary>
              <p>{r.refresher}</p>
            </details>
          ))}
        </section>
      )}
    </div>
  );
}
