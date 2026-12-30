import assert from "node:assert/strict";
import test from "node:test";
import type {
  ArtifactRef,
  ArtifactVerifier,
  AttemptOutcome,
  CheckResult,
  DeclaredCheck,
  Executor,
  Expectation,
  Locator,
  Materialisation,
  PerformedAction,
  PhysicalStep,
  View,
} from "@ux-app-patterns/execution-model";
import { executeMaterialisation } from "../src/index.ts";

const loc = (id: string, name = id): Locator => ({
  kind: "accessible",
  locator: `urn:loc:${id}`,
  role: "button",
  name,
  features: {},
  relations: [],
  within: [],
});

const exp = (subject: string, id = subject): Expectation => ({
  subject,
  locators: [loc(id)],
});

type StepFailure = Readonly<{
  message: string;
  outcome: AttemptOutcome;
}>;

function stubExecutor(config: {
  inputMode?: string;
  counts?: Readonly<Record<string, number>>;
  boundChecks?: Readonly<Record<string, string>>;
  artifacts?: readonly ArtifactRef[];
  onPerform?: (
    step: PhysicalStep,
    stepIndex: number | undefined,
  ) => Promise<StepFailure | void> | StepFailure | void;
  verifyCheck?: (check: DeclaredCheck) => Promise<CheckResult>;
}): Executor {
  const inputMode = config.inputMode ?? "keyboard";
  const counts = config.counts ?? {};
  return {
    inputMode,
    ...(config.boundChecks ? { boundChecks: config.boundChecks } : {}),
    async withSession(_entry, work) {
      const view: View = {
        async match({ locators }) {
          const count = counts[locators[0]!.locator] ?? 1;
          return {
            kind: "matched",
            count,
            items: Array.from({ length: count }, () => ({})),
          };
        },
      };
      const result = await work({
        inputMode,
        timeoutMs: 25,
        async read(fn) {
          return fn(view);
        },
        async perform(steps, options) {
          const performed: PerformedAction[] = [];
          for (const step of steps) {
            const failure = await config.onPerform?.(step, options?.stepIndex);
            if (failure) {
              return {
                kind: "failed",
                performed,
                outcome: failure.outcome,
                message: failure.message,
              };
            }
            performed.push({ kind: step.kind });
          }
          return { kind: "succeeded", performed };
        },
        ...(config.verifyCheck ? { verifyCheck: config.verifyCheck } : {}),
      });
      return {
        kind: "completed",
        result,
        artifacts: config.artifacts ?? [],
      };
    },
  };
}

test("an incomplete or mismatched saved artifact is refused before opening an executor", async () => {
  let opened = false;
  const executor: Executor = {
    inputMode: "keyboard",
    async withSession() {
      opened = true;
      throw new Error("opened");
    },
  };

  await assert.rejects(
    executeMaterialisation(executor, {
      version: 5,
      entry: "urn:entry",
      inputMode: "keyboard",
      opening: [],
      relationships: [],
    }),
    /Missing observation requirements/,
  );

  await assert.rejects(
    executeMaterialisation(executor, {
      version: 4,
      entry: "urn:entry",
      inputMode: "keyboard",
      opening: [exp("urn:open")],
      relationships: [],
    } as unknown as Materialisation),
    /it has format 4, and this runner needs 5/,
  );

  await assert.rejects(
    executeMaterialisation(executor, {
      version: 5,
      entry: "urn:entry",
      inputMode: "default",
      opening: [exp("urn:open")],
      relationships: [],
    }),
    /does not match materialisation inputMode/,
  );

  await assert.rejects(
    executeMaterialisation(executor, {
      version: 5,
      entry: "urn:entry",
      inputMode: "keyboard",
      opening: [exp("urn:open")],
      relationships: [
        {
          relationship: "urn:rel:1",
          destination: "urn:dest",
          before: [],
          interaction: {
            inputMode: "keyboard",
            steps: [{ kind: "move", params: { moveKind: "nextStop" } }],
          },
          after: [exp("urn:after", "after")],
        },
      ],
    }),
    /must target at least one modeled locator/,
  );

  await assert.rejects(
    executeMaterialisation(executor, {
      version: 5,
      entry: "urn:entry",
      inputMode: "keyboard",
      opening: [exp("urn:open")],
      relationships: [
        {
          relationship: "urn:rel:1",
          destination: "urn:dest",
          before: [],
          after: [exp("urn:after", "after")],
        },
      ],
      checks: [
        {
          id: "c1",
          binding: "c1",
          kind: "focus/restore",
          atStep: 0,
          targetStep: 2,
        },
      ],
    }),
    /invalid targetStep/,
  );

  await assert.rejects(
    executeMaterialisation(executor, {
      version: 5,
      entry: "urn:entry",
      inputMode: "keyboard",
      opening: [exp("urn:open")],
      relationships: [
        {
          relationship: "urn:rel:1",
          destination: "urn:dest",
          before: [],
          after: [exp("urn:after", "after")],
        },
      ],
      checks: [
        {
          id: "c1",
          binding: "focus-restore",
          kind: "focus/restore",
          atStep: 0,
        },
      ],
    }),
    /No observer bound on executor for check c1/,
  );

  assert.equal(opened, false);
});

test("an interaction or fallback of another inputMode is refused before a session is opened", async () => {
  const replayWith = async (interaction: string, fallback: string) => {
    let opened = false;
    const executor = stubExecutor({});
    const recorded = (inputMode: string) => ({
      inputMode,
      steps: [{ kind: "press", target: [loc("button")] }],
    });
    const replay = executeMaterialisation(
      {
        ...executor,
        withSession(...session) {
          opened = true;
          return executor.withSession(...session);
        },
      },
      {
        version: 5,
        entry: "urn:entry",
        inputMode: "keyboard",
        opening: [exp("urn:open")],
        relationships: [
          {
            relationship: "urn:rel:open",
            destination: "urn:dest",
            before: [],
            interaction: recorded(interaction),
            fallback: recorded(fallback),
            after: [exp("urn:after", "after")],
          },
        ],
      },
    );
    const failure = await replay.then(
      (session) =>
        session.kind === "failed"
          ? session.error.message
          : session.result.kind === "failed"
            ? session.result.error.message
            : undefined,
      (error: Error) => error.message,
    );
    return { opened, failure };
  };
  const refused = {
    opened: false,
    failure:
      "urn:rel:open: interaction inputMode touch does not match materialisation inputMode keyboard",
  };
  assert.deepEqual(await replayWith("touch", "keyboard"), refused);
  assert.deepEqual(await replayWith("keyboard", "touch"), {
    ...refused,
    failure: refused.failure.replace("interaction", "fallback"),
  });
  assert.deepEqual(await replayWith("keyboard", "keyboard"), {
    opened: true,
    failure: undefined,
  });
});

test("intermediate move steps omit target and final targeted step fails closed when not unique", async () => {
  const replayed: PhysicalStep[] = [];
  const plan: Materialisation = {
    version: 5,
    entry: "urn:entry",
    inputMode: "keyboard",
    opening: [exp("urn:open")],
    relationships: [
      {
        relationship: "urn:rel:activate",
        destination: "urn:dest",
        before: [exp("urn:before")],
        interaction: {
          inputMode: "keyboard",
          steps: [
            { kind: "move", params: { moveKind: "nextStop" } },
            {
              kind: "move",
              params: { moveKind: "nextStop" },
              target: [loc("target")],
            },
            { kind: "activate" },
          ],
        },
        after: [exp("urn:after", "after")],
      },
    ],
  };

  const session = await executeMaterialisation(
    stubExecutor({
      onPerform(step) {
        replayed.push(step);
      },
    }),
    plan,
  );
  assert.equal(replayed.length, 3);
  assert.equal(replayed[0]!.target, undefined);
  assert.ok(replayed[1]!.target);
  assert.equal(session.kind, "completed");
  assert.equal(session.result.kind, "completed");
  assert.deepEqual(session.result.result, {
    assumed: [],
    checks: [],
    canonicalFailures: [],
  });

  const nonUnique = await executeMaterialisation(
    stubExecutor({ counts: { "urn:loc:target": 2 } }),
    plan,
  );
  assert.equal(nonUnique.kind, "completed");
  assert.equal(nonUnique.result.kind, "failed");
  assert.match(nonUnique.result.error.message, /Physical target is not unique/);
});

test("a replay returns every relationship that it took, plus failedStep and artifacts when a later one fails", async () => {
  const relationship = (name: string) => ({
    relationship: `urn:rel:${name}`,
    destination: "urn:dest",
    before: [],
    interaction: {
      inputMode: "keyboard",
      steps: [
        { kind: `${name}-prep` },
        { kind: name, target: [loc("button")] },
      ],
    },
    after: [exp("urn:after")],
  });
  const plan: Materialisation = {
    version: 5,
    entry: "urn:entry",
    inputMode: "keyboard",
    opening: [exp("urn:open")],
    relationships: [relationship("first"), relationship("second")],
  };
  const artifacts: readonly ArtifactRef[] = [
    { path: "/tmp/replay/playwright-trace.zip", contract: "playwright/trace" },
  ];
  const runReplay = (failing?: string) =>
    executeMaterialisation(
      stubExecutor({
        artifacts,
        onPerform(step) {
          if (step.kind === failing)
            return {
              message: "stuck",
              outcome: { kind: "uncertain", reason: "stuck" },
            };
        },
      }),
      plan,
    );
  const completed = await runReplay();
  assert.equal(completed.kind, "completed");
  assert.deepEqual(completed.artifacts, artifacts);
  assert.equal(completed.result.kind, "completed");
  assert.deepEqual(
    completed.result.steps.map(({ relationship: id, performed }) => [
      id,
      performed.map(({ kind }) => kind),
    ]),
    [
      ["urn:rel:first", ["first-prep", "first"]],
      ["urn:rel:second", ["second-prep", "second"]],
    ],
  );

  const failed = await runReplay("second");
  assert.equal(failed.kind, "completed");
  assert.deepEqual(failed.artifacts, artifacts);
  assert.equal(failed.result.kind, "failed");
  assert.match(failed.result.error.message, /urn:rel:second: stuck/);
  assert.deepEqual(
    failed.result.steps.map(({ relationship: id, performed }) => [
      id,
      performed.map(({ kind }) => kind),
    ]),
    [["urn:rel:first", ["first-prep", "first"]]],
  );
  assert.deepEqual(failed.result.failedStep, {
    stepIndex: 1,
    relationship: "urn:rel:second",
    performed: [{ kind: "second-prep" }],
  });
});

test("fallback runs only when AttemptOutcome is unchanged and before expectations still hold, keeping canonical failure recorded", async () => {
  const plan: Materialisation = {
    version: 5,
    entry: "urn:entry",
    inputMode: "keyboard",
    opening: [exp("urn:open")],
    relationships: [
      {
        relationship: "urn:rel:move",
        destination: "urn:dest",
        before: [exp("urn:before", "before")],
        interaction: {
          inputMode: "keyboard",
          steps: [{ kind: "canonical-step", target: [loc("btn")] }],
        },
        fallback: {
          inputMode: "keyboard",
          steps: [{ kind: "fallback-step", target: [loc("btn")] }],
        },
        after: [exp("urn:after", "after")],
      },
    ],
  };

  // 1. Unchanged + before holds -> continues via fallback and records canonical failure honestly.
  const ok = await executeMaterialisation(
    stubExecutor({
      onPerform(step) {
        if (step.kind === "canonical-step")
          return {
            message: "focus order mismatch",
            outcome: { kind: "unchanged" },
          };
      },
    }),
    plan,
  );
  assert.equal(ok.kind, "completed");
  assert.equal(ok.result.kind, "completed");
  assert.deepEqual(ok.result.result.canonicalFailures, [
    {
      stepIndex: 0,
      relationship: "urn:rel:move",
      message: "focus order mismatch",
    },
  ]);
  assert.deepEqual(ok.result.steps, [
    {
      relationship: "urn:rel:move",
      performed: [{ kind: "fallback-step" }],
      canonicalFailure: ok.result.result.canonicalFailures[0],
    },
  ]);

  const bothFailed = await executeMaterialisation(
    stubExecutor({
      onPerform({ kind }) {
        return { message: `no ${kind}`, outcome: { kind: "unchanged" } };
      },
    }),
    plan,
  );
  assert.equal(bothFailed.kind, "completed");
  assert.equal(bothFailed.result.kind, "failed");
  assert.match(
    bothFailed.result.error.message,
    /Canonical interaction failed \(no canonical-step\); fallback failed: no fallback-step/,
  );

  // 2. Uncertain outcome -> fallback refused.
  const uncertain = await executeMaterialisation(
    stubExecutor({
      onPerform(step) {
        if (step.kind === "canonical-step")
          return {
            message: "partial navigation",
            outcome: { kind: "uncertain", reason: "page navigated" },
          };
      },
    }),
    plan,
  );
  assert.equal(uncertain.kind, "completed");
  assert.equal(uncertain.result.kind, "failed");
  assert.match(
    uncertain.result.error.message,
    /fallback refused: application may have changed: page navigated/,
  );

  // 3. Unchanged outcome but before expectation broke -> fallback refused.
  const counts: Record<string, number> = { "urn:loc:before": 1 };
  const brokeBefore = await executeMaterialisation(
    stubExecutor({
      counts,
      onPerform(step) {
        if (step.kind === "canonical-step") {
          counts["urn:loc:before"] = 0;
          return { message: "missed", outcome: { kind: "unchanged" } };
        }
      },
    }),
    plan,
  );
  assert.equal(brokeBefore.kind, "completed");
  assert.equal(brokeBefore.result.kind, "failed");
  assert.match(
    brokeBefore.result.error.message,
    /fallback refused: before expectations no longer hold/,
  );

  // 4. Failure after perform succeeds (destination did not hold) -> fallback never runs.
  let fallbackAttempted = false;
  const afterMissed = await executeMaterialisation(
    stubExecutor({
      counts: { "urn:loc:after": 0 },
      onPerform(step) {
        if (step.kind === "fallback-step") fallbackAttempted = true;
      },
    }),
    plan,
  );
  assert.equal(afterMissed.kind, "completed");
  assert.equal(afterMissed.result.kind, "failed");
  assert.match(afterMissed.result.error.message, /urn:after did not hold/);
  assert.equal(fallbackAttempted, false);
});

test("declared checks execute at atStep and fail closed if no observer is attached", async () => {
  const plan: Materialisation = {
    version: 5,
    entry: "urn:entry",
    inputMode: "keyboard",
    opening: [exp("urn:open")],
    relationships: [
      {
        relationship: "urn:rel:open",
        destination: "urn:dialog",
        before: [],
        after: [exp("urn:dialog")],
      },
      {
        relationship: "urn:rel:close",
        destination: "urn:page",
        before: [],
        after: [exp("urn:page")],
      },
    ],
    checks: [
      {
        id: "focus-restore",
        binding: "focus-restore",
        kind: "@ux-app-patterns/focus/restore",
        atStep: 1,
        targetStep: 0,
      },
    ],
  };

  await assert.rejects(
    executeMaterialisation(stubExecutor({}), plan),
    /No observer bound on executor for check focus-restore/,
  );

  await assert.rejects(
    executeMaterialisation(
      stubExecutor({ boundChecks: { "focus-restore": "other/kind" } }),
      plan,
    ),
    /expects other\/kind, got @ux-app-patterns\/focus\/restore/,
  );

  const session = await executeMaterialisation(
    stubExecutor({
      boundChecks: { "focus-restore": "@ux-app-patterns/focus/restore" },
      async verifyCheck(check) {
        return {
          checkId: check.id,
          kind: check.kind,
          status: "passed",
        };
      },
    }),
    plan,
  );
  assert.equal(session.kind, "completed");
  assert.equal(session.result.kind, "completed");
  assert.deepEqual(session.result.result.checks, [
    {
      checkId: "focus-restore",
      kind: "@ux-app-patterns/focus/restore",
      status: "passed",
    },
  ]);
});

test("each Artifact of an Effect keeps its own result, and the replay goes on whatever that is", async () => {
  const asked: string[] = [];
  const evidence = { path: "/evidence" };
  const verifier = (
    artifact: string,
    verdict: () => ReturnType<ArtifactVerifier["verify"]>,
  ): ArtifactVerifier => ({
    artifact,
    verify(occurrence, directory) {
      asked.push(`${occurrence.id} ${occurrence.artifact.name}`);
      assert.equal(directory, evidence);
      return verdict();
    },
  });
  const session = await executeMaterialisation(
    stubExecutor({}),
    {
      version: 5,
      entry: "urn:entry",
      inputMode: "keyboard",
      opening: [exp("urn:open")],
      relationships: [
        {
          relationship: "urn:rel:pay",
          destination: "urn:dest:paid",
          before: [],
          after: [exp("urn:dest:paid")],
          effect: {
            id: "urn:effect:payment",
            produced: [
              { id: "urn:artifact:receipt", name: "Receipt" },
              { id: "urn:artifact:invoice", name: "Invoice" },
            ],
            consumed: [{ id: "urn:artifact:voucher", name: "Voucher" }],
          },
        },
        {
          relationship: "urn:rel:leave",
          destination: "urn:dest:left",
          before: [],
          after: [exp("urn:dest:left")],
          effect: { id: "urn:effect:nameless", produced: [], consumed: [] },
        },
      ],
    },
    {},
    {
      evidence,
      verifiers: [
        verifier("urn:artifact:voucher", async () => {
          throw new Error("no answer");
        }),
        verifier("urn:artifact:receipt", async () => ({ kind: "verified" })),
      ],
    },
  );
  assert.ok(session.kind === "completed");
  assert.equal(session.result.kind, "completed");
  assert.deepEqual(asked, ["0-produced-1 Receipt", "0-consumed-1 Voucher"]);
  assert.deepEqual(
    session.result.steps.map(({ effect }) => effect),
    [
      {
        id: "urn:effect:payment",
        artifacts: [
          {
            occurrence: "0-produced-1",
            relation: "produced",
            artifact: "urn:artifact:receipt",
            verification: { kind: "verified" },
          },
          {
            occurrence: "0-produced-2",
            relation: "produced",
            artifact: "urn:artifact:invoice",
            verification: { kind: "unverified" },
          },
          {
            occurrence: "0-consumed-1",
            relation: "consumed",
            artifact: "urn:artifact:voucher",
            verification: { kind: "failed", message: "no answer" },
          },
        ],
      },
      { id: "urn:effect:nameless", artifacts: [] },
    ],
  );
});
