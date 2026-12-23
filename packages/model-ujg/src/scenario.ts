// Resolves a UJG Scenario from its own declarations. It supports one Step whose Conditions can be observed at the
// members of one collection, and says so of every other Scenario.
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
    if (descriptor.collections.length !== 1)
      throw new Error(
        `Unsupported: ${id} of ${step} does not scope to one collection`,
      );
    collections.add(descriptor.collections[0]!);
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
