// One goal, drawn as a tree: what it rests on, what of that you have, and what to do next. Beside it one panel at a
// time: the overview, a skill, the questions that find your place, a test, or practice.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Folder, type GoalAhead, type Health, type Placement, type SkillTreeData } from "../api";
import { IconCheck, IconChevronDown, IconFolder, IconMap, IconMore, IconPencil, IconPlus, IconTrash } from "../components/Icons";
import { NewTopic, type Start } from "../home/Begin";
import { MoveTo } from "../home/folders";
import { Dot, TIER } from "../ui/Dot";
import { useSettings } from "../settings/SettingsContext";
import { QuizItem } from "../study/QuizItem";
import { plural } from "../study/text";
import { Dialog, Menu } from "../ui/controls";
import { Crumbs } from "../ui/Crumbs";
import { StatusBar, useKeys } from "../ui/StatusBar";
import { Drawing, skillsHad } from "./Drawing";
import { Stand } from "./Stand";
import { useView, useWorld } from "../world/World";
import { has, lessons, NameIt, SkillActions, SkillPanel, type Arrival, type SkillAct } from "./SkillPanel";
import { Practice, SkillTest } from "./SkillTest";

const WORTH_ASKING = 4; // unknown skills that make it worth finding someone's place before anything else
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

type Panel = { kind: "tree" } | { kind: "skill" | "test"; id: string } | { kind: "practise"; round: number } | { kind: "place"; now: Placement | null };
/** What to open with. */
export interface TreeArrival { skillId: string | null; what: "test" | "practise" | null }

const opening = (at: TreeArrival): Panel =>
  at.what === "practise" ? { kind: "practise", round: 0 } : at.skillId ? { kind: at.what === "test" ? "test" : "skill", id: at.skillId } : { kind: "tree" };

export function SkillTree({ treeId, at, health, onLeave, onLook, onOpen, onStart, onMap, onTree, onGone }: {
  treeId: string; at: TreeArrival; health: Health | null;
  onLeave: () => void;
  /** Which skill is open now, for the address. */
  onLook: (treeId: string, skillId: string | null) => void;
  onOpen: (projectId: string, at?: Arrival) => void;
  onStart: (what: Start) => void;
  /** To the knowledge map: this tree on it, or one idea. */
  onMap: (idea?: string) => void;
  onTree: (treeId: string) => void;
  onGone: () => void;
}) {
  const [tree, setTree] = useState<SkillTreeData | null>(null);
  const [others, setOthers] = useState<SkillTreeData[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [panel, setPanel] = useState<Panel>(() => opening(at));
  const [dialog, setDialog] = useState<"delete" | "rename" | "new" | "move" | null>(null);
  const [marked, setMarked] = useState(false); // a test just came back: show the whole tree, not only what it rests on
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null); // a skill that is finding its place
  const [opened, setOpened] = useState<string[]>([]); // what that test put within reach
  const canAsk = health === null || health.llm_configured;

  const load = useCallback(() => api.tree(treeId).then(setTree).catch((e) => (e?.missing ? onGone() : setError(message(e)))), [treeId, onGone]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    void api.trees().then((all) => setOthers(all.filter((t) => t.tree_id !== treeId))).catch(() => undefined);
    void api.folders().then(setFolders).catch(() => undefined);
  }, [treeId]);
  const open = panel.kind === "skill" || panel.kind === "test" ? panel.id : null;
  const told = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (told.current === open) return;
    told.current = open;
    onLook(treeId, open);
  }, [open, treeId, onLook]);
  useEffect(() => {
    if (at.skillId === told.current && !at.what) return;
    told.current = at.skillId; // the address was changed from outside
    setPanel(opening(at));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the address says something else
  }, [at.skillId, at.what]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || dialog) return;
      if (panel.kind === "tree") onLeave();
      else if (panel.kind === "skill") setPanel({ kind: "tree" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel.kind, dialog, onLeave]);

  // The placement questions take a while to write, so they are started as soon as they could be wanted.
  const placement = useRef<Promise<Placement> | null>(null);
  const fresh = tree !== null && !tree.placed && tree.unknown >= WORTH_ASKING;
  useEffect(() => {
    if (fresh && canAsk && !placement.current) placement.current = api.placement(treeId).catch((e) => { placement.current = null; throw e; });
    placement.current?.catch(() => undefined); // told when it is asked for
  }, [fresh, canAsk, treeId]);
  const findPlace = async () => {
    setError(null);
    setPanel({ kind: "place", now: null });
    try {
      const now = await (placement.current ?? api.placement(treeId));
      placement.current = null;
      setPanel({ kind: "place", now });
    } catch (err) {
      setPanel({ kind: "tree" });
      setError(message(err));
    }
  };
  const add = async (name: string) => {
    setError(null);
    setPanel({ kind: "tree" });
    setAdding(name);
    try {
      const made = await api.addSkill(treeId, name);
      setTree(made.tree);
      setPanel({ kind: "skill", id: made.skill_id });
    } catch (err) {
      setError(message(err));
    } finally {
      setAdding(null);
    }
  };

  const skill = panel.kind === "skill" || panel.kind === "test" ? tree?.skills.find((s) => s.id === panel.id) : undefined;
  const tested = (after: SkillTreeData) => {
    const could = new Set(tree?.skills.filter((s) => s.ready).map((s) => s.id));
    setOpened(after.skills.filter((s) => s.ready && !could.has(s.id)).map((s) => s.name));
    setTree(after);
    setMarked(true);
  };
  const home = () => { setPanel({ kind: "tree" }); setMarked(false); };
  const act: SkillAct = {
    canAsk, open: onOpen, changed: setTree, practise: () => setPanel({ kind: "practise", round: 0 }),
    learn: (s) => onStart({ kind: "lecture", topic: { prompt: "", notes: "", title: s.name, skill: { tree_id: treeId, skill_id: s.id } } }),
    test: (s) => { setMarked(false); setPanel({ kind: "test", id: s.id }); }, pick: (id) => setPanel({ kind: "skill", id }),
    idea: (id) => onMap(tree?.skills.flatMap((s) => s.ideas ?? []).find((i) => i.on_map === id)?.name),
  };
  const busy = panel.kind === "place" || panel.kind === "test" || panel.kind === "practise";
  const folder = folders.find((f) => f.items.includes(treeId));
  const world = useWorld(), standing = useSettings().settings.tree.view === "3d" && world !== null, Shown = standing ? Stand : Drawing;
  useView({ kind: standing ? "place" : "none" });
  const practice = canAsk && tree !== null && skillsHad(tree) > 0;
  useKeys(busy || dialog ? {} : { p: () => practice && act.practise(), n: () => canAsk && setDialog("new"), m: () => onMap() });
  return (
    <div className={standing ? "map-screen tree-screen hall" : "map-screen tree-screen"}>
      <header className="study-head">
        <Crumbs says="your topics" onBack={onLeave}><h1 className="crumb">
          {others.length === 0 ? tree?.title ?? "" : (
            <Menu label="Your skill trees" icon={<span>{tree?.title ?? ""}</span>} text={<IconChevronDown size={15} />} align="start" className="title-menu">
              {(close) => others.map((t) => <button key={t.tree_id} type="button" role="menuitem" className="menu-item" onClick={() => { close(); onTree(t.tree_id); }}>{t.title} <span className="muted">{skillsHad(t)} of {t.skills.length}</span></button>)}
            </Menu>
          )}
        </h1></Crumbs>
        <span className="spacer" />
        <button type="button" className="btn quiet" onClick={() => onMap()} aria-label="On the map"><IconMap size={18} /> <span className="roomy">On the map</span></button>
        {canAsk && <button type="button" className="btn" aria-label="New" onClick={() => setDialog("new")}><IconPlus size={16} /> <span className="roomy">New</span></button>}
        <Menu label="More" icon={<IconMore size={18} />}>
          {(close) => (
            <>
              <button type="button" role="menuitem" className="menu-item" onClick={() => { close(); setDialog("rename"); }}><IconPencil size={16} /> Rename</button>
              <button type="button" role="menuitem" className="menu-item" onClick={() => { close(); setDialog("move"); }}><IconFolder size={16} /> Move to a folder</button>
              <button type="button" role="menuitem" className="menu-item danger" onClick={() => { close(); setDialog("delete"); }}><IconTrash size={16} /> Delete this tree</button>
            </>
          )}
        </Menu>
      </header>
      <main className={busy ? "busy" : undefined}>
        {!tree ? <p className={error ? "map-empty error-text" : "map-empty"}>{error ?? <span className="spinner" />}</p> : (
          <>
            <Shown
              tree={tree} picked={marked ? null : skill?.id ?? null} asking={panel.kind === "place" ? panel.now?.question?.skill_id ?? null : null}
              onPick={(id) => !busy && setPanel(id ? { kind: "skill", id } : { kind: "tree" })}
            />
            <aside className="map-side" key={panel.kind + (skill?.id ?? "") + (panel.kind === "practise" ? panel.round : "")}>
              {panel.kind === "place" ? <Place now={panel.now} treeId={treeId} onTree={setTree} onNow={(now) => setPanel({ kind: "place", now })} onDone={home} />
                : panel.kind === "practise" ? <Practice tree={tree} onTree={(t) => { setTree(t); setMarked(true); }} onPick={act.pick} onAgain={() => setPanel({ kind: "practise", round: panel.round + 1 })} onClose={home} />
                : panel.kind === "test" && skill ? <SkillTest treeId={treeId} skill={skill} opened={opened} onTree={tested} onLearn={() => (skill.project_id ? onOpen(skill.project_id) : act.learn(skill))} onClose={() => { setPanel(marked ? { kind: "tree" } : { kind: "skill", id: skill.id }); setMarked(false); }} />
                : skill ? <SkillPanel skill={skill} tree={tree} act={act} onClose={home} />
                : <Overview tree={tree} folder={folder} fresh={fresh} adding={adding} act={act} error={error} onPlace={() => void findPlace()} onAdd={(name) => void add(name)} onTree={setTree} />}
            </aside>
          </>
        )}
      </main>
      <StatusBar keys={busy ? [] : [practice && { keys: "P", label: "Practise", run: act.practise }, canAsk && { keys: "N", label: "New", run: () => setDialog("new") }, { keys: "M", label: "On the map", run: () => onMap() }, { keys: "Esc", label: panel.kind === "skill" ? "All of the tree" : "Your topics", run: panel.kind === "skill" ? home : onLeave }]}>
        {tree && `${skillsHad(tree)} of ${plural(tree.skills.length, "skill")}`}
      </StatusBar>
      {dialog === "new" && <NewTopic folders={folders} folderId={folder?.folder_id} tree={tree ?? undefined} onStart={onStart} onAdd={(name) => void add(name)} onClose={() => setDialog(null)} />}
      {dialog === "rename" && tree && <NameIt title="Rename this tree" name={tree.title} onClose={() => setDialog(null)} onSave={(title) => void api.renameTree(treeId, title).then(setTree).catch((e) => setError(message(e)))} />}
      {dialog === "move" && tree && <MoveTo itemId={treeId} title={tree.title} folders={folders} onFolders={setFolders} onClose={() => setDialog(null)} />}
      {dialog === "delete" && tree && (
        <Dialog title={`Delete “${tree.title}”?`} onClose={() => setDialog(null)}>
          <p>Its tests go with it. Lectures you made from it stay in your topics.</p>
          <div className="dialog-actions">
            <button type="button" className="btn quiet" data-autofocus onClick={() => setDialog(null)}>Keep it</button>
            <button type="button" className="btn danger" onClick={() => { setDialog(null); void api.deleteTree(treeId).then(onLeave).catch((e) => setError(message(e))); }}>Delete</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function Overview({ tree, folder, fresh, adding, act, error, onPlace, onAdd, onTree }: {
  tree: SkillTreeData; folder: Folder | undefined; fresh: boolean; adding: string | null; act: SkillAct; error: string | null;
  onPlace: () => void; onAdd: (name: string) => void; onTree: (tree: SkillTreeData) => void;
}) {
  const next = tree.skills.find((s) => s.id === tree.next_id), had = skillsHad(tree), left = tree.skills.length - had, met = tree.skills.some((s) => s.tier !== "new"), there = has(tree.skills[tree.skills.length - 1]) && left === 0;
  return (
    <>
      <p className="map-sum">{there ? "You got there." : had ? `${had} of ${tree.skills.length} skills.` : `${plural(tree.skills.length, "skill")} to get there.`}</p>
      {(left > 0 || folder) && <p className="muted tree-left">{left > 0 && `${lessons(left)[0].toUpperCase()}${lessons(left).slice(1)} to go.`}{folder && <span className={`folder-tag f${folder.color}`}><IconFolder size={14} /> {folder.name}</span>}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      {adding && <p className="tree-adding" role="status"><span className="spinner" /> Finding a place for {adding}</p>}
      {fresh && act.canAsk && (
        <section>
          <h2>Know some of this already?</h2>
          <p className="muted">Up to six questions find where you start.</p>
          <button type="button" className="btn primary" onClick={onPlace}>Find my place</button>
        </section>
      )}
      {there && act.canAsk && <Onwards tree={tree} onTree={onTree} />}
      {next && !there && (
        <section>
          <h2>{fresh ? "Or start with" : "Next:"} <button type="button" className="link" onClick={() => act.pick(next.id)}>{next.name}</button></h2>
          <p className="muted">{next.gist}</p>
          <SkillActions skill={next} act={act} quiet={fresh} />
        </section>
      )}
      {!fresh && act.canAsk && tree.unknown > 1 && <button type="button" className="link tree-more" onClick={onPlace}>{tree.placed ? "Go on finding my place" : "Find my place"}</button>}
      {met && act.canAsk && (
        <section>
          <h2>Keep it fresh</h2>
          <p className="muted">{tree.fading ? `${plural(tree.fading, "skill is", "skills are")} fading. ` : ""}A few questions, mixed across what you have.</p>
          <button type="button" className={tree.fading && !fresh ? "btn primary" : "btn"} onClick={act.practise}>Practise</button>
        </section>
      )}
      {act.canAsk && !adding && <Add onAdd={onAdd} />}
      <ul className="map-key" aria-label="Key">
        {(["shaky", "growing", "solid"] as const).map((t) => <li key={t}><Dot tier={t} /> {TIER[t]} <b>{tree.skills.filter((s) => s.tier === t).length}</b></li>)}
      </ul>
      {act.canAsk && <Change tree={tree} onTree={onTree} />}
      {act.canAsk && !there && (
        <details className="tree-change">
          <summary>Go past the goal</summary>
          <Onwards tree={tree} onTree={onTree} />
        </details>
      )}
    </>
  );
}

/** Anything they want to know that the tree doesn't have. */
function Add({ onAdd }: { onAdd: (name: string) => void }) {
  const [text, setText] = useState("");
  return (
    <form className="tree-add" onSubmit={(e) => { e.preventDefault(); if (text.trim().length > 1) onAdd(text.trim()); }}>
      <IconPlus size={16} />
      <input value={text} maxLength={200} placeholder="Add a skill or a topic" aria-label="Add a skill or a topic" onChange={(e) => setText(e.target.value)} />
      {text.trim().length > 1 && <button type="submit" className="icon-btn" aria-label="Add it"><IconCheck size={16} /></button>}
    </form>
  );
}

/** Where this goal could lead: three ways on, or one of their own. The tree grows; the old goal becomes a skill on the way. */
function Onwards({ tree, onTree }: { tree: SkillTreeData; onTree: (tree: SkillTreeData) => void }) {
  const [ahead, setAhead] = useState<GoalAhead[] | null>(null);
  const [text, setText] = useState("");
  const [state, setState] = useState<"open" | "looking" | "growing">("open");
  const [error, setError] = useState<string | null>(null);
  const run = async (as: "looking" | "growing", what: () => Promise<void>) => {
    setState(as);
    setError(null);
    await what().catch((e) => setError(message(e)));
    setState("open");
  };
  const grow = (goal: string) => void run("growing", async () => { onTree(await api.extendTree(tree.tree_id, goal)); setAhead(null); setText(""); });
  if (state === "growing") return <p className="tree-adding" role="status"><span className="spinner" /> Growing towards it</p>;
  return (
    <section className="tree-onwards">
      <h2>Where next?</h2>
      {ahead ? (
        <ul className="map-list">{ahead.map((a) => <li key={a.goal}><button type="button" onClick={() => grow(a.goal)}><strong>{a.goal.replace(/\.$/, "")}</strong><span>{a.why}</span></button></li>)}</ul>
      ) : <button type="button" className="btn" disabled={state === "looking"} onClick={() => void run("looking", async () => setAhead(await api.goalsAhead(tree.tree_id)))}>{state === "looking" ? <><span className="spinner" /> Looking ahead</> : "Suggest three goals"}</button>}
      <form className="tree-add" onSubmit={(e) => { e.preventDefault(); if (text.trim().length > 2) grow(text.trim()); }}>
        <IconPlus size={16} />
        <input value={text} maxLength={400} placeholder="Or a goal of your own" aria-label="A goal of your own" onChange={(e) => setText(e.target.value)} />
        {text.trim().length > 2 && <button type="submit" className="icon-btn" aria-label="Grow towards it"><IconCheck size={16} /></button>}
      </form>
      {error && <p className="error-text" role="alert">{error}</p>}
    </section>
  );
}

function Change({ tree, onTree }: { tree: SkillTreeData; onTree: (tree: SkillTreeData) => void }) {
  const [text, setText] = useState("");
  const [state, setState] = useState<"open" | "busy" | string>("open");
  const box = useRef<HTMLDetailsElement>(null);
  const send = async () => {
    setState("busy");
    try {
      onTree(await api.adjustTree(tree.tree_id, text.trim()));
      setText("");
      setState("open");
      if (box.current) box.current.open = false;
    } catch (err) {
      setState(message(err));
    }
  };
  return (
    <details ref={box} className="tree-change">
      <summary>Change the tree</summary>
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim().length > 1 && state !== "busy") void send(); }}>
        <textarea className="field" rows={3} value={text} maxLength={400} disabled={state === "busy"} aria-label="What should be different?" placeholder="Less theory. Add deployment. I only need the basics of statistics." onChange={(e) => setText(e.target.value)} />
        {state !== "open" && state !== "busy" && <p className="error-text" role="alert">{state}</p>}
        <button type="submit" className="btn" disabled={text.trim().length < 2 || state === "busy"}>{state === "busy" ? <><span className="spinner" /> Regrowing</> : "Regrow"}</button>
        <p className="muted small">What you've shown so far is kept.</p>
      </form>
    </details>
  );
}

function Place({ now, treeId, onTree, onNow, onDone }: {
  now: Placement | null; treeId: string; onTree: (tree: SkillTreeData) => void; onNow: (now: Placement) => void; onDone: () => void;
}) {
  const [choice, setChoice] = useState<number | null>(null);
  const [said, setSaid] = useState<Placement | null>(null); // the answer to the question on screen
  const [error, setError] = useState<string | null>(null);
  const q = now?.question;
  if (!now) return <p className="muted" role="status"><span className="spinner" /> Writing the questions</p>;
  if (!q) {
    return (
      <>
        <p className="map-sum">Nothing left to ask.</p>
        <button type="button" className="btn primary" onClick={onDone}>See the tree</button>
      </>
    );
  }
  const answer = async (picked: number | null) => {
    setChoice(picked);
    setError(null);
    try {
      const next = await api.answerPlacement(treeId, q.skill_id, picked);
      setSaid(next);
      onTree(next.tree);
    } catch (err) {
      setError(message(err));
    }
  };
  const go = () => {
    setSaid(null);
    setChoice(null);
    if (said?.question) onNow(said);
    else onDone();
  };
  const correct = said?.answer?.correct;
  return (
    <div className="tree-quiz" key={q.skill_id}>
      <p className="muted">Question {q.number}, at most {q.at_most}</p>
      <QuizItem
        item={{ id: "p", kind: "mcq", prompt: q.prompt, difficulty: 1, template: "", code: false, hide_slide: false, blank_ids: [], options: q.options, correct,
          explanations: q.options.map((_, i) => (i === correct ? said?.answer?.why ?? "" : "")) }}
        answer={{ choice }} onAnswer={(a) => typeof a.choice === "number" && setChoice(a.choice)} open={!said} keys onEnter={() => (said ? go() : choice !== null && void answer(choice))}
        grade={said?.answer && { item_id: "p", score: Number(said.answer.right), verdict: said.answer.right ? "correct" : "incorrect", feedback: "", misconception_id: null }}
      />
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="row-actions">
        {said ? <button type="button" className="btn primary" autoFocus onClick={go}>{said.question ? "Next question" : "See where you are"}</button> : (
          <>
            <button type="button" className="btn primary" disabled={choice === null} onClick={() => void answer(choice)}>Check</button>
            <button type="button" className="btn quiet" onClick={() => void answer(null)}>I don't know</button>
          </>
        )}
      </div>
      {!said && <button type="button" className="link" onClick={onDone}>Stop here</button>}
    </div>
  );
}
