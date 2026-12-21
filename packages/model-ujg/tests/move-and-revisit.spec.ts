// Runs the configured experience against the real file manager, and shows what it refuses to conclude.
import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";
import {
  difference,
  loadConfig,
  playwrightExecutor,
  runSuite,
  traceOf,
  type JourneyResult,
  type Registry,
  type Resolver,
  type Session,
} from "@ux-app-patterns/model-ujg";
import { fileManagerExtension } from "../fixtures/file-manager.ts";
import { registry } from "../fixtures/registry.ts";

const config = loadConfig(
  fileURLToPath(new URL("../../../mesh.yaml", import.meta.url)),
);

async function run(components: Registry): Promise<JourneyResult> {
  const [result, ...more] = await runSuite(config, components);
  expect(more).toEqual([]);
  return result!;
}

const withSessions = (change: (session: Session) => Session): Registry => ({
  ...registry,
  executors: {
    playwright: (options, client) => {
      const executor = playwrightExecutor(options, client);
      return {
        withSession: (entry, work) =>
          executor.withSession(entry, (session) => work(change(session))),
      };
    },
  },
});

const failureOf = (result: JourneyResult) =>
  result.status === "failed" ? result.failure : undefined;

const taken = ({ steps }: JourneyResult) =>
  steps.map(({ relationship }) => relationship.id.split(":").at(-1));

test("moves a file and revisits its folder @demo", async () => {
  test.setTimeout(180_000);
  const result = await run(registry);
  console.log(`\n${traceOf(result)}\n`);
  expect(failureOf(result)).toBeUndefined();

  const { steps } = result;
  const names = taken(result);
  expect(names.slice(0, 7)).toEqual([
    "search",
    "search-completed",
    "select-file",
    "move-selected",
    "cancel-move",
    "move-selected",
    "commit-move",
  ]);
  const invoked = steps[names.indexOf("move-selected")]!;
  const cancelled = steps[names.indexOf("cancel-move")]!;
  expect(cancelled.after.root).toEqual(invoked.before.root);

  const committed = steps[names.indexOf("commit-move")]!;
  const { entered, left } = difference(committed.before, committed.after);
  const folder = (stays: typeof entered) =>
    stays.find(({ vertex }) => vertex.endsWith(":folder"));
  expect(folder(entered)?.member).toEqual(folder(left)?.member);
  expect(folder(entered)?.id).not.toBe(folder(left)?.id);
});

test("does not infer Pending from the results that follow it", async () => {
  const result = await run(
    withSessions((session) => ({
      ...session,
      page: {
        ...session.page,
        count: async (queries) =>
          queries.some(
            ({ name, features }) =>
              name === "Search progress" || features.busy === "true",
          )
            ? 0
            : session.page.count(queries),
      },
    })),
  );
  expect(taken(result)).toEqual([]);
  expect(failureOf(result)?.name).toBe("Unestablished");
  expect(failureOf(result)?.message).toContain("search was not recognized");
});

test("stops after an interaction that did not finish, without trying again", async () => {
  let attempts = 0;
  const result = await run(
    withSessions((session) => ({
      ...session,
      async perform() {
        attempts += 1;
        throw new Error("The pointer was lost");
      },
    })),
  );
  expect(attempts).toBe(1);
  expect(failureOf(result)?.name).toBe("Unestablished");
});

test("refuses a condition that is neither observed nor assumed", async () => {
  const resolver = fileManagerExtension().resolvers["move-and-revisit"]!;
  const silent: Resolver = {
    async *resolve(start) {
      const path = resolver.resolve(start);
      let next = await path.next();
      while (!next.done) {
        next = await path.next(yield { ...next.value, assuming: [] });
      }
      return next.value;
    },
  };
  const result = await run({
    ...registry,
    extensions: {
      "file-manager-extension": () => ({
        resolvers: { "move-and-revisit": silent },
      }),
    },
  });
  expect(taken(result)).toEqual(["search"]);
  expect(failureOf(result)?.name).toBe("Refused");
  expect(failureOf(result)?.message).toContain("current-search-completed");
});
