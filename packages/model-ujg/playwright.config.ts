import { defineConfig } from "@playwright/test";

/** Serves the file manager from its sources, or uses the one that already runs. */
export default defineConfig({
  testDir: "tests",
  testMatch: "*.spec.ts",
  workers: 1,
  webServer: {
    command: "pnpm --filter @ux-app-patterns/file-manager dev",
    url: "http://localhost:4321",
    reuseExistingServer: true,
  },
});
