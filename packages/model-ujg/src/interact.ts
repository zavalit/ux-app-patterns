// How a relationship is taken through one modality: as the model's canonical materialization says or, where it declares
// none, by the one interaction that the relationship and its concrete objects leave no choice about.
import type { Description, Ref } from "./executor.ts";
import { stayOf, type Frame, type Offer } from "./frame.ts";
import {
  nodeOf,
  nodesOf,
  type Id,
  type Model,
  type Node,
  type NodeType,
} from "./model.ts";

const vocabulary = "https://ujg.specs.openuji.org/ed/ns/operability#";

/** An object that was selected already, with what it was called then. */
export type Selected = Description & Readonly<{ ref: Ref }>;
export type Aim = Readonly<{ locator: Id }> | Selected;

export type Action =
  | Readonly<{ kind: "pointAt"; aim: Aim }>
  /** Without an aim it acts on what is pointed at. */
  | Readonly<{ kind: "activate"; aim?: Aim }>
  | Readonly<{ kind: "enter"; aim: Aim; value: string }>;

export type Authored = Readonly<{
  id: Id;
  /** Has to find one object before the first action. */
  source?: Id;
  /** Identifies the concrete member reached. */
  destination?: Id;
  actions: readonly Action[];
}>;

const stepTypes = [
  "MoveStep",
  "ActivationStep",
  "ShortcutStep",
  "MutationStep",
] as const satisfies readonly NodeType[];
type Step = Node<(typeof stepTypes)[number]>;

function actionOf(step: Step, value: string | undefined): Action {
  const aim = step.stepLocator && { locator: step.stepLocator };
  if (step.type === "ActivationStep")
    return { kind: "activate", ...(aim && { aim }) };
  if (step.type === "MutationStep" && aim && value !== undefined)
    return { kind: "enter", aim, value };
  if (
    step.type === "MoveStep" &&
    aim &&
    step.stepMoveKind === `${vocabulary}pointAt`
  )
    return { kind: "pointAt", aim };
  throw new Error(
    `Unsupported: the pointer cannot perform ${step.type} ${step.id}`,
  );
}

/** The steps in the order that `previousStep` gives them. */
function sequenceOf(
  model: Model,
  { id, materializationSteps }: Node<"TransitionMaterialization">,
): readonly Step[] {
  const steps = materializationSteps.map((step) =>
    nodeOf(model, step, ...stepTypes),
  );
  const sequence: Step[] = [];
  const following = (previous: Id | undefined) =>
    steps.find(({ previousStep }) => previousStep === previous);
  for (let step = following(undefined); step; step = following(step.id))
    sequence.push(step);
  if (sequence.length !== steps.length)
    throw new Error(`The steps of ${id} do not form one sequence`);
  return sequence;
}

/** The canonical materialization of `offer` for `modality`, if the model declares one. */
export function authoredFor(
  model: Model,
  frame: Frame,
  { relationship, source, direction }: Offer,
  modality: Id,
  value: string | undefined,
): Authored | undefined {
  const { vertex } = stayOf(frame, source);
  const [found, ...more] = nodesOf(model, "TransitionMaterialization").filter(
    (item) =>
      item.materializationTransition === relationship.id &&
      item.materializationModality === modality &&
      [undefined, vertex].includes(item.materializationSourceState) &&
      item.materializationDirection ===
        (direction && `${vocabulary}${direction}`),
  );
  if (!found) return undefined;
  if (more.length || found.materializationStartLocator !== undefined)
    throw new Error(
      `Unsupported: ${relationship.id} has multiple materializations or a particular start`,
    );
  const actions = sequenceOf(model, found).map((step) => actionOf(step, value));
  if (value !== undefined && !actions.some(({ kind }) => kind === "enter"))
    throw new Error(`${found.id} takes no value`);
  const { materializationSourceLocator } = found;
  return {
    id: found.id,
    ...(materializationSourceLocator !== undefined && {
      source: materializationSourceLocator,
    }),
    ...(found.materializationDestinationLocator !== undefined && {
      destination: found.materializationDestinationLocator,
    }),
    actions,
  };
}

/** The interaction with the one object that offers a relationship, or that lies across the border to cross. */
export function derivedFor(
  aim: Selected,
  { type }: Pick<Offer["relationship"], "type">,
  value: string | undefined,
): readonly Action[] {
  const pointAt = { kind: "pointAt", aim } as const;
  if (type === "AdjacentTransition") return [pointAt];
  return value === undefined
    ? [pointAt, { kind: "activate", aim }]
    : [pointAt, { kind: "enter", aim, value }];
}
