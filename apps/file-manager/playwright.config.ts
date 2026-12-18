import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  workers: 3,
  retries: 0,
  use: {
    baseURL: "http://127.0.0.1:4510",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "file-manager" },
    ...(["firefox", "webkit"] as const).map((browserName) => ({
      name: browserName,
      testMatch: "native.spec.ts",
      use: { browserName },
    })),
  ],
  webServer: {
    command: "pnpm exec sirv dist --host 127.0.0.1 --port 4510",
    port: 4510,
  },
});
