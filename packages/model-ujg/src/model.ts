// Loads a UJG document with its imports into one set of nodes. The pinned contexts say which properties exist and which
// of them reference nodes. Conformance is decided by the SHACL shapes, which `pnpm models:validate` runs.
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

export type Id = string;

type Guarded = { condition?: Id; command?: Id };
type Directed = Guarded & { from: Id; to: Id; toEntry?: Id; fromExit?: Id };
type Performed = { stepLocator?: Id; previousStep?: Id };

/** The properties this package reads of each type. */
type Properties = {
  Journey: {
    entries?: readonly Id[];
    defaultEntry?: Id;
    transitions?: readonly Id[];
  };
  JourneyEntry: { state: Id };
  JourneyExit: object;
  State: { toEntryTransitions?: readonly Id[] };
  CompositeState: { subjourneys: readonly Id[] };
  StateCollection: {
    memberState: readonly Id[];
    emptyState?: Id;
    memberTransitions?: readonly Id[];
  };
  Transition: Directed;
  ApplicationTransition: Directed;
  AdjacentTransition: { from: Id; to: Id };
  CompositionTransition: Guarded & { toEntry?: Id };
  InvokingTransition: Guarded & { toEntry?: Id };
  OutgoingTransition: Guarded & { toEntry?: Id };
  Condition: object;
  ObservableCondition: { collection: Id; locators: readonly Id[] };
  Surface: { graphNode: Id };
  ObservationBinding: {
    observeSurface: Id;
    locators: readonly Id[];
    surfaceInstanceResolver?: Id;
    expectedMatchCount?: number;
  };
  SurfaceInstanceResolver: { instanceKeyFeature: Id };
  AccessibleLocator: {
    role?: string;
    accessibleName?: Id;
    accessibleDescription?: Id;
    accessibleFeatures?: readonly Id[];
    accessibleRelations?: readonly Id[];
    contextLocators?: readonly Id[];
  };
  CustomLocator: { extensions: Readonly<Record<string, unknown>> };
  AccessibleFeature: {
    accessibleFeatureName: string;
    accessibleFeatureValue: string;
  };
  AccessibleRelation: { accessibleRelationType: string; targetLocator: Id };
  MessageMeta: { defaultLocale: Id };
  Message: { messageMeta: Id; locale: Id; messageValue: string };
  Scenario: object;
  Step: {
    scenario: Id;
    subject: Id;
    previous?: Id;
    conditions?: readonly Id[];
  };
  TransitionMaterialization: {
    materializationTransition: Id;
    materializationModality: Id;
    materializationSteps: readonly Id[];
    materializationStartLocator?: Id;
    materializationSourceState?: Id;
    materializationSourceLocator?: Id;
    materializationDestinationLocator?: Id;
    materializationDirection?: Id;
  };
  MoveStep: Performed & { stepMoveKind?: Id };
  ActivationStep: Performed;
  ShortcutStep: Performed;
  MutationStep: Performed;
};
export type NodeType = keyof Properties;
export type Node<T extends NodeType = NodeType> = {
  [K in T]: Readonly<{ id: Id; type: K; label?: string } & Properties[K]>;
}[T];

export type Model = Readonly<{ nodes: ReadonlyMap<Id, Node> }>;

type Term = Readonly<{ "@type"?: string; "@container"?: string }>;

const vocabulary = "https://ujg.specs.openuji.org/ed/ns/";
const pinned = fileURLToPath(
  new URL("../../../vendor/ujg-ed/", import.meta.url),
);

function termsOf(context: string): [string, Term][] {
  const file = resolve(pinned, basename(context));
  if (!context.startsWith(vocabulary) || !existsSync(file))
    throw new Error(`Unpinned context ${context}`);
  return Object.entries(JSON.parse(readFileSync(file, "utf8"))["@context"]);
}

/** Adds every definition in `document` to `nodes`. One that is embedded in a reference stands for that reference. */
function define(
  nodes: Map<Id, Node>,
  terms: ReadonlyMap<string, Term>,
  value: Readonly<Record<string, unknown>>,
): Id {
  const id = value.id as Id;
  if (nodes.has(id)) throw new Error(`${id} is defined twice`);
  const properties = Object.entries(value).map(([name, given]) => {
    const term = terms.get(name);
    if (term === undefined)
      throw new Error(`${id} uses ${name}, which no context defines`);
    const read = (item: unknown) =>
      term["@type"] === "@id" && typeof item === "object"
        ? define(nodes, terms, item as Record<string, unknown>)
        : item;
    const several = term["@container"] === "@set" || Array.isArray(given);
    return [name, several ? [given].flat().map(read) : read(given)];
  });
  nodes.set(id, Object.freeze(Object.fromEntries(properties)));
  return id;
}

/** Loads the document at `source` and everything it imports. */
export function loadModel(source: string): Model {
  const nodes = new Map<Id, Node>();
  const files = new Set([resolve(source)]);
  // A Set also visits what is added to it on the way.
  for (const file of files) {
    const document = parse(readFileSync(file, "utf8"));
    const terms = new Map<string, Term>(document["@context"].flatMap(termsOf));
    for (const node of document.nodes ?? []) define(nodes, terms, node);
    for (const imported of document.imports ?? [])
      files.add(resolve(dirname(file), imported));
  }
  return { nodes };
}

export const isOf = <T extends NodeType>(
  node: Node | undefined,
  ...types: readonly T[]
): node is Node & Node<T> =>
  node !== undefined && (types as readonly NodeType[]).includes(node.type);

/** The node `id`, which has to be of one of `types`. */
export function nodeOf<T extends NodeType>(
  model: Model,
  id: Id,
  ...types: readonly T[]
): Node<T> {
  const node = model.nodes.get(id);
  if (!isOf(node, ...types))
    throw new Error(`The model has no ${types.join(" or ")} ${id}`);
  return node;
}

export const nodesOf = <T extends NodeType>(
  model: Model,
  type: T,
): readonly Node<T>[] =>
  [...model.nodes.values()].filter((node) => isOf(node, type));

/** The collection that `state` is a member State of. */
export const collectionOf = (model: Model, state: Id) =>
  nodesOf(model, "StateCollection").find(({ memberState }) =>
    memberState.includes(state),
  );

export function journeyOfEntry(model: Model, entry: Id): Id {
  const owner = nodesOf(model, "Journey").find(({ entries }) =>
    entries?.includes(entry),
  );
  if (!owner) throw new Error(`No Journey declares the entry ${entry}`);
  return owner.id;
}

/** The entry of `journey` that is used when none is selected. */
export function defaultEntryOf(model: Model, journey: Id): Id {
  const { defaultEntry } = nodeOf(model, journey, "Journey");
  if (defaultEntry === undefined)
    throw new Error(`Unsupported: ${journey} leaves its entry open`);
  return defaultEntry;
}

/** The entry that is used into the child `journey` of a State that is entered through `toEntry`. */
export const entryInto = (
  model: Model,
  journey: Id,
  toEntry: Id | undefined,
): Id =>
  nodeOf(model, journey, "Journey").entries?.find((id) => id === toEntry) ??
  defaultEntryOf(model, journey);

/** Whether entering `vertex` can establish `target`, there or in a child Journey. */
export function enters(
  model: Model,
  vertex: Id,
  target: Id,
  toEntry?: Id,
): boolean {
  if (vertex === target) return true;
  const node = nodeOf(
    model,
    vertex,
    "State",
    "CompositeState",
    "StateCollection",
  );
  if (isOf(node, "StateCollection"))
    return node.memberState.includes(target) || node.emptyState === target;
  return (
    isOf(node, "CompositeState") &&
    node.subjourneys.some((journey) => {
      const entry = entryInto(model, journey, toEntry);
      const { state } = nodeOf(model, entry, "JourneyEntry");
      return enters(model, state, target, toEntry);
    })
  );
}
