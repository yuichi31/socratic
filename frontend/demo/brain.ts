// Live replies for the demo, from Claude, with the same teaching rules the app gives its own tutor
// (backend/agents/directives.py, policy.py). Null when the page can't ask Claude.

import type { GoalAhead, IntakeStep, IntakeTurn, Pile, ProjectDetail } from "../src/api";
import type { Assessment, PupilPaper, TutorStyle } from "../src/protocol";
import type { Choice, DemoSkill } from "./trees";

export interface Sample {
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

// --- skill trees (backend/skills/planner.py) --------------------------------------------------------------

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

type PlannedQuestion = { prompt: string; options: string[]; correct: number; why: string };
type PlannedSkill = { name: string; gist: string; concepts: string[]; needs: string[]; questions: PlannedQuestion[] };

const A_SKILL = "A skill is one thing a person can do after a lesson of 15 minutes. name: 1 to 4 words, as in a textbook's index. gist: what they can then do, at most 10 words, starting with a verb. concepts: the 2 or 3 technical terms it covers.";
const QUESTIONS = "each a small concrete case that someone with the skill gets right in 30 seconds and someone who only knows the words does not. At most 30 words, 3 options of at most 10 words, exactly one right, its position varied. why: the reason, at most 16 words. Compute every number and check it.";
const SKILL_JSON = '{"name", "gist", "concepts": string[], "needs": string[], "questions": [{"prompt", "options": string[], "correct": number, "why"}]}';
const listed = (skills: DemoSkill[]) => skills.map((s) => `- ${s.name}: ${s.gist} (needs: ${s.needs.map((n) => skills.find((x) => x.id === n)?.name ?? n).join(", ") || "nothing"})`).join("\n");
const usable = (questions: PlannedQuestion[] = []): Choice[] => questions.filter((q) => q.options?.[q.correct] !== undefined);

/** Skills as planned, on top of those there are. Only what is listed before a skill can be needed, so there are no circles. */
function accept(planned: PlannedSkill[], there: DemoSkill[] = []): DemoSkill[] {
  const out: DemoSkill[] = [], idOf = new Map(there.map((s) => [s.name.toLowerCase(), s.id]));
  for (const s of planned) {
    const id = slug(s.name);
    if (!id || idOf.has(s.name.toLowerCase()) || [...there, ...out].some((x) => x.id === id)) continue;
    const questions = usable(s.questions);
    out.push({
      id, name: s.name, gist: s.gist, concepts: s.concepts ?? [], needs: [...new Set((s.needs ?? []).flatMap((n) => idOf.get(n.toLowerCase()) ?? []))].slice(0, 3),
      probe: questions[0] ?? null, questions: questions.slice(1), tests: [],
    });
    idOf.set(s.name.toLowerCase(), id);
  }
  return out;
}

/** Plan a goal, with the questions that go with every skill. */
export async function planTree(sampler: Sample, goal: string, current: DemoSkill[] = [], change = ""): Promise<{ title: string; skills: DemoSkill[] }> {
  const out = (await sampler.json([
    `A student wants to get here: "${goal}". Plan the skill tree that leads there.`,
    `7 to 11 skills, listed from the ground up. ${A_SKILL} needs: the names of the skills right under it, at most 3; 2 to 4 first skills need nothing. Keep things that don't depend on each other on separate branches. The last skill is the goal itself.`,
    `questions: exactly 3 multiple-choice questions per skill, ${QUESTIONS}`,
    current.length ? `THE TREE THEY HAVE NOW:\n${listed(current)}\nThey ask for this change: "${change}". Change what that asks for and keep the other names as they are.` : "",
    `Return JSON: {"title": string (the goal in 2 to 5 words), "skills": [${SKILL_JSON}]}`,
  ].filter(Boolean).join("\n\n"), { cache: false })) as { title: string; skills: PlannedSkill[] };
  const skills = accept(out.skills);
  if (skills.length < 4) throw new Error("Claude's plan couldn't be used. Try again.");
  const top = skills[skills.length - 1], needed = new Set(skills.flatMap((s) => s.needs));
  top.needs = [...new Set([...top.needs, ...skills.filter((s) => s !== top && !needed.has(s.id)).map((s) => s.id)])];
  return { title: out.title, skills };
}

/** One more skill, in the student's words, and what can't be learned without it. */
export async function placeSkill(sampler: Sample, goal: string, current: DemoSkill[], wanted: string): Promise<{ skill: DemoSkill; before: string[] }> {
  const out = (await sampler.json([
    `A student works towards "${goal}" with this skill tree:\n${listed(current)}`,
    `They want to add: "${wanted}". Write it as one skill of this tree and say where it belongs. ${A_SKILL}`,
    "needs: the names of the skills above that a lesson on it can't do without, at most 3, only the ones right under it; empty if it can be learned from nothing. before: the names of skills above that can't be learned without it: mostly empty.",
    `questions: exactly 3 multiple-choice questions, ${QUESTIONS}`,
    `Return JSON: {"skill": ${SKILL_JSON}, "before": string[]}`,
  ].join("\n\n"), { cache: false })) as { skill: PlannedSkill; before?: string[] };
  const [skill] = accept([out.skill], current);
  if (!skill) throw new Error(`${out.skill.name} is in the tree already.`);
  return { skill, before: out.before ?? [] };
}

export async function lookAhead(sampler: Sample, goal: string, current: DemoSkill[]): Promise<GoalAhead[]> {
  const out = (await sampler.json([
    `A student set out for "${goal}" and learned this on the way: ${current.map((s) => s.name).join(", ")}.`,
    "What could they go on to? Give 3 goals that build on it: one that goes deeper, one that puts it to use on something real, one that carries it into a neighbouring field. goal: something they will then be able to do, at most 9 words, starting with a verb. why: what of theirs it builds on, at most 12 words.",
    'Return JSON: {"goals": [{"goal": string, "why": string}]}',
  ].join("\n\n"), { cache: false })) as { goals: GoalAhead[] };
  return out.goals.slice(0, 3);
}

/** The tree carried on to a goal beyond the one it had. */
export async function growOn(sampler: Sample, goal: string, current: DemoSkill[], next: string): Promise<{ title: string; skills: DemoSkill[] }> {
  const out = (await sampler.json([
    `A student has this skill tree, which leads to "${goal}":\n${listed(current)}`,
    `Now they want to go on, to: "${next}". Plan the 3 to 6 skills that lead there from what the tree already has, from the ground up. Return only the new ones; the last is the new goal itself. ${A_SKILL} needs: names of skills above or of new ones listed earlier, at most 3, only the ones right under it.`,
    `questions: exactly 3 multiple-choice questions per skill, ${QUESTIONS}`,
    `Return JSON: {"title": string (the new goal in 2 to 5 words), "skills": [${SKILL_JSON}]}`,
  ].join("\n\n"), { cache: false })) as { title: string; skills: PlannedSkill[] };
  const skills = accept(out.skills, current), top = skills.at(-1);
  if (!top) throw new Error("Claude's plan couldn't be used. Try again.");
  const needed = new Set(skills.flatMap((s) => s.needs));
  top.needs = [...new Set([current.at(-1)!.id, ...top.needs, ...skills.filter((s) => s !== top && !needed.has(s.id)).map((s) => s.id)])];
  return { title: out.title, skills };
}

/** New questions about skills there are, by skill id. */
export async function writeQuestions(sampler: Sample, goal: string, skills: DemoSkill[], each: number, seen: string[]): Promise<Record<string, Choice[]>> {
  const out = (await sampler.json([
    `A student on the way to "${goal}" is asked to use what they learned. Write exactly ${each} multiple-choice questions for each of these skills, ${QUESTIONS} Don't name the skill.`,
    skills.map((s) => `- ${s.id}: ${s.name}. ${s.gist} (covers: ${s.concepts.join(", ")})`).join("\n"),
    seen.length ? `They have seen these, so ask something else:\n${seen.slice(-12).map((q) => `- ${q}`).join("\n")}` : "",
    'Return JSON: {"questions": [{"skill": string (the key before the colon), "prompt", "options": string[], "correct": number, "why"}]}',
  ].filter(Boolean).join("\n\n"), { cache: false })) as { questions: (PlannedQuestion & { skill: string })[] };
  const by: Record<string, Choice[]> = {};
  for (const { skill, ...q } of out.questions) if (usable([q]).length) (by[skill] ??= []).push(q);
  return by;
}

/** Where loose topics could go (backend/library/sorter.py). */
export async function sortTopics(sampler: Sample, loose: { id: string; title: string; about: string }[], folders: { folder_id: string; name: string }[]): Promise<Pile[]> {
  const out = (await sampler.json([
    `A student wants these study topics sorted into folders:\n${loose.map((x, i) => `${i + 1}. ${x.title}${x.about ? ` (${x.about})` : ""}`).join("\n")}`,
    folders.length ? `Folders they have. Use one of these, with its exact name, wherever a topic belongs there: ${folders.map((f) => f.name).join(", ")}` : "",
    "Name folders by subject, as a school or a bookshop would: Maths, Finance, Machine learning, Biology. 1 or 2 words. At most 5 new ones, broad enough that later topics fit too. Every number goes in exactly one folder.",
    'Return JSON: {"folders": [{"name": string, "numbers": number[]}]}',
  ].filter(Boolean).join("\n\n"), { cache: false })) as { folders: { name: string; numbers: number[] }[] };
  const placed = new Set<number>();
  return out.folders.flatMap((f) => {
    const numbers = f.numbers.filter((n) => loose[n - 1] && !placed.has(n) && placed.add(n));
    const old = folders.find((x) => x.name.toLowerCase() === f.name.toLowerCase());
    return numbers.length ? [{ name: old?.name ?? f.name, folder_id: old?.folder_id ?? null, items: numbers.map((n) => loose[n - 1].id) }] : [];
  });
}

// --- the pupil (backend/agents/pupil.py) ------------------------------------------------------------------

export interface Visit { concept: string; belief: string; lines: { who: "teacher" | "pupil"; text: string }[] }

export async function pupilSays(sampler: Sample, topic: string, visit: Visit, onText: (text: string) => void, signal: AbortSignal): Promise<string> {
  const { text } = await sampler([
    `You are Pip, a bright pupil who is new to "${topic}". The person you talk to is teaching you ${visit.concept}. You have seen no slides.`,
    `What you think is true, and act on until your teacher gives you a reason to drop it: "${visit.belief}"`,
    "One or two short spoken sentences, at most 30 words. You know everyday things and what your teacher has said here, nothing else: never bring in the right explanation, a technical word or a number they haven't given you. Take what they say literally. Say back what you now think, with any mistake their words lead to, then ask about the one thing that still doesn't fit. A bare 'no' doesn't change your mind; a reason does. Once it makes sense, say so plainly. Don't praise, don't teach.",
    visit.lines.length ? visit.lines.map((l) => `${l.who === "teacher" ? "Teacher" : "You"}: ${l.text}`).join("\n") : "You have just sat down. Say in one sentence what you think it is about, then ask the thing that makes no sense to you.",
    "Reply with only what you say.",
  ].join("\n\n"), { signal, cache: false, onText: (u) => u.text !== "Thinking..." && onText(u.text) });
  return text.trim();
}

export async function pupilQuiz(sampler: Sample, topic: string, visit: Visit, slides: string): Promise<PupilPaper> {
  const taught = visit.lines.filter((l) => l.who === "teacher").map((l) => l.text);
  const out = (await sampler.json([
    `A pupil called Pip was taught ${visit.concept} (from a lecture on "${topic}") by a student, and now sits a quiz. Do three things.`,
    `1. Write 3 short questions of at most 25 words. The first decides whether this wrong idea is gone: "${visit.belief}". The others ask for the reason, and for a small new case.`,
    "2. Answer them as Pip, who knows ONLY the teacher's words below, not the lecture. heard: the teacher's exact words the answer rests on, or empty. With nothing heard, Pip falls back on the wrong idea or doesn't know. At most 25 words, in a child's voice.",
    '3. Mark strictly. verdict: "correct", "partial" or "incorrect". note: to the teacher as "you", at most 16 words: which words did it, or exactly what was left out.',
    `THE TEACHER'S WORDS:\n${taught.map((t) => `- "${t}"`).join("\n")}`,
    `THE LECTURE (Pip has not seen it):\n${slides.slice(0, 3000)}`,
    'Return JSON: {"answers": [{"question": string, "answer": string, "heard": string, "verdict": string, "note": string}]}',
  ].join("\n\n"), { cache: false })) as { answers: PupilPaper["answers"] };
  for (const answer of out.answers) if (!answer.heard?.trim()) answer.verdict = "incorrect"; // right or not, the teaching didn't do it
  const worth = { correct: 1, partial: 0.5, incorrect: 0 };
  return { concept: visit.concept, belief: visit.belief, changed: out.answers[0]?.verdict !== "incorrect", answers: out.answers, score: out.answers.reduce((n, a) => n + (worth[a.verdict] ?? 0), 0) / out.answers.length };
}
