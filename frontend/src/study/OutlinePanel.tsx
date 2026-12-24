// The outline: where you are, what to fix, and each chapter with what you've understood of it.

import { useState } from "react";
import {
  DEPTHS, type Chapter, type ConceptMastery, type CourseBrief, type Depth, type Misconception, type ProjectDetail,
  type PublicAssignment,
} from "../api";
import { plural } from "./text";

interface Props {
  project: ProjectDetail;
  assignments: PublicAssignment[];
  slideIndex: number;
  /** Label of the action that is running, if any. */
  busy: string | null;
  canAsk: boolean;
  onBuildOutline: () => void;
  onSetDepth: (chapterId: string, depth: Depth) => void;
  onGoToSlide: (index: number) => void;
  onCheckpoint: (chapterId: string) => void;
  onExam: (force: boolean) => void;
  onOpenAssignment: (assignmentId: string) => void;
  /** Send the tutor a request, after moving to a slide. */
  onAsk: (prompt: string, slideIndex?: number) => void;
  onResolve: (misconceptionId: string, resolved: boolean) => Promise<void> | void;
}

type Level = "untested" | "shaky" | "growing" | "solid";
const LEVEL_WORD: Record<Level, string> = { untested: "not asked yet", shaky: "shaky", growing: "getting there", solid: "solid" };

export function conceptLevel(c: Pick<ConceptMastery, "score" | "attempts">): Level {
  if (c.attempts === 0 && c.score === 0) return "untested";
  if (c.score >= 80) return "solid";
  return c.score >= 50 ? "growing" : "shaky";
}

const DEPTH_WORD: Record<Depth, string> = { intuition: "Ideas", implementation: "How it's built", math: "The maths" };

export function OutlinePanel(p: Props) {
  const { project, assignments, busy } = p;
  if (project.syllabus.length === 0) {
    return (
      <div className="panel-empty">
        <p>This deck has no outline yet. With one, the tutor knows how the chapters build on each other and keeps track of what you've understood.</p>
        <button type="button" className="btn primary" onClick={p.onBuildOutline} disabled={Boolean(busy)}>
          {busy === "outline" ? "Reading the slides" : "Make the outline"}
        </button>
      </div>
    );
  }
  const concepts = project.syllabus.flatMap((c) => c.concepts ?? []);
  const count = (level: Level) => concepts.filter((c) => conceptLevel(c) === level).length;
  const gaps = (project.misconceptions ?? []).filter((m) => m.status === "open");
  const fixed = (project.misconceptions ?? []).length - gaps.length;
  const asked = concepts.length - count("untested");

  return (
    <>
      <div className="standing">
        <p className="standing-line">
          {asked === 0
            ? `${plural(concepts.length, "idea")} to get to. Answer the tutor's questions and they fill in here.`
            : `${count("solid")} of ${concepts.length} ideas solid${count("shaky") ? `, ${count("shaky")} shaky` : ""}.`}
        </p>
        <div className="standing-bar" aria-hidden="true">
          {(["solid", "growing", "shaky", "untested"] as const).map((level) => count(level) > 0 && <i key={level} className={level} style={{ flex: count(level) }} />)}
        </div>
      </div>

      {gaps.length > 0 && (
        <section className="panel-section">
          <h3>To fix</h3>
          <ul className="gaps">
            {gaps.map((m) => <Gap key={m.id} gap={m} {...p} />)}
          </ul>
        </section>
      )}
      {fixed > 0 && <p className="muted small gaps-fixed">{plural(fixed, "misunderstanding")} fixed so far.</p>}

      <section className="panel-section">
        <h3>Chapters</h3>
        <ol className="outline">
          {project.syllabus.map((c) => (
            <ChapterItem key={c.chapter_id} chapter={c} attempts={assignments.filter((a) => a.chapter_id === c.chapter_id && a.kind !== "quick_check")} {...p} />
          ))}
        </ol>
      </section>

      {project.brief && <Brief brief={project.brief} canAsk={p.canAsk} onAsk={p.onAsk} />}

      <section className="panel-section">
        <h3>Final exam</h3>
        <p className="muted">Questions across all chapters, aimed at what you got wrong, and one idea you explain out loud.</p>
        <div className="row-actions">
          {assignments.filter((a) => a.kind === "final_exam").map((a) => <Attempt key={a.assignment_id} a={a} onOpen={p.onOpenAssignment} />)}
          <button type="button" className="btn compact" disabled={Boolean(busy)} onClick={() => p.onExam(!project.exam_unlocked)}>
            {busy === "exam" ? "Writing the exam" : project.exam_unlocked ? "Start the exam" : "Take it early"}
          </button>
        </div>
      </section>
    </>
  );
}

/** The belief itself, when it was filed as a report about "the student". */
export function gapText(description: string): string {
  const text = description.replace(/^(the )?student (believes|thinks|assumes|assumed|believed|thought)( that)? /i, "");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The tutor sometimes files the start of the description as the name: then there is nothing to add. */
export function gapName(gap: Pick<Misconception, "concept" | "description">): string | null {
  const start = gap.concept.slice(0, 40).toLowerCase();
  return gap.description.toLowerCase().includes(start) ? null : gap.concept[0]?.toUpperCase() + gap.concept.slice(1);
}

function Gap({ gap, canAsk, onAsk, onResolve }: { gap: Misconception } & Props) {
  const [saving, setSaving] = useState(false);
  return (
    <li>
      {gapName(gap) && <strong>{gapName(gap)}</strong>}
      <p>{gapText(gap.description)}</p>
      <div className="row-actions">
        <button
          type="button" className="btn compact" disabled={!canAsk}
          onClick={() => onAsk(
            `Help me fix this misconception on "${gap.concept}": ${gap.description}. Quiz me on it step by step.`,
            typeof gap.logged_at_slide === "number" ? gap.logged_at_slide : undefined)}
        >
          Work on it
        </button>
        <button
          type="button" className="btn compact quiet" disabled={saving}
          onClick={async () => {
            setSaving(true);
            await onResolve(gap.id, true);
            setSaving(false);
          }}
        >
          I've got it now
        </button>
      </div>
    </li>
  );
}

function ChapterItem({ chapter, attempts, slideIndex, busy, canAsk, onGoToSlide, onAsk, onCheckpoint, onOpenAssignment, onSetDepth }:
  Props & { chapter: Chapter; attempts: PublicAssignment[] }) {
  const [first, last] = chapter.slide_range;
  const here = slideIndex >= first && slideIndex <= last;
  const [open, setOpen] = useState(here);
  return (
    <li className={here ? "here" : undefined}>
      <button type="button" className="outline-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="outline-title">{chapter.title}</span>
        <span className="muted small tabular">
          {here ? "You're here" : chapter.mastery_status === "mastered" ? "Mastered" : `${first + 1} to ${last + 1}`}
        </span>
      </button>
      {open && (
        <div className="outline-body">
          {(chapter.why || chapter.summary) && <p className="muted">{chapter.why || chapter.summary}</p>}
          <ul className="ideas">
            {(chapter.concepts ?? []).map((c) => {
              const level = conceptLevel(c);
              return (
                <li key={c.concept_id}>
                  <button type="button" className="idea" disabled={!canAsk} title="Ask me about this"
                    onClick={() => onAsk(`Quiz me on "${c.name}" from "${chapter.title}".`, first)}>
                    <i className={level} aria-hidden="true" />
                    {c.name}
                    <span className="muted small">{LEVEL_WORD[level]}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="row-actions">
            <button type="button" className="btn compact" onClick={() => onGoToSlide(first)}>Go to slide {first + 1}</button>
            <button type="button" className="btn compact" disabled={Boolean(busy)} onClick={() => onCheckpoint(chapter.chapter_id)}>
              {busy === `checkpoint:${chapter.chapter_id}` ? "Writing the test" : "Test this chapter"}
            </button>
            {attempts.map((a) => <Attempt key={a.assignment_id} a={a} onOpen={onOpenAssignment} />)}
          </div>
          <label className="depth-row small muted">
            Teach it through
            <select className="field" value={chapter.depth} onChange={(e) => onSetDepth(chapter.chapter_id, e.target.value as Depth)}>
              {DEPTHS.map((d) => <option key={d} value={d}>{DEPTH_WORD[d].toLowerCase()}</option>)}
            </select>
          </label>
        </div>
      )}
    </li>
  );
}

function Attempt({ a, onOpen }: { a: PublicAssignment; onOpen: (id: string) => void }) {
  const name = a.kind === "recap" && a.slide_range ? `Recap, slides ${a.slide_range[0] + 1} to ${a.slide_range[1] + 1}` : a.kind === "final_exam" ? "Exam" : "Test";
  return (
    <button type="button" className="btn compact quiet" onClick={() => onOpen(a.assignment_id)}>
      {name}: {a.status === "graded" ? `${Math.round((a.score ?? 0) * 100)}%` : "unfinished"}
    </button>
  );
}

function Brief({ brief, canAsk, onAsk }: { brief: CourseBrief; canAsk: boolean; onAsk: Props["onAsk"] }) {
  return (
    <section className="panel-section">
      <h3>About this lecture</h3>
      {brief.why && <p>{brief.why}</p>}
      {brief.objectives.length > 0 && (
        <details>
          <summary>What you'll be able to do</summary>
          <ul className="bullets">{brief.objectives.map((o) => <li key={o}>{o}</li>)}</ul>
        </details>
      )}
      {brief.prerequisites.map((q) => (
        <details key={q.concept}>
          <summary>Refresher: {q.concept}</summary>
          <p>{q.refresher}</p>
          {q.check_question && <p><em>{q.check_question}</em></p>}
          <button type="button" className="btn compact" disabled={!canAsk} onClick={() => onAsk(`Give me a short refresher on "${q.concept}", then check I have it.`)}>
            Go over it with me
          </button>
        </details>
      ))}
    </section>
  );
}
