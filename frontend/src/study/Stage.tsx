// The slide: the picture itself, what is drawn on it, and moving between slides.

import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { api, type Chapter, type ExtraSlideInfo } from "../api";
import type { SlideAnnotation } from "../protocol";
import { extrasAfter } from "../extraSlides";
import { withVersion } from "../slideRedo";
import type { GuessResult } from "../slides/engine";
import type { SlideSpec } from "../slides/types";
import { SlideAnnotator } from "../components/SlideAnnotator";
import { Leaving } from "../ui/Leaving";
import { useLeaving } from "../ui/motion";
import { IconChevronLeft, IconChevronRight } from "../components/Icons";
import { LiveSlide, loadSpec, SlideKnobs, type LiveControls } from "./LiveSlide";

interface StageProps {
  projectId: string;
  index: number;
  total: number;
  /** Bumped when a slide was redrawn, so the browser fetches the new picture. */
  versions: Record<number, number>;
  headline: string;
  /** It can be drawn here from its spec instead of shown as a picture. */
  live: boolean;
  moved: { id: string; to: number; n: number } | null;
  onExplored: (values: Record<string, number>, reading: string) => void;
  onGuess: (result: GuessResult) => void;
  /** The slide isn't drawn yet. */
  pending: boolean;
  /** Answering from memory: cover the slide. */
  covered: boolean;
  extras: ExtraSlideInfo[];
  openExtra: ExtraSlideInfo | null;
  onOpenExtra: (extraId: string) => void;
  onCloseExtra: () => void;
  annotations: SlideAnnotation[];
  onClearAnnotations: () => void;
  annotating: boolean;
  onStopAnnotating: () => void;
  onSendAnnotation: (png: Blob, summary?: string) => Promise<void> | void;
  /** Seconds until the tutor moves on by itself. */
  countdown: number | null;
  onStay: () => void;
  onAdvance: () => void;
}

export const slideSrc = (projectId: string, index: number, versions: Record<number, number>) =>
  withVersion(api.slideUrl(projectId, index), versions[index] ?? 0);

export function Stage(p: StageProps) {
  const imgRef = useRef<HTMLImageElement>(null);
  const before = useRef(p.index);
  const [ratio, setRatio] = useState(16 / 9); // of this deck's slides, once one has loaded
  const direction = p.index >= before.current ? "forward" : "back";
  useEffect(() => {
    before.current = p.index;
  }, [p.index]);

  // The neighbours are fetched early so a flip is instant.
  useEffect(() => {
    for (const i of [p.index + 1, p.index - 1]) {
      if (i < 0 || i >= p.total || p.pending) continue;
      new Image().src = slideSrc(p.projectId, i, p.versions);
      if (p.live) void loadSpec(specSrc(p.projectId, i, p.versions));
    }
  }, [p.projectId, p.index, p.total, p.versions, p.pending, p.live]);

  const specUrl = p.pending && !p.openExtra ? null
    : p.openExtra ? api.extraSpecUrl(p.projectId, p.openExtra.extra_id)
    : p.live ? specSrc(p.projectId, p.index, p.versions) : null;
  const spec = useSpec(specUrl);
  const [controls, setControls] = useState<LiveControls | null>(null);

  const here = extrasAfter(p.extras, p.index);
  const label = p.openExtra && here.find((x) => x.extra.extra_id === p.openExtra?.extra_id)?.label;

  return (
    <div className="stage">
      <div className="slide-frame" style={{ "--ratio": ratio } as CSSProperties}>
        {p.covered ? (
          <div className="slide-blank">Answer from memory.</div>
        ) : p.pending && !p.openExtra ? (
          <div className="slide-blank" role="status"><span className="spinner" /> Slide {p.index + 1} is still being drawn</div>
        ) : (
          <div className="slide-pic">
          {spec && specUrl && (
            <LiveSlide key={specUrl} url={specUrl} spec={spec} direction={direction} moved={p.moved} onControls={setControls}
              onExplored={p.onExplored} onGuess={p.onGuess} />
          )}
          <SlidePicture
            imgRef={imgRef} behind={spec !== null} key={`${p.index}:${p.openExtra?.extra_id ?? ""}`} direction={direction} onRatio={setRatio}
            src={p.openExtra ? api.extraSlideUrl(p.projectId, p.openExtra.extra_id) : slideSrc(p.projectId, p.index, p.versions)}
            alt={p.openExtra ? `Extra slide ${label}: ${p.openExtra.title}` : `Slide ${p.index + 1}: ${p.headline}`}
          /></div>
        )}
        {!p.pending && !p.covered && (
          <SlideAnnotator
            active={p.annotating} slideIndex={p.index} imgRef={imgRef} professorAnnotations={p.annotations}
            onClearProfessorAnnotations={p.onClearAnnotations} onSend={p.onSendAnnotation} onClose={p.onStopAnnotating}
          />
        )}
        {p.countdown !== null && (
          <Leaving className="stage-note" role="status">
            Next slide in {p.countdown}
            <button type="button" className="link" onClick={p.onStay}>Stay here</button>
            <button type="button" className="link" onClick={p.onAdvance}>Go now</button>
          </Leaving>
        )}
      </div>
      {controls && !p.covered && (controls.knobs.length > 0 || controls.canGuess) && <SlideKnobs controls={controls} />}
      {here.length > 0 && (
        <div className="extras">
          {p.openExtra && <button type="button" className="link" onClick={p.onCloseExtra}>Back to slide {p.index + 1}</button>}
          {here.map(({ extra, label: name }) => extra.extra_id !== p.openExtra?.extra_id && (
            <button key={extra.extra_id} type="button" className="link" onClick={() => p.onOpenExtra(extra.extra_id)}>
              {name}: {extra.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const specSrc = (projectId: string, index: number, versions: Record<number, number>) =>
  withVersion(api.slideSpecUrl(projectId, index), versions[index] ?? 0);

/** null: show the picture. undefined: not known yet, so neither is shown. */
function useSpec(url: string | null): SlideSpec | null | undefined {
  const [found, setFound] = useState<{ url: string; spec: SlideSpec | null } | null>(null);
  useEffect(() => {
    let current = true;
    if (url) void loadSpec(url).then((spec) => current && setFound({ url, spec }));
    return () => {
      current = false;
    };
  }, [url]);
  return url === null ? null : found?.url === url ? found.spec : undefined;
}

/** One slide as a picture. It is drawn over the slide it replaces, in the direction of travel. */
function SlidePicture({ imgRef, behind, direction, src, alt, onRatio }: {
  /** The live slide covers it; it stays for marking up and sending. */
  behind: boolean;
  imgRef: RefObject<HTMLImageElement>; direction: "forward" | "back"; src: string; alt: string; onRatio: (ratio: number) => void;
}) {
  useLeaving(imgRef);
  const measure = (img: HTMLImageElement) => img.naturalHeight > 0 && onRatio(img.naturalWidth / img.naturalHeight);
  return <img ref={imgRef} className={`slide-img ${direction}${behind ? " behind" : ""}`} src={src} alt={alt} onLoad={(e) => measure(e.currentTarget)} />;
}

const MOST_NUMBERS = 30; // more slides than this and the cells are too narrow for numbers

/** Every slide as a cell, in groups of one chapter. The arrow keys move along it, as everywhere in a lesson. */
export function SlideStrip({ chapters, index, total, onGo }: {
  chapters: Chapter[]; index: number; total: number; onGo: (slide: number) => void;
}) {
  if (total <= 1) return null;
  const spans = chapters.length
    ? chapters.map((c) => ({ title: c.title, first: c.slide_range[0], last: c.slide_range[1] }))
    : [{ title: "Slides", first: 0, last: total - 1 }];
  return (
    <nav className={total > MOST_NUMBERS ? "slide-strip tight" : "slide-strip"} aria-label="Slides">
      {spans.map((c) => (
        <span key={c.first} role="group" aria-label={c.title} title={c.title} style={{ flex: c.last - c.first + 1 }}>
          {Array.from({ length: c.last - c.first + 1 }, (_, n) => c.first + n).map((i) => (
            <button key={i} type="button" className="num" tabIndex={i === index ? 0 : -1} aria-label={`Slide ${i + 1}`} aria-current={i === index ? "step" : undefined} onClick={() => onGo(i)}>
              <span aria-hidden="true">{i + 1}</span>
            </button>
          ))}
        </span>
      ))}
    </nav>
  );
}

export function SlideControls({ index, total, onGo, canExplain, onExplain, onFinish, children }: {
  index: number; total: number; onGo: (slide: number) => void;
  canExplain: boolean; onExplain: () => void; onFinish: () => void; children: ReactNode;
}) {
  const last = index >= total - 1;
  return (
    <div className="slide-controls">
      <button type="button" className="icon-btn" aria-label="Previous slide" title="Previous slide (←)" disabled={index <= 0} onClick={() => onGo(index - 1)}>
        <IconChevronLeft size={18} />
      </button>
      <span className="slide-count tabular">{index + 1} of {total}</span>
      {last ? (
        <button type="button" className="btn compact" onClick={onFinish}>Finish</button>
      ) : (
        <button type="button" className="icon-btn" aria-label="Next slide" title="Next slide (→)" onClick={() => onGo(index + 1)}>
          <IconChevronRight size={18} />
        </button>
      )}
      <button type="button" className="btn compact" disabled={!canExplain} onClick={onExplain}>Explain this slide</button>
      {children}
    </div>
  );
}
