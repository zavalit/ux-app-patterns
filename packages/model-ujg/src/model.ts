// Loads a UJG document with its imports into one set of nodes. The pinned contexts say which properties exist and which
// of them reference nodes. Conformance is decided by the SHACL shapes, which `pnpm models:validate` runs.
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

export type Id = string;

type Guarded = { condition?: Id; command?: Id; effect?: Id };
type Directed = Guarded & { from: Id; to: Id; toEntry?: Id; fromExit?: Id };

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
    expectedMatchCount?: number;
  };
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
  if (
    value.type === "TransitionMaterialization" ||
    value.type === "FallbackTransitionMaterialization"
  )
    throw new Error("Unsupported: authored Operability is deferred");
  if (value.type === "SurfaceInstanceResolver")
    throw new Error("Unsupported: obsolete SurfaceInstanceResolver");
  const id = value.id as Id;
  if (nodes.has(id)) throw new Error(`${id} is defined twice`);
  const properties = Object.entries(value).map(([name, given]) => {
    const term = terms.get(name);
    if (term === undefined)
      throw new Error(`${id} uses ${name}, which no context defines`);
    const read = (item: unknown) =>
      term["@type"] === "@id" && typeof item === "object" && item !== null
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

/** An explicit entry wins, then the default; otherwise the consuming context must select an entry. */
export function entriesInto(
  model: Model,
  journey: Id,
  toEntry?: Id,
): readonly Id[] {
  const { entries = [], defaultEntry } = nodeOf(model, journey, "Journey");
  if (toEntry && entries.includes(toEntry)) return [toEntry];
  return defaultEntry ? [defaultEntry] : entries;
}

export function assertNever(value: never, context = "Unexpected value"): never {
  throw new Error(`${context}: ${JSON.stringify(value)}`);
}

export type Direction = "forward" | "backward";

export const edgeTypes = [
  "Transition",
  "ApplicationTransition",
  "AdjacentTransition",
  "CompositionTransition",
  "InvokingTransition",
  "OutgoingTransition",
] as const;
export type EdgeType = (typeof edgeTypes)[number];
export type Relationship = Node<EdgeType>;

export type Trigger =
  | Readonly<{ kind: "application" }>
  | Readonly<{ kind: "adjacent" }>
  | Readonly<{ kind: "command"; command?: Id }>;

export type Topology =
  | Readonly<{
      kind: "local";
      from: Id;
      to: Id;
      toEntry?: Id;
      fromExit?: Id;
    }>
  | Readonly<{ kind: "invoke" | "compose" | "outgoing"; toEntry?: Id }>;

export function triggerOf(edge: Relationship): Trigger {
  switch (edge.type) {
    case "ApplicationTransition":
      return { kind: "application" };
    case "AdjacentTransition":
      return { kind: "adjacent" };
    case "Transition":
    case "CompositionTransition":
    case "InvokingTransition":
    case "OutgoingTransition":
      return {
        kind: "command",
        ...(edge.command !== undefined && { command: edge.command }),
      };
    default:
      return assertNever(edge, "Unexpected relationship");
  }
}

export function topologyOf(edge: Relationship): Topology {
  switch (edge.type) {
    case "Transition":
    case "ApplicationTransition":
      return {
        kind: "local",
        from: edge.from,
        to: edge.to,
        ...(edge.toEntry !== undefined && { toEntry: edge.toEntry }),
        ...(edge.fromExit !== undefined && { fromExit: edge.fromExit }),
      };
    case "AdjacentTransition":
      return { kind: "local", from: edge.from, to: edge.to };
    case "InvokingTransition":
      return {
        kind: "invoke",
        ...(edge.toEntry !== undefined && { toEntry: edge.toEntry }),
      };
    case "CompositionTransition":
      return {
        kind: "compose",
        ...(edge.toEntry !== undefined && { toEntry: edge.toEntry }),
      };
    case "OutgoingTransition":
      return {
        kind: "outgoing",
        ...(edge.toEntry !== undefined && { toEntry: edge.toEntry }),
      };
    default:
      return assertNever(edge, "Unexpected relationship");
  }
}

export const directionsOf = (edge: Relationship): readonly Direction[] =>
  triggerOf(edge).kind === "adjacent" ? ["forward", "backward"] : [];

export function effectOf(edge: Relationship): Id | undefined {
  switch (edge.type) {
    case "AdjacentTransition":
      return undefined;
    case "Transition":
    case "ApplicationTransition":
    case "CompositionTransition":
    case "InvokingTransition":
    case "OutgoingTransition":
      return edge.effect;
    default:
      return assertNever(edge, "Unexpected relationship");
  }
}

export type ConditionDescriptor =
  | Readonly<{
      kind: "observable";
      id: Id;
      collection: Id;
      locators: readonly Id[];
    }>
  | Readonly<{ kind: "assumed"; id: Id }>;

export function classifyCondition(model: Model, id: Id): ConditionDescriptor {
  const node = nodeOf(model, id, "Condition", "ObservableCondition");
  switch (node.type) {
    case "ObservableCondition":
      return {
        kind: "observable",
        id: node.id,
        collection: node.collection,
        locators: node.locators,
      };
    case "Condition":
      return { kind: "assumed", id: node.id };
    default:
      return assertNever(node, "Unexpected condition");
  }
}

export function conditionOf(
  model: Model,
  edge: Relationship,
): ConditionDescriptor | undefined {
  switch (edge.type) {
    case "AdjacentTransition":
      return undefined;
    case "Transition":
    case "ApplicationTransition":
    case "CompositionTransition":
    case "InvokingTransition":
    case "OutgoingTransition":
      return edge.condition !== undefined
        ? classifyCondition(model, edge.condition)
        : undefined;
    default:
      return assertNever(edge, "Unexpected relationship");
  }
}

export type VertexDescriptor =
  | Readonly<{ kind: "state"; id: Id }>
  | Readonly<{ kind: "composite"; id: Id; subjourneys: readonly Id[] }>
  | Readonly<{
      kind: "collection";
      id: Id;
      memberStates: readonly Id[];
      emptyState?: Id;
    }>;

export function describeVertex(model: Model, id: Id): VertexDescriptor {
  const node = nodeOf(model, id, "State", "CompositeState", "StateCollection");
  switch (node.type) {
    case "State":
      return { kind: "state", id: node.id };
    case "CompositeState":
      return { kind: "composite", id: node.id, subjourneys: node.subjourneys };
    case "StateCollection":
      return {
        kind: "collection",
        id: node.id,
        memberStates: node.memberState,
        ...(node.emptyState !== undefined && { emptyState: node.emptyState }),
      };
    default:
      return assertNever(node, "Unexpected vertex");
  }
}

export type LocatorDescriptor =
  | Readonly<{ kind: "accessible"; node: Node<"AccessibleLocator"> }>
  | Readonly<{ kind: "custom"; node: Node<"CustomLocator"> }>;

export function locatorOf(model: Model, id: Id): LocatorDescriptor {
  const node = nodeOf(model, id, "AccessibleLocator", "CustomLocator");
  switch (node.type) {
    case "AccessibleLocator":
      return { kind: "accessible", node };
    case "CustomLocator":
      return { kind: "custom", node };
    default:
      return assertNever(node, "Unexpected locator");
  }
}

export const isNodeOf = <T extends NodeType>(
  model: Model,
  id: Id,
  ...types: readonly T[]
): boolean => isOf(model.nodes.get(id), ...types);

export const isExit = (model: Model, id: Id) =>
  isNodeOf(model, id, "JourneyExit");

export const isCollection = (model: Model, id: Id) =>
  isNodeOf(model, id, "StateCollection");

export const isComposite = (model: Model, id: Id) =>
  isNodeOf(model, id, "CompositeState");

export const isObservableCondition = (model: Model, id: Id) =>
  isNodeOf(model, id, "ObservableCondition");

export const subjourneysOf = (model: Model, id: Id): readonly Id[] => {
  const node = model.nodes.get(id);
  return isOf(node, "CompositeState") ? node.subjourneys : [];
};

export const isMemberTransition = (
  model: Model,
  state: Id,
  edgeId: Id,
): boolean =>
  Boolean(collectionOf(model, state)?.memberTransitions?.includes(edgeId));

export function outgoingRelationshipsOf(
  model: Model,
  journey: Id,
  vertexId: Id,
  collectionId?: Id,
): readonly Relationship[] {
  const vertex = nodeOf(model, vertexId, "State", "CompositeState");
  const local = [
    ...(nodeOf(model, journey, "Journey").transitions ?? []),
    ...(collectionId !== undefined
      ? (nodeOf(model, collectionId, "StateCollection").memberTransitions ?? [])
      : []),
  ]
    .map((id) => nodeOf(model, id, ...edgeTypes))
    .filter((edge) => {
      const topology = topologyOf(edge);
      return (
        topology.kind === "local" &&
        (topology.from === vertexId || topology.from === collectionId) &&
        topology.fromExit === undefined
      );
    });
  const entry =
    vertex.type === "State"
      ? (vertex.toEntryTransitions ?? []).map((id) =>
          nodeOf(model, id, ...edgeTypes),
        )
      : [];
  return [...local, ...entry];
}

export function hasApplicationExit(
  model: Model,
  target: Id,
  toEntry?: Id,
): boolean {
  return [...model.nodes.values()].some((node) => {
    if (!isOf(node, ...edgeTypes) || triggerOf(node).kind !== "application")
      return false;
    const topology = topologyOf(node);
    return (
      topology.kind === "local" && enters(model, target, topology.from, toEntry)
    );
  });
}

/** Whether entering `vertex` can establish `target`, there or in a child Journey. */
export function enters(
  model: Model,
  vertex: Id,
  target: Id,
  toEntry?: Id,
): boolean {
  if (vertex === target) return true;
  const descriptor = describeVertex(model, vertex);
  switch (descriptor.kind) {
    case "collection":
      return (
        descriptor.memberStates.includes(target) ||
        descriptor.emptyState === target
      );
    case "composite":
      return descriptor.subjourneys.some((journey) =>
        entriesInto(model, journey, toEntry).some((entry) => {
          const { state } = nodeOf(model, entry, "JourneyEntry");
          return enters(model, state, target, toEntry);
        }),
      );
    case "state":
      return false;
    default:
      return assertNever(descriptor, "Unexpected vertex");
  }
}
