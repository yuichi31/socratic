import { useState } from "react";
import { DEPTHS, type Chapter, type Depth, type ProjectDetail, type PublicAssignment } from "../api";

interface Props {
  project: ProjectDetail;
  assignments: PublicAssignment[];
  slideIndex: number;
  busy: string | null;
  onBuildOutline: () => void;
  onCalibrate: (depth: Depth, baseline: string) => void;
  onSetDepth: (chapterId: string, depth: Depth) => void;
  onGoToSlide: (index: number) => void;
  onCheckpoint: (chapterId: string) => void;
  onExam: (force: boolean) => void;
  onOpenAssignment: (assignmentId: string) => void;
}

const DEPTH_HELP: Record<Depth, string> = {
  intuition: "mental models & analogies",
  implementation: "how it's built & used",
  math: "derivations & formulas",
};
const MASTERY_LABEL = { not_started: "Not started", in_progress: "In progress", mastered: "Mastered" } as const;

/** Outline, mastery progression, depth calibration, checkpoints, and final exam. */
export function CoursePanel(props: Props) {
  const { project, assignments, slideIndex, busy } = props;

  const meta = (
    <div className="course-meta">
      <span className="badge muted" data-testid="misconceptions-count">
        {project.open_misconceptions} open misconception{project.open_misconceptions === 1 ? "" : "s"}
      </span>
      {project.target_depth && <span className="badge muted">depth: {project.target_depth}</span>}
    </div>
  );

  if (project.syllabus.length === 0) {
    return (
      <section className="course empty">
        <h2>Course outline</h2>
        {meta}
        <p className="muted">Split the deck into chapters to unlock depth settings, checkpoints and the final exam.</p>
        <button onClick={props.onBuildOutline} disabled={Boolean(busy)}>
          {busy === "outline" ? "Reading the deck…" : "Build outline"}
        </button>
      </section>
    );
  }

  const exams = assignments.filter((a) => a.kind === "final_exam");
  const masteredCount = project.syllabus.filter((c) => c.mastery_status === "mastered").length;
  const masteryPct = Math.round((masteredCount / Math.max(1, project.syllabus.length)) * 100);

  return (
    <section className="course">
      <div className="course-summary-card">
        <div className="course-summary-top">
          <span className="eyebrow">Mastery Progress</span>
          <span className="mono small">
            {masteredCount} / {project.syllabus.length} mastered
          </span>
        </div>
        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${masteryPct}%` }} />
        </div>
        {meta}
      </div>

      {!project.target_depth && <Calibration busy={busy} onCalibrate={props.onCalibrate} />}

      <ol className="chapters">
        {project.syllabus.map((chapter) => (
          <ChapterRow
            key={chapter.chapter_id}
            chapter={chapter}
            {...props}
            here={slideIndex >= chapter.slide_range[0] && slideIndex <= chapter.slide_range[1]}
            atEnd={slideIndex === chapter.slide_range[1]}
            attempts={assignments.filter((a) => a.chapter_id === chapter.chapter_id)}
          />
        ))}
      </ol>

      <div className="exam">
        <h3>Final exam</h3>
        <p className="muted small">
          Built from your logged misconceptions, cross-chapter questions and a spoken teach-back with a blank whiteboard.
        </p>
        {exams.map((a) => (
          <AttemptButton key={a.assignment_id} a={a} onOpen={props.onOpenAssignment} />
        ))}
        {project.exam_unlocked ? (
          <button onClick={() => props.onExam(false)} disabled={Boolean(busy)}>
            {busy === "exam" ? "Writing your exam…" : "Start final exam"}
          </button>
        ) : (
          <p className="small">
            Unlocks once every chapter is mastered.{" "}
            <button className="link" onClick={() => props.onExam(true)} disabled={Boolean(busy)}>
              Take it anyway
            </button>
          </p>
        )}
      </div>
    </section>
  );
}

function Calibration({ busy, onCalibrate }: Pick<Props, "busy" | "onCalibrate">) {
  const [baseline, setBaseline] = useState("");
  return (
    <div className="calibration">
      <h3>How deep should we go?</h3>
      <p className="muted small">Pick one, or just tell the tutor out loud. It will ask.</p>
      <input value={baseline} onChange={(e) => setBaseline(e.target.value)} placeholder="What do you already know? (optional)" />
      <div className="chips">
        {DEPTHS.map((d) => (
          <button key={d} onClick={() => onCalibrate(d, baseline)} disabled={Boolean(busy)} title={DEPTH_HELP[d]}>
            {d}
          </button>
        ))}
      </div>
    </div>
  );
}

function ChapterRow({
  chapter,
  here,
  atEnd,
  attempts,
  busy,
  onSetDepth,
  onGoToSlide,
  onCheckpoint,
  onOpenAssignment,
}: Props & { chapter: Chapter; here: boolean; atEnd: boolean; attempts: PublicAssignment[] }) {
  const [first, last] = chapter.slide_range;
  return (
    <li className={`chapter ${here ? "here" : ""}`}>
      <div className="chapter-head">
        <button className="link" onClick={() => onGoToSlide(first)}>
          {chapter.title}
        </button>
        <span className="muted small mono">
          {first + 1}–{last + 1}
        </span>
        <span className={`badge mastery-${chapter.mastery_status}`}>{MASTERY_LABEL[chapter.mastery_status]}</span>
      </div>
      {chapter.summary && <p className="muted small">{chapter.summary}</p>}
      <div className="chips depth" role="group" aria-label={`Depth for ${chapter.title}`}>
        {DEPTHS.map((d) => (
          <button
            key={d}
            className={d === chapter.depth ? "on" : "ghost"}
            title={DEPTH_HELP[d]}
            onClick={() => d !== chapter.depth && onSetDepth(chapter.chapter_id, d)}
          >
            {d}
          </button>
        ))}
      </div>
      <div className="chapter-actions">
        {attempts.map((a) => (
          <AttemptButton key={a.assignment_id} a={a} onOpen={onOpenAssignment} />
        ))}
        <button className={atEnd ? "" : "ghost"} disabled={Boolean(busy)} onClick={() => onCheckpoint(chapter.chapter_id)}>
          {busy === `checkpoint:${chapter.chapter_id}` ? "Writing questions…" : atEnd ? "Chapter checkpoint ready" : "Checkpoint"}
        </button>
      </div>
    </li>
  );
}

function AttemptButton({ a, onOpen }: { a: PublicAssignment; onOpen: (id: string) => void }) {
  const label = a.status === "graded" ? `${Math.round((a.score ?? 0) * 100)}%` : "in progress";
  return (
    <button className="ghost small" onClick={() => onOpen(a.assignment_id)}>
      {a.kind === "final_exam" ? "Exam" : "Attempt"} · {label}
    </button>
  );
}
