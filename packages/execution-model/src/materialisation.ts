// A generated execution artifact. Not an authored Operability declaration or a semantic continuation.
import type { Id } from "./core.ts";
import {
  gesture,
  type Gesture,
  type Executor,
  type PortableQuery,
  type Session,
  type View,
} from "./executor.ts";
import { holds, intersection, type Check } from "./observation.ts";
import { awaitRead, during, Missing } from "./reading.ts";

export type PhysicalStep = Gesture &
  Readonly<{ target: readonly PortableQuery[] }>;

export type RelationshipMaterialisation = Readonly<{
  relationship: Id;
  source?: Id;
  destination: Id;
  direction?: "forward" | "backward";
  before: readonly Check[];
  interaction?: Readonly<{ modality: Id; steps: readonly PhysicalStep[] }>;
  after: readonly Check[];
  temporary?: true;
  assumed?: readonly Id[];
  effect?: Readonly<{ id: Id }> &
    (
      | Readonly<{ standing: "verified"; checks: readonly Check[] }>
      | Readonly<{ standing: "unverified" }>
    );
}>;

export type Materialisation = Readonly<{
  version: 2;
  entry: Id;
  opening: readonly Check[];
  relationships: readonly RelationshipMaterialisation[];
}>;

async function verify(view: View, checks: readonly Check[]) {
  for (const check of checks)
    if (!(await holds(view, check)))
      throw new Missing(`${check.subject} did not hold`);
}

async function act(
  session: Session,
  interaction: NonNullable<RelationshipMaterialisation["interaction"]>,
) {
  const { modality, steps } = interaction;
  if (!session.modalities.includes(modality))
    throw new Error(`Unavailable modality ${modality}`);
  const hand = session.hand(modality);
  for (const step of steps) {
    const ref = await awaitRead(session, async (view) => {
      const found = await intersection(view, step.target);
      if (found?.length !== 1)
        throw new Missing("Physical target is not unique");
      return found[0]!;
    });
    if ((await gesture(hand, modality, step, ref)) === false)
      throw new Error("Pointer did not move");
  }
}

/** Reject incomplete artifacts before opening a client. The format is a consumer output, not a UJG model. */
function requirePerformable(plan: Materialisation) {
  function locate(queries: readonly PortableQuery[]) {
    if (!Array.isArray(queries) || !queries.length)
      throw new Error("Missing portable locator");
    for (const q of queries) {
      if (!q || typeof q.locator !== "string")
        throw new Error("Not a portable locator");
      switch (q.kind) {
        case "accessible":
          if (q.within.length) locate(q.within);
          for (const relation of q.relations) locate([relation.target]);
          break;
        case "custom":
          if (q.within.length) locate(q.within);
          break;
        default:
          throw new Error("Not a portable locator");
      }
    }
  }
  function checks(items: readonly Check[], required: boolean) {
    if (!Array.isArray(items) || (required && !items.length))
      throw new Error("Missing observation requirements");
    for (const item of items) {
      locate(item.locators);
      if (item.inside) locate(item.inside);
    }
  }
  if (
    plan.version !== 2 ||
    typeof plan.entry !== "string" ||
    !Array.isArray(plan.relationships)
  )
    throw new Error("Unsupported materialisation");
  checks(plan.opening, true);
  for (const item of plan.relationships) {
    checks(item.before, false);
    checks(item.after, true);
    if (item.effect?.standing === "verified") checks(item.effect.checks, true);
    if (item.temporary && !item.interaction)
      throw new Error("Missing temporary interaction");
    if (
      item.interaction &&
      (!Array.isArray(item.interaction.steps) || !item.interaction.steps.length)
    )
      throw new Error("Missing physical steps");
    for (const step of item.interaction?.steps ?? []) {
      if (!["MoveStep", "ActivationStep", "MutationStep"].includes(step.type))
        throw new Error("Unsupported physical step");
      locate(step.target);
      if (step.type === "MutationStep" && typeof step.value !== "string")
        throw new Error("Missing mutation value");
    }
  }
}

/** Needs neither a model nor a resolver. Does not rediscover a keyboard route or retry an input. */
export async function executeMaterialisation(
  executor: Executor,
  materialisation: Materialisation,
) {
  requirePerformable(materialisation);
  return executor.withSession(materialisation.entry, async (session) => {
    const unverified: Id[] = [];
    const assumed: Id[] = [];
    await awaitRead(session, (view) => verify(view, materialisation.opening));
    for (const item of materialisation.relationships) {
      try {
        await awaitRead(session, (view) => verify(view, item.before));
        const perform = async () => {
          if (item.interaction) await act(session, item.interaction);
        };
        const see = (view: View) =>
          verify(view, [
            ...item.after,
            ...(item.effect?.standing === "verified" ? item.effect.checks : []),
          ]);
        if (item.temporary) await during(session, perform, see);
        else {
          await perform();
          await awaitRead(session, see);
        }
        if (item.effect?.standing === "unverified")
          unverified.push(item.effect.id);
        assumed.push(...(item.assumed ?? []));
      } catch (cause) {
        throw new Error(
          `${item.relationship}: ${cause instanceof Error ? cause.message : cause}`,
          { cause },
        );
      }
    }
    return { unverified, assumed };
  });
}
