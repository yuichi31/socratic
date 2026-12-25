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

const copy = <T,>(value: unknown): T => JSON.parse(JSON.stringify(value)) as T;
export const loadProjects = () => copy<ProjectDetail[]>(projects);
export const loadCards = () => copy<ReviewCard[]>(cards);
export const LESSONS = lessons as unknown as Record<string, Lesson>;
export const SPECS = specs as unknown as Record<string, SlideSpec[]>;

const tierOf = (score: number, attempts: number): MapConcept["tier"] => (!attempts ? "new" : score >= 80 ? "solid" : score >= 45 ? "growing" : "shaky");

/** The recorded map, with what the student has shown since (backend/knowledge/graph.py). */
export function mapOf(mine: ProjectDetail[]): KnowledgeMapData {
  const map = copy<KnowledgeMapData>(knowledge), byId = new Map(mine.map((p) => [p.project_id, p]));
  map.topics = map.topics.filter((t) => byId.has(t.project_id)).map((t) => ({ ...t, title: byId.get(t.project_id)!.title }));
  map.concepts = map.concepts.flatMap((c): MapConcept[] => {
    const places = c.places.filter((p) => byId.has(p.project_id)).map((p) => {
      const seen = byId.get(p.project_id)!.syllabus.find((x) => x.chapter_id === p.chapter_id)?.concepts?.find((x) => x.name === p.name);
      return { ...p, topic: byId.get(p.project_id)!.title, score: seen?.score ?? 0, attempts: seen?.attempts ?? 0 };
    });
    if (!places.length) return [];
    const attempts = places.reduce((s, p) => s + p.attempts, 0), score = attempts ? Math.round(places.reduce((s, p) => s + p.score * p.attempts, 0) / attempts) : 0;
    return [{ ...c, places, attempts, score, tier: tierOf(score, attempts) }];
  });
  const there = new Set(map.concepts.map((c) => c.id));
  map.links = map.links.filter((l) => there.has(l.a) && there.has(l.b));
  return map;
}
