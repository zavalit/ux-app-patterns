import { setTimeout as wait } from "node:timers/promises";
import { expect, test } from "@playwright/test";
import type {
  Executor,
  Materialisation,
  Session,
} from "@ux-app-patterns/execution-model";
import { playwrightExecutor } from "@ux-app-patterns/executor-playwright";
import { executeMaterialisation } from "@ux-app-patterns/runner";
import { registry } from "../fixtures/registry.ts";
import { tilesClientPlugin } from "../fixtures/tiles.ts";
import { loadSuite } from "../src/index.ts";
import { pathOf } from "./support.ts";

const runs = loadSuite(
  pathOf("../../../apps/file-manager/mesh.yaml"),
  registry,
);

for (const run of runs.filter(({ test }) => test.startsWith("searched-file"))) {
  test(`portable search: ${run.test} (${run.executor} / ${run.inputMode})`, async () => {
    const plan = await run.materialise();
    const json = JSON.stringify(plan);
    expect(json).not.toContain('"ref":');
    expect(json).not.toContain("urn:derived:accessible-object");
    const fresh: Materialisation = JSON.parse(json);
    const search = fresh.relationships.find(({ relationship }) =>
      relationship.endsWith(":search"),
    )!;
    expect(search.temporary).toBe(true);
    expect(search.interaction?.steps.at(-1)?.kind).toMatch(
      /^(mutate|MutationStep)$/,
    );
    expect(
      fresh.relationships.find(({ relationship }) =>
        relationship.endsWith(":search-completed"),
      )?.interaction,
    ).toBeUndefined();
    const verified = await run.verify(fresh);
    expect(verified.unverified).toEqual([]);
    expect(verified.assumed).toContain(
      "urn:ux-app-patterns:file-manager:current-search-completed",
    );
  });
}

for (const run of runs.filter(
  ({ test }) => !test.startsWith("searched-file"),
)) {
  test(`portable experience: ${run.test} (${run.executor} / ${run.inputMode})`, async () => {
    const plan = JSON.parse(
      JSON.stringify(await run.materialise()),
    ) as Materialisation;
    const result = await run.verify(plan);
    expect(result.unverified).toEqual(
      run.test.startsWith("moved-file")
        ? ["urn:ux-app-patterns:file-manager:membership-change"]
        : [],
    );
  });
}

test("the artifact does not silently select indistinguishable CustomLocator members", async () => {
  const [tiles] = loadSuite(pathOf("../fixtures/tiles/mesh.yaml"), {
    ...registry,
    "tiles-client": tilesClientPlugin("indistinguishable"),
  });
  await expect(tiles!.materialise()).rejects.toThrow(
    "no unique portable locator",
  );
});

test("a fresh execution refuses a wrong search, missed Pending or failed selection effect", async () => {
  const run = runs.find(
    ({ test, inputMode }) =>
      test === "searched-file" && inputMode === "default",
  )!;
  const plan = await run.materialise();
  const search = plan.relationships.find(({ relationship }) =>
    relationship.endsWith(":search"),
  )!;
  const badSearch: Materialisation = {
    ...plan,
    relationships: plan.relationships.map((item) =>
      item === search
        ? {
            ...item,
            interaction: {
              ...item.interaction!,
              steps: item.interaction!.steps.map((step) =>
                step.kind === "mutate"
                  ? { ...step, params: { value: "Report.pdf" } }
                  : step,
              ),
            },
          }
        : item,
    ),
  };
  await expect(run.verify(badSearch)).rejects.toThrow("search-completed");

  const executor = playwrightExecutor(
    { inputMode: "default", timeoutMs: 1200 },
    { urlOf: () => "http://localhost:4520/" },
  );
  const withSession = (change: (session: Session) => Session): Executor => ({
    inputMode: executor.inputMode,
    withSession: (entry, work, opts) =>
      executor.withSession(entry, (session) => work(change(session)), opts),
  });
  const missedPending = withSession((session) => {
    let entered = Promise.resolve();
    return {
      ...session,
      read: async (work) => {
        await entered;
        return session.read(work);
      },
      replay: (steps, stepIndex) => {
        if (steps.some((step) => step.kind === "mutate")) {
          entered = session.replay(steps, stepIndex).then(() => wait(600));
          return entered;
        }
        return session.replay(steps, stepIndex);
      },
    };
  });
  await expect(executeMaterialisation(missedPending, plan)).rejects.toThrow(
    "temporary destination was not observed",
  );

  let activations = 0;
  const noSelection = withSession((session) => ({
    ...session,
    replay: async (steps, stepIndex) => {
      const filtered = steps.filter(
        (step) => !(step.kind === "activate" && ++activations > 1),
      );
      if (!filtered.length) return;
      return session.replay(filtered, stepIndex);
    },
  }));
  await expect(executeMaterialisation(noSelection, plan)).rejects.toThrow(
    "selected-file",
  );
  expect(activations).toBe(2);
});

test("recorded keyboard moves omit intermediate targets and cannot search adaptively on replay", async () => {
  const run = runs.find(({ test }) => test === "searched-file-keyboard")!;
  const plan = await run.materialise();
  const search = plan.relationships.find(({ relationship }) =>
    relationship.endsWith(":search"),
  )!;
  const moves = search.interaction!.steps.filter(
    (step) => step.kind === "MoveStep",
  );
  expect(moves.length).toBeGreaterThan(1);
  // Minimal PhysicalStep targeting: intermediate moves omit target, final move carries it.
  for (const intermediate of moves.slice(0, -1)) {
    expect(intermediate.target).toBeUndefined();
  }
  expect(moves.at(-1)?.target).toBeDefined();

  const [first, ...rest] = search.interaction!.steps;
  expect(first).toMatchObject({
    kind: "MoveStep",
    params: { moveKind: "nextStop" },
  });
  const bad: Materialisation = {
    ...plan,
    relationships: plan.relationships.map((item) =>
      item === search
        ? {
            ...item,
            interaction: {
              ...item.interaction!,
              steps: [
                { ...first!, params: { moveKind: "previousStop" } },
                ...rest,
              ],
            },
          }
        : item,
    ),
  };
  await expect(run.verify(bad)).rejects.toThrow("does not have keyboard focus");
});

test("an authored unique CustomLocator is portable without an accessible name", async () => {
  const [run] = loadSuite(pathOf("../fixtures/tiles/mesh.yaml"), registry);
  const plan = JSON.parse(
    JSON.stringify(await run!.materialise()),
  ) as Materialisation;
  expect(plan.relationships[0]!.interaction?.steps[0]?.target).toEqual([
    expect.objectContaining({
      extensions: { "urn:ux-app-patterns:locator:css": "[data-mark=off]" },
    }),
  ]);
  expect(await run!.verify(plan)).toEqual({
    assumed: [],
    unverified: [],
    checks: [],
    canonicalFailures: [],
  });
});
