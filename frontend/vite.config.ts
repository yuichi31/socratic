import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Dev: `npm run dev` serves the UI on :5173 and forwards /api (REST and the
// session WebSocket) to the Python server on :8000.
// Prod: `npm run build` writes dist/, which the Python server serves at /.
export default defineConfig({
  plugins: [react()],
  // Excalidraw and its Mermaid support are big, but load lazily with the whiteboard.
  build: { chunkSizeWarningLimit: 2500 },
  server: {
    port: 5173,
    proxy: { "/api": { target: "http://127.0.0.1:8000", ws: true } },
  },
});
