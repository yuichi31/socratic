// One skill, wherever it is met: beside its tree or on the map. What it is, how well it is known and why, the way to it,
// and what can be done about it.

import { useEffect, useState, type ReactNode } from "react";
import { api, type ProjectSummary, type SkillTreeData, type TreeSkill } from "../api";
import { IconCheck, IconFileText, IconMore, IconPencil, IconTrash, IconX } from "../components/Icons";
import { Dot, TIER } from "../map/Dot";
import { ago, plural, topicTitle } from "../study/text";
import { Dialog, Menu } from "../ui/controls";

const LESSON_MIN = 15; // a short lecture, with its questions

export interface Arrival { slide: number; ask?: string }
export interface SkillAct {
  learn: (skill: TreeSkill) => void;
  test: (skill: TreeSkill) => void;
  open: (projectId: string, at?: Arrival) => void;
  /** Another skill of the same tree. */
  pick: (skillId: string) => void;
  /** An idea on the knowledge map. */
  idea: (conceptId: string) => void;
  practise: () => void;
  changed: (tree: SkillTreeData) => void;
  canAsk: boolean;
}

export const has = (s: TreeSkill | undefined) => s?.tier === "growing" || s?.tier === "solid";

/** Everything still to be learned for a skill, first things first, the skill itself last. */
export function wayTo(tree: SkillTreeData, id: string): TreeSkill[] {
  const by = new Map(tree.skills.map((s) => [s.id, s])), out = new Set<TreeSkill>();
  const visit = (i: string) => {
    const s = by.get(i);
    if (!s || out.has(s) || (i !== id && has(s))) return;
    s.needs.forEach(visit);
    out.add(s);
  };
  visit(id);
  return [...out].sort((a, b) => a.level - b.level);
}

export function lessons(n: number): string {
  const minutes = n * LESSON_MIN;
  return minutes < 60 ? `about ${minutes} minutes` : `about ${plural(Math.round(minutes / 60), "hour")}`;
}

/** What can be done about a skill: at most two things, the likelier one first. */
export function SkillActions({ skill: s, act, quiet = false }: { skill: TreeSkill; act: SkillAct; quiet?: boolean }) {
  const main = quiet ? "btn" : "btn primary";
  return (
    <div className="row-actions">
      {s.project_id
        ? <button type="button" className={s.tier === "solid" ? "btn" : main} onClick={() => act.open(s.project_id!)}>{s.tier === "solid" ? "Open the lecture" : "Carry on"}</button>
        : act.canAsk && <button type="button" className={s.missing.length || s.tier === "solid" ? "btn" : main} onClick={() => act.learn(s)}>{s.tier === "solid" ? "Go over it" : s.missing.length ? "Learn it anyway" : "Learn it"}</button>}
      {act.canAsk && <button type="button" className="btn" onClick={() => act.test(s)}>{s.tier === "solid" ? "Test me again" : s.project_id || s.tier !== "new" ? "Test me" : "I know this"}</button>}
    </div>
  );
}

function why(s: TreeSkill): string {
  const right = s.test?.grades.filter((g) => g.verdict === "correct").length ?? 0;
  switch (s.because) {
    case "test": return `${right} of ${s.test?.items.length} right in your last test.`;
    case "practice": return s.tier === "shaky" || s.score < 60 || s.score === 79 ? "It went wrong in your last practice." : "Right in practice.";
    case "lessons": return "From your answers in lessons.";
    case "placement": return "You got its question right.";
    case "said": return "You said you know it.";
    case "above": return `You have ${s.via}, which rests on it.`;
    default: return "";
  }
}

export function SkillPanel({ skill: s, tree, act, onClose }: { skill: TreeSkill; tree: SkillTreeData; act: SkillAct; onClose: () => void }) {
  const [asking, setAsking] = useState<"name" | "topic" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const goal = s === tree.skills[tree.skills.length - 1], way = has(s) ? [] : wayTo(tree, s.id), needs = s.needs.map((id) => tree.skills.find((x) => x.id === id)!).filter(Boolean);
  const change = (what: Promise<SkillTreeData>) => { setError(null); void what.then(act.changed).catch((e) => setError(e instanceof Error ? e.message : String(e))); };
  const ideas = s.ideas ?? s.concepts.map((name) => ({ name, on_map: null, score: 0, tier: "new" as const }));
  return (
    <>
      <div className="map-about">
        <h2>{s.name}</h2>
        <Menu label={`More for ${s.name}`} icon={<IconMore size={18} />}>
          {(close) => {
            const item = (icon: ReactNode, label: string, run: () => void, danger = false) => <button type="button" role="menuitem" className={danger ? "menu-item danger" : "menu-item"} onClick={() => { close(); run(); }}>{icon} {label}</button>;
            return (
              <>
                {item(<IconPencil size={16} />, "Rename", () => setAsking("name"))}
                {(s.waived || !has(s)) && item(<IconCheck size={16} />, s.waived ? "I don't know it after all" : "I know it, skip it", () => change(api.editSkill(tree.tree_id, s.id, { waived: !s.waived })))}
                {s.project_id ? item(<IconFileText size={16} />, "Take its lecture off", () => change(api.editSkill(tree.tree_id, s.id, { project_id: "" }))) : item(<IconFileText size={16} />, "Use a topic I have", () => setAsking("topic"))}
                {!goal && item(<IconTrash size={16} />, "Take it out of the tree", () => setAsking("remove"), true)}
              </>
            );
          }}
        </Menu>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><IconX size={16} /></button>
      </div>
      {s.gist && <p className="tree-gist">{s.gist}</p>}
      {s.tier !== "new" && <p className="map-state"><Dot tier={s.tier} score={s.score} /> <span>{TIER[s.tier]}. {why(s)}</span></p>}
      {s.fading && <p className="tree-fading">Fading: you last used it {ago(s.seen_at)}. <button type="button" className="link" onClick={act.practise}>Practise</button></p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      {way.length > 1 ? (
        <section className="tree-way">
          <h3>The way there</h3>
          <p className="muted">{plural(way.length, "step")}, {lessons(way.length)}.</p>
          <ol>{way.map((x) => <li key={x.id}>{x === s ? <strong>{x.name}</strong> : <button type="button" className="link" onClick={() => act.pick(x.id)}>{x.name}</button>}</li>)}</ol>
          <div className="row-actions">
            {(way[0].project_id || act.canAsk) && <button type="button" className="btn primary" onClick={() => (way[0].project_id ? act.open(way[0].project_id) : act.learn(way[0]))}>Start with {way[0].name}</button>}
          </div>
          <SkillActions skill={s} act={act} quiet />
        </section>
      ) : <SkillActions skill={s} act={act} />}
      {ideas.length > 0 && (
        <section>
          <h3>Covers</h3>
          <ul className="tree-ideas">
            {ideas.map((i) => (
              <li key={i.name}>{i.on_map ? <button type="button" title="Show it on the map" onClick={() => act.idea(i.on_map!)}><Dot tier={i.tier} score={i.tier === "new" ? 0 : i.score} /> <span>{i.name}</span></button> : <span><Dot tier="new" /> {i.name}</span>}</li>
            ))}
          </ul>
        </section>
      )}
      {needs.length > 0 && way.length < 2 && <section><h3>Rests on</h3><p>{needs.map((x, i) => <span key={x.id}>{i > 0 && (i === needs.length - 1 ? " and " : ", ")}<button type="button" className="link" onClick={() => act.pick(x.id)}>{x.name}</button></span>)}</p></section>}
      {s.met.length > 0 && (
        <section>
          <h3>You've met it in</h3>
          <ul className="map-list">
            {s.met.map((m) => <li key={m.project_id + m.chapter}><button type="button" onClick={() => act.open(m.project_id, { slide: m.slide })}><strong>{topicTitle(m.topic)}</strong><span>{m.chapter}</span></button></li>)}
          </ul>
        </section>
      )}
      {asking === "name" && <NameIt title="Rename this skill" name={s.name} onClose={() => setAsking(null)} onSave={(name) => change(api.editSkill(tree.tree_id, s.id, { name }))} />}
      {asking === "topic" && <PickTopic onClose={() => setAsking(null)} onPick={(id) => { setAsking(null); change(api.editSkill(tree.tree_id, s.id, { project_id: id })); }} />}
      {asking === "remove" && (
        <Dialog title={`Take ${s.name} out?`} onClose={() => setAsking(null)}>
          <p>What rests on it stays, and rests on what it rested on. Its tests go; its lecture stays in your topics.</p>
          <div className="dialog-actions">
            <button type="button" className="btn quiet" data-autofocus onClick={() => setAsking(null)}>Keep it</button>
            <button type="button" className="btn danger" onClick={() => { setAsking(null); change(api.removeSkill(tree.tree_id, s.id).then((t) => { onClose(); return t; })); }}>Take it out</button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function NameIt({ title, name, label = "Name", save = "Rename", onSave, onClose }: { title: string; name: string; label?: string; save?: string; onSave: (name: string) => void; onClose: () => void }) {
  const [text, setText] = useState(name);
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) onSave(text.trim()); onClose(); }}>
        <input data-autofocus className="field" value={text} maxLength={48} aria-label={label} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} />
        <div className="dialog-actions">
          <button type="button" className="btn quiet" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!text.trim()}>{save}</button>
        </div>
      </form>
    </Dialog>
  );
}

function PickTopic({ onPick, onClose }: { onPick: (projectId: string) => void; onClose: () => void }) {
  const [topics, setTopics] = useState<ProjectSummary[] | null>(null);
  useEffect(() => void api.listProjects().then(setTopics).catch(() => setTopics([])), []);
  return (
    <Dialog title="Which topic teaches it?" onClose={onClose}>
      {topics === null ? <p><span className="spinner" /></p> : topics.length === 0 ? <p>You have no topics yet.</p> : (
        <ul className="map-list pick-topic">{topics.map((t) => <li key={t.project_id}><button type="button" onClick={() => onPick(t.project_id)}><strong>{topicTitle(t.title)}</strong></button></li>)}</ul>
      )}
    </Dialog>
  );
}
