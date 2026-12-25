// One goal, drawn as a tree: what it rests on, what of that you have, and what to do next. Beside it one panel at a
// time: the overview, a skill, the questions that find your place, or a test.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Health, type Placement, type SkillTreeData, type TreeSkill } from "../api";
import { IconArrowLeft, IconMore, IconTrash, IconX } from "../components/Icons";
import { Intake } from "../home/Intake";
import { useLectureBuild } from "../home/useLectureBuild";
import { Dot, TIER, type Arrival } from "../map/KnowledgeMap";
import { QuizItem } from "../study/QuizItem";
import { list, plural, topicTitle } from "../study/text";
import { Dialog, Menu } from "../ui/controls";
import { moveTo } from "../ui/motion";
import { Drawing, skillsHad } from "./Drawing";
import { SkillTest } from "./SkillTest";

const WORTH_ASKING = 4; // unknown skills that make it worth finding someone's place before anything else
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

type Panel = { kind: "tree" } | { kind: "skill" | "test"; id: string } | { kind: "place"; now: Placement | null };

export function SkillTree({ treeId, skillId, health, onLeave, onOpen, onGone }: {
  treeId: string;
  /** Arriving from its lecture: test this skill. */
  skillId: string | null;
  health: Health | null;
  onLeave: () => void;
  onOpen: (projectId: string, at?: Arrival) => void;
  onGone: () => void;
}) {
  const [tree, setTree] = useState<SkillTreeData | null>(null);
  const [panel, setPanel] = useState<Panel>(skillId ? { kind: "test", id: skillId } : { kind: "tree" });
  const [learning, setLearning] = useState<TreeSkill | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [marked, setMarked] = useState(false); // a test just came back: show the whole tree, not only what it rests on
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<string[]>([]); // what that test put within reach
  const build = useLectureBuild();
  const canAsk = health === null || health.llm_configured;

  const load = useCallback(() => api.tree(treeId).then(setTree).catch((e) => (e?.missing ? onGone() : setError(message(e)))), [treeId, onGone]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || learning || deleting) return;
      if (panel.kind === "tree") onLeave();
      else if (panel.kind === "skill") setPanel({ kind: "tree" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel.kind, learning, deleting, onLeave]);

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

  const learn = (skill: TreeSkill) => moveTo("step", () => {
    build.reset();
    setLearning(skill);
  });
  if (learning) {
    return (
      <Intake
        topic={{ prompt: "", notes: "", title: learning.name, skill: { tree_id: treeId, skill_id: learning.id } }} ask={false} build={build}
        onBack={() => { moveTo("home", () => { setLearning(null); build.reset(); }); void load(); }} onOpen={(id) => onOpen(id)}
      />
    );
  }

  const skill = panel.kind === "skill" || panel.kind === "test" ? tree?.skills.find((s) => s.id === panel.id) : undefined;
  const tested = (after: SkillTreeData) => {
    const could = new Set(tree?.skills.filter((s) => s.ready).map((s) => s.id));
    setOpened(after.skills.filter((s) => s.ready && !could.has(s.id)).map((s) => s.name));
    setTree(after);
    setMarked(true);
  };
  const act = { learn, open: onOpen, test: (s: TreeSkill) => { setMarked(false); setPanel({ kind: "test", id: s.id }); }, pick: (id: string) => setPanel({ kind: "skill", id }), canAsk };
  return (
    <div className="map-screen tree-screen">
      <header className="study-head">
        <button type="button" className="icon-btn" aria-label="Back to your topics" title="Back" onClick={onLeave}><IconArrowLeft size={18} /></button>
        <h1 className="map-title">{tree?.title ?? ""}</h1>
        <span className="spacer" />
        <Menu label="More" icon={<IconMore size={18} />}>
          {(close) => <button type="button" role="menuitem" className="menu-item danger" onClick={() => { close(); setDeleting(true); }}><IconTrash size={16} /> Delete this tree</button>}
        </Menu>
      </header>
      <main className={panel.kind === "place" || panel.kind === "test" ? "busy" : undefined}>
        {!tree ? <p className={error ? "map-empty error-text" : "map-empty"}>{error ?? <span className="spinner" />}</p> : (
          <>
            <Drawing
              tree={tree} picked={marked ? null : skill?.id ?? null} asking={panel.kind === "place" ? panel.now?.question?.skill_id ?? null : null}
              onPick={(id) => panel.kind !== "place" && panel.kind !== "test" && setPanel(id ? { kind: "skill", id } : { kind: "tree" })}
            />
            <aside className="map-side" key={panel.kind + (skill?.id ?? "")}>
              {panel.kind === "place" ? <Place now={panel.now} treeId={treeId} onTree={setTree} onNow={(now) => setPanel({ kind: "place", now })} onDone={() => setPanel({ kind: "tree" })} />
                : panel.kind === "test" && skill ? <SkillTest treeId={treeId} skill={skill} opened={opened} onTree={tested} onLearn={() => (skill.project_id ? onOpen(skill.project_id) : learn(skill))} onClose={() => { setPanel(marked ? { kind: "tree" } : { kind: "skill", id: skill.id }); setMarked(false); }} />
                : skill ? <About skill={skill} tree={tree} act={act} onClose={() => setPanel({ kind: "tree" })} />
                : <Overview tree={tree} fresh={fresh} act={act} error={error} onPlace={() => void findPlace()} onTree={setTree} />}
            </aside>
          </>
        )}
      </main>
      {deleting && tree && (
        <Dialog title={`Delete “${tree.title}”?`} onClose={() => setDeleting(false)}>
          <p>Its tests go with it. Lectures you made from it stay in your topics.</p>
          <div className="dialog-actions">
            <button type="button" className="btn quiet" data-autofocus onClick={() => setDeleting(false)}>Keep it</button>
            <button type="button" className="btn danger" onClick={() => { setDeleting(false); void api.deleteTree(treeId).then(onLeave).catch((e) => setError(message(e))); }}>Delete</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

interface Act {
  learn: (s: TreeSkill) => void; open: (projectId: string, at?: Arrival) => void; test: (s: TreeSkill) => void; pick: (id: string) => void; canAsk: boolean;
}

function Overview({ tree, fresh, act, error, onPlace, onTree }: {
  tree: SkillTreeData; fresh: boolean; act: Act; error: string | null; onPlace: () => void; onTree: (tree: SkillTreeData) => void;
}) {
  const next = tree.skills.find((s) => s.id === tree.next_id), have = skillsHad(tree);
  return (
    <>
      <p className="map-sum">
        {tree.solid === tree.skills.length ? "You got there." : have ? `${have} of ${tree.skills.length} skills.` : `${plural(tree.skills.length, "skill")} to get there.`}
      </p>
      {error && <p className="error-text" role="alert">{error}</p>}
      {fresh && act.canAsk && (
        <section>
          <h2>Know some of this already?</h2>
          <p className="muted">Up to six questions find where you start.</p>
          <button type="button" className="btn primary" onClick={onPlace}>Find my place</button>
        </section>
      )}
      {next && (
        <section>
          <h2>{fresh ? "Or start with" : "Next:"} <button type="button" className="link" onClick={() => act.pick(next.id)}>{next.name}</button></h2>
          <p className="muted">{next.gist}</p>
          <Actions skill={next} act={act} quiet={fresh} />
        </section>
      )}
      {!fresh && act.canAsk && tree.unknown > 1 && <button type="button" className="link tree-more" onClick={onPlace}>{tree.placed ? "Go on finding my place" : "Find my place"}</button>}
      <ul className="map-key" aria-label="Key">
        {(["shaky", "growing", "solid"] as const).map((t) => <li key={t}><Dot tier={t} /> {TIER[t]} <b>{tree.skills.filter((s) => s.tier === t).length}</b></li>)}
      </ul>
      {act.canAsk && <Change tree={tree} onTree={onTree} />}
    </>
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

/** What can be done about a skill: at most two things, the likelier one first. */
function Actions({ skill: s, act, quiet = false }: { skill: TreeSkill; act: Act; quiet?: boolean }) {
  const main = quiet ? "btn" : "btn primary";
  return (
    <div className="row-actions">
      {s.project_id
        ? <button type="button" className={s.tier === "solid" ? "btn" : main} onClick={() => act.open(s.project_id!)}>{s.tier === "solid" ? "Open the lecture" : "Carry on"}</button>
        : act.canAsk && s.tier !== "solid" && <button type="button" className={s.missing.length ? "btn" : main} onClick={() => act.learn(s)}>{s.missing.length ? "Learn it anyway" : "Learn it"}</button>}
      {act.canAsk && <button type="button" className="btn" onClick={() => act.test(s)}>{s.tier === "solid" ? "Test me again" : s.project_id || s.tier !== "new" ? "Test me" : "I know this"}</button>}
    </div>
  );
}

function About({ skill: s, tree, act, onClose }: { skill: TreeSkill; tree: SkillTreeData; act: Act; onClose: () => void }) {
  const names = new Map(tree.skills.map((x) => [x.id, x.name]));
  const link = (id: string) => <button key={id} type="button" className="link" onClick={() => act.pick(id)}>{names.get(id)}</button>;
  const joined = (ids: string[]) => ids.map((id, i) => <span key={id}>{i > 0 && (i === ids.length - 1 ? " and " : ", ")}{link(id)}</span>);
  const right = s.test?.grades.filter((g) => g.verdict === "correct").length ?? 0;
  const why = s.because === "test" ? `${right} of ${s.test?.items.length} right in your last test.`
    : s.because === "lessons" ? "From your answers in lessons."
    : s.because === "placement" ? "You got its question right."
    : s.because === "above" ? `You have ${s.via}, which rests on it.` : null;
  return (
    <>
      <div className="map-about">
        <h2>{s.name}</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><IconX size={16} /></button>
      </div>
      <p className="tree-gist">{s.gist}</p>
      {s.tier !== "new" && <p className="map-state"><Dot tier={s.tier} score={s.score} /> <span>{TIER[s.tier]}. {why}</span></p>}
      {s.missing.length > 0 && s.tier !== "solid" && <p className="tree-needs">Easier after {joined(s.missing)}.</p>}
      <Actions skill={s} act={act} />
      {s.concepts.length > 0 && <section><h3>Covers</h3><p>{list(s.concepts)}</p></section>}
      {s.needs.length > 0 && s.missing.length === 0 && <section><h3>Rests on</h3><p>{joined(s.needs)}</p></section>}
      {s.met.length > 0 && (
        <section>
          <h3>You've met it in</h3>
          <ul className="map-list">
            {s.met.map((m) => <li key={m.project_id + m.chapter}><button type="button" onClick={() => act.open(m.project_id, { slide: m.slide })}><strong>{topicTitle(m.topic)}</strong><span>{m.chapter}</span></button></li>)}
          </ul>
        </section>
      )}
    </>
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
