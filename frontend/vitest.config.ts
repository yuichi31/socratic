import { defineConfig } from "vitest/config";

// Unit tests for pure browser-side logic (audio encoding, playback clock).
export default defineConfig({
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
