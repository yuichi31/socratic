// Stands in for the Python server inside the page: the same REST routes and WebSocket messages, answered from
// recorded lessons and, where the page may ask Claude, live (brain.ts).

import type { GenerationStatus, IntakeStep, ProjectDetail, ProjectSummary, PublicAssignment, Rating, ReviewCard } from "../src/api";
import type { ClientMessage, ServerMessage, TutorMode, TutorStyle } from "../src/protocol";
import { splitSentences, splitTutorTurn } from "../src/session/transcript";
import { getSample, gradeText, intake, quizQuestion, reply, type Turn } from "./brain";
import { ATTENTION, BOND, LESSONS, loadCards, loadProjects, type RecordedTurn } from "./data";

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const uid = () => Math.random().toString(36).slice(2, 10);
const NO_LIVE = "This demo can only replay recorded replies here. Allow it to ask Claude, or run the app, and the tutor answers whatever you say.";

const db = {
  projects: loadProjects(),
  cards: loadCards(),
  reviewed: new Set<string>(),
  assignments: {} as Record<string, PublicAssignment[]>,
  secrets: {} as Record<string, PublicAssignment>, // graded copies, by assignment id
  builds: {} as Record<string, { startedAt: number; bond: boolean; opened?: boolean }>,
};

const project = (id: string): ProjectDetail => {
  const found = db.projects.find((p) => p.project_id === id);
  if (!found) throw new HttpError(404, "That topic isn't in the demo.");
  return found;
};
const assignmentsOf = (id: string) => (db.assignments[id] ??= []);

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

// --- quiz cards --------------------------------------------------------------------------------------

async function quickCheck(id: string, slide: number, since: number): Promise<PublicAssignment> {
  const recorded = LESSONS[id]?.checks[String(slide)];
  const list = assignmentsOf(id);
  if (recorded && !list.some((a) => a.assignment_id === recorded.open.assignment_id)) {
    await pause(900);
    db.secrets[recorded.open.assignment_id] = recorded.graded;
    const open = { ...recorded.open, slide_range: [since, slide] as [number, number] };
    list.push(open);
    return open;
  }
  const sampler = await getSample();
  if (!sampler) throw new HttpError(503, "The demo has no recorded question for this slide.");
  const q = await quizQuestion(sampler, project(id), since, slide, list.map((a) => a.items[0].prompt));
  const base: PublicAssignment = {
    assignment_id: `live_${uid()}`, kind: "quick_check", chapter_id: null, slide_range: [since, slide], title: "Quick check",
    items: [{ id: "q1", kind: "mcq", prompt: q.prompt, difficulty: 1, template: "", code: false, hide_slide: false, blank_ids: [], concept: q.concept, options: q.options }],
    status: "open", answers: {}, grades: [], score: null, created_at: new Date().toISOString(), graded_at: null,
  };
  db.secrets[base.assignment_id] = { ...base, items: [{ ...base.items[0], correct: q.correct, explanations: q.explanations }] };
  list.push(base);
  return base;
}

async function submit(id: string, assignmentId: string, answers: Record<string, { choice?: number; text?: string }>): Promise<PublicAssignment> {
  const list = assignmentsOf(id);
  const at = list.findIndex((a) => a.assignment_id === assignmentId);
  const secret = db.secrets[assignmentId];
  if (at < 0 || !secret) throw new HttpError(404, "That quiz isn't in the demo.");
  const item = secret.items[0];
  const given = answers[item.id] ?? {};
  let score = given.choice === item.correct ? 1 : 0;
  let feedback = item.explanations?.[item.correct ?? 0] ?? "";
  if (item.kind !== "mcq") {
    const sampler = await getSample();
    if (!sampler) throw new HttpError(503, NO_LIVE);
    ({ score, feedback } = await gradeText(sampler, item.prompt, item.rubric ?? "", given.text ?? ""));
  }
  await pause(250);
  const verdict = score >= 0.8 ? "correct" : score >= 0.4 ? "partial" : "incorrect";
  const graded: PublicAssignment = {
    ...list[at], items: secret.items, status: "graded", score, graded_at: new Date().toISOString(),
    answers: { [item.id]: { text: given.text ?? "", blanks: {}, transcript: "", choice: given.choice ?? null } },
    grades: [{ item_id: item.id, score, verdict, feedback, misconception_id: null }],
  };
  list[at] = graded;
  learned(project(id), item.concept ?? "", score, graded.slide_range?.[1] ?? 0);
  return graded;
}

/** Move the idea's score, so the outline fills in as it does in the app. */
function learned(p: ProjectDetail, concept: string, score: number, slide: number) {
  const chapter = p.syllabus.find((c) => slide >= c.slide_range[0] && slide <= c.slide_range[1]);
  if (!chapter?.concepts?.length) return;
  const idea = chapter.concepts.find((c) => concept && c.name.toLowerCase().includes(concept.toLowerCase())) ?? chapter.concepts.find((c) => c.attempts === 0) ?? chapter.concepts[0];
  const pct = Math.round(score * 100);
  idea.score = idea.attempts ? Math.round(0.45 * idea.score + 0.55 * pct) : pct;
  idea.attempts += 1;
  if (chapter.mastery_status === "not_started") chapter.mastery_status = "in_progress";
}

// --- building a lecture --------------------------------------------------------------------------------

/** The recorded opening conversation about bonds, for when the page can't ask Claude. */
const BOND_INTAKE: IntakeStep[] = [
  { done: false, question: "What made you curious about this, and what will you use it for?", choices: ["Work: I keep hearing about duration", "My own savings", "An exam", "Just curious"], student: "", plan: "", depth: "intuition", length: "short" },
  { done: false, question: "You own a bond paying $30 a year. New bonds now pay $50 a year. Someone offers to buy yours: more or less than you paid?", choices: ["The same, it still pays what it promised", "More, because it's older", "Less", "No idea yet"], student: "", plan: "", depth: "intuition", length: "short" },
  { done: true, question: "", choices: [], depth: "intuition", length: "short",
    student: "The student wants to understand bond pricing and duration for work. They correctly recognize that a bond's promised payments do not change after it is issued, but they believe its market price stays the same for that reason, missing how a bond must be repriced to compete with new, higher-yielding bonds.",
    plan: "We'll skip the basic definitions and start with why a 3% bond has to sell at a discount when 5% bonds appear. By the end you'll be able to explain why prices move opposite to rates." },
];
const BUILD = { plan: 5, firstSlides: 14, all: 26, slides: 8 }; // seconds; the recorded build took 25, 54 and 134

/** A lecture that was just built: first slide, nothing said or learned yet. */
function startOver(p: ProjectDetail) {
  Object.assign(p, { last_slide_index: 0, rolling_summary: "", misconceptions: [], open_misconceptions: 0, chapters_mastered: 0, mastery_score: 0, slide_notes: {}, notes_markdown: "" });
  for (const c of p.syllabus) {
    c.mastery_status = "not_started";
    for (const idea of c.concepts ?? []) Object.assign(idea, { score: 0, attempts: 0 });
  }
  db.assignments[p.project_id] = [];
}

function buildStatus(id: string): GenerationStatus {
  const build = db.builds[id];
  if (!build) throw new HttpError(404, "Unknown build.");
  const t = (Date.now() - build.startedAt) / 1000;
  const base = { generation_id: id, kind: "deck" as const, error: null, elapsed_s: t, message: "" };
  if (!build.bond && t > 2) {
    return { ...base, stage: "failed", done: 0, total: 0, project_id: null, error: "This demo can't draw new lectures. In the app it takes about a minute. Ask about bond prices to see one being built." };
  }
  if (t < BUILD.plan) return { ...base, stage: "planning", done: 0, total: 1, project_id: null };
  const done = Math.min(BUILD.slides, Math.floor(((t - BUILD.plan) / (BUILD.all - BUILD.plan)) * BUILD.slides));
  const ready = t >= BUILD.firstSlides;
  if (ready && !build.opened) {
    build.opened = true;
    startOver(project(BOND));
  }
  return { ...base, stage: "writing", done, total: BUILD.slides, project_id: BOND, ready, ready_slides: ready ? Math.max(3, done) : Math.min(2, done) };
}

// --- REST ------------------------------------------------------------------------------------------------

type Handler = (args: string[], query: URLSearchParams, body: any) => unknown;
const summary = (p: ProjectDetail): ProjectSummary => p;
const due = () => db.cards.filter((c) => !db.reviewed.has(c.card_id));

const ROUTES: [string, RegExp, Handler][] = [
  ["GET", /^health$/, () => ({ ok: true, llm_configured: true, speech_configured: false, model_profile: "expensive" })],
  ["GET", /^projects$/, () => db.projects.map(summary)],
  ["POST", /^projects$/, () => { throw new HttpError(503, "The demo can't open your own slides. The app can."); }],
  ["POST", /^projects\/generate$/, (_a, _q, body) => {
    const id = `gen_${uid()}`;
    db.builds[id] = { startedAt: Date.now(), bond: /bond|yield|interest rate|duration/i.test(`${body.prompt ?? ""} ${body.title ?? ""}`) };
    return { generation_id: id };
  }],
  ["GET", /^generations\/([^/]+)$/, ([id]) => buildStatus(id)],
  ["POST", /^intake$/, async (_a, _q, body) => {
    const sampler = await getSample();
    if (sampler) {
      try {
        return await intake(sampler, body.prompt, body.notes, body.turns);
      } catch {
        /* not allowed, or busy: fall through to the recording */
      }
    }
    if (!/bond|yield|interest rate|duration/i.test(body.prompt)) throw new HttpError(503, "Without Claude, the demo only knows the recorded questions about bond prices.");
    await pause(900);
    return BOND_INTAKE[Math.min(body.turns.length, 2)];
  }],
  ["GET", /^projects\/([^/]+)$/, ([id]) => project(id)],
  ["PATCH", /^projects\/([^/]+)$/, ([id], _q, body) => Object.assign(project(id), { title: body.title })],
  ["DELETE", /^projects\/([^/]+)$/, ([id]) => { db.projects = db.projects.filter((p) => p.project_id !== id); return {}; }],
  ["GET", /^projects\/([^/]+)\/assignments$/, ([id]) => assignmentsOf(id)],
  ["POST", /^projects\/([^/]+)\/assignments\/([^/]+)\/submit$/, ([id, a], _q, body) => submit(id, a, body.answers)],
  ["POST", /^projects\/([^/]+)\/quick-check$/, ([id], q) => quickCheck(id, Number(q.get("slide")), Number(q.get("since")))],
  ["PUT", /^projects\/([^/]+)\/slides\/(\d+)\/notes$/, ([id, i], _q, body) => {
    project(id).slide_notes = { ...project(id).slide_notes, [i]: body.bullets };
    return { slide_index: Number(i), bullets: body.bullets, slide_notes: project(id).slide_notes };
  }],
  ["PUT", /^projects\/([^/]+)\/notes\/settings$/, ([id], _q, body) => { project(id).notes_mode = body.notes_mode; return body; }],
  ["PUT", /^projects\/([^/]+)\/chapters\/([^/]+)\/depth$/, ([id, c], _q, body) => Object.assign(project(id).syllabus.find((x) => x.chapter_id === c)!, { depth: body.depth })],
  ["POST", /^projects\/([^/]+)\/misconceptions\/([^/]+)\/resolve$/, ([id, m], _q, body) => {
    const gap = project(id).misconceptions?.find((x) => x.id === m);
    if (gap) gap.status = body.resolved ? "resolved" : "open";
    project(id).open_misconceptions = (project(id).misconceptions ?? []).filter((x) => x.status === "open").length;
    return {};
  }],
  ["GET", /^review\/summary$/, () => {
    const by: Record<string, number> = {};
    for (const c of due()) by[c.project_id] = (by[c.project_id] ?? 0) + 1;
    return { due_total: due().length, by_project: by };
  }],
  ["GET", /^review\/due$/, (_a, q) => {
    const cards = due().filter((c) => !q.get("project_id") || c.project_id === q.get("project_id"));
    return { cards, due_count: cards.length };
  }],
  ["POST", /^review\/cards\/([^/]+)\/grade$/, ([id], _q, body: { rating: Rating }) => {
    if (body.rating !== "again") db.reviewed.add(id);
    return db.cards.find((c) => c.card_id === id) as ReviewCard;
  }],
];

const realFetch = window.fetch.bind(window);

async function handle(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  const at = url.pathname.indexOf("/api/");
  if (at < 0) return realFetch(input, init);
  const path = url.pathname.slice(at + 5);
  const method = init?.method ?? "GET";
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  for (const [verb, pattern, run] of ROUTES) {
    const match = verb === method && path.match(pattern);
    if (!match) continue;
    try {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
      return json(await run(match.slice(1).map(decodeURIComponent), url.searchParams, body));
    } catch (err) {
      return json({ detail: err instanceof Error ? err.message : String(err) }, err instanceof HttpError ? err.status : 502);
    }
  }
  return json({ detail: "The demo leaves this out. The app does it." }, 503);
}

// --- the lesson ------------------------------------------------------------------------------------------

const WORDS_PER_SECOND = 9; // how fast recorded sentences appear

class DemoSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readyState = DemoSocket.CONNECTING;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  private readonly project: ProjectDetail;
  private slide: number;
  private mode: TutorMode = "EXPLAIN";
  private misses = 0;
  private history: Turn["history"] = [];
  private chatAt = 0;
  private running: AbortController | null = null;
  private style: TutorStyle = { questioning: "balanced", patience: 2, length: "normal", about: "", slide_marks: true, diagrams: true, fact_checks: true };

  constructor(url: string) {
    this.project = project(new URL(url, "ws://demo").searchParams.get("project_id") ?? "");
    this.slide = this.project.last_slide_index;
    setTimeout(() => {
      this.readyState = DemoSocket.OPEN;
      this.emit({ type: "session", session_id: uid(), project_id: this.project.project_id, title: this.project.title, total_slides: this.project.total_slides, slide_index: this.slide, mode: this.mode });
    }, 60);
  }

  close() {
    this.running?.abort();
    this.readyState = DemoSocket.CLOSED;
    this.onclose?.();
  }

  send(data: string) {
    const m = JSON.parse(data) as ClientMessage;
    if (m.type === "preferences" && m.style) this.style = m.style;
    if (m.type === "slide") {
      this.slide = m.index;
      this.project.last_slide_index = m.index;
      this.misses = 0;
      this.emitState();
      if (m.narrate) void this.explain();
    }
    if (m.type === "start_lecture") void this.explain();
    if (m.type === "text") void this.say(m.text);
    if (m.type === "help") void this.help(m.kind);
    if (m.type === "interrupt") this.running?.abort();
    if (m.type === "debrief") void this.debrief(m.assignment_id);
    if (m.type === "mode") {
      this.mode = m.mode;
      this.emitState();
    }
  }

  private emit(message: ServerMessage) {
    if (this.readyState === DemoSocket.OPEN) this.onmessage?.({ data: JSON.stringify(message) });
  }

  private emitState() {
    this.emit({ type: "state", mode: this.mode, slide_index: this.slide, probe_attempts: this.misses });
  }

  private begin(student: string | null): { turn: string; signal: AbortSignal } {
    this.running?.abort();
    this.running = new AbortController();
    const turn = `turn_${uid()}`;
    if (student) {
      this.emit({ type: "transcript", turn_id: turn, text: student });
      this.history.push({ who: "Student", text: student });
    }
    return { turn, signal: this.running.signal };
  }

  private end(turn: string, text: string, assessment: RecordedTurn["assessment"]) {
    this.history.push({ who: "Tutor", text });
    if (assessment === "correct") this.misses = 0;
    else if (assessment) this.misses += 1;
    const asking = splitTutorTurn(text).question !== null;
    if (!asking) this.misses = 0;
    this.mode = asking ? "SOCRATIC_PROBE" : "EXPLAIN";
    if (assessment) learned(this.project, "", assessment === "correct" ? 1 : assessment === "partial" ? 0.55 : 0.2, this.slide);
    this.emit({ type: "turn_end", turn_id: turn, mode: this.mode, probe_attempts: this.misses, tool_calls: [], assessment });
  }

  private async replay(recorded: RecordedTurn, student: string | null) {
    const { turn, signal } = this.begin(student);
    await pause(700);
    for (const annotation of recorded.marks) if (this.style.slide_marks && !signal.aborted) this.emit({ type: "slide_annotation", turn_id: turn, annotation });
    for (const [seq, text] of recorded.say.entries()) {
      if (signal.aborted) return;
      this.emit({ type: "sentence", turn_id: turn, seq, text });
      await pause((text.split(" ").length / WORDS_PER_SECOND) * 1000);
    }
    if (!signal.aborted) this.end(turn, recorded.say.join(" "), recorded.assessment);
  }

  private async live(kind: Turn["kind"], student: string, extra?: string, fallback?: RecordedTurn) {
    const sampler = await getSample();
    if (!sampler) {
      if (fallback) return this.replay(fallback, student || null);
      const { turn } = this.begin(student || null);
      this.emit({ type: "error", message: NO_LIVE, turn_id: turn, fatal: false });
      return;
    }
    const history = [...this.history];
    const { turn, signal } = this.begin(student || null);
    let shown = 0;
    const show = (text: string, final: boolean) => {
      const sentences = splitSentences(text);
      const ready = final ? sentences.length : sentences.length - 1; // the last one may still be growing
      for (; shown < ready; shown++) this.emit({ type: "sentence", turn_id: turn, seq: shown, text: sentences[shown] });
    };
    try {
      const out = await reply(sampler, { project: this.project, slideIndex: this.slide, history, student, kind, misses: this.misses, style: this.style, extra },
        (text) => !signal.aborted && show(text, false), signal);
      if (signal.aborted) return;
      show(out.text, true);
      this.end(turn, out.text, out.assessment);
    } catch (err) {
      if (signal.aborted) return;
      if (fallback) return this.replay(fallback, null);
      const code = (err as { code?: string }).code;
      this.emit({ type: "error", message: code === "not_granted" ? NO_LIVE : "Claude didn't answer this time. Try again in a moment.", turn_id: turn, fatal: false, retry_text: student || null });
    }
  }

  private explain() {
    const recorded = LESSONS[this.project.project_id]?.explain[String(this.slide)];
    if (recorded) {
      this.chatAt = 0;
      return this.replay(recorded, null);
    }
    return this.live("slide", "");
  }

  /** The recorded conversation, in order, when the student can't be answered live on its slide. */
  private nextRecorded(): RecordedTurn | undefined {
    const lesson = LESSONS[this.project.project_id];
    const home = this.project.project_id === ATTENTION ? 10 : 3;
    return this.slide === home ? lesson?.chat.filter((c) => c.student !== "hint")[this.chatAt++] : undefined;
  }

  private say(text: string) {
    return this.live(this.mode === "SOCRATIC_PROBE" ? "answer" : "message", text, undefined, this.nextRecorded());
  }

  private help(kind: "hint" | "explain") {
    const recorded = LESSONS[this.project.project_id]?.chat;
    const fallback = kind === "hint" ? recorded?.find((c) => c.student === "hint") : recorded?.at(-1) && { ...recorded.at(-1)!, assessment: null };
    return this.live(kind, kind === "hint" ? "Can I have a hint?" : "Just explain it to me.", undefined, fallback);
  }

  private debrief(assignmentId: string) {
    const graded = assignmentsOf(this.project.project_id).find((a) => a.assignment_id === assignmentId);
    const item = graded?.items[0];
    if (!graded || !item) return;
    const given = graded.answers[item.id];
    const recorded = Object.values(LESSONS[this.project.project_id]?.checks ?? {}).find((c) => c.open.assignment_id === assignmentId)?.debrief;
    const extra = `QUIZ: ${item.prompt}\nOptions: ${item.options?.join(" / ")}\nThey chose: ${item.options?.[given?.choice ?? 0]}\nRight answer: ${item.options?.[item.correct ?? 0]}\nWhy: ${item.explanations?.[item.correct ?? 0]}`;
    return this.live("debrief", "", extra, recorded);
  }
}

export function installDemoServer() {
  window.fetch = handle as typeof window.fetch;
  (window as unknown as { WebSocket: unknown }).WebSocket = DemoSocket;
}
