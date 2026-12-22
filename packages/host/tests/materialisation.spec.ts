import { setTimeout as wait } from "node:timers/promises";
import { expect, test } from "@playwright/test";
import { tilesClient } from "../fixtures/tiles.ts";
import { scripted } from "../fixtures/script.ts";
import { inTiles } from "./support.ts";
import { registry } from "../fixtures/registry.ts";
import {
  executeMaterialisation,
  type Executor,
  type Materialisation,
  type Session,
} from "@ux-app-patterns/execution-model";
import { playwrightExecutor } from "@ux-app-patterns/executor-playwright";
import { loadSuite } from "../src/index.ts";
import { pathOf } from "./support.ts";

const runs = loadSuite(pathOf("../../../mesh.yaml"), registry);

for (const run of runs.filter(({ test }) => test.startsWith("searched-file"))) {
  test(`portable search: ${run.test} (${run.inputMode})`, async () => {
    const plan = await run.materialise();
    const json = JSON.stringify(plan);
    expect(json).not.toContain('"ref":');
    const fresh: Materialisation = JSON.parse(json);
    const search = fresh.relationships.find(({ relationship }) =>
      relationship.endsWith(":search"),
    )!;
    expect(search.temporary).toBe(true);
    expect(search.interaction?.steps.at(-1)?.type).toBe("MutationStep");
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
  test(`portable experience: ${run.test} (${run.inputMode})`, async () => {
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
  const [tiles] = loadSuite(pathOf("../fixtures/tiles/mesh.yaml"), registry);
  await expect(tiles!.materialise()).rejects.toThrow(
    "no unique portable locator",
  );
});

test("a fresh execution refuses a wrong search, missed Pending or failed selection effect", async () => {
  const run = runs.find(
    ({ test, inputMode }) =>
      test === "searched-file" && inputMode === "pointer",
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
                step.type === "MutationStep"
                  ? { ...step, value: "Report.pdf" }
                  : step,
              ),
            },
          }
        : item,
    ),
  };
  await expect(run.verify(badSearch)).rejects.toThrow("search-completed");

  const executor = playwrightExecutor(
    { timeoutMs: 1200 },
    { urlOf: () => "http://localhost:4520/" },
  );
  const withSession = (change: (session: Session) => Session): Executor => ({
    withSession: (entry, work) =>
      executor.withSession(entry, (session) => work(change(session))),
  });
  const missedPending = withSession((session) => {
    let entered = Promise.resolve();
    return {
      ...session,
      read: async (work) => {
        await entered;
        return session.read(work);
      },
      hand: (modality) => {
        const hand = session.hand(modality);
        return {
          ...hand,
          enter: (ref, value) =>
            (entered = hand.enter(ref, value).then(() => wait(600))),
        };
      },
    };
  });
  await expect(executeMaterialisation(missedPending, plan)).rejects.toThrow(
    "temporary destination was not observed",
  );

  let activations = 0;
  const noSelection = withSession((session) => ({
    ...session,
    hand: (modality) => {
      const hand = session.hand(modality);
      return {
        ...hand,
        activate: async (ref) => {
          if (++activations === 1) await hand.activate(ref);
        },
      };
    },
  }));
  await expect(executeMaterialisation(noSelection, plan)).rejects.toThrow(
    "selected-file",
  );
  expect(activations).toBe(2);
});

test("a recorded keyboard step cannot search adaptively for its destination", async () => {
  const run = runs.find(
    ({ test, inputMode }) =>
      test === "searched-file" && inputMode === "keyboard",
  )!;
  const plan = await run.materialise();
  const search = plan.relationships.find(({ relationship }) =>
    relationship.endsWith(":search"),
  )!;
  const [first, ...rest] = search.interaction!.steps;
  expect(first).toMatchObject({ type: "MoveStep", moveKind: "nextStop" });
  if (first?.type !== "MoveStep") throw new Error("No move");
  const bad: Materialisation = {
    ...plan,
    relationships: plan.relationships.map((item) =>
      item === search
        ? {
            ...item,
            interaction: {
              ...item.interaction!,
              steps: [{ ...first, moveKind: "previousStop" }, ...rest],
            },
          }
        : item,
    ),
  };
  await expect(run.verify(bad)).rejects.toThrow("does not have keyboard focus");
});

test("an authored unique CustomLocator is portable without an accessible name", async () => {
  const [run] = loadSuite(pathOf("../fixtures/tiles/mesh.yaml"), {
    ...registry,
    clients: {
      ...registry.clients,
      "tiles-client": () => tilesClient("single"),
    },
    extensions: {
      ...registry.extensions,
      "tiles-extension": () => ({
        resolvers: {
          "open-and-return": () =>
            scripted(async function* (now) {
              now = yield inTiles.take(now, "open");
              yield inTiles.take(now, "return");
              return "returned";
            }),
        },
      }),
    },
  });
  const plan = JSON.parse(
    JSON.stringify(await run!.materialise()),
  ) as Materialisation;
  expect(plan.relationships[0]!.interaction?.steps[0]?.target).toEqual([
    expect.objectContaining({
      extensions: { "urn:ux-app-patterns:locator:css": "[data-open]" },
    }),
  ]);
  expect(await run!.verify(plan)).toEqual({ assumed: [], unverified: [] });
});
