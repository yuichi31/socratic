// The lecture without a tutor: live slides, what the tutor would have said, and questions to answer before looking.
// Everything is in this one file, so it works on a plane.

import { useCallback, useEffect, useState } from "react";
import type { ItemSubmission, PublicItem } from "../api";
import { IconChevronLeft, IconChevronRight, IconMoon, IconSun, IconVolume } from "../components/Icons";
import { LiveSlide, SlideKnobs, type LiveControls } from "../study/LiveSlide";
import { QuizItem } from "../study/QuizItem";
import { SlideStrip } from "../study/SlideStrip";
import { plural } from "../study/text";
import { InkText, RichText } from "../text/RichText";
import { isTyping } from "../ui/controls";
import { Marker } from "../ui/Marker";
import { readProgress, clampAt, spoken, type OfflineLecture, type OfflineSlide, type Progress } from "./lecture";

/** Storage is a convenience: a file opened from disk may not have any. */
const stored = (key: string, value?: string): string | null => {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch {
    /* blocked */
  }
  return null;
};
const voices = () => ("speechSynthesis" in window ? speechSynthesis.getVoices().filter((v) => v.localService && v.lang.startsWith("en")) : []);

export function Offline({ lecture }: { lecture: OfflineLecture }) {
  const key = `socratic:offline:${lecture.id}`;
  const [{ at, marks }, setProgress] = useState<Progress>(() => readProgress(lecture, stored(key)));
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const [dark, setDark] = useState(() => (stored("socratic:offline:theme") ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark");
  const [aloud, setAloud] = useState(false);
  const [canSpeak, setCanSpeak] = useState(() => voices().length > 0);
  useEffect(() => void stored(key, JSON.stringify({ at, marks })), [key, at, marks]);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    stored("socratic:offline:theme", dark ? "dark" : "light");
  }, [dark]);
  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    const heard = () => setCanSpeak(voices().length > 0); // browsers find them a moment late
    speechSynthesis.addEventListener("voiceschanged", heard);
    return () => speechSynthesis.removeEventListener("voiceschanged", heard);
  }, []);
  const hush = () => "speechSynthesis" in window && speechSynthesis.cancel();
  const say = useCallback((text: string) => {
    if (!aloud) return;
    hush();
    const words = new SpeechSynthesisUtterance(spoken(text));
    words.voice = voices()[0] ?? null;
    speechSynthesis.speak(words);
  }, [aloud]);

  const go = useCallback((to: number) => {
    hush();
    setDirection(to < at ? "back" : "forward");
    setProgress((p) => ({ ...p, at: clampAt(to, lecture) }));
  }, [at, lecture]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "ArrowRight" || e.key === "PageDown") go(at + 1);
      else if (e.key === "ArrowLeft" || e.key === "PageUp") go(at - 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, at]);

  const { slides, chapters } = lecture;
  const slide = slides[at];
  const chapter = chapters.find((c) => at >= c.first && at <= c.last);
  return (
    <div className="lesson-file">
      <header className="study-head">
        <div className="crumbs"><h1 className="crumb">{lecture.title}</h1>{chapter && <span className="study-chapter">{chapter.title}</span>}</div>
        <span className="spacer" />
        {canSpeak && <button type="button" className="icon-btn" aria-label="Read explanations aloud" title="Read explanations aloud" aria-pressed={aloud} onClick={() => { hush(); setAloud(!aloud); }}><IconVolume size={18} /></button>}
        <button type="button" className="icon-btn" aria-label={dark ? "Light theme" : "Dark theme"} title={dark ? "Light theme" : "Dark theme"} onClick={() => setDark(!dark)}>{dark ? <IconSun size={18} /> : <IconMoon size={18} />}</button>
      </header>
      {slide ? (
        <main className="offline-lesson">
          <Picture key={at} slide={slide} name={`slide ${at + 1}`} direction={direction} />
          <Side key={`side ${at}`} slide={slide} name={`slide ${at + 1}`} mark={marks[at]} onMark={(m) => setProgress((p) => ({ ...p, marks: { ...p.marks, [at]: m } }))} say={say} />
        </main>
      ) : at < 0 ? <Opening lecture={lecture} onStart={() => go(0)} /> : <End lecture={lecture} marks={marks} onGo={go} onAgain={() => setProgress({ at: 0, marks: {} })} />}
      <footer className="offline-foot">
        <div className="slide-controls with-strip"><div className="slide-way">
          <button type="button" className="icon-btn" aria-label="Back" disabled={at < 0} onClick={() => go(at - 1)}><IconChevronLeft size={18} /></button>
          <SlideStrip chapters={chapters} index={at} total={slides.length} onGo={go} />
          <span className="slide-count">{slide ? `${at + 1} of ${slides.length}` : plural(slides.length, "slide")}</span>
          <button type="button" className="icon-btn" aria-label="Next" disabled={at >= slides.length} onClick={() => go(at + 1)}><IconChevronRight size={18} /></button>
        </div></div>
      </footer>
    </div>
  );
}

function Picture({ slide, name, direction }: { slide: OfflineSlide; name: string; direction: "forward" | "back" }) {
  const [controls, setControls] = useState<LiveControls | null>(null);
  const [guess, setGuess] = useState<number | null>(null);
  return (
    <section className="offline-slide" aria-label="Slide">
      <div className="slide-frame"><div className="slide-pic">
        {slide.spec
          ? <LiveSlide url={name} spec={slide.spec} direction={direction} moved={null} onControls={setControls} onExplored={() => undefined} onGuess={(g) => setGuess(g.close)} />
          : slide.image ? <img className="slide-img" src={slide.image} alt={slide.headline} /> : <div className="slide-blank">{slide.headline}</div>}
      </div></div>
      {controls && (controls.knobs.length > 0 || controls.canGuess) && <SlideKnobs controls={controls} />}
      {guess !== null && <p className="offline-guess" role="status">Your guess matched about {Math.round(guess * 100)}%.</p>}
    </section>
  );
}

function Side({ slide: s, name, mark, onMark, say }: { slide: OfflineSlide; name: string; mark?: "had" | "missed"; onMark: (mark: "had" | "missed") => void; say: (text: string) => void }) {
  const [explained, setExplained] = useState(!s.ask); // nothing to work out first
  const [asked, setAsked] = useState(false);
  const [shown, setShown] = useState(false);
  const [mine, setMine] = useState("");
  const words = s.say.join(" ");
  return (
    <section className="offline-side" aria-label="Explanation and questions">
      {explained && <div className="say tutor"><p><InkText id={`${name} say`} text={words} /></p></div>}
      {!explained && words && <div className="starters">
        <button type="button" className="btn" onClick={() => { setExplained(true); say(words); }}>Explain this slide</button>
        {s.ask && !asked && <button type="button" className="btn" onClick={() => setAsked(true)}>Ask me something first</button>}
      </div>}
      {s.ask && (explained || asked || !words) && (
        <div className="offline-ask">
          <p className="asked markable"><Marker on={!shown} wait={explained ? 600 : 200}><RichText text={s.ask} /></Marker></p>
          {!shown ? (
            <>
              <textarea className="field quiz-text" rows={3} value={mine} aria-label="Your answer" placeholder="Answer before you look" onChange={(e) => setMine(e.target.value)} />
              <button type="button" className="btn primary" onClick={() => { setShown(true); say(s.answer); }}>Show the answer</button>
            </>
          ) : (
            <>
              {mine.trim() && <p className="say student">{mine}</p>}
              <div className="say tutor"><p><InkText id={`${name} answer`} text={s.answer} /></p></div>
              <div className="row-actions" role="group" aria-label="How did you do?">
                <button type="button" className="btn compact" aria-pressed={mark === "had"} onClick={() => onMark("had")}>I had it</button>
                <button type="button" className="btn compact" aria-pressed={mark === "missed"} onClick={() => onMark("missed")}>Not quite</button>
              </div>
            </>
          )}
        </div>
      )}
      {s.checks.map((item) => <Check key={item.id + item.prompt} item={item} />)}
      {s.notes.length > 0 && <details className="offline-notes"><summary>Your notes</summary><ul>{s.notes.map((n) => <li key={n}><RichText text={n} /></li>)}</ul></details>}
    </section>
  );
}

function Check({ item }: { item: PublicItem }) {
  const [answer, setAnswer] = useState<ItemSubmission>();
  const [done, setDone] = useState(false);
  const right = answer?.choice === item.correct;
  return (
    <section className={done ? "quiz done" : "quiz"} aria-label="Quiz question">
      <QuizItem item={item} answer={answer} onAnswer={setAnswer} open={!done}
        grade={done ? { item_id: item.id, score: Number(right), verdict: right ? "correct" : "incorrect", feedback: "", misconception_id: null } : null} />
      {!done && <div className="quiz-actions"><button type="button" className="btn compact primary" disabled={answer?.choice === undefined} onClick={() => setDone(true)}>Check</button></div>}
    </section>
  );
}

function Opening({ lecture: l, onStart }: { lecture: OfflineLecture; onStart: () => void }) {
  return (
    <main className="offline-page"><div className="intake-stage">
      <h1>{l.hook || l.title}</h1>
      {l.idea && <p className="lead">{l.idea}</p>}
      <button type="button" className="btn primary large" autoFocus onClick={onStart}>Start</button>
      {l.before.length > 0 && (
        <section className="refreshers">
          <h2>Can you answer these?</h2>
          {l.before.map((b) => <details key={b.concept}><summary><RichText text={b.ask || b.concept} /></summary><p><RichText text={b.refresher} /></p></details>)}
        </section>
      )}
    </div></main>
  );
}

function End({ lecture: l, marks, onGo, onAgain }: { lecture: OfflineLecture; marks: Progress["marks"]; onGo: (at: number) => void; onAgain: () => void }) {
  const had = Object.values(marks).filter((m) => m === "had").length, missed = Object.entries(marks).filter(([, m]) => m === "missed").map(([i]) => Number(i));
  return (
    <main className="offline-page"><div className="intake-stage">
      <h1>That's the lecture.</h1>
      <p className="lead">{had + missed.length ? `You had ${had} of ${plural(had + missed.length, "question")}.` : "The questions on the slides are where it sticks."}</p>
      {missed.length > 0 && (
        <section className="refreshers">
          <h2>Worth another look</h2>
          {missed.map((i) => <details key={i}><summary><RichText text={l.slides[i].ask} /></summary><p><RichText text={l.slides[i].answer} /> <button type="button" className="link" onClick={() => onGo(i)}>Back to slide {i + 1}</button></p></details>)}
        </section>
      )}
      <button type="button" className="btn" onClick={onAgain}>Start again</button>
    </div></main>
  );
}
