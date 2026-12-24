// Splits a line of tutor or quiz text into plain text, `code`, **bold** and $math$. Pure; tested.

export type Segment = { kind: "text" | "code" | "bold" | "math"; text: string };

// $...$ only counts as math when it doesn't look like money: no space inside the dollars, no digit after them.
const PATTERN = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g;

export function segments(text: string): Segment[] {
  const out: Segment[] = [];
  let at = 0;
  for (const match of text.matchAll(PATTERN)) {
    const start = match.index ?? 0;
    if (start > at) out.push({ kind: "text", text: text.slice(at, start) });
    const [whole, code, bold, math] = match;
    if (code !== undefined) out.push({ kind: "code", text: code });
    else if (bold !== undefined) out.push({ kind: "bold", text: bold });
    else out.push({ kind: "math", text: math });
    at = start + whole.length;
  }
  if (at < text.length) out.push({ kind: "text", text: text.slice(at) });
  return out;
}
