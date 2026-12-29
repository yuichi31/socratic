// Space is chosen, not guessed: every padding, margin and gap in the app's styles is one of a few sizes, or a token
// whose job is written down in tokens.css.

import { describe, expect, it } from "vitest";

const files = import.meta.glob(["./*.css", "../offline/*.css"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const SIZES = [0, 0.125, 0.25, 0.5, 0.75, 1, 1.5, 2];

describe("spacing", () => {
  it.each(Object.keys(files))("%s keeps to the scale", (name) => {
    const odd = [...files[name].matchAll(/(?<![\w-])(?:padding|margin|gap|(?:row|column)-gap|(?:padding|margin)-[a-z-]+)\s*:\s*([^;}]+)/g)]
      .filter(([, value]) => [...value.matchAll(/(?<![\w.])-?(\d*\.?\d+)rem/g)].some(([, n]) => !SIZES.includes(Number(n))))
      .map(([all]) => all);
    expect(odd).toEqual([]);
  });
});
