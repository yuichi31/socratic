// Skill trees for the demo: the same rules as backend/skills, on one written tree and on trees Claude plans live.

import type { GoalAhead, KnowledgeMapData, MapConcept, Placement, ProjectDetail, PublicAssignment, SkillTreeData, Tier, TreeSkill } from "../src/api";
import { growOn, lookAhead, placeSkill, planTree, writeQuestions, type Sample } from "./brain";
import gpt from "./data/trees.json";
import { DAY, daysAgo, mapOf } from "./data";

export interface Choice { prompt: string; options: string[]; correct: number; why: string }
export interface DemoSkill {
  id: string; name: string; gist: string; concepts: string[]; needs: string[];
  probe: Choice | null; questions: Choice[];
  probed?: boolean; tests: PublicAssignment[]; projectId?: string; waived?: boolean;
  /** Answers in practice, and how often each question has been asked there. */
  checks?: { at: string; right: boolean }[]; used?: number[];
}
export interface DemoTree {
  id: string; goal: string; title: string; skills: DemoSkill[]; touched: string;
  practice?: { round: PublicAssignment; about: Record<string, string> } | null;
}

const MAX_QUESTIONS = 6, MAX_SKILLS = 32, MIN_SKILLS = 3, PRACTICE_ITEMS = 5, CHECKS_FOR_SOLID = 3, PLACED = 60, SLIPPED = 30;
const FIRST_STAY = 10, STAY_GROWS = 2.2, LONGEST_STAY = 180; // days a skill stays fresh (backend/skills/standing.py)
const RANK: Record<Tier, number> = { new: 0, shaky: 1, growing: 2, solid: 3 };
const uid = () => Math.random().toString(36).slice(2, 10);
const bare = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/s$/, "");
export const same = (a: string, b: string) => bare(a) === bare(b);
const now = () => new Date().toISOString();

export const PLANT_OFFLINE = "Without Claude, the demo only has one tree: training a small GPT.";
const NEEDS_CLAUDE = "That takes Claude, which this page can't ask here.";
export const isGpt = (goal: string) => /\bgpt|language model|\bllm|transformer/i.test(goal);

function writtenTree(id: string): DemoTree {
  return { id, goal: gpt.goal, title: gpt.title, touched: now(), skills: (JSON.parse(JSON.stringify(gpt.skills)) as Omit<DemoSkill, "tests">[]).map((s) => ({ ...s, tests: [] })) };
}

/** Half-grown, so there is something to look at: this progress is made up. */
function started(): DemoTree {
  const tree = writtenTree("train-a-small-gpt"), tested: Record<string, number> = { embeddings: 4, softmax: 6, "chain-rule": 13 };
  for (const s of tree.skills) {
    if (s.id in tested) s.tests.push(marked(testOf(s), (item) => item.correct!, daysAgo(tested[s.id])));
    if (s.id === "attention") Object.assign(s, { probed: true, projectId: "self-attention" });
    if (s.id === "cross-entropy") s.probed = true;
    if (s.id === "gradient-descent") s.probed = false;
  }
  tree.touched = daysAgo(1);
  return tree;
}

let trees: DemoTree[] = [started()];
/** For keeping the demo as it was left (store.ts). */
export const allTrees = () => trees;
export const setTrees = (kept: DemoTree[]) => void (trees = kept);
export const missing = new Error("That tree isn't here any more.");
const find = (id: string) => {
  const tree = trees.find((t) => t.id === id);
  if (!tree) throw missing;
  return tree;
};

function beneath(skills: DemoSkill[]) {
  const by = new Map(skills.map((s) => [s.id, s])), out = new Map<string, Set<string>>();
  const visit = (id: string): Set<string> => {
    if (!out.has(id)) {
      const mine = new Set<string>();
      out.set(id, mine);
      for (const n of by.get(id)!.needs) for (const x of [n, ...visit(n)]) mine.add(x);
    }
    return out.get(id)!;
  };
  skills.forEach((s) => visit(s.id));
  return out;
}
function levelsOf(skills: DemoSkill[]) {
  const by = new Map(skills.map((s) => [s.id, s]));
  const level = (id: string): number => 1 + Math.max(-1, ...by.get(id)!.needs.map(level));
  return new Map(skills.map((s) => [s.id, level(s.id)]));
}
const undecided = (tree: DemoTree, have: Set<string>) => {
  const under = beneath(tree.skills), lack = new Set(tree.skills.filter((s) => s.probed === false).map((s) => s.id));
  return tree.skills.filter((s) => !have.has(s.id) && !lack.has(s.id) && ![...under.get(s.id)!].some((i) => lack.has(i)));
};
const asked = (tree: DemoTree) => tree.skills.filter((s) => s.probed !== undefined).length;

/** The strongest evidence about a skill itself, then what practice has shown since (backend/skills/standing.py). */
function own(s: DemoSkill, ideas: (MapConcept | undefined)[]): { score: number; tier: Tier; because: TreeSkill["because"] } {
  const tried = ideas.filter((k) => k?.attempts), mean = tried.length ? tried.reduce((n, k) => n + k!.score, 0) / tried.length : 0;
  let tier: Tier = !tried.length ? "new" : mean >= 80 ? (tried.length / ideas.length >= 0.6 ? "solid" : "growing") : mean >= 45 ? "growing" : "shaky";
  let score = Math.round(mean), because: TreeSkill["because"] = tried.length ? "lessons" : null;
  const test = [...s.tests].reverse().find((t) => t.status === "graded"), points = Math.round((test?.score ?? 0) * 100);
  if (test && (points >= 80 || tier === "new" || points > score)) [score, tier, because] = [points, points >= 80 ? "solid" : points >= 45 ? "growing" : "shaky", "test"];
  else if (test && tier === "solid") [score, tier] = [Math.min(score, 79), "growing"];
  else if (!test && RANK[tier] < RANK.growing && (s.probed || s.waived)) [score, tier, because] = [PLACED, "growing", s.probed ? "placement" : "said"];
  const since = (s.checks ?? []).filter((c) => !test || c.at > (test.graded_at ?? ""));
  if (!since.length) return { score, tier, because };
  if (!since.at(-1)!.right) {
    if (tier === "solid") return { score: 79, tier: "growing", because: "practice" };
    return because === null || because === "placement" || because === "said" ? { score: SLIPPED, tier: "shaky", because: "practice" } : { score, tier, because };
  }
  const run = since.length - 1 - since.map((c) => c.right).lastIndexOf(false);
  if (tier !== "solid" && run >= CHECKS_FOR_SOLID) return { score: Math.max(score, 90), tier: "solid", because: "practice" };
  return RANK[tier] < RANK.growing ? { score: PLACED, tier: "growing", because: "practice" } : { score, tier, because };
}

/** When a skill was last shown, and until when that is good for (ms). */
function stays(s: DemoSkill, ideas: (MapConcept | undefined)[]): { seen: string | null; until: number | null } {
  const shown = [...s.tests.filter((t) => t.graded_at).map((t) => ({ at: t.graded_at!, right: (t.score ?? 0) >= 0.8 })), ...(s.checks ?? [])];
  const lessons = ideas.filter((c) => c?.seen_at && RANK[c.tier] >= RANK.growing).map((c) => c!.seen_at!).sort().at(-1);
  if (lessons) shown.push({ at: lessons, right: true });
  shown.sort((a, b) => a.at.localeCompare(b.at));
  const days = new Set<string>();
  for (const { at, right } of shown) right ? days.add(at.slice(0, 10)) : days.clear();
  if (!days.size) return { seen: null, until: null };
  const seen = shown.filter((x) => x.right).at(-1)!.at;
  return { seen, until: Date.parse(seen) + Math.min(FIRST_STAY * STAY_GROWS ** (days.size - 1), LONGEST_STAY) * DAY };
}

function view(tree: DemoTree, projects: ProjectDetail[], map: KnowledgeMapData = mapOf(projects)): SkillTreeData {
  const concepts = map.concepts, under = beneath(tree.skills), level = levelsOf(tree.skills);
  const views = new Map<string, TreeSkill>(), until = new Map<string, number | null>();
  for (const s of tree.skills) {
    const known = s.concepts.map((c) => concepts.find((k) => same(k.name, c) || k.places.some((p) => same(p.name, c))));
    const mine = projects.some((p) => p.project_id === s.projectId) ? s.projectId! : null;
    const taught = mine ? concepts.filter((c) => c.places.some((p) => p.project_id === mine)) : [];
    const ideas = taught.some((c) => c.places.some((p) => p.project_id === mine && p.attempts)) ? taught : known, fresh = stays(s, ideas);
    until.set(s.id, fresh.until);
    views.set(s.id, {
      id: s.id, name: s.name, gist: s.gist, concepts: s.concepts, needs: s.needs, missing: [], level: level.get(s.id)!, ...own(s, ideas), via: null, ready: false,
      project_id: mine, test: s.tests.at(-1) ? (s.tests.at(-1)!.status === "open" ? hidden(s.tests.at(-1)!) : s.tests.at(-1)!) : null,
      met: known.flatMap((k) => k?.places ?? []).filter((p, i, all) => p.project_id !== mine && all.findIndex((q) => q.project_id === p.project_id && q.chapter_id === p.chapter_id) === i).slice(0, 3),
      ideas: s.concepts.map((name, i) => ({ name, on_map: known[i]?.id ?? null, score: known[i]?.score ?? 0, tier: known[i]?.tier ?? "new" })),
      on_map: [...new Set([...known, ...taught].flatMap((c) => c?.id ?? []))], waived: s.waived ?? false, seen_at: fresh.seen,
    });
  }
  const settled = (s: DemoSkill) => s.tests.some((t) => t.status === "graded") || s.checks?.at(-1)?.right === false;
  for (const s of tree.skills) {
    const top = views.get(s.id)!;
    if (!["test", "practice", "placement", "said"].includes(top.because ?? "") || RANK[top.tier] < RANK.growing) continue;
    for (const id of under.get(s.id)!) {
      const v = views.get(id)!, lower = tree.skills.find((x) => x.id === id)!;
      if (RANK[v.tier] < RANK[top.tier] && !settled(lower) && (top.because === "test" || top.because === "practice" || lower.probed !== false)) {
        Object.assign(v, { tier: top.tier, score: Math.max(v.score, top.score), because: "above", via: s.name });
      }
      const mine = until.get(id), theirs = until.get(s.id);
      if (theirs && (!mine || mine < theirs)) { // using it keeps it fresh
        until.set(id, theirs);
        v.seen_at = top.seen_at;
      }
    }
  }
  const order = [...tree.skills].sort((a, b) => level.get(a.id)! - level.get(b.id)!).map((s) => views.get(s.id)!);
  for (const v of order) {
    v.missing = v.needs.filter((n) => RANK[views.get(n)!.tier] < RANK.growing);
    v.ready = !v.missing.length;
    v.fading = RANK[v.tier] >= RANK.growing && (until.get(v.id) ?? Infinity) < Date.now();
  }
  const waiting = (v: TreeSkill) => order.filter((o) => under.get(o.id)!.has(v.id) && RANK[o.tier] < RANK.growing).length;
  const rank = (v: TreeSkill) => [Number(!(v.project_id && v.tier !== "growing")), Number(v.tier === "growing"), v.level, -waiting(v)];
  const next = order.filter((v) => v.ready && v.tier !== "solid").sort((a, b) => rank(a).map((x, i) => x - rank(b)[i]).find((d) => d) ?? 0)[0];
  const have = new Set(order.filter((v) => RANK[v.tier] >= RANK.growing).map((v) => v.id));
  return {
    tree_id: tree.id, goal: tree.goal, title: tree.title, skills: order, next_id: next?.id ?? null, solid: order.filter((v) => v.tier === "solid").length,
    placed: asked(tree) > 0, unknown: asked(tree) < MAX_QUESTIONS ? undecided(tree, have).filter((s) => s.probe).length : 0,
    fading: order.filter((v) => v.fading).length, touched_at: tree.touched,
  };
}

function question(tree: DemoTree, seen: SkillTreeData): Placement["question"] {
  if (asked(tree) >= MAX_QUESTIONS) return null;
  const have = new Set(seen.skills.filter((v) => RANK[v.tier] >= RANK.growing).map((v) => v.id));
  const left = undecided(tree, have), ids = new Set(left.map((s) => s.id)), under = beneath(tree.skills);
  const settles = (s: DemoSkill) => Math.min(1 + [...under.get(s.id)!].filter((i) => ids.has(i)).length, 1 + left.filter((o) => under.get(o.id)!.has(s.id)).length);
  const best = left.filter((s) => s.probe).sort((a, b) => settles(b) - settles(a))[0];
  return best ? { skill_id: best.id, name: best.name, prompt: best.probe!.prompt, options: best.probe!.options, number: asked(tree) + 1, at_most: MAX_QUESTIONS } : null;
}

function asItem(id: string, q: Choice, concept: string): PublicAssignment["items"][number] {
  return {
    id, kind: "mcq", prompt: q.prompt, difficulty: 1, template: "", code: false, hide_slide: false, blank_ids: [], concept,
    options: q.options, correct: q.correct, explanations: q.options.map((_, k) => (k === q.correct ? q.why : "")),
  };
}
function blank(kind: "skill_test" | "practice", title: string, items: PublicAssignment["items"]): PublicAssignment {
  return { assignment_id: `${kind === "practice" ? "prc" : "skl"}_${uid()}`, kind, chapter_id: null, title, status: "open", answers: {}, grades: [], score: null, created_at: now(), graded_at: null, items };
}
/** `questions`: other ones than those that came with the skill. */
function testOf(s: DemoSkill, questions?: Choice[]): PublicAssignment {
  const from = questions ?? (s.probed === undefined && s.probe ? [...s.questions, s.probe] : s.questions);
  return blank("skill_test", s.name, from.slice(0, 3).map((q, i) => asItem(`q${i + 1}`, q, s.concepts[0] ?? s.name)));
}
function marked(test: PublicAssignment, pick: (item: PublicAssignment["items"][number]) => number | null | undefined, at = now()): PublicAssignment {
  const grades = test.items.map((item) => ({ item_id: item.id, score: Number(pick(item) === item.correct), verdict: pick(item) === item.correct ? "correct" as const : "incorrect" as const, feedback: "", misconception_id: null }));
  return {
    ...test, status: "graded", graded_at: at, grades, score: grades.reduce((n, g) => n + g.score, 0) / grades.length,
    answers: Object.fromEntries(test.items.map((item) => [item.id, { text: "", blanks: {}, transcript: "", choice: pick(item) ?? null }])),
  };
}
/** What the browser may see before it is marked. */
const hidden = (test: PublicAssignment): PublicAssignment => ({ ...test, items: test.items.map(({ correct: _c, explanations: _e, ...item }) => item) });

/** The skills in an order where each comes after what it needs, the goal last. */
function inOrder(skills: DemoSkill[], goal: DemoSkill): DemoSkill[] {
  const level = levelsOf(skills);
  return [...skills].sort((a, b) => Number(a === goal) - Number(b === goal) || level.get(a.id)! - level.get(b.id)!);
}
/** Direct needs only: what another need already rests on is left out. */
function tidy(skills: DemoSkill[]) {
  const under = beneath(skills);
  for (const s of skills) s.needs = [...new Set(s.needs)].filter((n) => !s.needs.some((o) => o !== n && under.get(o)?.has(n)));
}
const skillOf = (tree: DemoTree, id: string) => {
  const s = tree.skills.find((x) => x.id === id);
  if (!s) throw missing;
  return s;
};
const touch = (tree: DemoTree) => void (tree.touched = now());
const PROMPT_CHARS = 90;

/** What to ask about first: what is fading, then what is shaky, then what was never really shown. */
const worth = (v: TreeSkill) => [Number(!v.fading), Number(v.tier !== "shaky"), Number(!["placement", "said", "above"].includes(v.because ?? "")), Number(v.tier === "solid")];

export const treeApi = {
  list: (projects: ProjectDetail[]) => {
    const map = mapOf(projects);
    return [...trees].sort((a, b) => b.touched.localeCompare(a.touched)).map((t) => view(t, projects, map));
  },
  get: (id: string, projects: ProjectDetail[]) => view(find(id), projects),
  remove: (id: string) => {
    const gone = find(id);
    trees = trees.filter((t) => t !== gone);
  },
  async plant(goal: string, sampler: Sample | null, projects: ProjectDetail[]) {
    const id = `tree_${uid()}`;
    const planned = sampler ? await planTree(sampler, goal).catch(() => null) : null;
    if (!planned && !isGpt(goal)) throw new Error(PLANT_OFFLINE);
    const tree: DemoTree = planned ? { id, goal, title: planned.title, skills: planned.skills, touched: now() } : writtenTree(id);
    trees = [tree, ...trees];
    return view(tree, projects);
  },
  async adjust(id: string, change: string, sampler: Sample | null, projects: ProjectDetail[]) {
    if (!sampler) throw new Error(NEEDS_CLAUDE);
    const tree = find(id), planned = await planTree(sampler, tree.goal, tree.skills, change);
    tree.skills = planned.skills.map((s) => {
      const was = tree.skills.find((o) => o.id === s.id || same(o.name, s.name));
      return was ? { ...was, id: s.id, name: s.name, gist: s.gist, concepts: s.concepts, needs: s.needs } : s;
    });
    tree.title = planned.title;
    touch(tree);
    return view(tree, projects);
  },
  rename(id: string, title: string, projects: ProjectDetail[]) {
    const tree = find(id);
    tree.title = title;
    return view(tree, projects);
  },
  async add(id: string, wanted: string, sampler: Sample | null, projects: ProjectDetail[]) {
    const tree = find(id), twin = tree.skills.find((s) => same(s.name, wanted));
    if (twin) throw new Error(`${twin.name} is in the tree already.`);
    if (tree.skills.length >= MAX_SKILLS) throw new Error("This tree is full. Start a new one for this.");
    if (!sampler) throw new Error(NEEDS_CLAUDE);
    const { skill, before } = await placeSkill(sampler, tree.goal, tree.skills, wanted);
    const goal = tree.skills.at(-1)!;
    const above = tree.skills.filter((s) => before.includes(s.id) || before.some((b) => same(b, s.name)));
    const under = beneath(tree.skills);
    // Nothing it is said to rest on may itself rest on it.
    skill.needs = skill.needs.filter((n) => !above.some((a) => a.id === n || under.get(n)?.has(a.id)));
    for (const s of above.length ? above : [goal]) s.needs = [...s.needs, skill.id];
    tree.skills = inOrder([...tree.skills, skill], goal);
    tidy(tree.skills);
    touch(tree);
    return { skill_id: skill.id, tree: view(tree, projects) };
  },
  edit(id: string, skillId: string, change: { name?: string; gist?: string; waived?: boolean; project_id?: string }, projects: ProjectDetail[]) {
    const tree = find(id), s = skillOf(tree, skillId);
    if (change.name !== undefined) s.name = change.name;
    if (change.gist !== undefined) s.gist = change.gist;
    if (change.waived !== undefined) s.waived = change.waived;
    if (change.project_id !== undefined) s.projectId = change.project_id || undefined;
    touch(tree);
    return view(tree, projects);
  },
  drop(id: string, skillId: string, projects: ProjectDetail[]) {
    const tree = find(id), gone = skillOf(tree, skillId);
    if (gone === tree.skills.at(-1)) throw new Error("That is the goal itself.");
    if (tree.skills.length <= MIN_SKILLS) throw new Error("A tree needs at least that many skills.");
    tree.skills = tree.skills.filter((s) => s !== gone);
    for (const s of tree.skills) if (s.needs.includes(gone.id)) s.needs = [...s.needs.filter((n) => n !== gone.id), ...gone.needs];
    tidy(tree.skills);
    touch(tree);
    return view(tree, projects);
  },
  async ahead(id: string, sampler: Sample | null): Promise<GoalAhead[]> {
    const tree = find(id);
    if (sampler) return lookAhead(sampler, tree.goal, tree.skills);
    if (tree.skills.length === gpt.skills.length && isGpt(tree.goal)) return gpt.ahead;
    throw new Error(NEEDS_CLAUDE);
  },
  async extend(id: string, goal: string, sampler: Sample | null, projects: ProjectDetail[]) {
    if (!sampler) throw new Error(NEEDS_CLAUDE);
    const tree = find(id), planned = await growOn(sampler, tree.goal, tree.skills, goal);
    Object.assign(tree, { skills: [...tree.skills, ...planned.skills], title: planned.title, goal });
    tidy(tree.skills);
    touch(tree);
    return view(tree, projects);
  },
  place(id: string, projects: ProjectDetail[]): Placement {
    const tree = find(id), seen = view(tree, projects);
    return { question: question(tree, seen), answer: null, tree: seen };
  },
  answer(id: string, skillId: string, choice: number | null, projects: ProjectDetail[]): Placement {
    const tree = find(id), s = skillOf(tree, skillId);
    s.probed ??= choice === s.probe!.correct;
    touch(tree);
    const seen = view(tree, projects);
    return { question: question(tree, seen), answer: { right: s.probed, correct: s.probe!.correct, why: s.probe!.why }, tree: seen };
  },
  async test(id: string, skillId: string, sampler: Sample | null): Promise<PublicAssignment> {
    const tree = find(id), s = skillOf(tree, skillId);
    if (s.tests.at(-1)?.status !== "open") {
      // The second time round they know the first questions, and a skill added by name has none.
      const more = sampler && (s.tests.length || s.questions.length < 2)
        ? await writeQuestions(sampler, tree.goal, [s], 3, s.tests.flatMap((t) => t.items.map((i) => i.prompt.slice(0, PROMPT_CHARS)))).then((all) => all[s.id]).catch(() => null) : null;
      if (!more?.length && !s.questions.length) throw new Error(NEEDS_CLAUDE);
      s.tests.push(testOf(s, more?.length ? more : undefined));
    }
    return hidden(s.tests.at(-1)!);
  },
  submit(id: string, skillId: string, answers: Record<string, { choice?: number }>, projects: ProjectDetail[]) {
    const tree = find(id), s = skillOf(tree, skillId);
    s.tests[s.tests.length - 1] = marked(s.tests.at(-1)!, (item) => answers[item.id]?.choice);
    touch(tree);
    return { test: s.tests.at(-1)!, tree: view(tree, projects), about: s };
  },
  async practise(id: string, sampler: Sample | null, projects: ProjectDetail[]): Promise<PublicAssignment> {
    const tree = find(id);
    if (tree.practice?.round.status === "open") return hidden(tree.practice.round);
    const met = view(tree, projects).skills.filter((v) => v.tier !== "new")
      .sort((a, b) => worth(a).map((x, i) => x - worth(b)[i]).find((d) => d) || (a.seen_at ?? "").localeCompare(b.seen_at ?? "")).slice(0, PRACTICE_ITEMS);
    if (!met.length) throw new Error("Learn a skill first: there is nothing to practise yet.");
    const picks = Array.from({ length: Math.max(met.length, 3) }, (_, n) => skillOf(tree, met[n % met.length].id));
    const pool = (s: DemoSkill) => [...s.questions, ...(s.probe ? [s.probe] : [])];
    const dry = [...new Set(picks)].filter((s) => pool(s).length <= (s.used?.length ?? 0));
    if (dry.length && sampler) {
      const more = await writeQuestions(sampler, tree.goal, dry, 2, dry.flatMap((s) => pool(s).map((q) => q.prompt.slice(0, PROMPT_CHARS)))).catch(() => ({}) as Record<string, Choice[]>);
      for (const s of dry) {
        if (more[s.id]?.length) Object.assign(s, { questions: more[s.id], probe: null, used: [] });
      }
    }
    const items: PublicAssignment["items"] = [], about: Record<string, string> = {};
    for (const s of picks) {
      const all = pool(s);
      if (!all.length) continue;
      if ((s.used?.length ?? 0) >= all.length) s.used = [];
      const at = all.findIndex((_, i) => !s.used?.includes(i)), item = asItem(`q${items.length + 1}`, all[at], s.name);
      s.used = [...(s.used ?? []), at];
      about[item.id] = s.id;
      items.push(item);
    }
    if (!items.length) throw new Error(NEEDS_CLAUDE);
    tree.practice = { round: blank("practice", "Practice", items), about };
    return hidden(tree.practice.round);
  },
  submitPractice(id: string, answers: Record<string, { choice?: number }>, projects: ProjectDetail[]) {
    const tree = find(id), { round, about } = tree.practice ?? {};
    if (!round || !about || round.status !== "open") throw new Error("That practice was already marked. Start a new one.");
    const test = marked(round, (item) => answers[item.id]?.choice);
    for (const s of tree.skills) {
      const scores = test.grades.filter((g) => about[g.item_id] === s.id).map((g) => g.score);
      if (scores.length) s.checks = [...(s.checks ?? []), { at: test.graded_at!, right: scores.reduce((a, b) => a + b, 0) / scores.length >= 0.8 }];
    }
    tree.practice = { round: test, about };
    touch(tree);
    return { test, skills: about, tree: view(tree, projects) };
  },
  /** What a lecture for this skill is about: the topic, what comes later, and what they have (planner.py, lecture_request). */
  brief(id: string, skillId: string) {
    const tree = find(id), s = skillOf(tree, skillId), test = [...s.tests].reverse().find((t) => t.status === "graded");
    const names = (skills: DemoSkill[]) => skills.map((x) => x.name).join(", ");
    const have = tree.skills.filter((x) => s.needs.includes(x.id)), later = tree.skills.filter((x) => x.needs.includes(s.id));
    const missed = test?.items.filter((i) => test.grades.find((g) => g.item_id === i.id)?.score === 0).map((i) => i.prompt) ?? (s.probed === false && s.probe ? [s.probe.prompt] : []);
    return {
      title: s.name,
      prompt: [`${s.name}: ${s.gist}.`, s.concepts.length ? `Cover ${s.concepts.join(", ")}.` : "", `It is one step on the way to "${tree.goal}", so take examples from there.`,
        later.length ? `These come later and have lectures of their own, so don't teach them: ${names(later)}.` : ""].filter(Boolean).join(" "),
      student: [have.length ? `They have already covered ${names(have)}.` : "", missed.length ? `They got these wrong: "${missed.join('" "')}"` : ""].filter(Boolean).join(" "),
    };
  },
  /** Still the skill as it was written, so what was recorded for it fits. */
  isWritten: (id: string, skillId: string) => gpt.skills.some((w) => w.id === skillId && w.name === skillOf(find(id), skillId).name),
  attach(id: string, skillId: string, projectId: string) {
    const tree = find(id);
    skillOf(tree, skillId).projectId = projectId;
    touch(tree);
  },
  /** The skill a lecture belongs to. */
  homeOf(projectId: string) {
    for (const t of trees) for (const s of t.skills) if (s.projectId === projectId) return { tree_id: t.id, skill_id: s.id, name: s.name, goal: t.title };
    return null;
  },
};
