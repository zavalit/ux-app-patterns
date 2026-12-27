// What a live run tells, from the binding that a host uses down to a session that stands in for a page.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  AttemptError,
  type CheckProviderPlugin,
  type Executor,
  type PreparedJourney,
  type RunEvent,
  type Session,
  type StepFailure,
} from "@ux-app-patterns/execution-model";
import {
  defineUjgResolverPlugin,
  ujgModelContract,
  ujgModelPlugin,
} from "../src/binding.ts";
import { telling } from "../src/events.ts";
import { openStructural, unresolvedOf } from "../src/frame.ts";
import type { Model, Node } from "../src/model.ts";
import type { Resolver } from "../src/resolve.ts";

/** What each part of the page looks like. */
const roles = { form: "form", button: "button", results: "region" } as const;
type Part = keyof typeof roles;

const context = (name: string) =>
  `https://ujg.specs.openuji.org/ed/ns/${name}.context.jsonld`;
const shown = (part: Part) => [
  { id: `urn:surface-${part}`, type: "Surface", graphNode: `urn:${part}` },
  {
    id: `urn:binding-${part}`,
    type: "ObservationBinding",
    observeSurface: `urn:surface-${part}`,
    locators: [`urn:locator-${part}`],
  },
  { id: `urn:locator-${part}`, type: "AccessibleLocator", role: roles[part] },
];
const nodes = [
  {
    id: "urn:app",
    type: "Journey",
    entries: ["urn:entry"],
    defaultEntry: "urn:entry",
    states: ["urn:form", "urn:results"],
    transitions: ["urn:search"],
  },
  { id: "urn:entry", type: "JourneyEntry", state: "urn:form" },
  { id: "urn:form", type: "State" },
  { id: "urn:results", type: "State" },
  {
    id: "urn:search",
    type: "Transition",
    from: "urn:form",
    to: "urn:results",
    command: "urn:button",
    condition: "urn:signed-in",
    effect: "urn:searched",
  },
  { id: "urn:button", type: "Command" },
  { id: "urn:signed-in", type: "Condition" },
  { id: "urn:searched", type: "Effect" },
  ...shown("form"),
  ...shown("button"),
  ...shown("results"),
];

/** Takes the only way there is, once. */
const once = (): Resolver => {
  let taken = false;
  return {
    async select({ permitted }) {
      if (taken) return { kind: "complete", completed: "searched" };
      taken = true;
      return { kind: "take", ...permitted[0]!, assuming: ["urn:signed-in"] };
    },
  };
};

const seen: CheckProviderPlugin<Model> = {
  kind: "check-provider",
  modelContract: ujgModelContract,
  checkKind: "test/seen",
  create: () => ({
    checks: (steps: readonly { stepIndex: number }[]) =>
      steps.map(({ stepIndex }) => ({ kind: "test/seen", atStep: stepIndex })),
  }),
};

function prepared(): PreparedJourney {
  const directory = mkdtempSync(join(tmpdir(), "model-ujg-"));
  try {
    const source = join(directory, "model.yamlld");
    writeFileSync(
      source,
      JSON.stringify({
        "@context": [
          "core",
          "graph",
          "surface",
          "condition",
          "effect",
          "observability",
        ].map(context),
        nodes,
      }),
    );
    const [journey] = ujgModelPlugin.create({}).prepare({
      source,
      select: "urn:app",
      resolver: {
        plugin: defineUjgResolverPlugin(() => ({
          kind: "cases",
          cases: [{ caseId: "search", path: ["urn:search"], create: once }],
        })),
        options: {},
      },
      checks: [{ id: "seen", plugin: seen, options: {} }],
      continuation: async () => ({ kind: "authorized" }),
    });
    return journey!;
  } finally {
    rmSync(directory, { recursive: true });
  }
}

/** Shows every part exactly once, except the one that is `missing`. */
function executorWith(
  overrides: Partial<Session> = {},
  missing?: Part,
): Executor {
  return {
    inputMode: "default",
    withSession: (_entry, work) =>
      work({
        inputMode: "default",
        timeoutMs: 0,
        read: (look) =>
          look({
            async match(query) {
              const gone =
                missing !== undefined &&
                JSON.stringify(query).includes(`"${roles[missing]}"`);
              return gone
                ? { kind: "matched", count: 0, items: [] }
                : { kind: "matched", count: 1, items: [{ role: "any" }] };
            },
          }),
        interact: async (_target, _intent, record) =>
          record({ performed: { kind: "click", role: "button" } }),
        replay: () => Promise.reject(new Error("unused")),
        verifyCheck: async ({ id, kind }) => ({
          checkId: id,
          kind,
          status: "passed",
        }),
        ...overrides,
      }),
  };
}

const step = {
  index: 0,
  relationship: "urn:search",
  source: "urn:form",
} as const;
const clicked = {
  route: "canonical",
  performed: [{ kind: "click", role: "button" }],
} as const;
const check = { id: "seen", binding: "seen", kind: "test/seen", atStep: 0 };

/** Everything but the prose, which only has to be there. */
const dataOf = (events: readonly RunEvent[]) =>
  events.map((event) => {
    if (event.kind !== "step-taken") return event;
    const { trace, ...data } = event;
    assert.match(trace ?? "", /→ search\n/);
    return data;
  });

test("a live run tells its steps and checks in order, and is paced after them", async () => {
  const journey = prepared();
  assert.deepEqual(journey.path, ["urn:search"]);
  const steps = [
    { kind: "step-started", step },
    {
      kind: "step-taken",
      step,
      destination: "urn:results",
      attempts: [clicked],
      assumed: ["urn:signed-in"],
      effect: { id: "urn:searched", standing: "unverified" },
    },
  ];

  const events: RunEvent[] = [];
  const paced: number[] = [];
  const reason = await journey.execute(
    executorWith(),
    (event) => events.push(event),
    async () => {
      paced.push(events.length);
    },
  );
  assert.equal(reason, "searched");
  assert.deepEqual(dataOf(events), [
    ...steps,
    {
      kind: "checked",
      check,
      result: { checkId: "seen", kind: "test/seen", status: "passed" },
    },
  ]);
  assert.deepEqual(paced, [3]);

  // Materialising takes the same way and only declares the check.
  const materialised: RunEvent[] = [];
  const { checks } = await journey.materialise(executorWith(), (event) =>
    materialised.push(event),
  );
  assert.deepEqual(dataOf(materialised), steps);
  assert.deepEqual(checks, [check]);
});

test("a step that fails tells how far it came", async () => {
  const failures: readonly [
    Executor,
    Pick<StepFailure, "phase" | "attempts">,
    RegExp,
  ][] = [
    [
      executorWith({}, "button"),
      { phase: "offer", attempts: [] },
      /No available Command affordance/,
    ],
    [
      executorWith({
        async interact(_target, _intent, record) {
          await record({ performed: { kind: "click", role: "button" } });
          throw new Error("it is covered");
        },
      }),
      {
        phase: "perform",
        attempts: [{ ...clicked, failed: "it is covered" }],
      },
      /it is covered/,
    ],
    [
      executorWith({}, "results"),
      { phase: "arrive", attempts: [clicked] },
      /Destination was not recognized/,
    ],
  ];
  for (const [executor, progress, reason] of failures) {
    const events: RunEvent[] = [];
    await assert.rejects(
      prepared().execute(executor, (event) => events.push(event)),
      reason,
    );
    const [started, failed, ...more] = events;
    assert.deepEqual(started, { kind: "step-started", step });
    assert.ok(failed?.kind === "step-failed");
    const { reason: told, ...data } = failed;
    assert.deepEqual(data, { kind: "step-failed", step, ...progress });
    assert.match(told, reason);
    assert.deepEqual(more, []);
  }
});

test("a fallback that got through is told with the canonical route that did not", async () => {
  const events: RunEvent[] = [];
  await prepared().execute(
    executorWith({
      derive: async () => [{ kind: "canonical" }],
      recover: async () => ({ kind: "steps", steps: [{ kind: "fallback" }] }),
      async replay([way], _stepIndex, record) {
        await record?.({ kind: way!.kind });
        if (way!.kind === "canonical")
          throw new AttemptError("out of order", { kind: "unchanged" });
      },
    }),
    (event) => events.push(event),
  );
  const taken = events.find((event) => event.kind === "step-taken");
  assert.deepEqual(taken?.attempts, [
    {
      route: "canonical",
      performed: [{ kind: "canonical" }],
      failed: "out of order",
    },
    { route: "fallback", performed: [{ kind: "fallback" }] },
  ]);
});

test("a member that is chosen is told as the entry that it resolves", async () => {
  const rows: readonly Node[] = [
    {
      id: "app",
      type: "Journey",
      entries: ["entry"],
      defaultEntry: "entry",
      states: ["rows"],
    },
    { id: "entry", type: "JourneyEntry", state: "rows" },
    { id: "rows", type: "StateCollection", memberState: ["row"] },
    { id: "row", type: "State" },
  ];
  const model: Model = { nodes: new Map(rows.map((node) => [node.id, node])) };
  const frame = openStructural(model, "app").find(
    (opened) => unresolvedOf(opened).length,
  )!;
  const events: RunEvent[] = [];
  await executorWith().withSession("entry", (session) =>
    assert.rejects(
      telling((event) => events.push(event))({ model, session }, frame, {
        kind: "resolve",
        entry: unresolvedOf(frame)[0]!.id,
        choice: { collection: "rows" },
      }),
    ),
  );
  assert.deepEqual(
    events.map((event) => event.kind !== "checked" && event.step),
    Array(2).fill({ index: 0, relationship: "entry" }),
  );
});
