// Skill trees for the demo: the same rules as backend/skills, on one written tree and on trees Claude plans live.

import type { MapConcept, Placement, ProjectDetail, PublicAssignment, SkillTreeData, Tier, TreeSkill } from "../src/api";
import { planTree, type Sample } from "./brain";
import gpt from "./data/trees.json";
import { mapOf } from "./data";

export interface Choice { prompt: string; options: string[]; correct: number; why: string }
export interface DemoSkill {
  id: string; name: string; gist: string; concepts: string[]; needs: string[];
  probe: Choice | null; questions: Choice[];
  probed?: boolean; tests: PublicAssignment[]; projectId?: string;
}
interface DemoTree { id: string; goal: string; title: string; skills: DemoSkill[] }

const MAX_QUESTIONS = 6;
const RANK: Record<Tier, number> = { new: 0, shaky: 1, growing: 2, solid: 3 };
const uid = () => Math.random().toString(36).slice(2, 10);
const same = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]/g, "") === b.toLowerCase().replace(/[^a-z0-9]/g, "");

export const PLANT_OFFLINE = "Without Claude, the demo only has one tree: training a small GPT.";
export const isGpt = (goal: string) => /\bgpt|language model|\bllm|transformer/i.test(goal);

function writtenTree(id: string): DemoTree {
  return { id, goal: gpt.goal, title: gpt.title, skills: (JSON.parse(JSON.stringify(gpt.skills)) as Omit<DemoSkill, "tests">[]).map((s) => ({ ...s, tests: [] })) };
}

/** Half-grown, so there is something to look at: this progress is made up. */
function started(): DemoTree {
  const tree = writtenTree("train-a-small-gpt");
  for (const s of tree.skills) {
    if (["embeddings", "softmax", "chain-rule"].includes(s.id)) s.tests.push(marked(testOf(s), (item) => item.correct!));
    if (s.id === "attention") Object.assign(s, { probed: true, projectId: "self-attention" });
    if (s.id === "cross-entropy") s.probed = true;
    if (s.id === "gradient-descent") s.probed = false;
  }
  return tree;
}

let trees: DemoTree[] = [started()];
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

function view(tree: DemoTree, projects: ProjectDetail[]): SkillTreeData {
  const concepts = mapOf(projects).concepts, under = beneath(tree.skills), level = levelsOf(tree.skills);
  const views = new Map<string, TreeSkill>();
  for (const s of tree.skills) {
    const known = s.concepts.map((c) => concepts.find((k: MapConcept) => same(k.name, c)));
    const tried = known.filter((k) => k?.attempts), mean = tried.length ? tried.reduce((n, k) => n + k!.score, 0) / tried.length : 0;
    let tier: Tier = !tried.length ? "new" : mean >= 80 ? (tried.length / known.length >= 0.6 ? "solid" : "growing") : mean >= 45 ? "growing" : "shaky";
    let score = Math.round(mean), because: TreeSkill["because"] = tried.length ? "lessons" : null;
    const test = s.tests.at(-1);
    if (test?.status === "graded") {
      score = Math.round((test.score ?? 0) * 100);
      [tier, because] = [score >= 80 ? "solid" : score >= 45 ? "growing" : "shaky", "test"];
    } else if (s.probed && RANK[tier] < RANK.growing) [score, tier, because] = [60, "growing", "placement"];
    views.set(s.id, {
      id: s.id, name: s.name, gist: s.gist, concepts: s.concepts, needs: s.needs, missing: [], level: level.get(s.id)!, score, tier, because, via: null, ready: false,
      project_id: projects.some((p) => p.project_id === s.projectId) ? s.projectId! : null, test: test ?? null,
      met: known.flatMap((k) => k?.places ?? []).filter((p, i, all) => p.project_id !== s.projectId && all.findIndex((q) => q.project_id === p.project_id && q.chapter_id === p.chapter_id) === i).slice(0, 3),
    });
  }
  for (const s of tree.skills) {
    const top = views.get(s.id)!;
    if ((top.because !== "test" && top.because !== "placement") || RANK[top.tier] < RANK.growing) continue;
    for (const id of under.get(s.id)!) {
      const v = views.get(id)!, own = tree.skills.find((x) => x.id === id)!;
      if (RANK[v.tier] < RANK[top.tier] && !own.tests.some((t) => t.status === "graded") && (top.because === "test" || own.probed !== false)) {
        Object.assign(v, { tier: top.tier, score: Math.max(v.score, top.score), because: "above", via: s.name });
      }
    }
  }
  const order = [...tree.skills].sort((a, b) => level.get(a.id)! - level.get(b.id)!).map((s) => views.get(s.id)!);
  for (const v of order) {
    v.missing = v.needs.filter((n) => RANK[views.get(n)!.tier] < RANK.growing);
    v.ready = !v.missing.length;
  }
  const waiting = (v: TreeSkill) => order.filter((o) => under.get(o.id)!.has(v.id) && RANK[o.tier] < RANK.growing).length;
  const rank = (v: TreeSkill) => [Number(!(v.project_id && v.tier !== "growing")), Number(v.tier === "growing"), v.level, -waiting(v)];
  const next = order.filter((v) => v.ready && v.tier !== "solid").sort((a, b) => rank(a).map((x, i) => x - rank(b)[i]).find((d) => d) ?? 0)[0];
  const have = new Set(order.filter((v) => RANK[v.tier] >= RANK.growing).map((v) => v.id));
  return {
    tree_id: tree.id, goal: tree.goal, title: tree.title, skills: order, next_id: next?.id ?? null, solid: order.filter((v) => v.tier === "solid").length,
    placed: asked(tree) > 0, unknown: asked(tree) < MAX_QUESTIONS ? undecided(tree, have).length : 0,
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

function testOf(s: DemoSkill): PublicAssignment {
  const from = s.probed === undefined && s.probe ? [...s.questions, s.probe] : s.questions;
  return {
    assignment_id: `skl_${uid()}`, kind: "skill_test", chapter_id: null, title: s.name, status: "open", answers: {}, grades: [], score: null, created_at: new Date().toISOString(), graded_at: null,
    items: from.map((q, i) => ({ id: `q${i + 1}`, kind: "mcq", prompt: q.prompt, difficulty: 1, template: "", code: false, hide_slide: false, blank_ids: [], concept: s.concepts[0], options: q.options, correct: q.correct, explanations: q.options.map((_, k) => (k === q.correct ? q.why : "")) })),
  };
}
function marked(test: PublicAssignment, pick: (item: PublicAssignment["items"][number]) => number | null | undefined): PublicAssignment {
  const grades = test.items.map((item) => ({ item_id: item.id, score: Number(pick(item) === item.correct), verdict: pick(item) === item.correct ? "correct" as const : "incorrect" as const, feedback: "", misconception_id: null }));
  return {
    ...test, status: "graded", graded_at: new Date().toISOString(), grades, score: grades.reduce((n, g) => n + g.score, 0) / grades.length,
    answers: Object.fromEntries(test.items.map((item) => [item.id, { text: "", blanks: {}, transcript: "", choice: pick(item) ?? null }])),
  };
}
/** What the browser may see before it is marked. */
const hidden = (test: PublicAssignment): PublicAssignment => ({ ...test, items: test.items.map(({ correct: _c, explanations: _e, ...item }) => item) });

export const treeApi = {
  list: (projects: ProjectDetail[]) => trees.map((t) => view(t, projects)),
  get: (id: string, projects: ProjectDetail[]) => view(find(id), projects),
  remove: (id: string) => void (trees = trees.filter((t) => t !== find(id))),
  async plant(goal: string, sampler: Sample | null, projects: ProjectDetail[]) {
    const id = `tree_${uid()}`;
    const planned = sampler ? await planTree(sampler, goal).catch(() => null) : null;
    if (!planned && !isGpt(goal)) throw new Error(PLANT_OFFLINE);
    const tree: DemoTree = planned ? { id, goal, title: planned.title, skills: planned.skills } : writtenTree(id);
    trees = [tree, ...trees];
    return view(tree, projects);
  },
  async adjust(id: string, change: string, sampler: Sample | null, projects: ProjectDetail[]) {
    if (!sampler) throw new Error("Changing a tree takes Claude, which this page can't ask here.");
    const tree = find(id), planned = await planTree(sampler, tree.goal, tree.skills, change);
    tree.skills = planned.skills.map((s) => {
      const was = tree.skills.find((o) => o.id === s.id || same(o.name, s.name));
      return was ? { ...s, probe: was.probe, questions: was.questions, probed: was.probed, tests: was.tests, projectId: was.projectId } : s;
    });
    tree.title = planned.title;
    return view(tree, projects);
  },
  place(id: string, projects: ProjectDetail[]): Placement {
    const tree = find(id), seen = view(tree, projects);
    return { question: question(tree, seen), answer: null, tree: seen };
  },
  answer(id: string, skillId: string, choice: number | null, projects: ProjectDetail[]): Placement {
    const tree = find(id), s = tree.skills.find((x) => x.id === skillId)!;
    s.probed ??= choice === s.probe!.correct;
    const seen = view(tree, projects);
    return { question: question(tree, seen), answer: { right: s.probed, correct: s.probe!.correct, why: s.probe!.why }, tree: seen };
  },
  test(id: string, skillId: string): PublicAssignment {
    const s = find(id).skills.find((x) => x.id === skillId)!;
    if (s.tests.at(-1)?.status !== "open") s.tests.push(testOf(s));
    return hidden(s.tests.at(-1)!);
  },
  submit(id: string, skillId: string, answers: Record<string, { choice?: number }>, projects: ProjectDetail[]) {
    const tree = find(id), s = tree.skills.find((x) => x.id === skillId)!;
    s.tests[s.tests.length - 1] = marked(s.tests.at(-1)!, (item) => answers[item.id]?.choice);
    return { test: s.tests.at(-1)!, tree: view(tree, projects) };
  },
  /** The skill a lecture belongs to. */
  homeOf(projectId: string) {
    for (const t of trees) for (const s of t.skills) if (s.projectId === projectId) return { tree_id: t.id, skill_id: s.id, name: s.name, goal: t.title };
    return null;
  },
};
