import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The offline lecture's player: one script and one stylesheet, fonts included, beside the built app. The server puts
// both into the file it hands out (backend/authoring/offline.py).

const here = import.meta.dirname;

export default defineConfig({
  publicDir: false,
  plugins: [react()],
  define: { "process.env.NODE_ENV": '"production"' },
  build: {
    outDir: resolve(here, "dist/offline"),
    emptyOutDir: true,
    assetsInlineLimit: () => true,
    cssCodeSplit: false,
    rolldownOptions: { output: { codeSplitting: false } },
    lib: { entry: resolve(here, "src/offline/main.tsx"), formats: ["iife"], name: "offlineLecture", fileName: () => "player.js", cssFileName: "player" },
  },
});
