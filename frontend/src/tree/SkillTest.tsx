// Three questions that settle whether a skill is there. One at a time, marked together.

import { useEffect, useState } from "react";
import { api, type ItemSubmission, type PublicAssignment, type SkillTreeData, type TreeSkill } from "../api";
import { IconX } from "../components/Icons";
import { answered, QuizItem } from "../study/QuizItem";
import { list } from "../study/text";

const PASS = 0.8, HALF = 0.45; // where the tree draws its lines (backend/knowledge/graph.py)
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** `onLearn`: its lecture, or a new one that starts from what went wrong. */
export function SkillTest({ treeId, skill, opened, onTree, onLearn, onClose }: {
  treeId: string; skill: TreeSkill;
  /** Skills this test put within reach. */
  opened: string[]; onTree: (tree: SkillTreeData) => void; onLearn: () => void; onClose: () => void;
}) {
  const [test, setTest] = useState<PublicAssignment | null>(null);
  const [answers, setAnswers] = useState<Record<string, ItemSubmission>>({});
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const write = () => {
    setError(null);
    api.skillTest(treeId, skill.id).then(setTest).catch((e) => setError(message(e)));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per skill: the panel is keyed by it
  useEffect(write, []);

  const head = (
    <div className="map-about">
      <h2>{skill.name}</h2>
      <button type="button" className="icon-btn" aria-label="Close the test" onClick={onClose}><IconX size={16} /></button>
    </div>
  );
  if (!test) {
    return (
      <>
        {head}
        {error ? <><p className="error-text" role="alert">{error}</p><button type="button" className="btn" onClick={write}>Try again</button></>
          : <p className="muted" role="status"><span className="spinner" /> Writing three questions</p>}
      </>
    );
  }

  if (test.status === "graded") {
    const score = test.score ?? 0;
    return (
      <>
        {head}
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
      const done = await api.submitSkillTest(treeId, skill.id, test.assignment_id, answers);
      setTest(done.test);
      onTree(done.tree);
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
