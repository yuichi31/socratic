// Copies the voice-activity-detection runtime files into public/vad/ so Vite
// serves them at /vad/. Runs automatically before `npm run dev` and `npm run build`.
//   - Silero VAD model + audio worklet   (from @ricky0123/vad-web)
//   - ONNX Runtime WebAssembly backend   (from onnxruntime-web)
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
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
console.log(`VAD assets copied to ${out}`);
