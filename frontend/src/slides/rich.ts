// Text on a slide: **bold**, ==highlighter==, `code`, $maths$ and live numbers, built as DOM nodes (never as HTML
// from the model, except MathML that Temml made).

import temml from "temml";
import { show, type Formulas, type Scope } from "./formula";
import type { Rich } from "./types";

export type Values = { formulas: Formulas; scope: Scope; formats?: Readonly<Record<string, string>> };

const LIVE = /<<\s*([^|<>]*(?:[<>]=?[^|<>]+)*?)\s*(?:\|\s*([^<>]*?)\s*)?>>/g;
const PIECES = /`([^`\n]+)`|\*\*(.+?)\*\*|==(.+?)==|\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)|(?<![\w*])\*([^*\s](?:[^*]*[^*\s])?)\*(?![\w*])/g;
/** Two prices in one sentence are not a formula. */
const MATHS = /[\\^_={}<>+*/|]|^[A-Za-zα-ωΑ-Ω]{1,2}$/;

/** A number and its unit stay on one line. */
const whole = (text: Rich) => String(text ?? "").replace(/(\d|>>) (?=(?:[mµn]?s|[kKMGT]?B|[kcm]?m|kg|h|min|bn|m|k)\b)/g, "$1\u00a0");

/** Fill in the live numbers. */
export function fill(text: Rich, v: Values): string {
  return whole(text).replace(/\$(?=<<[^<>]*\|\s*\$)/g, "").replace(LIVE, (_all, expr: string, format?: string) => show(v.formulas.value(expr, v.scope), format ?? v.formats?.[expr.trim()]))
    .replace(/(\d[\d,.]*[ \u00a0]([a-z]{2,}))[ \u00a0]\2\b/gi, "$1") // "<<n|0 tokens>> tokens"
    .replace(/(\d) per ?cent\b/g, "$1%")
    .replace(/(^|[\s(])=([^=\s](?:[^=]*[^=\s])?)=(?=$|[\s.,;:!?)])/g, "$1==$2=="); // a highlight with one sign too few
}

/** The same inside a formula, where $ and % are commands. */
export function fillTex(tex: string, v: Values): string {
  return fill(tex.trim().replace(/^\$+|\$+$/g, ""), v).replace(/(?<!\\)([$%])/g, "\\$1").replace(/−/g, "-").replace(/(?:\\(?:text|mathrm|operatorname)\{ncdf\}|\\?\bncdf\b)/g, "N");
}

export function mathml(tex: string, block = false): string {
  return temml.renderToString(tex, { throwOnError: false, displayMode: block, trust: false });
}

export function maths(tex: string, block = false): HTMLElement {
  const out = document.createElement("span");
  out.className = "s-math";
  out.innerHTML = mathml(tex, block); // Temml escapes its input and emits only MathML
  return out;
}

export function rich(text: Rich, v: Values): DocumentFragment {
  const out = document.createDocumentFragment();
  const add = (source: string, into: Node) => {
    let at = 0;
    for (const m of source.matchAll(PIECES)) {
      const [whole, code, bold, mark, tex, slant] = m;
      if (tex !== undefined && !MATHS.test(tex)) continue;
      if (m.index > at) into.appendChild(document.createTextNode(source.slice(at, m.index)));
      at = m.index + whole.length;
      if (tex !== undefined) into.appendChild(maths(tex));
      else if (code !== undefined) into.appendChild(document.createElement("code")).textContent = code;
      else if (bold !== undefined) add(bold, into.appendChild(document.createElement("strong")));
      else if (slant !== undefined) add(slant, into.appendChild(document.createElement("em")));
      else add(mark, into.appendChild(document.createElement("mark")));
    }
    if (at < source.length) into.appendChild(document.createTextNode(source.slice(at)));
  };
  add(fill(text, v), out);
  return out;
}

/** The same as plain words, for names and measuring. */
export function plain(text: Rich, v: Values): string {
  return fill(text, v).replace(/\*\*|==|`|(?<!\w)\*(?=\S)|(?<=\S)\*(?!\w)/g, "").replace(/\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g, (all, tex: string) => (MATHS.test(tex) ? tex.replace(/\\[a-z]+|[{}\\]/gi, "") : all));
}
