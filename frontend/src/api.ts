// REST client for backend/api/projects.py.

import { assetUrl } from "./assetUrl";

export interface ProjectSummary {
  project_id: string;
  title: string;
  total_slides: number;
  last_slide_index: number;
  target_depth?: Depth | null;
  chapters_total?: number;
  chapters_mastered?: number;
  open_misconceptions?: number;
  /** Wrong once, and put right. */
  mended_misconceptions?: number;
  mastery_score?: number;
  readiness_score?: number;
  rolling_summary?: string;
  /** When anything in it last changed. */
  touched_at?: string | null;
  /** While a deck is being drawn: slides ready, out of total (absent otherwise). */
  building_ready?: number | null;
  building_total?: number | null;
}

export type Depth = "intuition" | "implementation" | "math";
export const DEPTHS: Depth[] = ["intuition", "implementation", "math"];

export interface ConceptMastery {
  concept_id: string;
  name: string;
  score: number;
  attempts: number;
  correct: number;
  last_assessed_at?: string | null;
}

export interface Chapter {
  chapter_id: string;
  title: string;
  slide_range: [number, number];
  depth: Depth;
  mastery_status: "not_started" | "in_progress" | "mastered";
  mastery_score?: number;
  summary: string;
  key_concepts: string[];
  concepts?: ConceptMastery[];
  /** The professor's framing (generated decks and decks outlined after this change). */
  why?: string;
  objectives?: string[];
  prerequisites?: string[];
  misconceptions?: string[];
  /** Slides (0-based) after which a recap quiz follows. */
  recap_after?: number[];
}

export interface Prerequisite {
  concept: string;
  why_needed: string;
  refresher: string;
  check_question: string;
}

/** Why the course matters, what it assumes, and what the student will be able to do. */
export interface CourseBrief {
  audience: string;
  big_idea: string;
  why: string;
  hook: string;
  prerequisites: Prerequisite[];
  objectives: string[];
}

export interface GenerationStatus {
  generation_id: string;
  /** deck (plan and every slide) | slide (one redo) | extra (an extra slide): what the generation was for. */
  kind?: "deck" | "slide" | "extra";
  stage: "queued" | "planning" | "writing" | "saving" | "done" | "failed";
  done: number;
  total: number;
  message: string;
  project_id: string | null;
  error: string | null;
  elapsed_s: number;
  /** The lecture can open: its first slides are saved, while the rest may still be drawn. */
  ready?: boolean;
  ready_slides?: number;
}

export type LectureLength = "short" | "medium" | "long";

export interface GenerateRequest {
  prompt?: string;
  notes?: string;
  title?: string;
  depth?: Depth;
  length?: LectureLength;
  /** What the opening conversation learned about the student (IntakeStep.student). */
  student?: string;
  /** Build it for this skill of a tree: the server fills in the topic and what is known of the student. */
  skill?: SkillRef;
  folder_id?: string;
}

/** One exchange of the conversation before a lecture is built. */
export interface IntakeTurn {
  question: string;
  answer: string;
}

/** The next question (done: false), or what was learned and the settings it suggests. */
export interface IntakeStep {
  done: boolean;
  question: string;
  choices: string[];
  student: string;
  plan: string;
  depth: Depth;
  length: LectureLength;
}

export interface Misconception {
  id: string;
  chapter_id: string;
  concept: string;
  description: string;
  status: "open" | "resolved";
  logged_at_slide?: number | null;
}

export interface ReadinessSummary {
  readiness_score: number;
  chapters_mastered: number;
  chapters_total: number;
  concepts_total: number;
  concepts_mastered: number;
  concepts_developing: number;
  concepts_weak: number;
  open_misconceptions: number;
  resolved_misconceptions: number;
  recommended_action: string;
}

export interface Citation {
  slide_index: number;
  claim: string;
  verdict: "supported" | "outdated" | "incorrect" | "unclear";
  note: string;
  sources: { title: string; url: string }[];
  checked_at: string;
}

export interface Diagram {
  diagram_id: string;
  slide_index: number;
  title: string;
  caption: string;
  format: "mermaid" | "svg";
  source: string;
  created_at: string;
}

/** How one generated slide's build went (backend/authoring/quality.py). */
export interface SlideQuality {
  index: number;
  attempts: number;
  first_issues: string[];
  review_problems: string[];
  final_issues: string[];
  repaired: boolean;
  fresh_attempt: boolean;
  fallback: boolean;
  coverage: number;
  seconds: number;
  clean_first_pass: boolean;
  clean_final: boolean;
}

export interface QualitySummary {
  slides: number;
  clean_first_pass_rate: number;
  clean_final_rate: number;
  repaired: number;
  fresh_attempts: number;
  fallbacks: number;
  mean_coverage: number;
  mean_seconds: number;
}

export interface DeckQuality {
  summary: QualitySummary;
  slides: SlideQuality[];
}

/** An extra slide made mid-session, shown after deck slide ``after_index`` (0-based) as "<n>a", "<n>b"... */
/** The knowledge map (backend/knowledge/graph.py). */
export interface ConceptPlace {
  project_id: string; topic: string; chapter_id: string; chapter: string; slide: number; name: string; score: number; attempts: number;
  /** The last answer about it. */
  seen_at?: string | null;
}
export interface MapConcept {
  id: string; name: string; places: ConceptPlace[]; score: number; attempts: number; tier: "new" | "shaky" | "growing" | "solid"; mistakes: string[];
  /** What the student got wrong once and has put right. */
  past?: string[];
  seen_at?: string | null;
}
export interface MapLink { a: string; b: string; kind: "builds_on" | "like"; why: string }
export interface MapTopic { project_id: string; title: string; concepts: string[] }
export interface KnowledgeMapData { topics: MapTopic[]; concepts: MapConcept[]; links: MapLink[] }
export interface Knowledge { map: KnowledgeMapData; pending: number }

/** Skill trees (backend/skills). */
export type Tier = MapConcept["tier"];
export interface TreeSkill {
  id: string; name: string; gist: string; concepts: string[];
  /** Ids of the skills right under it, and those of them that aren't there yet. */
  needs: string[]; missing: string[];
  level: number; score: number; tier: Tier;
  /** What the tier rests on. "above": the skill named in `via` shows it. */
  because: "test" | "practice" | "lessons" | "placement" | "said" | "above" | null; via: string | null;
  ready: boolean; project_id: string | null;
  met: { project_id: string; topic: string; chapter: string; slide: number }[];
  test: PublicAssignment | null;
  /** The terms it covers, and what the knowledge map says about each. */
  ideas?: { name: string; on_map: string | null; score: number; tier: Tier }[];
  /** Every concept of the map that belongs to it. */
  on_map?: string[];
  /** The student says they have it. */
  waived?: boolean;
  seen_at?: string | null;
  /** Theirs, but not used for longer than it stays fresh. */
  fading?: boolean;
}
export interface SkillTreeData {
  tree_id: string; goal: string; title: string; skills: TreeSkill[]; next_id: string | null; solid: number; placed: boolean;
  /** Skills that placement questions could still settle. */
  unknown: number;
  fading?: number;
  touched_at?: string;
}
/** A goal this tree could lead on to. */
export interface GoalAhead { goal: string; why: string }

/** Folders for topics and trees (backend/library). `items`: project and tree ids. */
export interface Folder { folder_id: string; name: string; color: number; items: string[] }
/** Where loose topics could go: a proposal until it is sent back. `folder_id` null: a folder to make. */
export interface Pile { name: string; folder_id: string | null; items: string[] }
export interface PlacementQuestion { skill_id: string; name: string; prompt: string; options: string[]; number: number; at_most: number }
export interface Placement {
  question: PlacementQuestion | null; answer: { right: boolean; correct: number; why: string } | null; tree: SkillTreeData;
}
/** The skill a lecture was made for. */
export interface SkillRef { tree_id: string; skill_id: string; name?: string; goal?: string }

export interface ExtraSlideInfo {
  extra_id: string;
  after_index: number;
  request: string;
  title: string;
  role: string;
  created_at: string;
}

export interface ProjectDetail extends ProjectSummary {
  extra_slides?: ExtraSlideInfo[];
  slides: { index: number; text: string; has_html?: boolean; has_svg?: boolean; live?: boolean }[];
  rolling_summary: string;
  open_misconceptions: number;
  syllabus: Chapter[];
  brief?: CourseBrief | null;
  misconceptions?: Misconception[];
  readiness?: ReadinessSummary;
  target_depth: Depth | null;
  baseline: string;
  exam_unlocked: boolean;
  notes_markdown: string;
  slide_notes: Record<string, string[]>;
  notes_mode: "auto" | "manual";
  citations: Citation[];
  diagrams: Diagram[];
  has_pdf?: boolean;
  /** Indices below total_slides with no slide saved yet (still being drawn, or failed). */
  pending_slides?: number[];
  /** The deck build still running for this project, or null. */
  building?: { generation_id: string; ready_slides: number; total: number; stage: string } | null;
  /** Why slides are missing, once the build has failed. */
  build_error?: string | null;
  skill?: SkillRef | null;
}

export interface SessionUsage {
  session_id: string;
  started_at: string | null;
  turns: number;
  avg_first_audio_ms: number | null;
  avg_stt_ms: number | null;
  calls: number;
  failed_calls: number;
  cost_usd: number;
  thinking_tokens: number;
}

export interface ProjectUsage {
  project_id: string;
  sessions: SessionUsage[];
  calls: number;
  cost_usd: number;
}

export type ItemKind = "short_answer" | "fill_blank" | "whiteboard" | "teach_back" | "mcq";

/** An assignment item as the server sends it (answers/rubric only after grading). */
export interface PublicItem {
  id: string;
  kind: ItemKind;
  prompt: string;
  difficulty: number;
  template: string;
  code: boolean;
  hide_slide: boolean;
  blank_ids: string[];
  concept?: string;
  options?: string[]; // mcq
  rubric?: string;
  answers?: Record<string, string>;
  correct?: number | null; // mcq, after grading
  explanations?: string[]; // mcq, after grading: why each option is right or wrong
}

export interface ItemGrade {
  item_id: string;
  score: number;
  verdict: "correct" | "partial" | "incorrect";
  feedback: string;
  misconception_id: string | null;
}

export interface PublicAssignment {
  assignment_id: string;
  kind: "checkpoint" | "recap" | "quick_check" | "final_exam" | "skill_test" | "practice";
  chapter_id: string | null;
  slide_range?: [number, number] | null; // recap, quick_check: the slides it covers
  title: string;
  items: PublicItem[];
  status: "open" | "graded";
  answers: Record<string, { text: string; blanks: Record<string, string>; transcript: string; choice?: number | null }>;
  grades: ItemGrade[];
  score: number | null;
  created_at: string;
  graded_at: string | null;
}

/** One item's answer as submitted (base64 for binary). */
export interface ItemSubmission {
  text?: string;
  blanks?: Record<string, string>;
  png?: string;
  audio?: string;
  audio_mime?: string;
  choice?: number; // mcq
}

export interface Health {
  ok: boolean;
  llm_configured: boolean;
  speech_configured: boolean;
  models?: Record<string, string | null>;
  /** Which model profile is running: free-tier key, cheap models, or the models in .env. */
  model_profile?: "free" | "cheap" | "expensive";
  free_tier?: boolean;
}

/** How the student rated a review card: it sets when the card comes back. */
export type Rating = "again" | "hard" | "good" | "easy";
export const RATINGS: Rating[] = ["again", "hard", "good", "easy"];

export type ReviewSource = "slide_check" | "recap_miss" | "checkpoint_miss" | "exam_miss";

/** A spaced-repetition card. The back is shown on request: review is practice, not a graded assessment. */
export interface ReviewCard {
  card_id: string;
  project_id: string;
  project_title: string;
  chapter_id: string | null;
  concept: string;
  front: string;
  back: string;
  source: ReviewSource;
  /** The wait each rating button would give, e.g. { good: "3d" }. */
  previews: Record<Rating, string>;
  due_at: string;
  interval_days: number;
  ease: number;
  reps: number;
  lapses: number;
}

export interface ReviewDue {
  cards: ReviewCard[];
  due_count: number;
}

export interface ReviewSummary {
  due_total: number;
  by_project: Record<string, number>;
}

const send = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: body === undefined ? undefined : { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

/** An error with the server's answer. `missing`: the thing asked for no longer exists. */
export class ApiError extends Error {
  constructor(readonly status: number, detail: unknown) {
    super(plain(detail));
  }
  get missing() {
    return this.status === 404;
  }
}

/** A server error as a sentence for the student: no status codes, no validation dumps. */
export function plain(detail: unknown): string {
  const text = typeof detail === "string" && detail.trim() ? detail.trim() : "The app couldn't do that";
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

const ask: typeof window.fetch = (input, init) =>
  window.fetch(input, init).catch(() => {
    throw new Error("The app isn't answering. Check that it's still running, then try again.");
  });

/** Throws what the server says went wrong. */
async function nothing(response: Response): Promise<void> {
  if (response.ok) return;
  let detail = response.statusText;
  try {
    detail = (await response.json()).detail ?? detail;
  } catch {
    /* not JSON */
  }
  throw new ApiError(response.status, detail);
}

async function json<T>(response: Response): Promise<T> {
  await nothing(response);
  return response.json() as Promise<T>;
}

const enc = encodeURIComponent;

export const api = {
  health: () => ask("/api/health").then((r) => json<Health>(r)),
  listProjects: () => ask("/api/projects").then((r) => json<ProjectSummary[]>(r)),
  uploadProject: (files: File | File[], title?: string, folderId?: string | null) => {
    const form = new FormData();
    const list = Array.isArray(files) ? files : [files];
    if (list.length === 1) {
      form.append("file", list[0]);
    } else {
      for (const f of list) form.append("files", f);
    }
    if (title?.trim()) form.append("title", title.trim());
    if (folderId) form.append("folder_id", folderId);
    return ask("/api/projects", { method: "POST", body: form }).then((r) => json<ProjectSummary>(r));
  },
  /** Starts building a lecture deck in the background; poll generationStatus until done or failed. */
  generateProject: (payload: GenerateRequest) =>
    ask("/api/projects/generate", send("POST", payload)).then((r) => json<{ generation_id: string }>(r)),
  /** The next question of the opening conversation, or its result. */
  intake: (prompt: string, notes: string, turns: IntakeTurn[]) =>
    ask("/api/intake", send("POST", { prompt, notes, turns })).then((r) => json<IntakeStep>(r)),
  generationStatus: (id: string) =>
    ask(`/api/generations/${enc(id)}`).then((r) => json<GenerationStatus>(r)),
  renameProject: (id: string, title: string) =>
    ask(`/api/projects/${enc(id)}`, send("PATCH", { title })).then((r) => json<ProjectSummary>(r)),
  deleteProject: (id: string) => ask(`/api/projects/${enc(id)}`, send("DELETE")).then(nothing),
  getProject: (id: string) => ask(`/api/projects/${enc(id)}`).then((r) => json<ProjectDetail>(r)),
  buildSyllabus: (id: string) => ask(`/api/projects/${enc(id)}/syllabus`, send("POST")).then((r) => json<Chapter[]>(r)),
  calibrate: (id: string, target_depth: Depth, baseline = "") =>
    ask(`/api/projects/${enc(id)}/calibration`, send("PUT", { target_depth, baseline })).then((r) => json<unknown>(r)),
  setDepth: (id: string, chapterId: string, depth: Depth) =>
    ask(`/api/projects/${enc(id)}/chapters/${enc(chapterId)}/depth`, send("PUT", { depth })).then((r) => json<Chapter>(r)),
  resolveMisconception: (id: string, misconceptionId: string, resolved = true) =>
    ask(`/api/projects/${enc(id)}/misconceptions/${enc(misconceptionId)}/resolve`, send("POST", { resolved })).then((r) =>
      json<{ misconceptions: Misconception[]; open_misconceptions: number; readiness: ReadinessSummary }>(r),
    ),
  listAssignments: (id: string) => ask(`/api/projects/${enc(id)}/assignments`).then((r) => json<PublicAssignment[]>(r)),
  createCheckpoint: (id: string, chapterId: string) =>
    ask(`/api/projects/${enc(id)}/chapters/${enc(chapterId)}/checkpoint`, send("POST")).then((r) => json<PublicAssignment>(r)),
  /** The recap quiz for the span of slides containing ``slide`` (the existing one if already written). */
  createRecap: (id: string, slide: number) =>
    ask(`/api/projects/${enc(id)}/recap?slide=${slide}`, send("POST")).then((r) => json<PublicAssignment>(r)),
  /** One question on slides ``since..slide``: the existing one if already written, or with ``fresh``, another
   *  once that one is answered. */
  createQuickCheck: (id: string, slide: number, since: number, kind: "mcq" | "short_answer", fresh = false) =>
    ask(`/api/projects/${enc(id)}/quick-check?slide=${slide}&since=${since}&kind=${kind}&fresh=${fresh}`, send("POST")).then((r) =>
      json<PublicAssignment>(r)),
  createExam: (id: string, force = false) =>
    ask(`/api/projects/${enc(id)}/exam${force ? "?force=true" : ""}`, send("POST")).then((r) => json<PublicAssignment>(r)),
  submit: (id: string, assignmentId: string, answers: Record<string, ItemSubmission>) =>
    ask(`/api/projects/${enc(id)}/assignments/${enc(assignmentId)}/submit`, send("POST", { answers })).then((r) =>
      json<PublicAssignment>(r),
    ),
  /** Starts redrawing one slide of a saved lecture in the background; poll generationStatus until done or failed. */
  redoSlide: (id: string, slideIndex: number, request = "") =>
    ask(`/api/projects/${enc(id)}/slides/${slideIndex}/redo`, send("POST", { request })).then((r) =>
      json<{ generation_id: string }>(r),
    ),
  /** Starts making an extra slide after deck slide ``afterIndex`` in the background; poll generationStatus. */
  createExtra: (id: string, afterIndex: number, request: string) =>
    ask(`/api/projects/${enc(id)}/extras`, send("POST", { after_index: afterIndex, request })).then((r) =>
      json<{ generation_id: string }>(r),
    ),
  /** Per-slide build records and their summary (empty for uploaded decks). */
  slideQuality: (id: string) => ask(`/api/projects/${enc(id)}/quality`).then((r) => json<DeckQuality>(r)),
  saveSlideNotes: (id: string, slideIndex: number, bullets: string[]) =>
    ask(`/api/projects/${enc(id)}/slides/${slideIndex}/notes`, send("PUT", { bullets })).then((r) =>
      json<{ slide_index: number; bullets: string[]; slide_notes: Record<string, string[]> }>(r),
    ),
  setNotesMode: (id: string, notesMode: "auto" | "manual") =>
    ask(`/api/projects/${enc(id)}/notes/settings`, send("PUT", { notes_mode: notesMode })).then((r) =>
      json<{ notes_mode: "auto" | "manual" }>(r),
    ),
  usage: (id: string) => ask(`/api/projects/${enc(id)}/usage`).then((r) => json<ProjectUsage>(r)),
  extraSlideUrl: (projectId: string, extraId: string) =>
    assetUrl(`/api/projects/${enc(projectId)}/extras/${enc(extraId)}.png`),
  slideUrl: (projectId: string, index: number, download = false) =>
    assetUrl(`/api/projects/${enc(projectId)}/slides/${index}.png${download ? "?download=1" : ""}`),
  knowledge: () => fetch("/api/knowledge").then(json<Knowledge>),
  findConnections: () => fetch("/api/knowledge/refresh", { method: "POST" }).then(json<Knowledge>),
  trees: () => ask("/api/trees").then((r) => json<SkillTreeData[]>(r)),
  tree: (id: string) => ask(`/api/trees/${enc(id)}`).then((r) => json<SkillTreeData>(r)),
  plantTree: (goal: string, folder_id: string | null = null) => ask("/api/trees", send("POST", { goal, folder_id })).then((r) => json<SkillTreeData>(r)),
  renameTree: (id: string, title: string) => ask(`/api/trees/${enc(id)}`, send("PATCH", { title })).then((r) => json<SkillTreeData>(r)),
  /** A skill in the student's own words; the server finds its place. */
  addSkill: (id: string, name: string) => ask(`/api/trees/${enc(id)}/skills`, send("POST", { name })).then((r) => json<{ skill_id: string; tree: SkillTreeData }>(r)),
  editSkill: (id: string, skillId: string, change: { name?: string; gist?: string; waived?: boolean; project_id?: string }) =>
    ask(`/api/trees/${enc(id)}/skills/${enc(skillId)}`, send("PATCH", change)).then((r) => json<SkillTreeData>(r)),
  removeSkill: (id: string, skillId: string) => ask(`/api/trees/${enc(id)}/skills/${enc(skillId)}`, send("DELETE")).then((r) => json<SkillTreeData>(r)),
  goalsAhead: (id: string) => ask(`/api/trees/${enc(id)}/ahead`, send("POST")).then((r) => json<GoalAhead[]>(r)),
  extendTree: (id: string, goal: string) => ask(`/api/trees/${enc(id)}/extend`, send("POST", { goal })).then((r) => json<SkillTreeData>(r)),
  /** A few questions across the skills they have; the open round when there is one. */
  practice: (id: string) => ask(`/api/trees/${enc(id)}/practice`, send("POST")).then((r) => json<PublicAssignment>(r)),
  submitPractice: (id: string, assignmentId: string, answers: Record<string, ItemSubmission>) =>
    ask(`/api/trees/${enc(id)}/practice/${enc(assignmentId)}`, send("POST", { answers })).then((r) => json<{ test: PublicAssignment; tree: SkillTreeData; skills: Record<string, string> }>(r)),
  folders: () => ask("/api/folders").then((r) => json<Folder[]>(r)),
  makeFolder: (name: string, items: string[] = []) => ask("/api/folders", send("POST", { name, items })).then((r) => json<Folder[]>(r)),
  changeFolder: (id: string, change: { name?: string; color?: number }) => ask(`/api/folders/${enc(id)}`, send("PATCH", change)).then((r) => json<Folder[]>(r)),
  deleteFolder: (id: string) => ask(`/api/folders/${enc(id)}`, send("DELETE")).then((r) => json<Folder[]>(r)),
  moveTo: (items: string[], folder_id: string | null) => ask("/api/folders/move", send("POST", { items, folder_id })).then((r) => json<Folder[]>(r)),
  proposeFolders: () => ask("/api/folders/proposal", send("POST")).then((r) => json<Pile[]>(r)),
  sortIntoFolders: (piles: Pile[]) => ask("/api/folders/sort", send("POST", { piles })).then((r) => json<Folder[]>(r)),
  adjustTree: (id: string, change: string) => ask(`/api/trees/${enc(id)}/adjust`, send("POST", { change })).then((r) => json<SkillTreeData>(r)),
  deleteTree: (id: string) => ask(`/api/trees/${enc(id)}`, send("DELETE")).then(nothing),
  /** The next question that finds where the student stands, written on first use. */
  placement: (id: string) => ask(`/api/trees/${enc(id)}/placement`, send("POST")).then((r) => json<Placement>(r)),
  answerPlacement: (id: string, skillId: string, choice: number | null) =>
    ask(`/api/trees/${enc(id)}/placement/${enc(skillId)}`, send("POST", { choice })).then((r) => json<Placement>(r)),
  skillTest: (id: string, skillId: string) =>
    ask(`/api/trees/${enc(id)}/skills/${enc(skillId)}/test`, send("POST")).then((r) => json<PublicAssignment>(r)),
  submitSkillTest: (id: string, skillId: string, testId: string, answers: Record<string, ItemSubmission>) =>
    ask(`/api/trees/${enc(id)}/skills/${enc(skillId)}/test/${enc(testId)}`, send("POST", { answers }))
      .then((r) => json<{ test: PublicAssignment; tree: SkillTreeData }>(r)),
  slideSpecUrl: (projectId: string, index: number) => `/api/projects/${enc(projectId)}/slides/${index}.json`,
  extraSpecUrl: (projectId: string, extraId: string) => `/api/projects/${enc(projectId)}/extras/${enc(extraId)}.json`,
  slideHtmlUrl: (projectId: string, index: number, download = false) =>
    `/api/projects/${enc(projectId)}/slides/${index}.html${download ? "?download=1" : ""}`,
  slideSvgUrl: (projectId: string, index: number, download = false) =>
    `/api/projects/${enc(projectId)}/slides/${index}.svg${download ? "?download=1" : ""}`,
  exportDeckPdfUrl: (projectId: string) =>
    `/api/projects/${enc(projectId)}/export/deck.pdf`,
  exportLessonUrl: (projectId: string) =>
    `/api/projects/${enc(projectId)}/export/lesson.html`,
  exportNotesUrl: (projectId: string) =>
    `/api/projects/${enc(projectId)}/export/notes.md`,
  reviewDue: (projectId?: string | null, limit = 20) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (projectId) params.set("project_id", projectId);
    return ask(`/api/review/due?${params}`).then((r) => json<ReviewDue>(r));
  },
  gradeCard: (cardId: string, rating: Rating) =>
    ask(`/api/review/cards/${enc(cardId)}/grade`, send("POST", { rating })).then((r) => json<ReviewCard>(r)),
  reviewSummary: () => ask("/api/review/summary").then((r) => json<ReviewSummary>(r)),
  ankiUrl: (projectId: string) => `/api/projects/${enc(projectId)}/export/anki.tsv`,
  sessionUrl: (projectId: string) => {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    return `${scheme}://${location.host}/api/session?project_id=${encodeURIComponent(projectId)}`;
  },
};
