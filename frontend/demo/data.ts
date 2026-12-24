import type { ProjectDetail, PublicAssignment, ReviewCard } from "../src/api";
import type { Assessment, SlideAnnotation, TutorMode } from "../src/protocol";
import cards from "./data/cards.json";
import lessons from "./data/lessons.json";
import projects from "./data/projects.json";

export interface RecordedTurn {
  say: string[];
  marks: SlideAnnotation[];
  mode: TutorMode;
  assessment: Assessment | null;
}

export interface Lesson {
  explain: Record<string, RecordedTurn>;
  /** One conversation about the slide the deck opens on. */
  chat: (RecordedTurn & { student: string })[];
  checks: Record<string, { open: PublicAssignment; graded: PublicAssignment; debrief?: RecordedTurn }>;
}

export const BOND = "bond-prices";
export const ATTENTION = "causal-attention";
export const SLUGS: Record<string, string> = { [BOND]: "bonds", [ATTENTION]: "attention" };

const copy = <T,>(value: unknown): T => JSON.parse(JSON.stringify(value)) as T;
export const loadProjects = () => copy<ProjectDetail[]>(projects);
export const loadCards = () => copy<ReviewCard[]>(cards);
export const LESSONS = lessons as unknown as Record<string, Lesson>;
