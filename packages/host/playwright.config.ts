import { defineConfig } from "@playwright/test";

/** The tests open their own browsers; Playwright only serves the built application. */
export default defineConfig({
  testDir: "tests",
  testMatch: "*.spec.ts",
  workers: 2,
  webServer: {
    command: "pnpm exec sirv ../../apps/file-manager/dist --port 4520",
    port: 4520,
  },
});
