// How a relationship is taken through one modality: as the model's canonical materialization says, or, where it has
// none, by the one movement that the relationship and its recognized objects leave no choice about.
import {
  positionAt,
  type Frame,
  type Offer,
  type RecognizedObject,
} from "./frame.ts";
import {
  nodeOf,
  nodesOf,
  type Id,
  type Model,
  type Node,
  type NodeType,
} from "./model.ts";
import type { Aim, RecognizedMember } from "./observation.ts";

const vocabulary = "https://ujg.specs.openuji.org/ed/ns/operability#";

export type Action =
  | Readonly<{ kind: "pointAt"; aim: Aim }>
  /** Without an aim it acts on the object pointed at. */
  | Readonly<{ kind: "activate"; aim?: Aim }>
  | Readonly<{ kind: "enter"; aim: Aim; value: string }>;

export type Materialization = Readonly<{
  /** The authored materialization; absent for a derived one. */
  id?: Id;
  /** What has to be recognized before the first action. */
  source?: Aim;
  actions: readonly Action[];
}>;

const stepTypes = [
  "MoveStep",
  "ActivationStep",
  "ShortcutStep",
  "MutationStep",
] as const satisfies readonly NodeType[];

function actionOf(step: Node<(typeof stepTypes)[number]>): Action {
  const { id, type, stepLocator } = step;
  const aim =
    stepLocator === undefined ? {} : { aim: { locator: stepLocator } };
  if (type === "ActivationStep") return { kind: "activate", ...aim };
  if (
    type === "MoveStep" &&
    step.stepMoveKind === `${vocabulary}pointAt` &&
    stepLocator !== undefined
  )
    return { kind: "pointAt", aim: { locator: stepLocator } };
  throw new Error(`Unsupported: the pointer cannot perform ${type} ${id}`);
}

function actionsOf(
  model: Model,
  { id, materializationSteps }: Node<"TransitionMaterialization">,
): readonly Action[] {
  const steps = materializationSteps.map((step) =>
    nodeOf(model, step, ...stepTypes),
  );
  const ordered: (typeof steps)[number][] = [];
  for (
    let next = steps.find(({ previousStep }) => previousStep === undefined);
    next;
    next = steps.find(({ previousStep }) => previousStep === ordered.at(-1)?.id)
  )
    ordered.push(next);
  if (ordered.length !== steps.length)
    throw new Error(`The steps of ${id} do not form one sequence`);
  return ordered.map(actionOf);
}

/** The canonical materialization the model declares for `offer`. A fallback never takes its place. */
function authored(
  model: Model,
  frame: Frame,
  { relationship, source, direction }: Offer,
  modality: Id,
): Materialization | undefined {
  const { vertex } = positionAt(frame, source).journey.at;
  const [found, ...more] = nodesOf(model, "TransitionMaterialization").filter(
    (item) =>
      item.materializationTransition === relationship.id &&
      item.materializationModality === modality &&
      [undefined, vertex].includes(item.materializationSourceState) &&
      item.materializationDirection ===
        (direction && `${vocabulary}${direction}`),
  );
  if (!found) return undefined;
  if (
    more.length ||
    found.materializationStartLocator !== undefined ||
    found.materializationDestinationLocator !== undefined
  )
    throw new Error(
      `Unsupported: the materialization of ${relationship.id} depends on where it starts or ends`,
    );
  const { materializationSourceLocator: locator } = found;
  return {
    id: found.id,
    ...(locator !== undefined && { source: { locator } }),
    actions: actionsOf(model, found),
  };
}

/** What the Graph leaves open about taking a relationship. */
export type Choice = Readonly<{
  through?: RecognizedObject;
  value?: string;
  neighbor?: RecognizedMember;
}>;

/** How `offer` is taken with the pointer; nothing when the model gives it neither a command nor a materialization. */
export function materialize(
  model: Model,
  frame: Frame,
  offer: Offer,
  modality: Id,
  { through, value, neighbor }: Choice,
): Materialization | undefined {
  const declared = authored(model, frame, offer, modality);
  if (declared) {
    if (through || value !== undefined)
      throw new Error(
        `${declared.id} leaves nothing to choose for ${offer.relationship.id}`,
      );
    return declared;
  }
  if (neighbor)
    return { actions: [{ kind: "pointAt", aim: { member: neighbor.member } }] };
  if (!("command" in offer.relationship) || !offer.relationship.command)
    return undefined;
  const aim: Aim = through ? { affordance: through } : { affordance: "only" };
  return {
    actions: [
      { kind: "pointAt", aim },
      { kind: "activate", aim },
      ...(value === undefined ? [] : [{ kind: "enter", aim, value } as const]),
    ],
  };
}
