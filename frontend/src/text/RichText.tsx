import { useEffect, useState } from "react";
import { segments } from "./segments";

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

/** One line of text with `code`, **bold** and $math$. */
export function RichText({ text }: { text: string }) {
  return (
    <>
      {segments(text).map((s, i) => {
        if (s.kind === "code") return <code key={i}>{s.text}</code>;
        if (s.kind === "bold") return <strong key={i}>{s.text}</strong>;
        if (s.kind === "math") return <MathText key={i} tex={s.text} />;
        return s.text;
      })}
    </>
  );
}
