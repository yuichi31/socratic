import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { segments, type Segment } from "./segments";
import { delays, markShown, pieces, queue, wordsShown } from "./words";

type ToMathML = (tex: string) => string;
let renderer: ToMathML | null = null;

/** Temml turns LaTeX into MathML, which the browser draws itself. Loaded the first time a formula appears. */
async function loadRenderer(): Promise<ToMathML> {
  if (!renderer) {
    const { default: temml } = await import("temml");
    renderer = (tex) => temml.renderToString(tex, { throwOnError: false });
  }
  return renderer;
}

function MathText({ tex }: { tex: string }) {
  const [html, setHtml] = useState<string | null>(() => renderer?.(tex) ?? null);
  useEffect(() => {
    let current = true;
    loadRenderer().then((render) => current && setHtml(render(tex))).catch(() => undefined);
    return () => {
      current = false;
    };
  }, [tex]);
  // Temml escapes its input and emits only MathML elements.
  return html ? <span dangerouslySetInnerHTML={{ __html: html }} /> : <code>{tex}</code>;
}

function draw(kind: Segment["kind"], text: string): ReactNode {
  if (kind === "code") return <code>{text}</code>;
  if (kind === "bold") return <strong>{text}</strong>;
  if (kind === "math") return <MathText tex={text} />;
  return text;
}

/** One line of text with `code`, **bold** and $math$. */
export function RichText({ text }: { text: string }) {
  return <>{segments(text).map((s, i) => <Fragment key={i}>{draw(s.kind, s.text)}</Fragment>)}</>;
}

/** The same, for a reply that is still being said: each new word soaks in after the one before it.
 *  `id` names the reply and `from` is how many of its words come before this text. */
export function InkText({ text, id, from = 0 }: { text: string; id: string; from?: number }) {
  const when = useRef(new Map<number, number>()); // decided once per word, so nothing starts over
  const parts = pieces(text);
  const total = from + parts.filter((p) => p.word !== null).length;
  const seen = Math.max(from, wordsShown(id), ...[...when.current.keys()].map((n) => n + 1));
  for (const [word, ms] of queue(id, delays(total, seen), performance.now())) when.current.set(word, ms);
  useEffect(() => markShown(id, total), [id, total]);
  return (
    <>
      {parts.map((p, i) => {
        if (p.kind === "space") return p.text;
        const ms = when.current.get(from + p.word!);
        return <span key={i} className={ms === undefined ? undefined : "ink-in"} style={ms ? { animationDelay: `${ms}ms` } : undefined}>{draw(p.kind, p.text)}</span>;
      })}
    </>
  );
}
