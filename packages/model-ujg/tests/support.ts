// What the browser tests share: running one configured test, and changing one component of it.
import { expect } from "@playwright/test";
import { fileURLToPath } from "node:url";
import {
  loadConfig,
  playwrightExecutor,
  positionsOf,
  runSuite,
  traceOf,
  type JourneyResult,
  type Registry,
  type Resolver,
  type Session,
  type Situation,
  type Step,
} from "@ux-app-patterns/model-ujg";

/** Runs the test `name` of the suite at `path`, relative to this directory. */
export async function run(
  path: string,
  name: string,
  components: Registry,
): Promise<JourneyResult> {
  const config = loadConfig(fileURLToPath(new URL(path, import.meta.url)));
  const test = config.tests.get(name);
  if (!test) throw new Error(`${path} has no test ${name}`);
  const [result, ...more] = await runSuite(
    { ...config, tests: new Map([[name, test]]) },
    components,
  );
  expect(more).toEqual([]);
  console.log(`\n${traceOf(result!)}\n`);
  return result!;
}

export const withSessions = (
  registry: Registry,
  change: (session: Session) => Session,
): Registry => ({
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

/** `registry` in which every resolver of `extension` called `name` is `resolve`. */
export const withResolver = (
  registry: Registry,
  extension: string,
  name: string,
  resolve: Resolver["resolve"],
): Registry => ({
  ...registry,
  extensions: { [extension]: () => ({ resolvers: { [name]: { resolve } } }) },
});

export const failureOf = (result: JourneyResult) =>
  result.status === "failed" ? result.failure : undefined;

const local = (id: string) => id.slice(id.lastIndexOf(":") + 1);

/** The relationships taken, and `establish` for each member that was selected. */
export const taken = ({ steps }: { steps: readonly Step[] }) =>
  steps.map((step) =>
    "relationship" in step ? local(step.relationship.id) : "establish",
  );

/** The current stay at the vertex called `name`. */
export function stayAt({ frame }: Pick<Situation, "frame">, name: string) {
  const found = positionsOf(frame).find(
    ({ journey }) => local(journey.at.vertex) === name,
  );
  if (!found) throw new Error(`${name} is not current`);
  return found.journey.at;
}

export function offered(
  { offers }: Situation,
  name: string,
  direction?: "forward" | "backward",
) {
  const found = offers.find(
    (offer) =>
      local(offer.relationship.id) === name && offer.direction === direction,
  );
  if (!found) throw new Error(`${name} is not offered`);
  return found;
}
