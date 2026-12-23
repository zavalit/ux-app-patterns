// Resolves a UJG Scenario from its own declarations. Exported as a normal ResolverPlugin.
import type { ResolverPlugin } from "@ux-app-patterns/execution-model";
import { defineUjgResolverPlugin } from "./binding.ts";
import { presentationOf, staysOf } from "./frame.ts";
import {
  classifyCondition,
  isComposite,
  nodeOf,
  nodesOf,
  type Id,
  type Model,
} from "./model.ts";
import type { Resolver } from "./resolve.ts";

function stepOf(model: Model, scenario: Id) {
  nodeOf(model, scenario, "Scenario");
  const steps = nodesOf(model, "Step").filter(
    (step) => step.scenario === scenario,
  );
  const [step] = steps;
  if (!step || steps.length > 1)
    throw new Error(
      `Unsupported: ${scenario} has ${steps.length} Steps, and only one can be resolved`,
    );
  if (!isComposite(model, step.subject))
    throw new Error(`Unsupported: ${step.id} refers to another Scenario`);
  return step;
}

/** The collection at whose members every one of `conditions` can be observed. */
function collectionFor(model: Model, step: Id, conditions: readonly Id[]): Id {
  const collections = new Set<Id>();
  for (const id of conditions) {
    const descriptor = classifyCondition(model, id);
    if (descriptor.kind !== "observable")
      throw new Error(`Unsupported: ${id} of ${step} cannot be observed`);
    if (descriptor.collection === undefined)
      throw new Error(
        `Unsupported: ${id} of ${step} does not scope to one collection`,
      );
    collections.add(descriptor.collection);
  }
  const [collection] = collections;
  if (collection === undefined || collections.size > 1)
    throw new Error(
      `Unsupported: the Conditions of ${step} do not concern one collection`,
    );
  return collection;
}

export function scenarioResolver(model: Model, scenario: Id): Resolver {
  const { id, subject, conditions = [] } = stepOf(model, scenario);
  const collection = collectionFor(model, id, conditions);
  return {
    async select({ frame, unresolved, evaluate }) {
      const isWithinSubject = (stay: string) =>
        presentationOf(frame, stay).some(({ vertex }) => vertex === subject);
      const established = staysOf(frame).find(
        (stay) =>
          stay.member?.collection === collection && isWithinSubject(stay.id),
      );
      if (established) {
        for (const condition of conditions) {
          const outcome = await evaluate(condition, established.id);
          if (outcome !== "holds")
            throw new Error(
              `${id} is not experienced: ${condition} ${outcome} at the current member`,
            );
        }
        return {
          kind: "complete",
          completed: `${id} is experienced at a member where its Conditions hold`,
        };
      }
      const entry = unresolved.find(
        (item) =>
          item.collection === collection &&
          !item.invocation &&
          item.parent !== undefined &&
          isWithinSubject(item.parent),
      );
      if (!entry)
        throw new Error(
          `Unsupported: ${subject} is not current with an entry of ${collection}, and the Scenario does not say how to get there`,
        );
      return {
        kind: "resolve",
        entry: entry.id,
        choice: { collection, conditions },
      };
    },
  };
}

export const scenarioResolverPlugin: ResolverPlugin<Model> =
  defineUjgResolverPlugin((model, options) => {
    const { scenario, ...unknown } = options;
    const [extra] = Object.keys(unknown);
    if (extra !== undefined)
      throw new Error(`Unknown scenario resolver option ${extra}`);
    if (typeof scenario !== "string" || !scenario)
      throw new Error("scenario resolver requires a scenario option");
    return scenarioResolver(model, scenario);
  });

export default scenarioResolverPlugin;
