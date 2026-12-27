// What a live run and a replay tell alike, and what is made from it.
import assert from "node:assert/strict";
import test from "node:test";
import {
  attempt,
  resultOf,
  StepError,
  takeStep,
  verifyCheck,
  type Attempt,
  type DeclaredCheck,
  type RunEvent,
  type StepRef,
  type Taken,
} from "../src/index.ts";

const step: StepRef = {
  index: 2,
  relationship: "urn:open",
  source: "urn:page",
};
const pressed: Attempt = {
  route: "canonical",
  performed: [{ kind: "press", role: "button", name: "Open" }],
};
const taken: Taken = { destination: "urn:dialog", attempts: [pressed] };

/** What is told while `work` goes on, and how that ends. */
async function heardOf(work: (emit: (event: RunEvent) => void) => unknown) {
  const events: RunEvent[] = [];
  const [outcome] = await Promise.allSettled([
    Promise.resolve(work((event) => events.push(event))),
  ]);
  return { events, outcome };
}

test("a step tells that it starts and how it was taken, and passes on what it found", async () => {
  const { events, outcome } = await heardOf((emit) =>
    takeStep(
      emit,
      step,
      () => Promise.resolve("a dialog"),
      () => taken,
    ),
  );
  assert.deepEqual(events, [
    { kind: "step-started", step },
    { kind: "step-taken", step, ...taken },
  ]);
  assert.deepEqual(outcome, { status: "fulfilled", value: "a dialog" });
});

test("a step that fails tells how far it came, and its error passes through", async () => {
  const failure = {
    phase: "arrive",
    attempts: [pressed],
    reason: "no dialog",
  } as const;
  const failures: readonly [Error, object][] = [
    [new StepError("urn:open was not taken: no dialog", failure), failure],
    // An error that says nothing about a performance comes from before it.
    [
      new Error("no button"),
      { phase: "offer", attempts: [], reason: "no button" },
    ],
  ];
  for (const [error, told] of failures) {
    const { events, outcome } = await heardOf((emit) =>
      takeStep(
        emit,
        step,
        () => Promise.reject(error),
        () => taken,
      ),
    );
    assert.deepEqual(events, [
      { kind: "step-started", step },
      { kind: "step-failed", step, ...told },
    ]);
    assert.deepEqual(outcome, { status: "rejected", reason: error });
  }
});

test("an attempt keeps everything that was performed, also when it does not get through", async () => {
  const kept: Attempt[] = [];
  const keep = (tried: Attempt) => {
    kept.push(tried);
  };
  await attempt("canonical", async (record) => record({ kind: "move" }), keep);
  const stuck = new Error("stuck");
  await assert.rejects(
    attempt(
      "fallback",
      async (record) => {
        record({ kind: "move" });
        throw stuck;
      },
      keep,
    ),
    stuck,
  );
  assert.deepEqual(kept, [
    { route: "canonical", performed: [{ kind: "move" }] },
    { route: "fallback", performed: [{ kind: "move" }], failed: "stuck" },
  ]);
});

test("a check is told with what its observer found, and is refused without one", async () => {
  const check: DeclaredCheck = {
    id: "returned",
    binding: "returned",
    kind: "test/returned",
    atStep: 2,
  };
  const result = {
    checkId: "returned",
    kind: "test/returned",
    status: "failed",
    message: "it is elsewhere",
  } as const;

  const verified = await heardOf((emit) =>
    verifyCheck(emit, { verifyCheck: () => Promise.resolve(result) }, check),
  );
  assert.deepEqual(verified.events, [{ kind: "checked", check, result }]);

  const refused = await heardOf((emit) => verifyCheck(emit, {}, check));
  assert.deepEqual(refused.events, []);
  assert.match(
    String(refused.outcome?.status === "rejected" && refused.outcome.reason),
    /No observer available to verify check returned/,
  );
});

test("the result of a path is made from nothing but its events", () => {
  const check = { id: "c", binding: "c", kind: "k", atStep: 0 };
  const result = { checkId: "c", kind: "k", status: "passed" } as const;
  const at = (index: number): StepRef => ({ index, relationship: `r${index}` });
  assert.deepEqual(resultOf([]), {
    unverified: [],
    assumed: [],
    checks: [],
    canonicalFailures: [],
  });
  assert.deepEqual(
    resultOf([
      { kind: "step-started", step: at(0) },
      {
        kind: "step-taken",
        step: at(0),
        destination: "a",
        attempts: [
          { route: "canonical", performed: [], failed: "out of order" },
          { route: "fallback", performed: [] },
        ],
        effect: { id: "saved", standing: "unverified" },
      },
      { kind: "checked", check, result },
      {
        kind: "step-taken",
        step: at(1),
        destination: "b",
        attempts: [{ route: "canonical", performed: [] }],
        assumed: ["signed-in"],
        effect: { id: "moved", standing: "verified" },
      },
      // What was not taken leaves nothing behind.
      {
        kind: "step-failed",
        step: at(2),
        phase: "perform",
        attempts: [{ route: "canonical", performed: [], failed: "stuck" }],
        reason: "stuck",
      },
    ]),
    {
      unverified: ["saved"],
      assumed: ["signed-in"],
      checks: [result],
      canonicalFailures: [
        { stepIndex: 0, relationship: "r0", message: "out of order" },
      ],
    },
  );
});
