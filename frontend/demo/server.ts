// Stands in for the Python server inside the page: the same REST routes and WebSocket messages, answered from
// recorded lessons and, where the page may ask Claude, live (brain.ts).

import type { Folder, GenerationStatus, IntakeStep, ProjectDetail, ProjectSummary, PublicAssignment, Rating, ReviewCard } from "../src/api";
import type { ClientMessage, ServerMessage, TutorMode, TutorStyle } from "../src/protocol";
import { splitSentences, splitTutorTurn } from "../src/session/transcript";
import type { SlideSpec } from "../src/slides/types";
import { knownOf } from "../src/study/known";
import { type Build, buildLive, buildRecorded, canOpen, failed, type LecturePlan, type LectureRequest, slidesReady } from "./author";
import { getSample, gradeText, intake, pupilQuiz, pupilSays, quizQuestion, reply, type Turn, type Visit } from "./brain";
import { BOND, LESSONS, loadCards, loadProjects, mapOf, SPECS, type RecordedTurn } from "./data";
import written from "./data/backpropagation.json";
import { allFolders, folderApi, FolderError, setFolders } from "./folders";
import { MADE } from "./made";
import { keep, recall } from "./store";
import { allTrees, type DemoTree, missing, PLANT_OFFLINE, same, setTrees, treeApi } from "./trees";

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const uid = () => Math.random().toString(36).slice(2, 10);
const NO_LIVE = "This demo can only replay recorded replies here. Allow it to ask Claude, or run the app, and the tutor answers whatever you say.";

const db = {
  projects: loadProjects(),
  cards: loadCards(),
  reviewed: new Set<string>(),
  assignments: {} as Record<string, PublicAssignment[]>,
  secrets: {} as Record<string, PublicAssignment>, // graded copies, by assignment id
  builds: {} as Record<string, { startedAt: number; opened?: boolean }>, // the recorded build about bonds
  live: {} as Record<string, Build>,
};

// --- keeping it between visits ---------------------------------------------------------------------------

interface Kept {
  projects: ProjectDetail[]; reviewed: string[]; assignments: typeof db.assignments; secrets: typeof db.secrets;
  trees: DemoTree[]; folders: Folder[]; made: Record<string, SlideSpec[]>;
}
const save = () => keep((): Kept => ({
  projects: db.projects, reviewed: [...db.reviewed], assignments: db.assignments, secrets: db.secrets, trees: allTrees(), folders: allFolders(), made: MADE,
}));
/** Whether there was something to pick up. */
export const resumed = (() => {
  const was = recall<Kept>();
  if (!was) return false;
  // A lecture whose build was cut off by a reload can't be finished: nothing is left that is writing it.
  Object.assign(db, { projects: was.projects.filter((p) => !p.building && !p.pending_slides?.length), reviewed: new Set(was.reviewed), assignments: was.assignments, secrets: was.secrets });
  setTrees(was.trees);
  setFolders(was.folders);
  Object.assign(MADE, was.made);
  return true;
})();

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
  const checks = LESSONS[id]?.checks ?? {}, recorded = checks[slide] ?? checks[slide + 1];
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
  show(idea, score);
  if (chapter.mastery_status === "not_started") chapter.mastery_status = "in_progress";
  worked(p);
}
function show(idea: { score: number; attempts: number; last_assessed_at?: string | null }, score: number) {
  const pct = Math.round(score * 100);
  idea.last_assessed_at = new Date().toISOString();
  idea.score = idea.attempts ? Math.round(0.45 * idea.score + 0.55 * pct) : pct;
  idea.attempts += 1;
}
/** Something happened in it: it goes to the front of the list. */
function worked(p: ProjectDetail) {
  p.touched_at = new Date().toISOString();
  save();
}
/** What a test or practice in a tree showed counts in the skill's lecture too. */
function tellLecture(projectId: string | undefined, names: string[], score: number) {
  const p = db.projects.find((x) => x.project_id === projectId);
  for (const c of p?.syllabus ?? []) for (const idea of c.concepts ?? []) if (names.some((n) => same(n, idea.name))) show(idea, score);
}

// --- building a lecture --------------------------------------------------------------------------------

/** The recorded opening conversation about bonds, for when the page can't ask Claude. */
const BOND_INTAKE: IntakeStep[] = [
  { done: false, question: "What made you curious about this, and what will you use it for?", choices: ["Work: I keep hearing about duration", "My own savings", "An exam", "Just curious"], student: "", plan: "", depth: "intuition", length: "short" },
  { done: false, question: "You own a bond paying $30 a year. New bonds now pay $50 a year. Someone offers to buy yours: more or less than you paid?", choices: ["The same, it still pays what it promised", "More, because it's older", "Less", "No idea yet"], student: "", plan: "", depth: "intuition", length: "short" },
  { done: true, question: "", choices: [], depth: "intuition", length: "short",
    student: "The student wants to understand bond pricing and duration for work. They correctly recognize that a bond's promised payments do not change after it is issued, but they believe its market price stays the same for that reason, missing how a bond must be repriced to compete with new, higher-yielding bonds.",
    plan: "We'll skip the definitions and start with your 3% bond on the day a 5% one appears." },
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

const ABOUT_BONDS = /bond|yield|interest rate|duration/i;

/** Start a lecture. The recorded ones are used where they fit; any other topic is written live. */
async function build(id: string, body: { prompt?: string; title?: string; notes?: string; student?: string; depth?: LectureRequest["depth"]; length?: LectureRequest["length"]; skill?: { tree_id: string; skill_id: string }; folder_id?: string | null }) {
  const asked = `${body.prompt ?? ""} ${body.title ?? ""}`, sampler = await getSample();
  if (!body.skill && (sampler ? /bond price/i : ABOUT_BONDS).test(asked)) return void (db.builds[id] = { startedAt: Date.now() });
  const from = body.skill && treeApi.brief(body.skill.tree_id, body.skill.skill_id);
  const want: LectureRequest = {
    title: from ? from.title : body.title, prompt: from ? from.prompt : body.prompt ?? "", student: [from?.student, body.student].filter(Boolean).join(" "), notes: body.notes,
    depth: body.depth ?? "intuition", length: body.length ?? "short",
  };
  const on = {
    changed: save,
    onPlan(p: ProjectDetail) {
      db.projects = [p, ...db.projects];
      if (body.skill) treeApi.attach(body.skill.tree_id, body.skill.skill_id, p.project_id);
      const folder = body.folder_id ?? (body.skill ? folderApi.of(body.skill.tree_id) : null);
      if (folder) folderApi.move([p.project_id], folder);
      save();
    },
  };
  if (body.skill?.skill_id === written.skill && treeApi.isWritten(body.skill.tree_id, body.skill.skill_id) && !db.projects.some((p) => p.project_id === written.skill)) {
    db.live[id] = buildRecorded(written.skill, written.plan as LecturePlan, written.specs as SlideSpec[], want, on);
  } else db.live[id] = sampler ? buildLive(sampler, `lecture-${uid()}`, want, on) : failed();
}

function buildStatus(id: string): GenerationStatus {
  const live = db.live[id], bond = db.builds[id];
  const base = { generation_id: id, kind: "deck" as const, error: null, elapsed_s: (Date.now() - (live ?? bond)?.startedAt) / 1000, message: "" };
  if (live) {
    const { project: p } = live, total = p?.total_slides ?? 1;
    return { ...base, stage: live.stage, error: live.error, done: p ? total - p.pending_slides!.length : 0, total, project_id: p?.project_id ?? null, ready: canOpen(live), ready_slides: slidesReady(live) };
  }
  if (!bond) throw new HttpError(404, "That lecture was still being written when the page closed. Start it again.");
  const t = base.elapsed_s;
  if (t < BUILD.plan) return { ...base, stage: "planning", done: 0, total: 1, project_id: null };
  const done = Math.min(BUILD.slides, Math.floor(((t - BUILD.plan) / (BUILD.all - BUILD.plan)) * BUILD.slides));
  const ready = t >= BUILD.firstSlides;
  if (ready && !bond.opened) {
    bond.opened = true;
    startOver(project(BOND));
  }
  return { ...base, stage: "writing", done, total: BUILD.slides, project_id: BOND, ready, ready_slides: ready ? Math.max(3, done) : Math.min(2, done) };
}

// --- REST ------------------------------------------------------------------------------------------------

type Handler = (args: string[], query: URLSearchParams, body: any) => unknown;
const summary = (p: ProjectDetail): ProjectSummary => ({ ...p, mastery_score: knownOf(p.syllabus), mended_misconceptions: (p.misconceptions ?? []).filter((x) => x.status === "resolved").length });
const there = () => ({ projects: db.projects, trees: treeApi.list(db.projects) });
const due = () => db.cards.filter((c) => !db.reviewed.has(c.card_id));

const ROUTES: [string, RegExp, Handler][] = [
  ["GET", /^health$/, () => ({ ok: true, llm_configured: true, speech_configured: false, model_profile: "expensive" })],
  ["GET", /^projects$/, () => [...db.projects].sort((a, b) => (b.touched_at ?? "").localeCompare(a.touched_at ?? "")).map(summary)],
  ["POST", /^projects$/, () => { throw new HttpError(503, "The demo can't open your own slides. The app can."); }],
  ["POST", /^projects\/generate$/, async (_a, _q, body) => {
    const id = `gen_${uid()}`;
    await build(id, body);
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
  ["GET", /^knowledge$/, () => ({ map: mapOf(db.projects), pending: 0 })],
  ["GET", /^projects\/([^/]+)\/slides\/(\d+)\.json$/, ([id, i]) => {
    const spec = (MADE[id] ?? SPECS[id])?.[Number(i)];
    if (!spec) throw new HttpError(404, "That slide isn't in the demo.");
    return spec;
  }],
  ["GET", /^trees$/, () => treeApi.list(db.projects)],
  ["POST", /^trees$/, async (_a, _q, body) => {
    const sampler = await getSample();
    if (!sampler) await pause(3800);
    const tree = await treeApi.plant(body.goal, sampler, db.projects);
    if (body.folder_id) folderApi.move([tree.tree_id], body.folder_id);
    return tree;
  }],
  ["GET", /^trees\/([^/]+)$/, ([id]) => treeApi.get(id, db.projects)],
  ["DELETE", /^trees\/([^/]+)$/, ([id]) => { treeApi.remove(id); return {}; }],
  ["POST", /^trees\/([^/]+)\/adjust$/, async ([id], _q, body) => treeApi.adjust(id, body.change, await getSample(), db.projects)],
  ["POST", /^trees\/([^/]+)\/placement$/, ([id]) => treeApi.place(id, db.projects)],
  ["POST", /^trees\/([^/]+)\/placement\/([^/]+)$/, async ([id, s], _q, body) => { await pause(250); return treeApi.answer(id, s, body.choice, db.projects); }],
  ["PATCH", /^trees\/([^/]+)$/, ([id], _q, body) => treeApi.rename(id, body.title, db.projects)],
  ["POST", /^trees\/([^/]+)\/skills$/, async ([id], _q, body) => treeApi.add(id, body.name, await getSample(), db.projects)],
  ["PATCH", /^trees\/([^/]+)\/skills\/([^/]+)$/, ([id, s], _q, body) => treeApi.edit(id, s, body, db.projects)],
  ["DELETE", /^trees\/([^/]+)\/skills\/([^/]+)$/, ([id, s]) => treeApi.drop(id, s, db.projects)],
  ["POST", /^trees\/([^/]+)\/ahead$/, async ([id]) => { const sampler = await getSample(); if (!sampler) await pause(900); return treeApi.ahead(id, sampler); }],
  ["POST", /^trees\/([^/]+)\/extend$/, async ([id], _q, body) => treeApi.extend(id, body.goal, await getSample(), db.projects)],
  ["POST", /^trees\/([^/]+)\/practice$/, async ([id]) => { await pause(700); return treeApi.practise(id, await getSample(), db.projects); }],
  ["POST", /^trees\/([^/]+)\/practice\/([^/]+)$/, async ([id], _q, body) => {
    await pause(500);
    const done = treeApi.submitPractice(id, body.answers, db.projects);
    for (const [item, skill] of Object.entries(done.skills)) {
      const s = done.tree.skills.find((x) => x.id === skill);
      if (s?.project_id) tellLecture(s.project_id, [s.name, ...s.concepts], done.test.grades.find((g) => g.item_id === item)?.score ?? 0);
    }
    return { ...done, tree: treeApi.get(id, db.projects) };
  }],
  ["POST", /^trees\/([^/]+)\/skills\/([^/]+)\/test$/, async ([id, s]) => { await pause(900); return treeApi.test(id, s, await getSample()); }],
  ["POST", /^trees\/([^/]+)\/skills\/([^/]+)\/test\/([^/]+)$/, async ([id, s], _q, body) => {
    await pause(700);
    const { test, about } = treeApi.submit(id, s, body.answers, db.projects);
    for (const item of test.items) tellLecture(about.projectId, [item.concept ?? about.name], test.grades.find((g) => g.item_id === item.id)?.score ?? 0);
    return { test, tree: treeApi.get(id, db.projects) };
  }],
  ["GET", /^folders$/, () => folderApi.list(there())],
  ["POST", /^folders$/, (_a, _q, body) => { folderApi.make(body.name, body.items, body.color); return folderApi.list(there()); }],
  ["POST", /^folders\/move$/, (_a, _q, body) => { folderApi.move(body.items, body.folder_id); return folderApi.list(there()); }],
  ["POST", /^folders\/proposal$/, async () => { const sampler = await getSample(); if (!sampler) await pause(900); return folderApi.propose(there(), sampler); }],
  ["POST", /^folders\/sort$/, (_a, _q, body) => { folderApi.sort(body.piles); return folderApi.list(there()); }],
  ["PATCH", /^folders\/([^/]+)$/, ([id], _q, body) => { folderApi.change(id, body); return folderApi.list(there()); }],
  ["DELETE", /^folders\/([^/]+)$/, ([id]) => { folderApi.remove(id); return folderApi.list(there()); }],
  ["GET", /^projects\/([^/]+)$/, ([id]) => ({ ...project(id), skill: treeApi.homeOf(id) })],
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
      const out = await run(match.slice(1).map(decodeURIComponent), url.searchParams, body);
      if (verb !== "GET") save();
      return json(out);
    } catch (err) {
      return json({ detail: err instanceof Error ? err.message : String(err) }, err instanceof HttpError || err instanceof FolderError ? err.status : err === missing ? 404 : (err as Error).message === PLANT_OFFLINE ? 503 : 502);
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
  private moved: Record<string, number> = {}; // where the student or the tutor left this slide's sliders
  private news = "";
  private visit: Visit | null = null; // seats are swapped: the pupil the student is teaching
  private running: AbortController | null = null;
  private style: TutorStyle = { questioning: "balanced", patience: 2, length: "normal", about: "", slide_marks: true, diagrams: true, fact_checks: true };

  constructor(url: string) {
    const id = new URL(url, "ws://demo").searchParams.get("project_id"), found = db.projects.find((p) => p.project_id === id);
    this.project = found ?? db.projects[0];
    this.slide = this.project.last_slide_index;
    if (!found) return; // an old link: the page finds out by itself and goes home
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
      worked(this.project);
      this.misses = 0;
      this.moved = {};
      this.news = "";
      this.emitState();
      if (m.narrate && !this.visit) void this.explain();
    }
    if (m.type === "start_lecture") void this.explain();
    if (m.type === "text") void (this.visit ? this.pupil(m.text) : this.say(m.text));
    if (m.type === "pupil") void (m.do === "call" ? this.swap() : m.do === "quiz" ? this.quizPupil() : this.pupilLeaves("gone"));
    if (m.type === "explored") {
      Object.assign(this.moved, m.values);
      this.news = `The student moved the figure on the slide. It now reads: ${m.reading}.`;
    }
    if (m.type === "guess") void this.live("guess", `I drew my guess. It matched about ${Math.round(m.close * 100)}%.`, `Along the axis: ${m.summary}.`, LESSONS[this.project.project_id]?.chat[0]);
    if (m.type === "help") void this.help(m.kind);
    if (m.type === "interrupt") this.running?.abort();
    if (m.type === "debrief") void this.debrief(m.assignment_id);
    if (m.type === "mode" && !this.visit) {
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
    for (const value of recorded.values ?? []) if (!signal.aborted) this.emit({ type: "slide_value", turn_id: turn, ...value });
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
    const asked = kind === "message" || kind === "answer" ? askedValue(student, this.knobs()) : null;
    if (asked) {
      this.moved[asked.id] = asked.to;
      this.emit({ type: "slide_value", turn_id: turn, ...asked });
      this.news = `The student asked to see this, so ${asked.label} on the slide has just moved to ${asked.to}. Say what changed and why.`;
    }
    extra = [extra, this.news].filter(Boolean).join("\n");
    this.news = "";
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

  // --- swapped seats ---

  private tellPupil(status: "here" | "writing" | "gone", concept = this.visit?.concept ?? "") {
    this.emit({ type: "pupil", status, name: "Pip", concept });
  }

  private async swap() {
    const live = await getSample(), written = live ? undefined : LESSONS[this.project.project_id]?.pupil;
    const chapter = this.project.syllabus.find((c) => this.slide >= c.slide_range[0] && this.slide <= c.slide_range[1]);
    const own = this.project.misconceptions?.find((x) => x.status === "open" && x.chapter_id === chapter?.chapter_id);
    this.visit = written ? { concept: written.concept, belief: written.belief, lines: [] }
      : own ? { concept: own.concept, belief: own.description, lines: [] }
      : { concept: chapter?.key_concepts[0] ?? this.project.title, belief: chapter?.misconceptions?.[0] ?? "", lines: [] };
    this.mode = "PUPIL";
    this.tellPupil("here");
    this.emitState();
    return this.pupil(null);
  }

  private async pupil(said: string | null) {
    const visit = this.visit!, { turn, signal } = this.begin(null), written = LESSONS[this.project.project_id]?.pupil;
    if (said) {
      this.emit({ type: "transcript", turn_id: turn, text: said });
      visit.lines.push({ who: "teacher", text: said });
    }
    const end = (text: string) => {
      visit.lines.push({ who: "pupil", text });
      this.emit({ type: "turn_end", turn_id: turn, mode: "PUPIL", probe_attempts: 0, tool_calls: [], assessment: null });
    };
    const sampler = await getSample();
    if (!sampler) {
      if (!written) return this.emit({ type: "error", message: NO_LIVE, turn_id: turn, fatal: false });
      if (said && visit.lines.length === 2) this.emit({ type: "error", message: "Here Pip follows a script and can't hear you. Allow the demo to ask Claude, or run the app.", turn_id: null, fatal: false });
      const text = written.say[Math.min(visit.lines.filter((l) => l.who === "teacher").length, written.say.length - 1)];
      await pause(900);
      for (const [seq, sentence] of splitSentences(text).entries()) {
        if (signal.aborted) return;
        this.emit({ type: "sentence", turn_id: turn, seq, text: sentence });
        await pause((sentence.split(" ").length / WORDS_PER_SECOND) * 1000);
      }
      return signal.aborted ? undefined : end(text);
    }
    let shown = 0;
    const show = (text: string, final: boolean) => {
      const sentences = splitSentences(text);
      for (; shown < (final ? sentences.length : sentences.length - 1); shown++) this.emit({ type: "sentence", turn_id: turn, seq: shown, text: sentences[shown] });
    };
    try {
      const text = await pupilSays(sampler, this.project.title, visit, (t) => !signal.aborted && show(t, false), signal);
      if (signal.aborted) return;
      show(text, true);
      end(text);
    } catch (err) {
      if (!signal.aborted) this.emit({ type: "error", message: (err as { code?: string }).code === "not_granted" ? NO_LIVE : "Pip didn't answer this time. Try again in a moment.", turn_id: turn, fatal: false });
    }
  }

  private async quizPupil() {
    this.running?.abort();
    const visit = this.visit!, sampler = await getSample(), written = LESSONS[this.project.project_id]?.pupil;
    this.tellPupil("writing");
    try {
      if (!sampler) await pause(3200);
      const paper = sampler ? await pupilQuiz(sampler, this.project.title, visit, this.project.slides.map((s) => s.text).join("\n")) : written?.paper;
      if (!paper) throw new Error();
      learned(this.project, visit.concept, paper.score, this.slide);
      this.visit = null;
      this.mode = "EXPLAIN";
      this.emit({ type: "pupil", status: "marked", name: "Pip", concept: visit.concept, paper });
      this.emitState();
    } catch {
      this.emit({ type: "error", message: "The quiz didn't work out this time. Try again.", turn_id: null, fatal: false });
      this.tellPupil("here");
    }
  }

  private pupilLeaves(status: "gone") {
    this.running?.abort();
    this.tellPupil(status);
    this.visit = null;
    this.mode = "EXPLAIN";
    this.emitState();
  }

  private explain() {
    const recorded = LESSONS[this.project.project_id]?.explain[String(this.slide)];
    if (recorded) {
      this.chatAt = 0;
      return this.replay(recorded, null);
    }
    return this.live("slide", "");
  }

  private knobs() {
    return ((MADE[this.project.project_id] ?? SPECS[this.project.project_id])?.[this.slide]?.values ?? []).filter((v) => v.min != null && v.max != null)
      .map((v) => ({ id: v.id, label: v.label ?? v.id, min: v.min!, max: v.max!, value: this.moved[v.id] ?? v.value }));
  }

  /** The recorded conversation, in order, when the student can't be answered live on its slide. */
  private nextRecorded(): RecordedTurn | undefined {
    return this.slide === 3 ? LESSONS[this.project.project_id]?.chat[1 + this.chatAt++] : undefined;
  }

  private say(text: string) {
    return this.live(this.mode === "SOCRATIC_PROBE" ? "answer" : "message", text, undefined, this.nextRecorded());
  }

  private help(kind: "hint" | "explain") {
    return this.live(kind, kind === "hint" ? "Can I have a hint?" : "Just explain it to me.");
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

/** "Show me 10%" (backend/agents/policy.py, asked_value). */
function askedValue(text: string, knobs: { id: string; label: string; min: number; max: number; value: number }[]): { id: string; label: string; to: number } | null {
  if (!/\b(what (?:if|happens|would happen|about)|show|see|set|move|put|try|change|raise|lower|increase|decrease|drop|make)\b/i.test(text)) return null;
  const to = Number(text.match(/\d+(?:\.\d+)?/g)?.at(-1) ?? NaN);
  const fits = knobs.filter((k) => to >= k.min && to <= k.max), said = text.toLowerCase();
  const named = fits.filter((k) => k.label.toLowerCase().split(/\W+/).some((w) => w.length > 2 && said.includes(w)));
  const knob = named.length === 1 ? named[0] : knobs.length === 1 ? fits[0] : undefined;
  return knob && Math.abs(knob.value - to) > 1e-9 ? { id: knob.id, label: knob.label, to } : null;
}

export function installDemoServer() {
  window.fetch = handle as typeof window.fetch;
  (window as unknown as { WebSocket: unknown }).WebSocket = DemoSocket;
}
