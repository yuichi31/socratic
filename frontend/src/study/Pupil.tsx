// Seats swapped: the student teaches, a pupil listens. What it says in the thread, the bar while it is there, and its
// marked quiz. The rules are the server's (backend/agents/pupil.py).

import type { CSSProperties } from "react";
import type { PupilPaper } from "../protocol";
import type { TranscriptEntry } from "../session/transcript";
import { PenMark } from "../components/PenMarks";
import { InkText, RichText } from "../text/RichText";

const MARK = { correct: "tick", partial: "nearly", incorrect: "cross" } as const;
const MARK_SAYS = { correct: "Right", partial: "Partly right", incorrect: "Wrong" } as const;
const FACES = {
  puzzled: { mouth: "M16 28H22", brows: "M11 17H16M24 14.500H29" },
  glad: { mouth: "M14 26V29H26V26", brows: "M11 15.500H16M24 15.500H29" },
  writing: { mouth: "M17 28H23", brows: "M11 17H16M24 17H29" },
};

/** A pupil, in a few straight lines. */
export function PupilFace({ mood = "puzzled", size = 30 }: { mood?: keyof typeof FACES; size?: number }) {
  const face = FACES[mood];
  return (
    <svg className={`pupil-face ${mood}`} viewBox="4 1 32 36" width={size} height={size} aria-hidden="true">
      <path className="skin" d="M6 9H34V35H6Z" />
      <path d="M14 9V4M20 9V2M26 9V4" />
      <path d={face.brows} />
      <g className="eyes"><rect x="12" y="20" width="3" height="3" /><rect x="25" y="20" width="3" height="3" /></g>
      <path d={face.mouth} />
    </svg>
  );
}

export function PupilSays({ entry }: { entry: TranscriptEntry }) {
  return (
    <article className="say pupil" aria-label={entry.pupil}>
      <PupilFace />
      <p><InkText id={entry.id} text={entry.text} />{entry.interrupted && <span className="cut-off"> (you cut in here)</span>}</p>
    </article>
  );
}

/** What is going on, and the two ways out of it. */
export function PupilBar({ name, concept, quiz, taught, onQuiz, onLeave }: {
  name: string; concept: string; quiz: boolean;
  /** Something was explained, so there is something to be quizzed on. */
  taught: boolean;
  onQuiz: () => void; onLeave: () => void;
}) {
  return (
    <div className="pupil-bar" role="status">
      <PupilFace mood={quiz ? "writing" : "puzzled"} size={30} />
      <span>{quiz ? <>{name} is taking the quiz<i className="scribble" aria-hidden="true" /></> : <>Teach {name}: <strong>{concept}</strong></>}</span>
      {!quiz && <button type="button" className="btn compact" disabled={!taught} title={taught ? undefined : `Explain something to ${name} first`} onClick={onQuiz}>Quiz {name}</button>}
      {!quiz && <button type="button" className="btn compact quiet" onClick={onLeave}>Swap back</button>}
    </div>
  );
}

/** The quiz, marked. Its mark is the teacher's mark. */
export function PupilQuiz({ name, paper, latest, onAgain, onAsk }: {
  name: string; paper: PupilPaper; latest: boolean; onAgain?: () => void; onAsk?: (question: string) => void;
}) {
  const right = paper.answers.filter((a) => a.verdict === "correct").length, all = paper.answers.length;
  const missed = paper.answers.find((a) => a.verdict !== "correct");
  return (
    <section className="pupil-quiz" style={{ "--all": all } as CSSProperties} data-from-top={latest ? "" : undefined} aria-label={`${name}'s quiz: ${right} of ${all} right`}>
      <header>
        <PupilFace mood={right * 2 > all ? "glad" : "puzzled"} size={44} />
        <div>
          <h2>{name}'s quiz</h2>
          <p>{paper.concept}, taught by you</p>
        </div>
        <span className="pupil-score" aria-hidden="true">{right}/{all}</span>
      </header>
      <ol>
        {paper.answers.map((a, i) => (
          <li key={i} className={a.verdict} style={{ "--n": i } as CSSProperties}>
            <p className="pupil-asked"><RichText text={a.question} /></p>
            <p className="pupil-answer"><span role="img" aria-label={MARK_SAYS[a.verdict]}><PenMark kind={MARK[a.verdict]} size={24} /></span><span className="by-hand"><RichText text={a.answer} /></span></p>
            {a.note && <p className="pupil-note"><RichText text={a.note} /></p>}
          </li>
        ))}
      </ol>
      {paper.belief && <p className="pupil-belief">Came in thinking: {paper.changed ? <s><RichText text={paper.belief} /></s> : <><RichText text={paper.belief} /> Still does.</>}</p>}
      {latest && missed && (
        <div className="quiz-actions">
          {onAsk && <button type="button" className="btn compact primary" onClick={() => onAsk(missed.question)}>Ask what I left out</button>}
          {onAgain && <button type="button" className="btn compact" onClick={onAgain}>Teach {name} again</button>}
        </div>
      )}
    </section>
  );
}

export const askAbout = (paper: PupilPaper, question: string, name: string) =>
  `I explained ${paper.concept} to ${name}, who then couldn't answer this: “${question}” What did my explanation leave out?`;
