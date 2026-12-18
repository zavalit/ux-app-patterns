import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL(".", import.meta.url));
const apps = [
  "file-manager",
  "checkout",
  "workspace",
  "ai-chat",
  "request-approval",
  "media-library",
  "project-planner",
];
export default defineConfig({
  testDir: ".",
  testMatch: "**/tests/**/*.spec.ts",
  workers: 3,
  retries: 0,
  use: { trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    ...apps.map((app, i) => ({
      name: app,
      testDir: "apps/" + app + "/tests",
      use: { baseURL: "http://127.0.0.1:" + (4510 + i) },
    })),
    {
      name: "storybook",
      testDir: "tests/workshop",
      use: { baseURL: "http://127.0.0.1:4517" },
    },
    ...(["firefox", "webkit"] as const).map((browserName) => ({
      name: browserName,
      testDir: "tests/native",
      use: { browserName, baseURL: "http://127.0.0.1:4510" },
    })),
  ],
  webServer: [
    ...apps.map((app, i) => ({
      command:
        "pnpm exec sirv apps/" +
        app +
        "/dist --host 127.0.0.1 --port " +
        (4510 + i),
      port: 4510 + i,
      cwd: root,
    })),
    {
      command: "pnpm exec sirv storybook-static --host 127.0.0.1 --port 4517",
      port: 4517,
      cwd: root,
    },
  ],
});
