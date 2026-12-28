// Lectures written live by Claude, for topics the demo has no recording of: a plan, then the slides, two at a time, told
// what the app tells its own author (backend/authoring/slide_guide.py, read here as it is). Every slide is drawn once out
// of sight, so one with a mistake in it goes back before anyone sees it.

import guide from "../../backend/authoring/slide_guide.py?raw";
import type { Chapter, CourseBrief, Depth, LectureLength, ProjectDetail } from "../src/api";
import { type Figure, SLIDE_H, SLIDE_W, type SlideSpec, type Value } from "../src/slides/types";
import { LECTURE_READY_SLIDES, readyPrefix } from "../src/progressive";
import type { Sample } from "./brain";
import { MADE } from "./made";

/** Loaded when the first lecture is written: the app loads it with the study screen too. */
let engine: typeof import("../src/slides/engine") | null = null;
async function getReady() {
  engine ??= await import("../src/slides/engine");
  await engine.slideFonts();
}

const part = (name: string) => (guide.match(new RegExp(`^${name} = """([\\s\\S]*?)"""`, "m"))?.[1] ?? "").replace(/\\\\/g, "\\");
const GUIDE = [part("WRITING"), part("NUMBERS"), part("FIGURES"), part("EXAMPLE")].join("\n\n");

const SLIDES: Record<LectureLength, string> = { short: "6 or 7", medium: "8 or 9", long: "10 to 12" };
const DEPTH: Record<Depth, string> = {
  intuition: "plain-English mental models, toy examples, light notation, no proofs",
  implementation: "how practitioners build and use it, with small round numbers",
  math: "the essential formulas, every symbol explained and checked on easy numbers first",
};
const PER_CALL = 2, AT_ONCE = 4; // slides
const TRIES = 3, BACK_OFF_MS = 6000;

interface PlannedSlide { chapter: number; role: string; headline: string; figure: string; visual: string; content: string[]; ask: string }
export interface LecturePlan {
  title: string; short_title: string; audience: string; big_idea: string; why: string; hook: string;
  prerequisites: CourseBrief["prerequisites"]; objectives: string[];
  example?: { story: string; values?: Value[]; formulas?: string[] };
  chapters: { title: string; why: string; objectives: string[]; misconceptions: string[]; key_concepts: string[] }[];
  slides: PlannedSlide[];
}
export interface LectureRequest { title?: string; prompt: string; student?: string; notes?: string; depth: Depth; length: LectureLength }

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Asks again when Claude is busy; anything else is for the caller. */
async function patient(sampler: Sample, prompt: string): Promise<unknown> {
  for (let n = 1; ; n++) {
    try {
      return await sampler.json(prompt, { cache: false });
    } catch (err) {
      if ((err as { code?: string }).code === "not_granted" || n === TRIES) throw err;
      await pause((err as { code?: string }).code === "rate_limited" ? BACK_OFF_MS * n : 400);
    }
  }
}

async function planLecture(sampler: Sample, want: LectureRequest): Promise<LecturePlan> {
  const plan = (await patient(sampler, [
    `Design a lecture of ${SLIDES[want.length]} slides for one student: ${DEPTH[want.depth]}. You go from one familiar situation to a tiny example to the working idea, one new thing per slide, and you make students predict before they see.`,
    `THEY WANT TO LEARN: ${want.title ? `${want.title}. ` : ""}${want.prompt.slice(0, 2000)}`,
    want.notes ? `THEIR NOTES (cover what is in them):\n${want.notes.slice(0, 8000)}` : "",
    want.student ? `ABOUT THEM: ${want.student} Start from what they have right, spend the time on the gaps, and don't teach what they know.` : "",
    "example: one concrete case that runs through the whole lecture, its quantities as values and its relations as formulas; give one or two values min and max so the student can move them. Formula syntax: price(r) = sum(t,1,n, c/(1+r/100)^t). Check every number.",
    "chapters: 2 or 3. key_concepts: 2 to 4 textbook terms each. misconceptions: 1 tempting wrong belief each, as the student would put it.",
    "slides, in order: a `title`, an `intro` (the familiar situation), then `concept`, `mechanism`, `worked_example`, `misconception` as the idea needs, a `summary` and a `practice`. headline: a sentence of 5 to 10 words that says what is true, no colon. figure: one of plot, bars, dots, flow, sequence, tree, timeline, cells, grid, table, equation, steps, versus, code, number, points. Vary them: at most one versus, points only for summary and practice, and a plot, bars, dots or grid built on the example wherever a quantity matters. visual: what the figure shows, in one sentence. content: 1 to 3 facts it needs. ask: the question the tutor puts there.",
    'Return JSON: {"title", "short_title", "audience", "big_idea", "why", "hook", "prerequisites": [{"concept", "why_needed", "refresher", "check_question"}] (at most 3), "objectives": string[], "example": {"story", "values": [{"id", "label", "value", "min"?, "max"?, "step"?, "format"}], "formulas": string[]}, "chapters": [{"title", "why", "objectives": string[], "misconceptions": string[], "key_concepts": string[]}], "slides": [{"chapter": number (from 1), "role", "headline", "figure", "visual", "content": string[], "ask"}]}',
  ].filter(Boolean).join("\n\n"))) as LecturePlan;
  if (!plan?.slides || plan.slides.length < 4 || !plan.chapters?.length) throw new Error("Claude's plan couldn't be used. Try again.");
  let at = 1;
  for (const s of plan.slides) at = s.chapter = Math.min(plan.chapters.length, Math.max(at, s.chapter || 1));
  return plan;
}

const brief = (plan: LecturePlan, i: number) => {
  const s = plan.slides[i];
  return [`SLIDE ${i + 1} (role: ${s.role}, chapter: ${plan.chapters[s.chapter - 1].title})`, `Headline: ${s.headline}`, `Figure: ${s.figure}. ${s.visual ?? ""}`,
    ...(s.content ?? []).map((c) => `- ${c}`), s.ask && s.role !== "title" ? `The tutor will ask: ${s.ask}` : "",
    s.role === "title" ? "The one curve, flow or picture the lecture is about, kept bare: no points, notes or ask." : "",
    s.role === "summary" ? "points, numbered, 2 to 4 sentences that still make sense a year later. No notes, no ask." : "",
    s.role === "practice" ? "points, numbered: 2 or 3 whole problems with their numbers, each ending in a question. No answers, no ask." : "",
    s.role === "misconception" ? "versus with \"myth\": true, or a figure in which the wrong belief visibly fails." : ""].filter(Boolean).join("\n");
};

const RETURN = 'Return JSON: {"slides": [...]}, one object for each slide asked for, in order, with "headline", "figure", "notes", "ask", and when used "lede", "values", "formulas".';

async function writeSlides(sampler: Sample, plan: LecturePlan, which: number[], wrong?: { spec: SlideSpec; issues: string[] }): Promise<SlideSpec[]> {
  const example = plan.example?.story ? `THE LECTURE'S EXAMPLE (use this case and these numbers): ${plan.example.story}\nvalues: ${JSON.stringify(plan.example.values ?? [])}\nformulas: ${JSON.stringify(plan.example.formulas ?? [])}\nCopy the ones a slide uses into its own values and formulas, unchanged.` : "";
  const out = (await patient(sampler, [
    "You write lecture slides the way the best textbook authors do: one idea, one figure that shows it, and very few words. A layout engine draws what you describe, so you never place anything.",
    GUIDE,
    `DECK: ${plan.title}\nAudience: ${plan.audience}\nBig idea: ${plan.big_idea}\nOutline (don't draw a figure that another slide already has):\n${plan.slides.map((s, i) => `${i + 1}. [${s.role}] ${s.headline} (${s.figure})`).join("\n")}`,
    example,
    which.map((i) => brief(plan, i)).join("\n\n"),
    wrong ? `Your previous version:\n${JSON.stringify(wrong.spec)}\nWhat was wrong with it:\n${wrong.issues.map((x) => `- ${x}`).join("\n")}\nFix that and change nothing else.` : "",
    RETURN,
  ].filter(Boolean).join("\n\n"))) as { slides: SlideSpec[] };
  return Array.isArray(out) ? out : out.slides;
}

/** What follows from a slide's place in the lecture rather than from its author (backend/authoring/slide_build.py, shaped). */
function shaped(spec: SlideSpec, plan: LecturePlan, i: number): SlideSpec {
  const { role } = plan.slides[i], still = ["title", "summary", "practice"].includes(role);
  const values = spec.values?.map((v) => {
    const lever = plan.example?.values?.find((x) => x.id === v.id && x.min != null && x.max != null);
    return lever && v.min == null ? { ...v, min: lever.min, max: lever.max, step: v.step ?? lever.step } : v;
  });
  return { ...spec, values, kind: role === "title" ? "title" : "content", ask: still ? undefined : spec.ask || undefined, lede: spec.lede || undefined };
}

/** A plain slide made of the plan's own points, for when the other one can't be drawn. */
function plainSlide(plan: LecturePlan, i: number): SlideSpec {
  const s = plan.slides[i];
  if (s.role === "title") return { kind: "title", headline: s.headline };
  return { kind: "content", headline: s.headline, figure: { type: "points", items: (s.content?.length ? s.content : [s.visual || s.headline]).slice(0, 4).map((title) => ({ title })) } as Figure };
}

const UNDRAWABLE = "it can't be drawn";
/** Draws a slide out of sight: what it says, and what is wrong with it. */
export function read(spec: SlideSpec): { text: string; issues: string[] } {
  const host = document.createElement("div");
  host.className = "s-live";
  host.setAttribute("aria-hidden", "true");
  Object.assign(host.style, { position: "fixed", left: "-9999px", top: "0", width: `${SLIDE_W}px`, height: `${SLIDE_H}px`, pointerEvents: "none" });
  document.body.append(host);
  try {
    const made = engine!.mountSlide(host, spec), out = { text: host.innerText.replace(/\n{3,}/g, "\n\n").trim(), issues: [...made.issues] };
    if (!spec.headline) out.issues.push("the slide has no headline");
    made.destroy();
    return out;
  } catch (err) {
    return { text: spec.headline ?? "", issues: [`${UNDRAWABLE}: ${(err as Error).message}`] };
  } finally {
    host.remove();
  }
}

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

/** The lecture as the app keeps it, with nothing on its slides yet. */
export function emptyLecture(id: string, plan: LecturePlan, depth: Depth, title = plan.title): ProjectDetail {
  const at = new Date().toISOString(), total = plan.slides.length;
  const syllabus = plan.chapters.flatMap((c, n): Chapter[] => {
    const mine = plan.slides.flatMap((s, i) => (s.chapter === n + 1 ? [i] : []));
    if (!mine.length) return [];
    return [{
      chapter_id: `ch_${n + 1}`, title: c.title, slide_range: [mine[0], mine[mine.length - 1]], depth, mastery_status: "not_started", mastery_score: 0, summary: c.why, key_concepts: c.key_concepts,
      concepts: c.key_concepts.map((name) => ({ concept_id: slug(name), name, score: 0, attempts: 0, correct: 0, last_assessed_at: null })),
      why: c.why, objectives: c.objectives, prerequisites: [], misconceptions: c.misconceptions, recap_after: [],
    }];
  });
  return {
    project_id: id, title, total_slides: total, last_slide_index: 0, target_depth: depth, chapters_total: syllabus.length, chapters_mastered: 0, open_misconceptions: 0, mastery_score: 0, readiness_score: 0,
    rolling_summary: "", touched_at: at, building_ready: 0, building_total: total,
    slides: plan.slides.map((s, index) => ({ index, text: s.headline, live: true })), syllabus,
    brief: { audience: plan.audience, big_idea: plan.big_idea, why: plan.why, hook: plan.hook, prerequisites: plan.prerequisites ?? [], objectives: plan.objectives ?? [] },
    misconceptions: [], baseline: "", exam_unlocked: false, notes_markdown: "", slide_notes: {}, notes_mode: "auto", citations: [], diagrams: [], has_pdf: false, pending_slides: plan.slides.map((_, i) => i), building: null, build_error: null, extra_slides: [],
  };
}

/** One build that is under way, for the status route. */
export interface Build { startedAt: number; stage: "planning" | "writing" | "done" | "failed"; project: ProjectDetail | null; error: string | null }
export const slidesReady = (b: Build) => (b.project ? readyPrefix(b.project.pending_slides, b.project.total_slides) : 0);
export const canOpen = (b: Build) => Boolean(b.project) && slidesReady(b) >= Math.min(LECTURE_READY_SLIDES, b.project!.total_slides);

/** `onPlan`: the lecture exists, without slides. `changed`: something about it has. */
interface Listeners { onPlan: (project: ProjectDetail) => void; changed: () => void }

function begin(id: string, on: Listeners) {
  const build: Build = { startedAt: Date.now(), stage: "planning", project: null, error: null };
  return {
    build,
    planned(plan: LecturePlan, want: LectureRequest) {
      const project = emptyLecture(id, plan, want.depth, want.title || plan.title);
      project.building = { generation_id: id, ready_slides: 0, total: project.total_slides, stage: "writing" };
      Object.assign(build, { stage: "writing", project });
      MADE[id] = [];
      on.onPlan(project);
    },
    keep(i: number, spec: SlideSpec) {
      const p = build.project!;
      MADE[id][i] = spec;
      p.slides[i].text = read(spec).text;
      p.pending_slides = p.pending_slides!.filter((x) => x !== i);
      p.building_ready = p.building!.ready_slides = slidesReady(build);
      on.changed();
    },
    finish(error: string | null) {
      Object.assign(build, { stage: error ? "failed" : "done", error });
      if (build.project) Object.assign(build.project, { building: null, build_error: error, ...(error ? {} : { building_ready: null, building_total: null }) });
      on.changed();
    },
  };
}

const why = (err: unknown) => {
  const code = (err as { code?: string }).code;
  return code === "not_granted" ? "A new lecture takes Claude, and this page isn't allowed to ask. Allow it, then try again."
    : code === "rate_limited" ? "Claude has had enough requests for now. Try again in a few minutes." : "Claude couldn't write this lecture. Try again.";
};

export function buildLive(sampler: Sample, id: string, want: LectureRequest, on: Listeners): Build {
  const { build, planned, keep, finish } = begin(id, on);
  const run = async () => {
    const plan = await planLecture(sampler, want), total = plan.slides.length;
    planned(plan, want);
    await getReady();
    const jobs = Array.from({ length: Math.ceil(total / PER_CALL) }, (_, n) => Array.from({ length: Math.min(PER_CALL, total - n * PER_CALL) }, (_, k) => n * PER_CALL + k));
    let refused: unknown = null;
    const lost: number[] = [];
    const work = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const specs = await writeSlides(sampler, plan, job).catch((err) => ((refused = err), [] as SlideSpec[]));
        if (!specs?.length) {
          lost.push(...job);
          continue;
        }
        await Promise.all(job.map(async (i, k) => {
          let spec = specs[k] && shaped(specs[k], plan, i);
          const first = spec && read(spec);
          if (first?.issues.length) {
            const [again] = await writeSlides(sampler, plan, [i], { spec, issues: first.issues }).catch(() => []);
            const fixed = again && shaped(again, plan, i);
            if (fixed && read(fixed).issues.length <= first.issues.length) spec = fixed;
            if (read(spec).issues.some((x) => x.startsWith(UNDRAWABLE))) spec = plainSlide(plan, i);
          }
          keep(i, spec ?? plainSlide(plan, i));
        }));
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    if (lost.length === total) throw refused ?? new Error("no slides");
    for (const i of lost) keep(i, plainSlide(plan, i));
    finish(null);
  };
  void run().catch((err) => finish(why(err)));
  return build;
}

const RECORDED_MS = { plan: 4500, slide: 2200 };

/** A lecture written before, coming in at about the pace of one being written, three times as fast. */
export function buildRecorded(id: string, plan: LecturePlan, specs: SlideSpec[], want: LectureRequest, on: Listeners): Build {
  const { build, planned, keep, finish } = begin(id, on);
  void (async () => {
    await pause(RECORDED_MS.plan);
    planned(plan, want);
    await getReady();
    for (const [i, spec] of specs.entries()) {
      await pause(RECORDED_MS.slide);
      keep(i, spec);
    }
    finish(null);
  })();
  return build;
}

export const failed = (): Build => ({ startedAt: Date.now(), stage: "failed", project: null, error: why({ code: "not_granted" }) });
