// Seats swapped: the student teaches, a pupil listens. What it says in the thread, the bar while it is there, and its
// marked quiz. The rules are the server's (backend/agents/pupil.py).

import type { CSSProperties } from "react";
import type { PupilPaper } from "../protocol";
import type { TranscriptEntry } from "../session/transcript";
import { PenMark, PenRing } from "../components/PenMarks";
import { InkText, RichText } from "../text/RichText";

const MARK = { correct: "tick", partial: "nearly", incorrect: "cross" } as const;
const MARK_SAYS = { correct: "Right", partial: "Partly right", incorrect: "Wrong" } as const;
const FACES = {
  puzzled: { mouth: "M16.500 28.600c1.800-1.400 4.300-1.500 6.600-.300", brows: "M12.300 17.200c1.300-1.200 2.800-1.300 4-.700M23.400 15.200c1.500-.900 3.100-.600 4.300.600" },
  glad: { mouth: "M13.800 25.500c1.900 4.600 9.900 5 12.300.200", brows: "M12.200 16.600c1.200-1.100 2.800-1.200 4.100-.300M23.700 16.300c1.300-.900 2.900-.800 4 .300" },
  writing: { mouth: "M17.200 27.800c1.700.500 3.500.500 5.200 0", brows: "M12.300 17.300c1.300-.600 2.700-.600 4 0M23.600 17.300c1.300-.600 2.700-.600 4 0" },
};

/** A pupil, in a few strokes of a pencil. */
export function PupilFace({ mood = "puzzled", size = 34 }: { mood?: keyof typeof FACES; size?: number }) {
  const face = FACES[mood];
  return (
    <svg className={`pupil-face ${mood}`} viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
      <path className="skin" d="M20.300 6.900c8.600-.200 14.200 6 13.900 14.100-.300 8.200-6 14-14.300 13.900C11.500 34.800 5.900 29 6 20.900 6.100 13 11.700 7.100 20.300 6.900Z" />
      <path d="M12.500 9.900c-.900-3 .800-6 3.500-6.300 2.200-.200 3.300 1.500 2.500 3.300M18.700 6.700c.300-3.500 3.300-5.400 5.900-4.300 2.100.900 2.200 3.200.500 4.300M25.400 7.600c1.600-2.300 4.600-2.500 6-.600 1.200 1.700.200 3.600-1.600 3.700" />
      <path d={face.brows} />
      <g className="eyes"><circle cx="14.700" cy="21" r="1.500" /><circle cx="25.300" cy="21" r="1.500" /></g>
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
          <h3>{name}'s quiz</h3>
          <p>{paper.concept}, taught by you</p>
        </div>
        <span className="pupil-score" aria-hidden="true" >{right}/{all}<PenRing /></span>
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
