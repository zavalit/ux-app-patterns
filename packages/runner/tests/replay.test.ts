import assert from "node:assert/strict";
import test from "node:test";
import {
  AttemptError,
  type CheckResult,
  type DeclaredCheck,
  type Executor,
  type Expectation,
  type Locator,
  type Materialisation,
  type PhysicalStep,
  type RunEvent,
  type View,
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

function stubExecutor(config: {
  inputMode?: string;
  counts?: Readonly<Record<string, number>>;
  boundChecks?: Readonly<Record<string, string>>;
  onReplay?: (step: PhysicalStep, stepIndex: number) => Promise<void> | void;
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
      return work({
        inputMode,
        timeoutMs: 25,
        async read(fn) {
          return fn(view);
        },
        async interact() {
          throw new Error("live interact should not be called during replay");
        },
        async replay(steps, stepIndex, record) {
          for (const step of steps) {
            await config.onReplay?.(step, stepIndex);
            await record?.({ kind: step.kind });
          }
        },
        ...(config.verifyCheck ? { verifyCheck: config.verifyCheck } : {}),
      });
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
      version: 4,
      entry: "urn:entry",
      inputMode: "keyboard",
      opening: [],
      relationships: [],
    }),
    /Missing observation requirements/,
  );

  await assert.rejects(
    executeMaterialisation(executor, {
      version: 3,
      entry: "urn:entry",
      inputMode: "keyboard",
      opening: [exp("urn:open")],
      relationships: [],
    } as unknown as Materialisation),
    /it has format 3, and this runner needs 4/,
  );

  await assert.rejects(
    executeMaterialisation(executor, {
      version: 4,
      entry: "urn:entry",
      inputMode: "default",
      opening: [exp("urn:open")],
      relationships: [],
    }),
    /does not match materialisation inputMode/,
  );

  await assert.rejects(
    executeMaterialisation(executor, {
      version: 4,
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
          after: [exp("urn:after")],
        },
      ],
    }),
    /must target at least one modeled locator/,
  );

  await assert.rejects(
    executeMaterialisation(executor, {
      version: 4,
      entry: "urn:entry",
      inputMode: "keyboard",
      opening: [exp("urn:open")],
      relationships: [
        {
          relationship: "urn:rel:1",
          destination: "urn:dest",
          before: [],
          after: [exp("urn:after")],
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
      version: 4,
      entry: "urn:entry",
      inputMode: "keyboard",
      opening: [exp("urn:open")],
      relationships: [
        {
          relationship: "urn:rel:1",
          destination: "urn:dest",
          before: [],
          after: [exp("urn:after")],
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
        version: 4,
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
            after: [exp("urn:after")],
          },
        ],
      },
    );
    const failure = await replay.then(
      () => undefined,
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
    version: 4,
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
        after: [exp("urn:after")],
      },
    ],
  };

  const result = await executeMaterialisation(
    stubExecutor({
      onReplay(step) {
        replayed.push(step);
      },
    }),
    plan,
  );
  assert.equal(replayed.length, 3);
  assert.equal(replayed[0]!.target, undefined);
  assert.ok(replayed[1]!.target);
  assert.deepEqual(result, {
    unverified: [],
    assumed: [],
    checks: [],
    canonicalFailures: [],
  });

  await assert.rejects(
    executeMaterialisation(
      stubExecutor({ counts: { "urn:loc:target": 2 } }),
      plan,
    ),
    /Physical target is not unique/,
  );
});

test("a replay tells every relationship that it takes, and how far it came with one that fails", async () => {
  const relationship = (name: string, before: readonly Expectation[] = []) => ({
    relationship: `urn:rel:${name}`,
    destination: "urn:dest",
    before,
    interaction: {
      inputMode: "keyboard",
      steps: [{ kind: name, target: [loc("button")] }],
    },
    after: [exp("urn:after")],
  });
  const plan: Materialisation = {
    version: 4,
    entry: "urn:entry",
    inputMode: "keyboard",
    opening: [exp("urn:open")],
    relationships: [
      relationship("first"),
      relationship("second", [exp("urn:before")]),
    ],
  };
  const toldBy = async (
    config: Parameters<typeof stubExecutor>[0],
    failure?: RegExp,
  ) => {
    const events: RunEvent[] = [];
    const replay = executeMaterialisation(stubExecutor(config), plan, (event) =>
      events.push(event),
    );
    if (failure) await assert.rejects(replay, failure);
    else await replay;
    return events;
  };
  const first = { index: 0, relationship: "urn:rel:first" };
  const second = { index: 1, relationship: "urn:rel:second" };
  const performed = (kind: string, failed?: string) => [
    {
      route: "canonical",
      performed: [{ kind }],
      ...(failed !== undefined && { failed }),
    },
  ];
  const taken = [
    { kind: "step-started", step: first },
    {
      kind: "step-taken",
      step: first,
      destination: "urn:dest",
      attempts: performed("first"),
    },
    { kind: "step-started", step: second },
  ];
  assert.deepEqual(await toldBy({}), [
    ...taken,
    {
      kind: "step-taken",
      step: second,
      destination: "urn:dest",
      attempts: performed("second"),
    },
  ]);

  assert.deepEqual(
    await toldBy(
      {
        onReplay(step) {
          if (step.kind === "second") throw new Error("stuck");
        },
      },
      /urn:rel:second: stuck/,
    ),
    [
      ...taken,
      {
        kind: "step-failed",
        step: second,
        phase: "perform",
        attempts: [{ route: "canonical", performed: [], failed: "stuck" }],
        reason: "stuck",
      },
    ],
  );

  // What a step needs is gone before anything is performed, or its destination does not show afterwards.
  for (const [gone, phase, attempts] of [
    ["before", "offer", []],
    ["after", "arrive", performed("second")],
  ] as const) {
    const counts: Record<string, number> = {};
    const events = await toldBy(
      {
        counts,
        onReplay(step) {
          if (step.kind === (gone === "before" ? "first" : "second"))
            counts[`urn:loc:urn:${gone}`] = 0;
        },
      },
      new RegExp(`urn:rel:second: urn:${gone} did not hold`),
    );
    assert.deepEqual(events.at(-1), {
      kind: "step-failed",
      step: second,
      phase,
      attempts,
      reason: `urn:${gone} did not hold`,
    });
  }
});

test("fallback runs only when AttemptOutcome is unchanged and before expectations still hold, keeping canonical failure recorded", async () => {
  const plan: Materialisation = {
    version: 4,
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
        after: [exp("urn:after")],
      },
    ],
  };

  // 1. Unchanged + before holds -> continues via fallback and records canonical failure honestly.
  const events: RunEvent[] = [];
  const ok = await executeMaterialisation(
    stubExecutor({
      onReplay(step) {
        if (step.kind === "canonical-step")
          throw new AttemptError("focus order mismatch", { kind: "unchanged" });
      },
    }),
    plan,
    (event) => events.push(event),
  );
  assert.deepEqual(ok.canonicalFailures, [
    {
      stepIndex: 0,
      relationship: "urn:rel:move",
      message: "focus order mismatch",
    },
  ]);
  assert.deepEqual(events.at(-1), {
    kind: "step-taken",
    step: { index: 0, relationship: "urn:rel:move" },
    destination: "urn:dest",
    attempts: [
      { route: "canonical", performed: [], failed: "focus order mismatch" },
      { route: "fallback", performed: [{ kind: "fallback-step" }] },
    ],
  });

  await assert.rejects(
    executeMaterialisation(
      stubExecutor({
        onReplay({ kind }) {
          throw new AttemptError(`no ${kind}`, { kind: "unchanged" });
        },
      }),
      plan,
    ),
    /Canonical interaction failed \(no canonical-step\); fallback failed: no fallback-step/,
  );

  // 2. Uncertain outcome -> fallback refused.
  await assert.rejects(
    executeMaterialisation(
      stubExecutor({
        onReplay(step) {
          if (step.kind === "canonical-step")
            throw new AttemptError("partial navigation", {
              kind: "uncertain",
              reason: "page navigated",
            });
        },
      }),
      plan,
    ),
    /fallback refused: application may have changed: page navigated/,
  );

  // 3. Unchanged outcome but before expectation broke -> fallback refused.
  const counts: Record<string, number> = { "urn:loc:before": 1 };
  await assert.rejects(
    executeMaterialisation(
      stubExecutor({
        counts,
        onReplay(step) {
          if (step.kind === "canonical-step") {
            counts["urn:loc:before"] = 0;
            throw new AttemptError("missed", { kind: "unchanged" });
          }
        },
      }),
      plan,
    ),
    /fallback refused: before expectations no longer hold/,
  );
});

test("declared checks execute at atStep and fail closed if no observer is attached", async () => {
  const plan: Materialisation = {
    version: 4,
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

  const events: RunEvent[] = [];
  const { checks } = await executeMaterialisation(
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
    (event) => events.push(event),
  );
  const result = {
    checkId: "focus-restore",
    kind: "@ux-app-patterns/focus/restore",
    status: "passed",
  };
  assert.deepEqual(checks, [result]);
  assert.deepEqual(
    events.filter(({ kind }) => kind !== "step-started").at(-1),
    { kind: "checked", check: plan.checks?.[0], result },
  );
});
