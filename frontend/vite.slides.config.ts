import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { defineConfig } from "vite";

// The slide engine as one script and one stylesheet, for the page the server photographs. The result is kept in the
// repository (backend/authoring/engine), so building lectures never needs Node; test:engine fails when it is stale.

const here = import.meta.dirname;
const source = resolve(here, "src/slides");
const target = resolve(here, "../backend/authoring/engine");

export function sourceHash(): string {
  const files = (readdirSync(source, { recursive: true }) as string[]).filter((f) => /\.(ts|css)$/.test(f) && !f.includes(".test.")).map((f) => f.replaceAll("\\", "/")).sort();
  const hash = createHash("sha256");
  for (const f of files) hash.update(f).update(readFileSync(join(source, f), "utf8").replaceAll("\r\n", "\n"));
  return hash.digest("hex").slice(0, 16);
}

export default defineConfig({
  publicDir: false,
  plugins: [{ name: "stamp", closeBundle: () => writeFileSync(join(target, "SOURCE"), `${sourceHash()}\n`) }],
  build: {
    outDir: target,
    emptyOutDir: true,
    assetsInlineLimit: () => true,
    cssCodeSplit: false,
    lib: { entry: resolve(source, "still.ts"), formats: ["iife"], name: "slideEngine", fileName: () => "slides.js", cssFileName: "slides" },
  },
});
