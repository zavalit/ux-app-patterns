// E2E verification for @ux-app-patterns/focus (invocations resolver + restore check + observer)
// across both live execution and black-box Materialisation replay.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type {
  CanonicalFailure,
  CheckResult,
  ClientPlugin,
  Materialisation,
} from "@ux-app-patterns/execution-model";
import { focusRestoreCheckKind } from "@ux-app-patterns/focus";
import { registry } from "../fixtures/registry.ts";
import { loadSuite, type Registry } from "../src/index.ts";
import { files, pathOf } from "./support.ts";

function loadInlineSuite(yaml: string, customRegistry: Registry = registry) {
  const dir = mkdtempSync(join(tmpdir(), "focus-suite-"));
  try {
    const file = join(dir, "mesh.yaml");
    writeFileSync(file, yaml);
    return loadSuite(file, customRegistry);
  } finally {
    rmSync(dir, { recursive: true });
  }
}

const dialogClient = (hash = ""): ClientPlugin => ({
  kind: "client",
  create: () => ({
    urlOf: () =>
      new URL(`../fixtures/focus-dialog/page.html${hash}`, import.meta.url)
        .href,
  }),
});

test("focus/invocations + focus/restore pass on file-manager dialogs both live and via Materialisation", async () => {
  const source = pathOf("../../../apps/file-manager/model/model.yamlld");
  const runs = loadInlineSuite(`
kind: suite
model:
  use: "@ux-app-patterns/model-ujg"
tests:
  focus-returns:
    journeys:
      - id: drive
        source: ${source}
        select: ${files}drive
        executor: web-keyboard
        resolver:
          use: "@ux-app-patterns/focus/invocations"
        checks:
          - id: focus-restore
            use: "@ux-app-patterns/focus/restore"
executors:
  web-keyboard:
    use: "@ux-app-patterns/executor-playwright"
    inputMode: keyboard
    checks:
      focus-restore:
        observer: "@ux-app-patterns/focus/observer"
    client:
      use: file-manager-client
      options:
        baseURL: http://localhost:4520/
`);

  expect(runs.length).toBe(9);
  for (const targetCase of [
    `${files}invoke-create -> ${files}cancel-create`,
    `${files}invoke-create-top -> ${files}cancel-create-top`,
  ]) {
    const run = runs.find(({ caseId }) => caseId === targetCase)!;
    expect(run).toBeDefined();

    // 1. Live execution verifies focus-restore directly at the settled return state.
    const liveChecks: CheckResult[] = [];
    await run.execute((step) => {
      if (step.checks) liveChecks.push(...step.checks);
    });
    expect(liveChecks).toEqual([
      {
        checkId: "focus-restore",
        kind: focusRestoreCheckKind,
        status: "passed",
      },
    ]);

    // 2. Materialisation persists the declared check (with explicit binding) and black-box replay verifies it identically.
    const plan = JSON.parse(
      JSON.stringify(await run.materialise()),
    ) as Materialisation;
    expect(plan.checks).toHaveLength(1);
    expect(plan.checks![0]).toMatchObject({
      id: "focus-restore",
      binding: "focus-restore",
      kind: focusRestoreCheckKind,
    });
    const replayed = await run.verify(plan);
    expect(replayed.checks).toEqual([
      {
        checkId: "focus-restore",
        kind: focusRestoreCheckKind,
        status: "passed",
      },
    ]);
  }
});

test("focus/observer passes when dialog restores focus and fails closed when focus is lost (live and replay)", async () => {
  const source = pathOf("../fixtures/focus-dialog/model.yamlld");
  const suiteYaml = `
kind: suite
model:
  use: "@ux-app-patterns/model-ujg"
tests:
  dialog-focus:
    journeys:
      - id: app
        source: ${source}
        select: urn:ux-app-patterns:focus-dialog:app
        executor: web-keyboard
        resolver:
          use: "@ux-app-patterns/focus/invocations"
        checks:
          - id: focus-restore
            use: "@ux-app-patterns/focus/restore"
executors:
  web-keyboard:
    use: "@ux-app-patterns/executor-playwright"
    inputMode: keyboard
    checks:
      focus-restore:
        observer: "@ux-app-patterns/focus/observer"
    client:
      use: focus-dialog-client
`;

  // Passing dialog (#ok)
  const [okRun] = loadInlineSuite(suiteYaml, {
    ...registry,
    "focus-dialog-client": dialogClient("#ok"),
  });
  const okLive: CheckResult[] = [];
  await okRun!.execute((step) => {
    if (step.checks) okLive.push(...step.checks);
  });
  expect(okLive).toEqual([
    { checkId: "focus-restore", kind: focusRestoreCheckKind, status: "passed" },
  ]);
  const okPlan = JSON.parse(
    JSON.stringify(await okRun!.materialise()),
  ) as Materialisation;
  expect((await okRun!.verify(okPlan)).checks).toEqual([
    { checkId: "focus-restore", kind: focusRestoreCheckKind, status: "passed" },
  ]);

  // Broken dialog (#broken: moves focus to "Other action" instead of opener)
  const [brokenRun] = loadInlineSuite(suiteYaml, {
    ...registry,
    "focus-dialog-client": dialogClient("#broken"),
  });
  const brokenLive: CheckResult[] = [];
  await brokenRun!.execute((step) => {
    if (step.checks) brokenLive.push(...step.checks);
  });
  expect(brokenLive).toHaveLength(1);
  expect(brokenLive[0]!.status).toBe("failed");
  expect(brokenLive[0]!.message).toMatch(/Focus did not return.*Other action/);

  const brokenPlan = JSON.parse(
    JSON.stringify(await brokenRun!.materialise()),
  ) as Materialisation;
  const brokenReplay = await brokenRun!.verify(brokenPlan);
  expect(brokenReplay.checks).toHaveLength(1);
  expect(brokenReplay.checks[0]!.status).toBe("failed");
  expect(brokenReplay.checks[0]!.message).toMatch(
    /Focus did not return.*Other action/,
  );
});

test("canonical navigation-tree succeeds on well-formed UI, falls back safely on broken focus order, and refuses uncertain mutations", async () => {
  const source = pathOf("../fixtures/focus-dialog/model.yamlld");
  const suiteYaml = `
kind: suite
model:
  use: "@ux-app-patterns/model-ujg"
tests:
  dialog-materialised:
    journeys:
      - id: app
        source: ${source}
        select: urn:ux-app-patterns:focus-dialog:app
        executor: web-keyboard
        resolver:
          use: "@ux-app-patterns/focus/invocations"
        materialisation:
          canonical: "@ux-app-patterns/focus/navigation-tree"
          fallback: "@ux-app-patterns/focus/materialisation-fallback"
        checks:
          - id: focus-restore
            use: "@ux-app-patterns/focus/restore"
executors:
  web-keyboard:
    use: "@ux-app-patterns/executor-playwright"
    inputMode: keyboard
    checks:
      focus-restore:
        observer: "@ux-app-patterns/focus/observer"
    client:
      use: focus-dialog-client
`;

  // 1. Well-formed UI (#ok): canonical navigation-tree succeeds directly with zero fallbacks.
  const [okRun] = loadInlineSuite(suiteYaml, {
    ...registry,
    "focus-dialog-client": dialogClient("#ok"),
  });
  const okFailures: CanonicalFailure[] = [];
  const okChecks: CheckResult[] = [];
  await okRun!.execute((step) => {
    if (step.canonicalFailure) okFailures.push(step.canonicalFailure);
    if (step.checks) okChecks.push(...step.checks);
  });
  expect(okFailures).toEqual([]);
  expect(okChecks).toEqual([
    { checkId: "focus-restore", kind: focusRestoreCheckKind, status: "passed" },
  ]);

  const okPlan = JSON.parse(
    JSON.stringify(await okRun!.materialise()),
  ) as Materialisation;
  expect(okPlan.relationships[0]!.fallbacks).toBeUndefined();
  const okReplayed = await okRun!.verify(okPlan);
  expect(okReplayed.canonicalFailures).toEqual([]);
  expect(okReplayed.checks).toEqual([
    { checkId: "focus-restore", kind: focusRestoreCheckKind, status: "passed" },
  ]);

  // 2. Broken focus order (#broken-order): canonical fails (unchanged), fallback continues safely,
  //    canonical failure is recorded honestly in both live execution and saved Materialisation replay.
  const [brokenOrderRun] = loadInlineSuite(suiteYaml, {
    ...registry,
    "focus-dialog-client": dialogClient("#broken-order"),
  });
  const liveFailures: CanonicalFailure[] = [];
  const liveChecks: CheckResult[] = [];
  await brokenOrderRun!.execute((step) => {
    if (step.canonicalFailure) liveFailures.push(step.canonicalFailure);
    if (step.checks) liveChecks.push(...step.checks);
  });
  expect(liveFailures).toHaveLength(1);
  expect(liveFailures[0]).toMatchObject({
    stepIndex: 0,
    relationship: "urn:ux-app-patterns:focus-dialog:invoke-dialog",
    continuedWithFallbackIndex: 0,
  });
  expect(liveChecks).toEqual([
    { checkId: "focus-restore", kind: focusRestoreCheckKind, status: "passed" },
  ]);

  const brokenOrderPlan = JSON.parse(
    JSON.stringify(await brokenOrderRun!.materialise()),
  ) as Materialisation;
  expect(brokenOrderPlan.relationships[0]!.fallbacks).toHaveLength(1);
  const replayedBrokenOrder = await brokenOrderRun!.verify(brokenOrderPlan);
  expect(replayedBrokenOrder.canonicalFailures).toHaveLength(1);
  expect(replayedBrokenOrder.canonicalFailures[0]).toMatchObject({
    stepIndex: 0,
    relationship: "urn:ux-app-patterns:focus-dialog:invoke-dialog",
    continuedWithFallbackIndex: 0,
  });
  expect(replayedBrokenOrder.checks).toEqual([
    { checkId: "focus-restore", kind: focusRestoreCheckKind, status: "passed" },
  ]);

  // 3. Uncertain page mutation on Tab (#mutating-tab): both live execution and saved replay refuse fallback!
  const [mutatingRun] = loadInlineSuite(suiteYaml, {
    ...registry,
    "focus-dialog-client": dialogClient("#mutating-tab"),
  });
  await expect(mutatingRun!.execute(() => {})).rejects.toThrow(
    /fallback refused: application may have changed/,
  );
  await expect(mutatingRun!.verify(brokenOrderPlan)).rejects.toThrow(
    /fallback refused: application may have changed/,
  );
});
