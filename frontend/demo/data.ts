import type { KnowledgeMapData, MapConcept, ProjectDetail, PublicAssignment, ReviewCard } from "../src/api";
import type { Assessment, PupilPaper, SlideAnnotation, TutorMode } from "../src/protocol";
import type { SlideSpec } from "../src/slides/types";
import cards from "./data/cards.json";
import knowledge from "./data/knowledge.json";
import lessons from "./data/lessons.json";
import projects from "./data/projects.json";
import specs from "./data/specs.json";

export interface RecordedTurn {
  say: string[];
  marks: SlideAnnotation[];
  /** What the tutor moved on the slide. */
  values?: { id: string; to: number }[];
  mode: TutorMode;
  assessment: Assessment | null;
}

export interface Lesson {
  explain: Record<string, RecordedTurn>;
  /** One conversation about the slide the deck opens on; the first turn answers a drawn guess. */
  chat: (RecordedTurn & { student: string })[];
  /** What the pupil says when Claude can't: written, not recorded. */
  pupil?: { concept: string; belief: string; say: string[]; paper: PupilPaper };
  checks: Record<string, { open: PublicAssignment; graded: PublicAssignment; debrief?: RecordedTurn }>;
}

export const BOND = "bond-prices";

export const DAY = 86_400_000;
export const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();
/** When each recorded lecture was last worked on, in days before now, so the demo doesn't grow old. */
const LAST_SEEN: Record<string, number> = { [BOND]: 0.1, "self-attention": 1, "medical-tests": 3, "black-scholes": 6, "llm-serving": 9 };

const copy = <T,>(value: unknown): T => JSON.parse(JSON.stringify(value)) as T;
export function loadProjects(): ProjectDetail[] {
  const all = copy<ProjectDetail[]>(projects);
  for (const p of all) {
    p.touched_at = daysAgo(LAST_SEEN[p.project_id] ?? 12);
    for (const c of p.syllabus) for (const idea of c.concepts ?? []) idea.last_assessed_at = idea.attempts ? p.touched_at : null;
  }
  return all;
}
export const loadCards = () => copy<ReviewCard[]>(cards);
export const LESSONS = lessons as unknown as Record<string, Lesson>;
export const SPECS = specs as unknown as Record<string, SlideSpec[]>;

const tierOf = (score: number, attempts: number): MapConcept["tier"] => (!attempts ? "new" : score >= 80 ? "solid" : score >= 45 ? "growing" : "shaky");

const plainName = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/s$/, "");

/** The recorded map, with what the student has shown since and the lectures built since (backend/knowledge/graph.py). */
export function mapOf(mine: ProjectDetail[]): KnowledgeMapData {
  const map = copy<KnowledgeMapData>(knowledge), byId = new Map(mine.map((p) => [p.project_id, p]));
  map.topics = map.topics.filter((t) => byId.has(t.project_id));
  for (const p of mine) {
    if (map.topics.some((t) => t.project_id === p.project_id)) continue;
    const topic = { project_id: p.project_id, title: p.title, concepts: [] as string[] };
    map.topics.push(topic);
    for (const c of p.syllabus) for (const idea of c.concepts ?? []) {
      let known = map.concepts.find((k) => plainName(k.name) === plainName(idea.name));
      if (!known) map.concepts.push(known = { id: `${p.project_id}/${idea.concept_id}`, name: idea.name, places: [], score: 0, attempts: 0, tier: "new", mistakes: [] });
      known.places.push({ project_id: p.project_id, topic: p.title, chapter_id: c.chapter_id, chapter: c.title, slide: c.slide_range[0], name: idea.name, score: 0, attempts: 0 });
      if (!topic.concepts.includes(known.id)) topic.concepts.push(known.id);
    }
    const first = topic.concepts[0];
    for (const need of p.brief?.prerequisites ?? []) { // what it builds on, where that is on the map
      const under = map.concepts.find((k) => plainName(k.name) === plainName(need.concept));
      if (under && first && !topic.concepts.includes(under.id)) map.links.push({ a: first, b: under.id, kind: "builds_on", why: need.why_needed });
    }
  }
  for (const t of map.topics) t.title = byId.get(t.project_id)!.title;
  map.concepts = map.concepts.flatMap((c): MapConcept[] => {
    const places = c.places.filter((p) => byId.has(p.project_id)).map((p) => {
      const seen = byId.get(p.project_id)!.syllabus.find((x) => x.chapter_id === p.chapter_id)?.concepts?.find((x) => x.name === p.name);
      return { ...p, topic: byId.get(p.project_id)!.title, score: seen?.score ?? 0, attempts: seen?.attempts ?? 0, seen_at: seen?.last_assessed_at ?? null };
    });
    if (!places.length) return [];
    const attempts = places.reduce((s, p) => s + p.attempts, 0), score = attempts ? Math.round(places.reduce((s, p) => s + p.score * p.attempts, 0) / attempts) : 0;
    return [{ ...c, places, attempts, score, tier: tierOf(score, attempts), seen_at: places.map((p) => p.seen_at).filter(Boolean).sort().at(-1) ?? null }];
  });
  const there = new Set(map.concepts.map((c) => c.id));
  map.links = map.links.filter((l) => there.has(l.a) && there.has(l.b));
  return map;
}
