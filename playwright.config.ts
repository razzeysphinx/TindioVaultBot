import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  use: {
    baseURL: "http://127.0.0.1:3100",
    headless: true,
    trace: "retain-on-failure"
  },
  webServer: {
    command: "node tests/e2e/e2e-server.mjs",
    url: "http://127.0.0.1:3100/api/health",
    timeout: 120_000,
    reuseExistingServer: false
  }
});
