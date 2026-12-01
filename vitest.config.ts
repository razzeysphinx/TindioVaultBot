import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@tindiovault/db": resolve(import.meta.dirname, "packages/db/src/index.ts"),
      "@tindiovault/core": resolve(import.meta.dirname, "packages/core/src/index.ts"),
      "@tindiovault/worker": resolve(import.meta.dirname, "apps/worker/src/index.ts"),
      "@tindiovault/bot": resolve(import.meta.dirname, "apps/bot/src/index.ts")
    }
  },
  test: {
    globals: false,
    environment: "node",
    testTimeout: 30000,
    hookTimeout: 30000,
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"]
  }
});
