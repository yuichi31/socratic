// Questions beside the tree, one at a time and marked together: three that settle whether a skill is there, or a round
// of practice across several.

import { useEffect, useState, type ReactNode } from "react";
import { api, type ItemSubmission, type PublicAssignment, type SkillTreeData, type TreeSkill } from "../api";
import { IconX } from "../components/Icons";
import { Dot } from "../map/Dot";
import { answered, QuizItem } from "../study/QuizItem";
import { list } from "../study/text";

const PASS = 0.8, HALF = 0.45; // where the tree draws its lines (backend/knowledge/graph.py)
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

type Answers = Record<string, ItemSubmission>;

/** `load`: the questions. `mark`: hand them in. `children`: what to say about the result, above the marked answers. */
function Questions({ title, writing, load, mark, onClose, children }: {
  title: string; writing: string; load: () => Promise<PublicAssignment>; mark: (test: PublicAssignment, answers: Answers) => Promise<PublicAssignment>;
  onClose: () => void; children: (test: PublicAssignment) => ReactNode;
}) {
  const [test, setTest] = useState<PublicAssignment | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const write = () => {
    setError(null);
    load().then(setTest).catch((e) => setError(message(e)));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once: the panel is keyed by what it is about
  useEffect(write, []);

  const head = (
    <div className="map-about">
      <h2>{title}</h2>
      <button type="button" className="icon-btn" aria-label="Close the questions" onClick={onClose}><IconX size={16} /></button>
    </div>
  );
  if (!test) {
    return (
      <>
        {head}
        {error ? <><p className="error-text" role="alert">{error}</p><button type="button" className="btn" onClick={write}>Try again</button></>
          : <p className="muted" role="status"><span className="spinner" /> {writing}</p>}
      </>
    );
  }
  if (test.status === "graded") {
    return (
      <>
        {head}
        {children(test)}
        {test.items.map((item) => (
          <div key={item.id} className="tree-quiz graded">
            <QuizItem item={item} answer={test.answers[item.id]} onAnswer={() => undefined} open={false} grade={test.grades.find((g) => g.item_id === item.id)} />
          </div>
        ))}
      </>
    );
  }

  const item = test.items[at], last = at === test.items.length - 1, ready = answered(item, answers[item.id]);
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      setTest(await mark(test, answers));
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };
  const on = () => (last ? void send() : setAt(at + 1));
  return (
    <>
      {head}
      <div className="tree-quiz" key={item.id}>
        <p className="muted">Question {at + 1} of {test.items.length}</p>
        <QuizItem item={item} answer={answers[item.id]} onAnswer={(a) => setAnswers((all) => ({ ...all, [item.id]: a }))} open={!busy} keys onEnter={on} />
        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="row-actions">
          <button type="button" className="btn primary" disabled={!ready || busy} onClick={on}>{busy ? <><span className="spinner" /> Marking</> : last ? "Hand it in" : "Next"}</button>
          {at > 0 && !busy && <button type="button" className="btn quiet" onClick={() => setAt(at - 1)}>Back</button>}
        </div>
      </div>
    </>
  );
}

/** `onLearn`: its lecture, or a new one that starts from what went wrong. */
export function SkillTest({ treeId, skill, opened, onTree, onLearn, onClose }: {
  treeId: string; skill: TreeSkill;
  /** Skills this test put within reach. */
  opened: string[]; onTree: (tree: SkillTreeData) => void; onLearn: () => void; onClose: () => void;
}) {
  return (
    <Questions
      title={skill.name} writing="Writing three questions" load={() => api.skillTest(treeId, skill.id)} onClose={onClose}
      mark={async (test, answers) => {
        const done = await api.submitSkillTest(treeId, skill.id, test.assignment_id, answers);
        onTree(done.tree);
        return done.test;
      }}
    >
      {(test) => {
        const score = test.score ?? 0;
        return (
          <>
            <p className="map-sum">{score >= PASS ? "You have it." : score >= HALF ? "Nearly there." : "Not yet."}</p>
            {opened.length > 0 && <p className="muted">That opens up {list(opened)}.</p>}
            <div className="row-actions">
              {score >= PASS ? <button type="button" className="btn primary" autoFocus onClick={onClose}>Back to the tree</button> : (
                <>
                  <button type="button" className="btn primary" autoFocus onClick={onLearn}>{skill.project_id ? "Open the lecture" : "Learn what's missing"}</button>
                  <button type="button" className="btn" onClick={onClose}>Back to the tree</button>
                </>
              )}
            </div>
          </>
        );
      }}
    </Questions>
  );
}

/** A few questions across the skills they have, mixed on purpose. What went wrong is one step from being put right. */
export function Practice({ tree, onTree, onPick, onAgain, onClose }: {
  tree: SkillTreeData; onTree: (tree: SkillTreeData) => void; onPick: (skillId: string) => void; onAgain: () => void; onClose: () => void;
}) {
  const [about, setAbout] = useState<Record<string, string>>({});
  return (
    <Questions
      title="Practice" writing="Mixing a few questions" load={() => api.practice(tree.tree_id)} onClose={onClose}
      mark={async (test, answers) => {
        const done = await api.submitPractice(tree.tree_id, test.assignment_id, answers);
        setAbout(done.skills);
        onTree(done.tree);
        return done.test;
      }}
    >
      {(test) => {
        const right = test.grades.filter((g) => g.verdict === "correct").length;
        return (
          <>
            <p className="map-sum">{right === test.items.length ? "All of them." : `${right} of ${test.items.length} right.`}</p>
            <ul className="tree-ideas">
              {test.items.map((i) => {
                const skill = tree.skills.find((s) => s.id === about[i.id]), grade = test.grades.find((g) => g.item_id === i.id);
                return skill && (
                  <li key={i.id}><button type="button" onClick={() => onPick(skill.id)}><Dot tier={grade?.verdict === "correct" ? "solid" : grade?.verdict === "partial" ? "growing" : "shaky"} score={grade?.verdict === "incorrect" ? 12 : undefined} /> <span>{skill.name}</span></button></li>
                );
              })}
            </ul>
            <div className="row-actions">
              <button type="button" className="btn primary" autoFocus onClick={onClose}>Back to the tree</button>
              <button type="button" className="btn" onClick={onAgain}>Another round</button>
            </div>
          </>
        );
      }}
    </Questions>
  );
}
