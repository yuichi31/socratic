// Everything the student has met, on one map: topics as plots of a sculpture garden, their ideas as cells that fill up as they are mastered,
// and the skill trees that grow out of them. Beside it one panel at a time, for whatever was touched.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type Folder, type Health, type Knowledge, type KnowledgeMapData, type MapConcept, type MapLink, type SkillTreeData } from "../api";
import { IconArrowUpRight, IconPlus, IconSearch, IconX } from "../components/Icons";
import { NewTopic, type Start } from "../home/Begin";
import { ReviewSession } from "../components/ReviewSession";
import { useSettings } from "../settings/SettingsContext";
import { useWorld } from "../world/World";
import { ago, plural, topicTitle } from "../study/text";
import { skillsHad } from "../tree/Drawing";
import { SkillActions, SkillPanel, type Arrival, type SkillAct } from "../tree/SkillPanel";
import { Crumbs } from "../ui/Crumbs";
import { StatusBar, useKeys } from "../ui/StatusBar";
import { Dot, TIER } from "../ui/Dot";
import { Landscape } from "./Landscape";

const MEETINGS = 4; // connections listed before "all of them"
const NONE: never[] = [];

export interface MapPlace { kind: "idea" | "tree" | "topic" | "folder"; id: string }

export function KnowledgeMap({ at, health, onLeave, onLook, onOpen, onTree, onStart }: {
  /** Arriving to see something in particular. */
  at: MapPlace | null;
  health: Health | null;
  onLeave: () => void;
  /** What is picked now, for the address. */
  onLook: (place: MapPlace | null) => void;
  onOpen: (projectId: string, at?: Arrival) => void;
  /** Open a tree, on one of its skills, or on a test of it. */
  onTree: (treeId: string, skillId?: string, what?: "test" | "practise") => void;
  onStart: (what: Start) => void;
}) {
  const { settings, update } = useSettings(), tilted = useWorld() !== null && settings.map.view === "3d";
  const [knowledge, setKnowledge] = useState<Knowledge | null>(null);
  const [trees, setTrees] = useState<SkillTreeData[] | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [go, setGo] = useState<{ key: string; n: number } | null>(null);
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<string | null>(null); // a folder
  const [due, setDue] = useState(0), [reviewing, setReviewing] = useState(false);
  const loadDue = useCallback(() => { api.reviewSummary().then((s) => setDue(s.due_total)).catch(() => setDue(0)); }, []);
  useEffect(loadDue, [loadDue]);
  const [asking, setAsking] = useState<{ about: string } | null>(null); // for something new to learn
  const onNew = useCallback((about = "") => setAsking({ about }), []);
  const canAsk = health === null || health.llm_configured;

  useEffect(() => {
    let current = true;
    // A few topics at a time, for as long as that gets anywhere.
    const lookFurther = async (waiting: number) => {
      setLooking(true);
      try {
        for (;;) {
          const found = await api.findConnections();
          if (!current) return;
          setKnowledge(found);
          if (!found.pending || found.pending >= waiting) return;
          waiting = found.pending;
        }
      } catch {
        // The map is worth showing without them; the next visit tries again.
      } finally {
        if (current) setLooking(false);
      }
    };
    void api.trees().then((t) => current && setTrees(t)).catch(() => current && setTrees([]));
    void api.folders().then((f) => current && setFolders(f)).catch(() => undefined);
    api.knowledge().then((k) => {
      if (!current) return;
      setKnowledge(k);
      if (k.pending) void lookFurther(k.pending);
    }).catch((e) => current && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      current = false;
    };
  }, []);

  const map = knowledge?.map ?? null, shown = settings.tools.skillTrees && trees ? trees : NONE;
  const byId = useMemo(() => new Map(map?.concepts.map((c) => [c.id, c])), [map]);
  const pick = useCallback((key: string | null) => {
    setPicked(key);
    if (key) setGo((g) => ({ key, n: (g?.n ?? 0) + 1 }));
  }, []);
  const back = () => (picked ? setPicked(null) : only ? setOnly(null) : onLeave());
  const searchBox = useRef<HTMLInputElement>(null), find = () => searchBox.current?.focus();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !asking && !reviewing && back();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- what `back` depends on
  }, [picked, only, asking, onLeave]);

  // Arriving from a lesson, a tree or a folder: straight to what was asked for, once it is there.
  const [met, setMet] = useState(false);
  useEffect(() => {
    if (met || !map || trees === null) return;
    setMet(true);
    if (!at) return;
    if (at.kind === "folder") return setOnly(at.id);
    const name = at.id.toLowerCase(), key = at.kind === "idea" ? map.concepts.find((c) => c.name.toLowerCase() === name || c.places.some((p) => p.name.toLowerCase() === name))?.id : at.id;
    if (!key) return;
    if (at.kind === "tree") update({ map: { trees: true } });
    pick(key);
  }, [at, map, trees, met, pick, update]);

  const [treeId, skillId] = picked?.includes("/") ? picked.split("/") : [picked, undefined];
  const concept = picked ? byId.get(picked) : undefined, topic = map?.topics.find((t) => t.project_id === picked), tree = shown.find((t) => t.tree_id === treeId), skill = tree?.skills.find((s) => s.id === skillId);
  const kind = concept ? "idea" : topic ? "topic" : tree ? "tree" : only ? "folder" : null, id = concept?.name ?? (picked && kind !== "folder" ? picked : only);
  useEffect(() => {
    if (met) onLook(kind && id ? { kind, id } : null);
  }, [met, kind, id, onLook]);
  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !map) return null;
    return [
      ...map.concepts.filter((c) => c.name.toLowerCase().includes(q) || c.places.some((p) => p.name.toLowerCase().includes(q))).map((c) => ({ key: c.id, name: c.name, where: topicTitle(c.places[0].topic) })),
      ...map.topics.filter((t) => t.title.toLowerCase().includes(q)).map((t) => ({ key: t.project_id, name: topicTitle(t.title), where: "Topic" })),
      ...shown.flatMap((t) => t.skills.filter((s) => s.name.toLowerCase().includes(q)).map((s) => ({ key: `${t.tree_id}/${s.id}`, name: s.name, where: t.title }))),
    ];
  }, [query, map, shown]);
  const lit = useMemo(() => {
    if (!map) return null;
    if (found) return new Set(found.map((f) => f.key));
    if (concept) return new Set([concept.id, ...map.links.flatMap((l) => (l.a === concept.id ? [l.b] : l.b === concept.id ? [l.a] : [])), ...shown.flatMap((t) => t.skills.filter((s) => s.on_map?.includes(concept.id)).map((s) => `${t.tree_id}/${s.id}`))]);
    if (topic) return new Set([topic.project_id, ...topic.concepts]);
    if (tree && skill) {
      const out = new Set<string>(), down = (id: string) => { const s = tree.skills.find((x) => x.id === id); if (!s || out.has(`${tree.tree_id}/${id}`)) return; out.add(`${tree.tree_id}/${id}`); s.needs.forEach(down); };
      down(skill.id);
      skill.on_map?.forEach((c) => out.add(c));
      return out;
    }
    if (tree) return new Set([tree.tree_id, ...tree.skills.flatMap((s) => s.on_map ?? [])]);
    const folder = folders.find((f) => f.folder_id === only);
    return folder ? new Set([...folder.items, ...map.topics.filter((t) => folder.items.includes(t.project_id)).flatMap((t) => t.concepts)]) : null;
  }, [map, found, concept, topic, tree, skill, folders, only, shown]);

  const act = (of: SkillTreeData): SkillAct => ({
    canAsk, open: onOpen, learn: (s) => onStart({ kind: "lecture", topic: { prompt: "", notes: "", title: s.name, skill: { tree_id: of.tree_id, skill_id: s.id } } }), test: (s) => onTree(of.tree_id, s.id, "test"), practise: () => onTree(of.tree_id, undefined, "practise"),
    pick: (id) => pick(`${of.tree_id}/${id}`), idea: pick, changed: (t) => setTrees((all) => all?.map((x) => (x.tree_id === t.tree_id ? t : x)) ?? null),
  });
  useKeys({ "/": find, n: () => canAsk && onNew() });
  const empty = map !== null && map.concepts.length === 0 && shown.length === 0;
  return (
    <div className={tilted ? "map-screen hall" : "map-screen"}>
      <header className="study-head">
        <Crumbs says="your topics" onBack={onLeave}><h1 className="crumb">What you know</h1></Crumbs>
        {looking && <span className="study-status"><span className="spinner" /><span>Looking for connections</span></span>}
        <span className="spacer" />
        {map && !empty && <label className="search"><IconSearch size={16} /><input ref={searchBox} type="search" value={query} placeholder="Find an idea" aria-label="Find an idea" onChange={(e) => setQuery(e.target.value)} /></label>}
        {canAsk && <button type="button" className="btn" aria-label="New" onClick={() => onNew()}><IconPlus size={16} /> <span className="roomy">New</span></button>}
      </header>
      <main>
        {error ? <p className="map-empty error-text">{error}</p>
          : !map || trees === null ? <p className="map-empty"><span className="spinner" /></p>
          : empty ? <p className="map-empty">Your first lecture puts its ideas here. The second one shows what they share.</p>
          : (
            <>
              <Landscape map={map} trees={shown} folders={folders} picked={picked} lit={lit} onPick={pick} go={go} />
              <aside className="map-side" key={found ? "found" : picked ?? "all"}>
                {found ? <Found found={found} onPick={(key) => { setQuery(""); pick(key); }} />
                  : concept ? <Idea concept={concept} map={map} byId={byId} trees={shown} canAsk={canAsk} onPick={pick} onOpen={onOpen} onNew={onNew} />
                  : topic ? <Topic id={topic.project_id} map={map} byId={byId} folder={folders.find((f) => f.items.includes(topic.project_id))} onPick={pick} onOpen={onOpen} />
                  : tree && skill ? <SkillPanel skill={skill} tree={tree} act={act(tree)} onClose={() => setPicked(null)} />
                  : tree ? <Goal tree={tree} act={act(tree)} onOpen={() => onTree(tree.tree_id)} onClose={() => setPicked(null)} />
                  : <Overview map={map} byId={byId} trees={shown} folders={folders} only={only} onOnly={setOnly} looking={looking} onPick={pick} due={settings.tools.reviewCards ? due : 0} onReview={() => setReviewing(true)} />}
              </aside>
            </>
          )}
      </main>
      <StatusBar keys={[map !== null && !empty && { keys: "/", label: "Find", run: find }, canAsk && { keys: "N", label: "New", run: () => onNew() }, { keys: "Esc", label: picked || only ? "Back to all of it" : "Your topics", run: back }]}>
        {map ? `${plural(map.concepts.length, "idea")} in ${plural(map.topics.length, "topic")}` : "Reading your topics"}
      </StatusBar>
      {reviewing && <ReviewSession projectId={null} title="Review" onClose={() => setReviewing(false)} onChanged={loadDue} />}
      {asking && <NewTopic about={asking.about} folders={folders} folderId={only} onStart={onStart} onClose={() => setAsking(null)} />}
    </div>
  );
}

function Overview({ map, byId, trees, folders, only, onOnly, looking, onPick, due, onReview }: {
  map: KnowledgeMapData; byId: Map<string, MapConcept>; trees: readonly SkillTreeData[]; folders: readonly Folder[]; only: string | null; onOnly: (id: string | null) => void;
  looking: boolean; onPick: (key: string) => void;
  /** Cards to go over today. */
  due: number; onReview: () => void;
}) {
  const [all, setAll] = useState(false);
  const shared = map.concepts.filter((c) => new Set(c.places.map((p) => p.project_id)).size > 1);
  const shaky = map.concepts.filter((c) => c.tier === "shaky" || c.mistakes.length > 0).slice(0, 4);
  const solid = map.concepts.filter((c) => c.tier === "solid").length, links = all ? map.links : map.links.slice(0, MEETINGS);
  const kept = folders.filter((f) => f.items.length > 0);
  return (
    <>
      <p className="map-sum">{plural(map.concepts.length, "idea")} in {plural(map.topics.length, "topic")}.{solid > 0 && ` ${solid} solid.`}</p>
      <ul className="map-key" aria-label="Key">
        {(["new", "shaky", "growing", "solid"] as const).map((t) => <li key={t}><Dot tier={t} /> {TIER[t]}</li>)}
      </ul>
      {kept.length > 0 && (
        <div className="folder-chips" role="group" aria-label="Show one folder">
          {kept.map((f) => <button key={f.folder_id} type="button" className={`folder-chip f${f.color}`} aria-pressed={only === f.folder_id} onClick={() => onOnly(only === f.folder_id ? null : f.folder_id)}>{f.name}</button>)}
        </div>
      )}
      {trees.length > 0 && (
        <section>
          <h2>Where you're going</h2>
          <ul className="map-list">
            {trees.map((t) => <li key={t.tree_id}><button type="button" onClick={() => onPick(t.tree_id)}><strong>{t.title}</strong><span>{skillsHad(t)} of {t.skills.length} skills</span></button></li>)}
          </ul>
        </section>
      )}
      {(shaky.length > 0 || due > 0) && (
        <section>
          <h2>Worth another look</h2>
          {due > 0 && <button type="button" className="btn map-review" onClick={onReview}>Go over {plural(due, "card")}</button>}
          <ul className="map-list">
            {shaky.map((c) => <li key={c.id}><button type="button" onClick={() => onPick(c.id)}><strong>{c.name}</strong><span>{c.mistakes[0] ?? topicTitle(c.places[0].topic)}</span></button></li>)}
          </ul>
        </section>
      )}
      {(shared.length > 0 || map.links.length > 0) && (
        <section>
          <h2>Where topics meet</h2>
          {shared.length > 0 && <p className="map-shared">{shared.map((c, i) => <span key={c.id}>{i > 0 && ", "}<button type="button" className="link" onClick={() => onPick(c.id)}>{c.name}</button></span>)}</p>}
          <ul className="map-list">
            {links.map((l) => <li key={`${l.a}${l.b}`}><button type="button" onClick={() => onPick(l.a)}><strong>{sentence(l, byId)}</strong><span>{l.why}</span></button></li>)}
          </ul>
          {!all && map.links.length > MEETINGS && <button type="button" className="link map-more" onClick={() => setAll(true)}>All {map.links.length}</button>}
        </section>
      )}
      {!shared.length && !map.links.length && !looking && <p className="muted">{map.topics.length > 1 ? "Nothing connects these topics yet." : "A second topic shows what they share."}</p>}
    </>
  );
}

const sentence = (l: MapLink, byId: Map<string, MapConcept>) => `${byId.get(l.a)?.name} ${l.kind === "like" ? "is like" : "builds on"} ${byId.get(l.b)?.name}`;

function Found({ found, onPick }: { found: { key: string; name: string; where: string }[]; onPick: (key: string) => void }) {
  return (
    <>
      <p className="map-sum">{found.length ? `${found.length} found.` : "Nothing by that name."}</p>
      <ul className="map-list">{found.slice(0, 20).map((f) => <li key={f.key}><button type="button" onClick={() => onPick(f.key)}><strong>{f.name}</strong><span>{f.where}</span></button></li>)}</ul>
    </>
  );
}

function Head({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div className="map-about">
      <h2>{title}</h2>
      <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><IconX size={16} /></button>
    </div>
  );
}

function Idea({ concept: c, map, byId, trees, canAsk, onPick, onOpen, onNew }: {
  concept: MapConcept; map: KnowledgeMapData; byId: Map<string, MapConcept>; trees: readonly SkillTreeData[]; canAsk: boolean;
  onPick: (key: string | null) => void; onOpen: (projectId: string, at?: Arrival) => void; onNew: (about?: string) => void;
}) {
  const links = map.links.filter((l) => l.a === c.id || l.b === c.id);
  const best = [...c.places].sort((a, b) => b.attempts - a.attempts)[0];
  const skills = trees.flatMap((t) => t.skills.filter((s) => s.on_map?.includes(c.id)).map((s) => ({ t, s })));
  return (
    <>
      <Head title={c.name} onClose={() => onPick(null)} />
      <p className="map-state"><Dot tier={c.tier} score={c.attempts ? c.score : 0} /> <span>{TIER[c.tier]}{c.attempts > 0 && `, ${c.score} out of 100. Last asked ${ago(c.seen_at)}.`}</span></p>
      {c.mistakes.map((m) => <p key={m} className="map-mistake">{m}</p>)}
      <div className="row-actions">
        <button type="button" className="btn primary" onClick={() => onOpen(best.project_id, { slide: best.slide, ask: `Quiz me on ${c.name}: one question that makes me use it.` })}>Quiz me on this</button>
        {canAsk && <button type="button" className="btn" onClick={() => onNew(c.name)}>Go deeper</button>}
      </div>
      {skills.length > 0 && (
        <section>
          <h3>On the way to</h3>
          <ul className="map-list">{skills.map(({ t, s }) => <li key={t.tree_id + s.id}><button type="button" onClick={() => onPick(`${t.tree_id}/${s.id}`)}><strong>{t.title}</strong><span>as part of {s.name}</span></button></li>)}</ul>
        </section>
      )}
      {c.past && c.past.length > 0 && (
        <section>
          <h3>You used to think</h3>
          {c.past.slice(0, 3).map((m) => <p key={m} className="map-past"><s>{m}</s></p>)}
        </section>
      )}
      <section>
        <h3>{c.places.length > 1 ? "Taught in" : "From"}</h3>
        <ul className="map-list">
          {c.places.map((p) => <li key={p.project_id + p.chapter_id}><button type="button" onClick={() => onOpen(p.project_id, { slide: p.slide })}><strong>{topicTitle(p.topic)}</strong><span>{p.chapter}</span></button></li>)}
        </ul>
      </section>
      {links.length > 0 && (
        <section>
          <h3>Connected to</h3>
          <ul className="map-list">
            {links.map((l) => {
              const other = byId.get(l.a === c.id ? l.b : l.a)!;
              return <li key={other.id}><button type="button" onClick={() => onPick(other.id)}><strong>{other.name}</strong><span>{l.why}</span></button></li>;
            })}
          </ul>
        </section>
      )}
    </>
  );
}

function Topic({ id, map, byId, folder, onPick, onOpen }: {
  id: string; map: KnowledgeMapData; byId: Map<string, MapConcept>; folder: Folder | undefined; onPick: (key: string | null) => void; onOpen: (projectId: string, at?: Arrival) => void;
}) {
  const topic = map.topics.find((t) => t.project_id === id)!, ideas = topic.concepts.map((c) => byId.get(c)!), solid = ideas.filter((c) => c.tier === "solid").length;
  return (
    <>
      <Head title={topicTitle(topic.title)} onClose={() => onPick(null)} />
      <p className="map-state">{solid} of {plural(ideas.length, "idea")} solid{folder && `, in ${folder.name}`}</p>
      <div className="row-actions"><button type="button" className="btn primary" onClick={() => onOpen(id)}>Open the lecture</button></div>
      <section>
        <h3>Its ideas</h3>
        <ul className="tree-ideas">{ideas.map((c) => <li key={c.id}><button type="button" onClick={() => onPick(c.id)}><Dot tier={c.tier} score={c.attempts ? c.score : 0} /> <span>{c.name}</span></button></li>)}</ul>
      </section>
    </>
  );
}

function Goal({ tree: t, act, onOpen, onClose }: { tree: SkillTreeData; act: SkillAct; onOpen: () => void; onClose: () => void }) {
  const next = t.skills.find((s) => s.id === t.next_id);
  return (
    <>
      <Head title={t.title} onClose={onClose} />
      <p className="map-state">{skillsHad(t)} of {t.skills.length} skills</p>
      {next && (
        <section>
          <h3>Next: <button type="button" className="link" onClick={() => act.pick(next.id)}>{next.name}</button></h3>
          <p className="muted tree-gist-small">{next.gist}</p>
          <SkillActions skill={next} act={act} />
        </section>
      )}
      <section><button type="button" className="btn" onClick={onOpen}>Open the tree <IconArrowUpRight size={15} /></button></section>
    </>
  );
}
