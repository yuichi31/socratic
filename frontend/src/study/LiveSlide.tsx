// A slide drawn in the page instead of shown as a picture: sharp at any size, in the student's colours, and alive.
// It draws itself the first time it is seen, its values can be moved, and its curve can be guessed before it is shown.

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { show } from "../slides/formula";
import { mountSlide, slideFonts, type GuessResult, type SlideHandle } from "../slides/engine";
import { SLIDE_W, type SlideSpec, type Value } from "../slides/types";
import "../slides/slides.css";
import { lessMotion, useLeaving } from "../ui/motion";

const specs = new Map<string, Promise<SlideSpec | null>>();

/** What a slide is drawn from; null when it has to be shown as a picture. Fetched once. */
export function loadSpec(url: string): Promise<SlideSpec | null> {
  let spec = specs.get(url);
  if (!spec) {
    spec = fetch(url).then((r) => (r.ok ? (r.json() as Promise<SlideSpec>) : null)).catch(() => null);
    specs.set(url, spec);
    void spec.then((s) => s === null && specs.delete(url)); // ask again next time: it may only have been offline
  }
  return spec;
}

/** Slides whose entrance has played in this sitting. */
const seen = new Set<string>();

export interface LiveControls {
  knobs: Value[];
  values: Record<string, number>;
  set: (id: string, value: number) => void;
  settle: () => void;
  canGuess: boolean;
  guessing: boolean;
  guessed: boolean;
  guess: () => void;
  stopGuess: () => void;
}

export function LiveSlide({ url, spec, direction, moved, onControls, onExplored, onGuess }: {
  url: string;
  spec: SlideSpec;
  direction: "forward" | "back";
  /** The tutor moved a value: { id, to } and a count that changes with every move. */
  moved: { id: string; to: number; n: number } | null;
  onControls: (controls: LiveControls | null) => void;
  onExplored: (values: Record<string, number>, reading: string) => void;
  onGuess: (result: GuessResult) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const slide = useRef<SlideHandle | null>(null);
  const [ready, setReady] = useState(false);
  const [values, setValues] = useState<Record<string, number>>({});
  const [mode, setMode] = useState<"" | "guessing" | "guessed">("");
  const told = useRef({ onExplored, onGuess });
  told.current = { onExplored, onGuess };
  useLeaving(frame);

  useLayoutEffect(() => {
    const box = frame.current!, inner = host.current!;
    const fit = () => (inner.style.transform = `scale(${box.clientWidth / SLIDE_W})`);
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    let current = true;
    void slideFonts().then(() => {
      if (!current || !host.current) return; // gone already, on a quick flip through
      const first = !seen.has(url);
      seen.add(url);
      const made = mountSlide(host.current, spec, { live: true, enter: first && !lessMotion() });
      slide.current = made;
      made.onMove = (now, settled) => {
        setValues(now);
        if (settled) told.current.onExplored(now, reading(host.current!));
      };
      setValues(Object.fromEntries(made.knobs.map((k) => [k.id, k.value])));
      setReady(true);
    });
    return () => {
      current = false;
      const gone = slide.current;
      slide.current = null;
      queueMicrotask(() => gone?.destroy()); // after useLeaving has taken its copy, or an empty slide would leave
    };
  }, [url, spec]);

  useEffect(() => {
    if (moved && slide.current?.knobs.some((k) => k.id === moved.id)) slide.current.set({ [moved.id]: moved.to }, !lessMotion());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per move
  }, [moved?.n, ready]);

  useEffect(() => {
    const s = slide.current;
    if (!ready || !s) return;
    onControls({
      knobs: s.knobs, values, canGuess: s.canGuess, guessing: mode === "guessing", guessed: mode === "guessed",
      set: (id, value) => {
        s.set({ [id]: value });
        setValues((v) => ({ ...v, [id]: value }));
      },
      settle: () => told.current.onExplored(values, reading(host.current!)),
      guess: () => {
        setMode("guessing");
        s.guess((result) => {
          setMode("guessed");
          told.current.onGuess(result);
        });
      },
      stopGuess: () => {
        s.stopGuess();
        setMode("");
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when what the controls show has changed
  }, [ready, values, mode]);
  useEffect(() => () => onControls(null), []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={frame} className={`live-slide ${direction}`} aria-label={mode === "guessing" ? "Draw the curve you expect" : undefined}>
      <div ref={host} className="s-live" />
    </div>
  );
}

/** What the figure says now, for the tutor: its labels with numbers in them. */
function reading(host: HTMLElement): string {
  const labels = [...host.querySelectorAll<HTMLElement>(".s-label[data-anchor], .s-note mark")].map((n) => n.innerText.replace(/\s+/g, " ").trim());
  return [...new Set(labels.filter((t) => /\d/.test(t)))].join("; ").slice(0, 380);
}

/** The row under a live slide: a slider for each value, and the offer to draw before seeing. */
export function SlideKnobs({ controls }: { controls: LiveControls }) {
  const { knobs, values, guessing, guessed, canGuess } = controls;
  if (guessing) {
    return (
      <div className="knobs">
        <span className="knob-say">Drag across the axes to draw what you expect.</span>
        <button type="button" className="link" onClick={controls.stopGuess}>Show me instead</button>
      </div>
    );
  }
  return (
    <div className="knobs">
      {!guessed && knobs.map((k) => (
        <label key={k.id} className="knob">
          <span className="knob-name">{k.label || k.id}</span>
          <input
            type="range" min={k.min} max={k.max} step={k.step ?? (k.max! - k.min!) / 100} value={values[k.id] ?? k.value}
            style={{ "--done": `${(((values[k.id] ?? k.value) - k.min!) / (k.max! - k.min!)) * 100}%` } as CSSProperties}
            onChange={(e) => controls.set(k.id, Number(e.target.value))} onPointerUp={controls.settle} onKeyUp={controls.settle}
          />
          <output className="tabular">{show(values[k.id] ?? k.value, k.format)}</output>
        </label>
      ))}
      {canGuess && <button type="button" className={guessed ? "btn compact" : "link"} onClick={guessed ? controls.stopGuess : controls.guess}>{guessed ? "Clear my guess" : "Draw your guess first"}</button>}
    </div>
  );
}
