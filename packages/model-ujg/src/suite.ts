// Composes the components a configuration names and lets each resolver lead its experience, one relationship at a time.
import type {
  Completion,
  Factory,
  Registry,
  Resolver,
  Situation,
} from "./components.ts";
import type { ComponentConfig, JourneyConfig, SuiteConfig } from "./config.ts";
import { isRetaining, offersOf, openFrame, type Frame } from "./frame.ts";
import { nodeOf, type Id, type Model } from "./model.ts";
import {
  recognizeAffordances,
  recognizeJourney,
  recognizeMembers,
  recognizeObjects,
} from "./observation.ts";
import {
  neighborOf,
  realize,
  recognized,
  type Experience,
  type Step,
} from "./realize.ts";

/** What one configured journey gave in one input mode. The steps are kept when it failed. */
export type JourneyResult = Readonly<{
  test: string;
  inputMode: string;
  journey: string;
  opened?: Frame;
  steps: readonly Step[];
}> &
  (
    | Readonly<{ status: "completed"; completion: Completion }>
    | Readonly<{ status: "failed"; failure: Error }>
  );

function lookUp<T>(
  known: ReadonlyMap<string, T> | Readonly<Record<string, T>>,
  name: string,
  kind: string,
): T {
  const entries = known instanceof Map ? known : new Map(Object.entries(known));
  const found = entries.get(name);
  if (found === undefined)
    throw new Error(
      `There is no ${kind} ${name}; there is ${[...entries.keys()].join(", ") || "none"}`,
    );
  return found;
}

const build = <T, D extends unknown[]>(
  factories: Readonly<Record<string, Factory<T, D>>>,
  { use, options }: ComponentConfig,
  kind: string,
  ...dependencies: D
): T => lookUp(factories, use, kind)(options, ...dependencies);

const situationOf = (experience: Experience, frame: Frame): Situation => ({
  frame,
  offers: offersOf(experience.model, frame),
  affordances: (offer) =>
    recognized(experience, `What gives ${offer.relationship.id}`, (reading) =>
      recognizeAffordances(reading, frame, offer),
    ),
  members: (collection, conditions = []) =>
    recognized(experience, `What ${collection} holds`, (reading) =>
      recognizeMembers(reading, frame, collection, conditions),
    ),
  neighbor: (offer) => neighborOf(experience, frame, offer),
  objects: (stay, binding) =>
    recognized(experience, `What ${binding} recognizes`, (reading) =>
      recognizeObjects(reading, frame, stay, binding),
    ),
});

const open = async (experience: Experience, journey: Id): Promise<Frame> =>
  openFrame(
    journey,
    await recognized(experience, `The entry of ${journey}`, (reading) =>
      recognizeJourney(reading, journey),
    ),
  );

/** Lets `resolver` lead from the opened `frame`, adding every realized step to `steps`. */
async function follow(
  experience: Experience,
  resolver: Resolver,
  opened: Frame,
  steps: Step[],
): Promise<Completion> {
  let frame = opened;
  const path = resolver.resolve(situationOf(experience, frame));
  let next = await path.next();
  while (!next.done) {
    const step = await realize(experience, frame, next.value);
    steps.push(step);
    frame = step.after;
    next = await path.next(situationOf(experience, frame));
  }
  if (isRetaining(frame.root.at))
    throw new Error("The resolver completed while an invocation is active");
  return next.value;
}

/** Every journey of every test in each of its input modes, with the components it names. */
function compose(config: SuiteConfig, registry: Registry) {
  const load = build(registry.models, config.model, "model");
  const extensions = new Map(
    [...config.extensions].map(([id, item]) => [
      id,
      build(registry.extensions, item, "model extension"),
    ]),
  );
  const executors = new Map(
    [...config.executors].map(([name, item]) => [
      name,
      build(
        registry.executors,
        item,
        "executor",
        build(registry.clients, item.client, "client"),
      ),
    ]),
  );
  const selectors = new Map(
    [...config.modalitySelectors].map(([name, item]) => [
      name,
      build(registry.modalitySelectors, item, "modality selector"),
    ]),
  );

  /** The resolver that `use` names: one of an extension, or one for the Scenario given with it. */
  const resolverOf = (
    { use, scenario }: JourneyConfig["resolver"],
    model: Model,
  ): Resolver => {
    if (scenario !== undefined)
      return lookUp(
        registry.scenarioResolvers,
        use,
        "Scenario resolver",
      )(model, scenario);
    const [extension = "", name = ""] = use.split("/");
    const { resolvers } = lookUp(extensions, extension, "model extension");
    return lookUp(resolvers, name, "resolver");
  };

  const prepare = (
    item: JourneyConfig,
    assigned: ReadonlyMap<string, string>,
  ) => {
    const model = load(item.source);
    const { id, defaultEntry } = nodeOf(model, item.select, "Journey");
    if (defaultEntry === undefined)
      throw new Error(`Unsupported: ${id} leaves its entry open`);
    return {
      model,
      journey: id,
      entry: defaultEntry,
      resolver: resolverOf(item.resolver, model),
      executor: lookUp(executors, item.executor, "executor"),
      modality: lookUp(
        selectors,
        lookUp(assigned, item.id, "modality selector for the journey"),
        "modality selector",
      ),
    };
  };
  return [...config.tests].flatMap(([test, { journeys, inputModes }]) =>
    [...inputModes].flatMap(([inputMode, assigned]) =>
      journeys.map((item) => ({
        names: { test, inputMode, journey: item.id },
        ...prepare(item, assigned),
      })),
    ),
  );
}

/** Runs what `config` composes. A wrong configuration fails before a session starts. */
export async function runSuite(
  config: SuiteConfig,
  registry: Registry,
): Promise<readonly JourneyResult[]> {
  const results: JourneyResult[] = [];
  for (const item of compose(config, registry)) {
    const { names, model, journey, entry, resolver, executor, modality } = item;
    const steps: Step[] = [];
    let opened: Frame | undefined;
    const outcome = await executor
      .withSession(entry, async (session) => {
        const experience = { model, session, modality };
        opened = await open(experience, journey);
        return follow(experience, resolver, opened, steps);
      })
      .then(
        (completion) => ({ status: "completed", completion }) as const,
        (failure: Error) => ({ status: "failed", failure }) as const,
      );
    results.push({
      ...names,
      ...(opened && { opened }),
      steps,
      ...outcome,
    });
  }
  return results;
}
