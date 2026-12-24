// Copies files that libraries load at run time into public/: Excalidraw's fonts (excalidraw/), and the
// voice-activity-detection runtime (vad/) so Vite
// serves them. Runs automatically before `npm run dev` and `npm run build`.
//   - Silero VAD model + audio worklet   (from @ricky0123/vad-web)
//   - ONNX Runtime WebAssembly backend   (from onnxruntime-web)
import { copyFileSync, cpSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "public", "vad");
mkdirSync(out, { recursive: true });

const vadDist = join(root, "node_modules", "@ricky0123", "vad-web", "dist");
for (const file of ["vad.worklet.bundle.min.js", "silero_vad_v5.onnx", "silero_vad_legacy.onnx"]) {
  copyFileSync(join(vadDist, file), join(out, file));
}
const ortDist = join(root, "node_modules", "onnxruntime-web", "dist");
for (const file of readdirSync(ortDist).filter((f) => /^ort-wasm.*\.(wasm|mjs)$/.test(f))) {
  copyFileSync(join(ortDist, file), join(out, file));
}

// Excalidraw's handwriting fonts, so the sketchpad looks right offline (it would fetch them from a CDN).
// Xiaolai, its Chinese font, is 12 MB and only loads for Chinese text: it stays on the CDN.
const fonts = join(root, "node_modules", "@excalidraw", "excalidraw", "dist", "prod", "fonts");
const fontsOut = join(root, "public", "excalidraw", "fonts");
for (const family of readdirSync(fonts).filter((f) => f !== "Xiaolai")) {
  cpSync(join(fonts, family), join(fontsOut, family), { recursive: true });
}
console.log(`VAD assets copied to ${out}`);
