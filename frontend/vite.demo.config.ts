import { cpSync } from "node:fs";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const here = import.meta.dirname;

// The hosted demo (see demo/README.md): the real app, with demo/ standing in for the server.
export default defineConfig({
  root: resolve(here, "demo"),
  base: "./",
  publicDir: false,
  plugins: [
    react(),
    {
      name: "demo-pictures",
      enforce: "pre",
      resolveId: (id, from) => (id === "./assetUrl" && from?.endsWith("/src/api.ts") ? resolve(here, "demo/assetUrl.ts") : null),
      closeBundle: () => {
        cpSync(resolve(here, "demo/slides"), resolve(here, "dist-demo/slides"), { recursive: true });
        for (const font of ["Excalifont", "Nunito"]) { // the two its toolbar offers first
          cpSync(resolve(here, "public/excalidraw/fonts", font), resolve(here, "dist-demo/excalidraw/fonts", font), { recursive: true });
        }
        cpSync(resolve(here, "public/favicon.svg"), resolve(here, "dist-demo/favicon.svg"));
      },
    },
  ],
  build: {
    outDir: resolve(here, "dist-demo"),
    emptyOutDir: true,
    chunkSizeWarningLimit: 9500,
    // Few files, so the demo can be published in one go: what loads later (sketchpad, diagrams) is one chunk.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules\/(react|react-dom|scheduler)\//, priority: 3 },
            { name: "start", test: /preload-helper|node_modules\/(@ricky0123|onnxruntime-web)\/|\.css$/, priority: 3 }, // needed at once
            { name: "maths", test: /node_modules\/temml\//, priority: 2 },
            { name: "later", test: /node_modules/, priority: 1 },
          ],
        },
      },
    },
  },
});
