// Composes the components a configuration names and lets each resolver lead its experience, one relationship at a time.
import type {
  Completion,
  Factory,
  Registry,
  Resolver,
  Situation,
} from "./components.ts";
import type { ComponentConfig, JourneyConfig, SuiteConfig } from "./config.ts";
import {
  isRetaining,
  offersOf,
  openFrame,
  positionsOf,
  type Frame,
} from "./frame.ts";
import { nodeOf, type Id, type Model } from "./model.ts";
import {
  recognizeAffordances,
  recognizeJourney,
  recognizeMembers,
} from "./observation.ts";
import { realize, recognized, type Experience, type Step } from "./realize.ts";

/** What one configured journey gave in one input mode. The steps are kept when it failed. */
export type JourneyResult = Readonly<{
  test: string;
  inputMode: string;
  journey: string;
  model: Model;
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

const situationOf = (
  { model, session }: Experience,
  frame: Frame,
): Situation => ({
  frame,
  offers: offersOf(model, frame),
  affordances: (offer) =>
    recognized(session, `What gives ${offer.relationship.id}`, () =>
      recognizeAffordances(model, session.page, frame, offer),
    ),
  members(collection) {
    const { emptyState } = nodeOf(model, collection, "StateCollection");
    const at = positionsOf(frame).find(
      ({ journey: { at } }) =>
        at.member?.collection === collection ||
        [collection, emptyState].includes(at.vertex),
    );
    if (!at) throw new Error(`${collection} is not current`);
    const stay = at.journey.at.id;
    return recognized(session, `What ${collection} holds`, () =>
      recognizeMembers(model, session.page, frame, collection, stay),
    );
  },
});

const open = async (
  { model, session }: Experience,
  journey: Id,
): Promise<Frame> =>
  openFrame(
    journey,
    await recognized(session, `The entry of ${journey}`, () =>
      recognizeJourney(model, session.page, journey),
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

  const prepare = (
    item: JourneyConfig,
    assigned: ReadonlyMap<string, string>,
  ) => {
    const [extension = "", name = ""] = item.resolver.split("/");
    const { resolvers } = lookUp(extensions, extension, "model extension");
    const model = load(item.source);
    const { id, defaultEntry } = nodeOf(model, item.select, "Journey");
    if (defaultEntry === undefined)
      throw new Error(`Unsupported: ${id} leaves its entry open`);
    return {
      model,
      journey: id,
      entry: defaultEntry,
      resolver: lookUp(resolvers, name, "resolver"),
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
      model,
      ...(opened && { opened }),
      steps,
      ...outcome,
    });
  }
  return results;
}
