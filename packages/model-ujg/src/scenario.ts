// Resolves a UJG Scenario: it reads what is intended from the model, observes which concrete members qualify, and
// selects one of them. It supports a Scenario of one Step and says so of every other.
import type { Resolver, Situation } from "./components.ts";
import { positionsOf } from "./frame.ts";
import { nodeOf, nodesOf, type Id, type Model, type Node } from "./model.ts";

/** The only Step of `scenario`. */
function stepOf(model: Model, scenario: Id): Node<"Step"> {
  const { id } = nodeOf(model, scenario, "Scenario");
  const [step, ...more] = nodesOf(model, "Step").filter(
    (item) => item.scenario === id,
  );
  if (!step || more.length)
    throw new Error(
      `Unsupported: ${id} has ${more.length + (step ? 1 : 0)} Steps, and only one can be resolved`,
    );
  return step;
}

/** The one collection at whose members the conditions of `step` can be observed. */
function qualification(model: Model, { id, conditions }: Node<"Step">) {
  const declared = [conditions ?? []].flat();
  const collections = declared.map((condition) => {
    const node = nodeOf(model, condition, "Condition", "ObservableCondition");
    if (node.type === "Condition")
      throw new Error(
        `Unsupported: ${condition} of ${id} cannot be observed, and declaring it does not make it hold`,
      );
    return node.collection;
  });
  const [collection, ...others] = new Set(collections);
  if (collection === undefined || others.length)
    throw new Error(
      `Unsupported: the conditions of ${id} are not about the members of one collection`,
    );
  return { collection, conditions: declared };
}

/** Whether a member of `collection` is current within the experience of `subject`. */
const isExperienced = (
  { frame }: Situation,
  subject: Id,
  collection: Id,
): boolean =>
  positionsOf(frame).some(
    ({ journey, within }) =>
      journey.at.member?.collection === collection &&
      within.some(({ at }) => at.vertex === subject),
  );

/** Resolves `scenario` by establishing the first qualifying member in presentation order. */
export function scenarioResolver(model: Model, scenario: Id): Resolver {
  const step = stepOf(model, scenario);
  const subject = model.nodes.get(step.subject);
  if (subject?.type !== "CompositeState")
    throw new Error(
      `Unsupported: the subject of ${step.id} is not a CompositeState`,
    );
  const { collection, conditions } = qualification(model, step);

  return {
    async *resolve(start) {
      if (
        !positionsOf(start.frame).some(
          ({ journey }) => journey.at.vertex === subject.id,
        )
      )
        throw new Error(`Unsupported: ${subject.id} is not current on opening`);
      const [first] = await start.members(collection, conditions);
      if (!first)
        throw new Error(`No member of ${collection} qualifies for ${step.id}`);
      const reached = isExperienced(start, subject.id, collection)
        ? start
        : yield first;
      if (!isExperienced(reached, subject.id, collection))
        throw new Error(`${step.id} is not experienced within ${subject.id}`);
      return {
        reason: `${step.id} is experienced at a member where its conditions were observed`,
      };
    },
  };
}
