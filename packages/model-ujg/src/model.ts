// Reads a UJG document and its imports into one set of nodes. The pinned contexts decide which properties exist and
// which of them reference nodes; the SHACL shapes, run by `pnpm models:validate`, decide whether a model conforms.
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

export type Id = string;

/** What this package reads of each node type. */
type NodeProperties = {
  Journey: {
    entries: readonly Id[];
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
  Transition: Guarded & { from: Id; to: Id; toEntry?: Id; fromExit?: Id };
  ApplicationTransition: NodeProperties["Transition"];
  AdjacentTransition: { from: Id; to: Id };
  CompositionTransition: Guarded & { toEntry: Id };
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
    conditions?: Id | readonly Id[];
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
type Performed = { stepLocator?: Id; previousStep?: Id };
type Guarded = { condition?: Id; command?: Id };
export type NodeType = keyof NodeProperties;
export type Node<T extends NodeType = NodeType> = {
  [K in T]: Readonly<{ id: Id; type: K; label?: string } & NodeProperties[K]>;
}[T];

export type Model = Readonly<{ nodes: ReadonlyMap<Id, Node> }>;

const pinned = fileURLToPath(
  new URL("../../../vendor/ujg-ed/", import.meta.url),
);

type Term = Readonly<{ "@type"?: string; "@container"?: string }>;

function pinnedTerms(contexts: readonly string[]): ReadonlyMap<string, Term> {
  return new Map(
    contexts.flatMap((iri) => {
      const file = resolve(pinned, basename(iri));
      if (
        !iri.startsWith("https://ujg.specs.openuji.org/ed/ns/") ||
        !existsSync(file)
      )
        throw new Error(`Unpinned context ${iri}`);
      return Object.entries<Term>(
        JSON.parse(readFileSync(file, "utf8"))["@context"],
      );
    }),
  );
}

/** Loads the document at `source` with everything it imports. */
export function loadModel(source: string): Model {
  const nodes = new Map<Id, Node>();
  const pending = [resolve(source)];
  const read = new Set<string>();

  for (let file = pending.pop(); file; file = pending.pop()) {
    if (read.has(file)) continue;
    read.add(file);
    const { "@context": contexts, ...document } = parse(
      readFileSync(file, "utf8"),
    );
    const terms = pinnedTerms(contexts);

    /** Adds the node, and gives its IRI: a definition embedded in a reference stands for that reference. */
    const define = (value: Record<string, unknown>): Id => {
      const id = value.id as Id;
      if (nodes.has(id)) throw new Error(`${id} is defined twice`);
      const properties = Object.entries(value).map(([name, given]) => {
        const term = terms.get(name);
        if (term === undefined)
          throw new Error(`${file} uses ${name}, which no context defines`);
        const read = (item: unknown) =>
          term["@type"] === "@id" && typeof item === "object"
            ? define(item as Record<string, unknown>)
            : item;
        if (term["@container"] === "@set" || Array.isArray(given))
          return [name, [given].flat().map(read)];
        return [name, read(given)];
      });
      nodes.set(id, Object.freeze(Object.fromEntries(properties)));
      return id;
    };

    for (const node of document.nodes ?? []) define(node);
    for (const imported of document.imports ?? [])
      pending.push(resolve(dirname(file), imported));
  }
  return { nodes };
}

/** The node `id`, which has to be of one of `types`. */
export function nodeOf<T extends NodeType>(
  model: Model,
  id: Id,
  ...types: readonly T[]
): Node<T> {
  const node = model.nodes.get(id);
  if (!node || !isOf(node, types))
    throw new Error(`The model has no ${types.join(" or ")} ${id}`);
  return node;
}

export const isOf = <T extends NodeType>(
  node: Node,
  types: readonly T[],
): node is Node & Node<T> => (types as readonly NodeType[]).includes(node.type);

/** What a Journey can be at: a State, a CompositeState, or a StateCollection whose entry is not resolved. */
export const vertexOf = (model: Model, id: Id) =>
  nodeOf(model, id, "State", "CompositeState", "StateCollection");

export const nodesOf = <T extends NodeType>(
  model: Model,
  type: T,
): readonly Node<T>[] =>
  [...model.nodes.values()].filter((node) => isOf(node, [type]));

/** The Journey that declares `entry`. */
export function journeyOfEntry(model: Model, entry: Id): Node<"Journey"> {
  const owner = nodesOf(model, "Journey").find((journey) =>
    journey.entries.includes(entry),
  );
  if (!owner) throw new Error(`No Journey declares the entry ${entry}`);
  return owner;
}
