import { useState } from "react";
import {
  DEPTHS,
  type Chapter,
  type ConceptMastery,
  type CourseBrief,
  type Depth,
  type ProjectDetail,
  type PublicAssignment,
  type ReadinessSummary,
} from "../api";
import { DeckReviewLinks } from "./DeckReviewLinks";
import { IconAlertCircle, IconCheckCircle } from "./Icons";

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
  onDrillConcept?: (prompt: string, slideIndex?: number) => void;
  onResolveMisconception?: (misconceptionId: string, resolved: boolean) => Promise<void> | void;
}

const DEPTH_HELP: Record<Depth, string> = {
  intuition: "mental models & analogies",
  implementation: "how it's built & used",
  math: "derivations & formulas",
};
const MASTERY_LABEL = { not_started: "Not started", in_progress: "In progress", mastered: "Mastered" } as const;

function fallbackReadiness(project: ProjectDetail): ReadinessSummary {
  if (project.readiness) return project.readiness;
  const mastered = project.syllabus.filter((c) => c.mastery_status === "mastered").length;
  const total = project.syllabus.length;
  const score = total ? Math.round((mastered / total) * 100) : 0;
  return {
    readiness_score: score,
    chapters_mastered: mastered,
    chapters_total: total,
    concepts_total: project.syllabus.reduce((acc, c) => acc + c.key_concepts.length, 0),
    concepts_mastered: 0,
    concepts_developing: 0,
    concepts_weak: 0,
    open_misconceptions: project.open_misconceptions,
    resolved_misconceptions: 0,
    recommended_action: total ? "Keep studying and complete chapter checkpoints." : "Build the course outline to start tracking mastery.",
  };
}

function conceptTier(score: number, attempts: number, chapterStatus: Chapter["mastery_status"]): "strong" | "mid" | "weak" | "untested" {
  if (attempts === 0 && score === 0 && chapterStatus !== "mastered") return "untested";
  if (score >= 80) return "strong";
  if (score >= 50) return "mid";
  if (attempts > 0 || score > 0) return "weak";
  return chapterStatus === "mastered" ? "strong" : "untested";
}

function chapterConcepts(c: Chapter): ConceptMastery[] {
  if (c.concepts && c.concepts.length > 0) return c.concepts;
  const fallbackScore = c.mastery_status === "mastered" ? 100 : c.mastery_status === "in_progress" ? 55 : 0;
  return c.key_concepts.map((k, i) => ({
    concept_id: `${c.chapter_id}_${i}`,
    name: k,
    score: fallbackScore,
    attempts: c.mastery_status === "not_started" ? 0 : 1,
    correct: c.mastery_status === "mastered" ? 1 : 0,
  }));
}

/**
 * Mastery heatmap, exam readiness gauge, interactive misconceptions ledger,
 * outline chapters, depth calibration, checkpoints, and final exam.
 */
export function CoursePanel(props: Props) {
  const { project, assignments, slideIndex, busy } = props;
  const [resolvingId, setResolvingId] = useState<string | null>(null);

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
        <p className="muted">Split the deck into chapters & subtopics to unlock the mastery heatmap, checkpoints, and final exam.</p>
        <button onClick={props.onBuildOutline} disabled={Boolean(busy)}>
          {busy === "outline" ? "Reading the deck…" : "Build outline"}
        </button>
      </section>
    );
  }

  const exams = assignments.filter((a) => a.kind === "final_exam");
  const readiness = fallbackReadiness(project);
  const circumference = 2 * Math.PI * 26;
  const dashOffset = circumference * (1 - Math.max(0, Math.min(100, readiness.readiness_score)) / 100);
  const misconceptions = project.misconceptions ?? [];
  const openGaps = misconceptions.filter((m) => m.status === "open");
  const resolvedGaps = misconceptions.filter((m) => m.status === "resolved");

  const handleResolve = async (id: string, resolved: boolean) => {
    if (!props.onResolveMisconception) return;
    setResolvingId(id);
    try {
      await props.onResolveMisconception(id, resolved);
    } finally {
      setResolvingId(null);
    }
  };

  return (
    <section className="course">
      <div className="readiness-hero">
        <div className="readiness-top">
          <div className="readiness-ring-wrap" aria-label={`Exam readiness ${readiness.readiness_score}%`}>
            <svg className="readiness-ring" width="66" height="66" viewBox="0 0 66 66">
              <circle className="ring-track" cx="33" cy="33" r="26" />
              <circle
                className="ring-fill"
                cx="33"
                cy="33"
                r="26"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
              />
            </svg>
            <span className="readiness-pct mono">{readiness.readiness_score}%</span>
          </div>

          <div className="readiness-info">
            <span className="eyebrow">Exam Readiness</span>
            <div className="readiness-stats mono small">
              <span>{readiness.chapters_mastered}/{readiness.chapters_total} chapters</span>
              <span>{readiness.concepts_mastered}/{readiness.concepts_total} subtopics</span>
              {readiness.resolved_misconceptions > 0 && (
                <span className="ok-text">{readiness.resolved_misconceptions} cleared</span>
              )}
            </div>
            {meta}
          </div>
        </div>

        <p className="readiness-action small">{readiness.recommended_action}</p>
      </div>

      <DeckReviewLinks projectId={project.project_id} title={project.title} />

      {project.brief && (
        <BriefSection
          brief={project.brief}
          projectTitle={project.title}
          onDrillConcept={props.onDrillConcept}
        />
      )}

      {!project.target_depth && <Calibration busy={busy} onCalibrate={props.onCalibrate} />}

      <div className="heatmap-section">
        <div className="section-mini-head">
          <h3>Subtopic mastery heatmap</h3>
          <span className="heatmap-legend mono">
            <i className="dot untested" /> untested
            <i className="dot weak" /> &lt;50%
            <i className="dot mid" /> 50–79%
            <i className="dot strong" /> 80%+
          </span>
        </div>

        <div className="heatmap-chapters">
          {project.syllabus.map((chapter) => {
            const concepts = chapterConcepts(chapter);
            if (concepts.length === 0) return null;
            return (
              <div key={`${chapter.chapter_id}:map`} className="heatmap-group">
                <div className="heatmap-group-title small">
                  <span>{chapter.title}</span>
                  <span className="mono muted">{chapter.mastery_score ?? 0}%</span>
                </div>
                <div className="heatmap-grid">
                  {concepts.map((cm) => {
                    const tier = conceptTier(cm.score, cm.attempts, chapter.mastery_status);
                    return (
                      <button
                        key={cm.concept_id}
                        type="button"
                        className={`concept-tile tier-${tier}`}
                        onClick={() =>
                          props.onDrillConcept?.(
                            `Quiz me on "${cm.name}" from "${chapter.title}" to sharpen my mastery.`,
                            chapter.slide_range[0],
                          )
                        }
                        title={`${cm.name}: ${cm.score}% (${cm.attempts} checks) — click to drill`}
                      >
                        <span className="concept-name">{cm.name}</span>
                        <span className="concept-score mono">
                          {tier === "untested" ? "—" : `${cm.score}%`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {misconceptions.length > 0 && (
        <div className="misconceptions-section">
          <div className="section-mini-head">
            <h3>Misconceptions ledger</h3>
            <span className="mono small muted">{openGaps.length} open · {resolvedGaps.length} cleared</span>
          </div>
          <ul className="misconception-list">
            {[...openGaps, ...resolvedGaps].map((m) => (
              <li key={m.id} className={`misconception-card ${m.status}`}>
                <div className="misconception-head">
                  <span className={`misc-pill ${m.status}`}>
                    {m.status === "open" ? <IconAlertCircle size={12} /> : <IconCheckCircle size={12} />}
                    {m.concept}
                  </span>
                  {typeof m.logged_at_slide === "number" && (
                    <button
                      type="button"
                      className="link mono small"
                      onClick={() => props.onGoToSlide(m.logged_at_slide!)}
                    >
                      slide {m.logged_at_slide + 1}
                    </button>
                  )}
                </div>
                <p className="small misconception-desc">{m.description}</p>
                <div className="misconception-actions">
                  {m.status === "open" && props.onDrillConcept && (
                    <button
                      type="button"
                      className="ghost small"
                      onClick={() =>
                        props.onDrillConcept?.(
                          `Help me fix this misconception on "${m.concept}": ${m.description}. Quiz me on it step by step.`,
                          typeof m.logged_at_slide === "number" ? m.logged_at_slide : undefined,
                        )
                      }
                    >
                      Drill gap
                    </button>
                  )}
                  {props.onResolveMisconception && (
                    <button
                      type="button"
                      className="ghost small"
                      disabled={resolvingId === m.id}
                      onClick={() => void handleResolve(m.id, m.status === "open")}
                    >
                      {resolvingId === m.id
                        ? "Saving…"
                        : m.status === "open"
                          ? "Mark resolved"
                          : "Reopen"}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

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
  const chScore = chapter.mastery_score ?? (chapter.mastery_status === "mastered" ? 100 : 0);
  return (
    <li className={`chapter ${here ? "here" : ""}`}>
      <div className="chapter-head">
        <button className="link" onClick={() => onGoToSlide(first)}>
          {chapter.title}
        </button>
        <span className="muted small mono">
          {first + 1}–{last + 1}
        </span>
        {chScore > 0 && <span className="mono small chapter-score">{chScore}%</span>}
        <span className={`badge mastery-${chapter.mastery_status}`}>{MASTERY_LABEL[chapter.mastery_status]}</span>
      </div>
      {chapter.summary && chapter.summary !== chapter.why && <p className="muted small">{chapter.summary}</p>}
      <ChapterFraming chapter={chapter} open={here} />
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

/** The professor's framing of the whole course: why, assumed knowledge (with refreshers), outcomes. */
function BriefSection({
  brief,
  projectTitle,
  onDrillConcept,
}: {
  brief: CourseBrief;
  projectTitle: string;
  onDrillConcept?: (prompt: string, slideIndex?: number) => void;
}) {
  const has = brief.why || brief.prerequisites.length > 0 || brief.objectives.length > 0;
  if (!has) return null;
  return (
    <div className="course-brief" aria-label="About this course">
      {brief.why && (
        <div>
          <h4>Why this matters</h4>
          <p>{brief.why}</p>
          {brief.big_idea && (
            <p className="muted small">
              <strong>Big idea:</strong> {brief.big_idea}
            </p>
          )}
        </div>
      )}
      {brief.prerequisites.length > 0 && (
        <div>
          <h4>You should already know</h4>
          <ul className="prereq-list">
            {brief.prerequisites.map((pre) => (
              <li key={pre.concept}>
                <details>
                  <summary>{pre.concept}</summary>
                  {pre.why_needed && <p className="muted small">Needed for: {pre.why_needed}</p>}
                  {pre.refresher && <p className="small">{pre.refresher}</p>}
                  {pre.check_question && <p className="small prereq-check">Check yourself: {pre.check_question}</p>}
                  {onDrillConcept && (
                    <button
                      type="button"
                      className="ghost small prereq-review-btn"
                      onClick={() =>
                        onDrillConcept(
                          `Give me a concise professor-led refresher on "${pre.concept}" as assumed background for "${projectTitle}".`,
                          0,
                        )
                      }
                    >
                      Review with tutor
                    </button>
                  )}
                </details>
              </li>
            ))}
          </ul>
        </div>
      )}
      {brief.objectives.length > 0 && (
        <div>
          <h4>By the end you can</h4>
          <ul>
            {brief.objectives.map((o) => (
              <li key={o}>{o}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** A chapter's why, goals, what it builds on, and the misconceptions to watch for. */
function ChapterFraming({ chapter, open }: { chapter: Chapter; open: boolean }) {
  const objectives = chapter.objectives ?? [];
  const prerequisites = chapter.prerequisites ?? [];
  const misconceptions = chapter.misconceptions ?? [];
  if (!chapter.why && !objectives.length && !prerequisites.length && !misconceptions.length) return null;
  return (
    <details className="chapter-framing" open={open}>
      <summary className="small muted">Why, goals and pitfalls</summary>
      {chapter.why && <p>{chapter.why}</p>}
      {objectives.length > 0 && (
        <div>
          <h5>Goals</h5>
          <ul>
            {objectives.map((o) => (
              <li key={o}>{o}</li>
            ))}
          </ul>
        </div>
      )}
      {prerequisites.length > 0 && (
        <div>
          <h5>Builds on</h5>
          <p className="small">{prerequisites.join(" · ")}</p>
        </div>
      )}
      {misconceptions.length > 0 && (
        <div>
          <h5>Common misconceptions</h5>
          <ul>
            {misconceptions.map((m) => (
              <li key={m} className="misconception-item">
                {m}
              </li>
            ))}
          </ul>
        </div>
      )}
    </details>
  );
}

function AttemptButton({ a, onOpen }: { a: PublicAssignment; onOpen: (id: string) => void }) {
  const label = a.status === "graded" ? `${Math.round((a.score ?? 0) * 100)}%` : "in progress";
  return (
    <button className="ghost small" onClick={() => onOpen(a.assignment_id)}>
      {a.kind === "final_exam"
        ? "Exam"
        : a.kind === "recap" && a.slide_range
          ? `Recap ${a.slide_range[0] + 1}–${a.slide_range[1] + 1}`
          : "Attempt"}{" "}
      · {label}
    </button>
  );
}
