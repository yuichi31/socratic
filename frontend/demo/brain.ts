// Live replies for the demo, from Claude, with the same teaching rules the app gives its own tutor
// (backend/agents/directives.py, policy.py). Null when the page can't ask Claude.

import type { IntakeStep, IntakeTurn, ProjectDetail } from "../src/api";
import type { Assessment, TutorStyle } from "../src/protocol";

interface Sample {
  (input: string, opts?: { onText?: (u: { text: string }) => void; signal?: AbortSignal; cache?: boolean }): Promise<{ text: string }>;
  json: (input: string, opts?: { cache?: boolean }) => Promise<unknown>;
}
declare global {
  interface Window {
    claude?: { use: (name: string) => Promise<unknown> };
  }
}

const WAIT_MS = 6000;
let sample: Promise<Sample | null> | null = null;
export function getSample(): Promise<Sample | null> {
  sample ??= window.claude?.use
    ? Promise.race([
        window.claude.use("sample").then((s) => s as Sample | null).catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), WAIT_MS)),
      ])
    : Promise.resolve(null);
  return sample;
}

export interface Turn {
  project: ProjectDetail;
  slideIndex: number;
  history: { who: "Student" | "Tutor"; text: string }[];
  student: string;
  kind: "answer" | "message" | "hint" | "explain" | "slide" | "debrief" | "guess";
  misses: number;
  style: TutorStyle;
  extra?: string;
}

const TASK: Record<Turn["kind"], (t: Turn) => string> = {
  slide: () => "Teach the current slide in at most 3 short sentences (under 40 words): the one thing to see and one concrete case. Close with one short question that makes them predict or reason.",
  message: () => "Respond to the student in at most 3 short sentences (under 40 words), tied to the current slide. You may close with one short question.",
  hint: () => "The student asked for a hint on your last question. Give one hint that moves them a single step without stating the answer, then ask the question again in fewer words. Under 30 words.",
  explain: () => "The student asked you to just explain it. Give the answer and its reason in at most 3 short sentences (under 40 words). Ask no question.",
  guess: () => "The student drew the curve before seeing it; the note below compares their line with the real one. Say in one short sentence what their line got right, name the one place it was furthest off and what the curve does there, then ask why. Don't give the reason. Under 35 words.",
  debrief: () => "Talk through the quiz answer below. Ask how they reasoned before correcting them. Under 40 words.",
  answer: (t) => t.misses + 1 >= t.style.patience
    ? "Judge their answer. If it is right: confirm in one short sentence with the exact reason, then bridge to the next idea in one sentence. If it is not right: they have now missed this enough times, so stop quizzing and explain the answer in at most 3 short sentences without asking anything. Under 40 words."
    : "Judge their answer. If it is right: confirm in one short sentence with the exact reason, then bridge to the next idea in one sentence. If it is not right: say plainly what, if anything, is true, pinpoint the broken assumption with one brief analogy, never state the right answer, and ask one narrower question. Under 40 words.",
};

function prompt(t: Turn): string {
  const slide = t.project.slides[t.slideIndex];
  const next = t.project.slides[t.slideIndex + 1];
  const chapter = t.project.syllabus.find((c) => t.slideIndex >= c.slide_range[0] && t.slideIndex <= c.slide_range[1]);
  const style = [
    t.style.questioning === "explain" && "The student prefers explanations to questions: ask only when an idea is easy to get wrong.",
    t.style.questioning === "ask" && "The student wants to be questioned: before explaining anything they could work out, ask.",
    t.style.length === "brief" && "Keep every reply to one or two short sentences.",
    t.style.length === "detailed" && "You may use up to twice the word limit.",
    t.style.about && `The student says about themselves: "${t.style.about}". Use it to choose examples.`,
  ].filter(Boolean);
  return [
    "You are a knowledgeable professor teaching one-on-one from slides you wrote yourself. Speak in the first person, plainly, in short sentences. Make one point, then stop: shorter is better. Never announce what you are about to do, read the slide out, repeat what the student said, or sum up. No markdown, no lists, no preamble. Never praise or agree with something that is wrong.",
    `TASK: ${TASK[t.kind](t)}`,
    style.length ? `THIS STUDENT:\n${style.join("\n")}` : "",
    `LECTURE: ${t.project.title}\nCHAPTER: ${chapter?.title ?? ""}\nCURRENT SLIDE ${t.slideIndex + 1} of ${t.project.total_slides}:\n${slide?.text.slice(0, 1400) ?? ""}`,
    next ? `NEXT SLIDE (don't give it away): ${next.text.slice(0, 160)}` : "",
    t.extra ?? "",
    t.history.length ? `CONVERSATION SO FAR:\n${t.history.slice(-10).map((h) => `${h.who}: ${h.text}`).join("\n")}` : "",
    t.student ? `STUDENT NOW: ${t.student}` : "",
    t.kind === "answer"
      ? "Judge it first: a question or a request is [not_an_answer], and then you do what they asked, in at most 2 short sentences, before asking your question again only if it still matters. First line: exactly one of [correct] [partial] [incorrect] [no_idea] [not_an_answer]. Then, on the next line, your spoken reply."
      : "Reply with only what you say.",
  ].filter(Boolean).join("\n\n");
}

const VERDICT = /^\s*\[(correct|partial|incorrect|no_idea|not_an_answer)\]\s*/;

/** Streams a reply. `onText` gets everything said so far. */
export async function reply(sampler: Sample, turn: Turn, onText: (text: string) => void, signal: AbortSignal):
  Promise<{ text: string; assessment: Assessment | null }> {
  const clean = (raw: string) => (raw.trimStart().startsWith("[") && !VERDICT.test(raw) ? "" : raw.replace(VERDICT, ""));
  const { text } = await sampler(prompt(turn), {
    signal, cache: false, onText: (u) => u.text !== "Thinking..." && onText(clean(u.text)),
  });
  const verdict = text.match(VERDICT)?.[1];
  return { text: clean(text).trim(), assessment: verdict && verdict !== "not_an_answer" ? (verdict as Assessment) : null };
}

const MAX_QUESTIONS = 3;

export async function intake(sampler: Sample, topic: string, notes: string, turns: IntakeTurn[]): Promise<IntakeStep> {
  const done = turns.length >= MAX_QUESTIONS;
  return (await sampler.json([
    "You are a professor meeting one student for a minute before preparing a lecture for them. Warm, direct, curious, never flattering. You want to know where their understanding actually stops.",
    `They want to learn: ${topic || "(see notes)"}`,
    notes ? `Their notes:\n${notes.slice(0, 3000)}` : "",
    turns.length ? `So far:\n${turns.map((t) => `You: ${t.question}\nStudent: ${t.answer}`).join("\n")}` : "",
    done ? "You have asked enough: set done to true."
      : `You may ask up to ${MAX_QUESTIONS - turns.length} more, one at a time, only while the answer would change where the lecture starts. First find out what they want this for. After that, ask a diagnostic question about the topic itself: a small concrete situation where they predict what happens. Never ask them to rate themselves. If an answer was wrong, don't correct it; ask something simpler. At most 35 words. Give 2 to 4 choices of at most 9 words, including tempting wrong ones, ending with an honest way out such as "No idea yet".`,
    'Return JSON: {"done": boolean, "question": string, "choices": string[], "student": string, "plan": string, "depth": "intuition"|"implementation"|"math", "length": "short"|"medium"|"long"}. When done: question "" and choices []; student: 2-4 sentences in the third person on what they have right, the gaps their answers showed and their goal; plan: one or two sentences to the student on what you will skip, where you start and what they will be able to do. When not done: student "" and plan "".',
  ].filter(Boolean).join("\n\n"), { cache: false })) as IntakeStep;
}

export interface LiveQuestion {
  prompt: string;
  options: string[];
  correct: number;
  explanations: string[];
  concept: string;
}

export async function quizQuestion(sampler: Sample, project: ProjectDetail, since: number, slide: number, asked: string[]): Promise<LiveQuestion> {
  const text = project.slides.slice(since, slide + 1).map((s) => `[Slide ${s.index + 1}] ${s.text.slice(0, 1200)}`).join("\n\n");
  return (await sampler.json([
    `Write one multiple-choice question on what a student was just taught in "${project.title}". Ask them to predict or apply the idea in a small new situation with new numbers, answerable in under a minute. Question at most 45 words, 3 or 4 options of at most 18 words, exactly one correct, position varied. Every wrong option is what someone with a specific misconception would pick. Compute and check every number.`,
    asked.length ? `Don't repeat: ${asked.join(" | ")}` : "",
    text,
    'Return JSON: {"prompt": string, "options": string[], "correct": number, "explanations": string[] (one sentence per option: the reason itself, never opening with "Correct" or "Incorrect"), "concept": string}',
  ].filter(Boolean).join("\n\n"), { cache: false })) as LiveQuestion;
}

export async function gradeText(sampler: Sample, question: string, rubric: string, answer: string): Promise<{ score: number; feedback: string }> {
  return (await sampler.json(
    `Grade this answer. Question: ${question}\nFull credit needs: ${rubric}\nStudent: ${answer}\nReturn JSON {"score": 0 to 1, "feedback": "1-2 sentences to the student: what was right, then exactly what was missing or wrong"}`,
    { cache: false })) as { score: number; feedback: string };
}
