// Loads a UJG document with its imports into one set of nodes. The pinned contexts say which properties exist and which
// of them reference nodes. Conformance is decided by the SHACL shapes, which `pnpm models:validate` runs.
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertNever,
  type Artifact,
  type Effect,
  type Id,
  type TransitionValue,
} from "@ux-app-patterns/execution-model";
import { parse } from "yaml";
export { assertNever, type Id } from "@ux-app-patterns/execution-model";

type Guarded = { condition?: Id; command?: Id; effect?: Id };
type Directed = Guarded & { from: Id; to: Id; toEntry?: Id; fromExit?: Id };

/** The properties this package reads of each type. */
type Properties = {
  Journey: {
    entries?: readonly Id[];
    defaultEntry?: Id;
    states?: readonly Id[];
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
  Command: object;
  Effect: {
    producedResources?: readonly Id[];
    consumedResources?: readonly Id[];
  };
  EffectResource: object;
  Artifact: {
    name?: Id;
    sourceTouchpoint?: Id;
    targetTouchpoints?: readonly Id[];
  };
  ObservableCondition: { locators: readonly Id[]; collection?: Id };
  Surface: { graphNode: Id };
  Touchpoint: { journeys?: readonly Id[] };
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
  CustomLocator: {
    extensions: Readonly<Record<string, unknown>>;
    contextLocators?: readonly Id[];
  };
  AccessibleFeature: {
    accessibleFeatureName: string;
    accessibleFeatureValue?: string;
    accessibleFeatureValueMessageMeta?: Id;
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

export type Model = Readonly<{
  nodes: ReadonlyMap<Id, Node>;
  files?: readonly string[];
}>;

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
  return { nodes, files: Object.freeze([...files]) };
}

/** Resolved filesystem paths of every UJG document loaded into `model`. */
export const sourceFilesOf = (model: Model): readonly string[] =>
  model.files ?? [];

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

/** Where `state` is experienced, by the Journey that declares it. */
export function placeOf(
  model: Model,
  state: Id,
): Readonly<{ touchpoint: Id; journey: Id }> {
  const places = nodesOf(model, "Journey")
    .filter(({ states }) => states?.includes(state))
    .flatMap(({ id: journey }) =>
      nodesOf(model, "Touchpoint")
        .filter(({ journeys }) => journeys?.includes(journey))
        .map(({ id: touchpoint }) => ({ touchpoint, journey })),
    );
  const [place, ...more] = places;
  if (!place || more.length)
    throw new Error(
      `${state} is experienced at ${places.length} Touchpoints, exactly one is required${more.length ? `: ${places.map(({ touchpoint }) => touchpoint).join(", ")}` : ""}`,
    );
  return place;
}

/** The target vertex of `entry`. */
export const entryStateOf = (model: Model, entry: Id): Id =>
  nodeOf(model, entry, "JourneyEntry").state;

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

function effectIdOf(edge: Relationship): Id | undefined {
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

/** Any other EffectResource has nothing but its id, by which nobody could tell what to verify. */
const artifactsAmong = (
  model: Model,
  resources: readonly Id[] = [],
): readonly Artifact[] =>
  resources
    .map((id) => nodeOf(model, id, "Artifact", "EffectResource"))
    .filter((node) => isOf(node, "Artifact"))
    .map(({ id, name, sourceTouchpoint, targetTouchpoints }) => ({
      id,
      ...(name !== undefined && { name: messageOf(model, name) }),
      ...(sourceTouchpoint !== undefined && { source: sourceTouchpoint }),
      ...(targetTouchpoints !== undefined && { targets: targetTouchpoints }),
    }));

const resolvedEffect = (
  model: Model,
  { id, producedResources, consumedResources }: Node<"Effect">,
): Effect => ({
  id,
  produced: artifactsAmong(model, producedResources),
  consumed: artifactsAmong(model, consumedResources),
});

/** What `edge` does, with the Artifacts that it concerns. */
export function effectOf(model: Model, edge: Relationship): Effect | undefined {
  const id = effectIdOf(edge);
  return id === undefined
    ? undefined
    : resolvedEffect(model, nodeOf(model, id, "Effect"));
}

/** Every Artifact that some Effect produces or consumes. */
export const artifactsOf = (model: Model): readonly Id[] => [
  ...new Set(
    nodesOf(model, "Effect")
      .map((effect) => resolvedEffect(model, effect))
      .flatMap(({ produced, consumed }) => [...produced, ...consumed])
      .map(({ id }) => id),
  ),
];

export type ConditionDescriptor =
  | Readonly<{
      kind: "observable";
      id: Id;
      locators: readonly Id[];
      collection?: Id;
    }>
  | Readonly<{ kind: "assumed"; id: Id }>;

export function classifyCondition(model: Model, id: Id): ConditionDescriptor {
  const node = nodeOf(model, id, "Condition", "ObservableCondition");
  switch (node.type) {
    case "ObservableCondition":
      return {
        kind: "observable",
        id: node.id,
        locators: node.locators,
        ...(node.collection !== undefined && { collection: node.collection }),
      };
    case "Condition":
      return { kind: "assumed", id: node.id };
    default:
      return assertNever(node, "Unexpected condition");
  }
}

export function conditionOf(model: Model, edge: Relationship): Id | undefined {
  switch (edge.type) {
    case "AdjacentTransition":
      return undefined;
    case "Transition":
    case "ApplicationTransition":
    case "CompositionTransition":
    case "InvokingTransition":
    case "OutgoingTransition": {
      if (edge.condition === undefined) return undefined;
      const descriptor = classifyCondition(model, edge.condition);
      if (descriptor.kind === "observable")
        throw new Error(
          `An ObservableCondition must not be the condition of ${edge.id}`,
        );
      return descriptor.id;
    }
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

function messageOf(model: Model, meta: Id): string {
  const { defaultLocale } = nodeOf(model, meta, "MessageMeta");
  const message = nodesOf(model, "Message").find(
    ({ messageMeta, locale }) =>
      messageMeta === meta && locale === defaultLocale,
  );
  if (!message) throw new Error(`${meta} has no message in its default locale`);
  return message.messageValue;
}

/** A feature has either a literal value, such as `true`, or a message for a value that people read. */
function featureValueOf(
  model: Model,
  {
    id,
    accessibleFeatureValue: literal,
    accessibleFeatureValueMessageMeta: meta,
  }: Node<"AccessibleFeature">,
): string {
  if (literal !== undefined && meta === undefined) return literal;
  if (literal === undefined && meta !== undefined)
    return messageOf(model, meta);
  throw new Error(`${id} needs either a literal value or a message`);
}

/** The text that each transition enters. Only a MessageMeta can stand for it so far. */
export const inputsOf = (
  model: Model,
  values: Readonly<Record<Id, TransitionValue>>,
): ReadonlyMap<Id, string> =>
  new Map(
    Object.entries(values).map(([id, value]) => {
      const trigger = triggerOf(nodeOf(model, id, ...edgeTypes));
      if (trigger.kind !== "command" || trigger.command === undefined)
        throw new Error(`${id} has no Command, so nothing can be entered`);
      if (typeof value === "string") return [id, value];
      if (!isNodeOf(model, value.resource, "MessageMeta"))
        throw new Error(
          `Unsupported: the value of ${id} is ${value.resource}, which is no MessageMeta`,
        );
      return [id, messageOf(model, value.resource)];
    }),
  );

export type LocatorDescriptor =
  | Readonly<{
      kind: "accessible";
      id: Id;
      role?: string;
      name?: string;
      description?: string;
      features: Readonly<Record<string, string>>;
      relations: readonly Readonly<{ type: string; target: Id }>[];
      within: readonly Id[];
    }>
  | Readonly<{
      kind: "custom";
      id: Id;
      extensions: Readonly<Record<string, unknown>>;
      within: readonly Id[];
    }>;

export function locatorOf(model: Model, id: Id): LocatorDescriptor {
  const node = nodeOf(model, id, "AccessibleLocator", "CustomLocator");
  switch (node.type) {
    case "AccessibleLocator":
      return {
        kind: "accessible",
        id: node.id,
        ...(node.role !== undefined && { role: node.role }),
        ...(node.accessibleName !== undefined && {
          name: messageOf(model, node.accessibleName),
        }),
        ...(node.accessibleDescription !== undefined && {
          description: messageOf(model, node.accessibleDescription),
        }),
        features: Object.fromEntries(
          (node.accessibleFeatures ?? []).map((featureId) => {
            const feature = nodeOf(model, featureId, "AccessibleFeature");
            return [
              feature.accessibleFeatureName,
              featureValueOf(model, feature),
            ];
          }),
        ),
        relations: (node.accessibleRelations ?? []).map((relationId) => {
          const relation = nodeOf(model, relationId, "AccessibleRelation");
          return {
            type: relation.accessibleRelationType,
            target: relation.targetLocator,
          };
        }),
        within: node.contextLocators ?? [],
      };
    case "CustomLocator":
      return {
        kind: "custom",
        id: node.id,
        extensions: node.extensions,
        within: node.contextLocators ?? [],
      };
    default:
      return assertNever(node, "Unexpected locator");
  }
}

export type BindingDescriptor = Readonly<{
  id: Id;
  locators: readonly Id[];
  expectedMatchCount?: number;
}>;

const projectBinding = (
  node: Node<"ObservationBinding">,
): BindingDescriptor => ({
  id: node.id,
  locators: node.locators,
  ...(node.expectedMatchCount !== undefined && {
    expectedMatchCount: node.expectedMatchCount,
  }),
});

export type SurfaceTargetKind = "state" | "command";

export type SurfaceBindingDescriptor = Readonly<{
  binding: Id;
  subject: Id;
  label: string;
  kind: SurfaceTargetKind;
  locators: readonly Id[];
}>;

/** Classifies every ObservationBinding in `model` once at the ontology boundary. */
export function allSurfaceBindingsOf(
  model: Model,
): readonly SurfaceBindingDescriptor[] {
  const entries: SurfaceBindingDescriptor[] = [];
  for (const binding of nodesOf(model, "ObservationBinding")) {
    const surface = model.nodes.get(binding.observeSurface);
    if (!isOf(surface, "Surface")) continue;
    const target = model.nodes.get(surface.graphNode);
    const kind: SurfaceTargetKind | undefined = isOf(
      target,
      "State",
      "CompositeState",
      "StateCollection",
    )
      ? "state"
      : isOf(target, "Command")
        ? "command"
        : undefined;
    if (!kind || !target) continue;
    entries.push({
      binding: binding.id,
      subject: target.id,
      label: target.label ?? target.id.slice(target.id.lastIndexOf(":") + 1),
      kind,
      locators: binding.locators,
    });
  }
  return entries;
}

export const bindingOf = (model: Model, id: Id): BindingDescriptor =>
  projectBinding(nodeOf(model, id, "ObservationBinding"));

export function bindingsOf(
  model: Model,
  graphNode: Id,
): readonly BindingDescriptor[] {
  const surfaces = nodesOf(model, "Surface").filter(
    (surface) => surface.graphNode === graphNode,
  );
  return nodesOf(model, "ObservationBinding")
    .filter((binding) =>
      surfaces.some((surface) => surface.id === binding.observeSurface),
    )
    .map(projectBinding);
}

export const memberStatesOf = (model: Model, collection: Id): readonly Id[] =>
  nodeOf(model, collection, "StateCollection").memberState;

export function memberBindingsOf(
  model: Model,
  state: Id,
): readonly BindingDescriptor[] {
  if (!nodesOf(model, "Surface").some(({ graphNode }) => graphNode === state))
    throw new Error(`${state} requires a member Surface`);
  return bindingsOf(model, state);
}

export function memberLocatorsOf(
  model: Model,
  collection: Id,
): ReadonlySet<Id> {
  const result = new Set<Id>();
  for (const state of memberStatesOf(model, collection))
    for (const binding of bindingsOf(model, state))
      for (const locator of binding.locators) result.add(locator);
  return result;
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

/** Entries declared by `journey`. */
export const journeyEntriesOf = (model: Model, journey: Id): readonly Id[] =>
  nodeOf(model, journey, "Journey").entries ?? [];

/** States of `journey` and recursively of its CompositeState subjourneys (excluding invoked Journeys). */
export function scopeStatesOf(model: Model, journey: Id): readonly Id[] {
  const journeys: Id[] = [journey];
  const states: Id[] = [];
  for (let index = 0; index < journeys.length; index++) {
    const current = nodeOf(model, journeys[index]!, "Journey");
    for (const id of current.states ?? []) {
      const descriptor = describeVertex(model, id);
      if (descriptor.kind === "state") states.push(id);
      else if (descriptor.kind === "composite") {
        for (const child of descriptor.subjourneys)
          if (!journeys.includes(child)) journeys.push(child);
      } else if (descriptor.kind === "collection") {
        for (const memberState of descriptor.memberStates)
          if (!states.includes(memberState)) states.push(memberState);
        if (descriptor.emptyState && !states.includes(descriptor.emptyState))
          states.push(descriptor.emptyState);
      }
    }
  }
  return states;
}

/** All InvokingTransitions offered by any State within `journey`'s structural scope. */
export function invokingTransitionsOf(
  model: Model,
  journey: Id,
): readonly Relationship[] {
  const seen = new Set<Id>();
  const result: Relationship[] = [];
  for (const stateId of scopeStatesOf(model, journey)) {
    const state = nodeOf(model, stateId, "State");
    for (const edgeId of state.toEntryTransitions ?? []) {
      if (seen.has(edgeId)) continue;
      const edge = nodeOf(model, edgeId, ...edgeTypes);
      if (topologyOf(edge).kind === "invoke") {
        seen.add(edgeId);
        result.push(edge);
      }
    }
  }
  return result;
}

/** Transitions of `journey` whose destination is one of its JourneyExits. */
export function exitTransitionsOf(
  model: Model,
  journey: Id,
): readonly Relationship[] {
  return (nodeOf(model, journey, "Journey").transitions ?? [])
    .map((id) => nodeOf(model, id, ...edgeTypes))
    .filter((edge) => {
      const topology = topologyOf(edge);
      return topology.kind === "local" && isExit(model, topology.to);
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
