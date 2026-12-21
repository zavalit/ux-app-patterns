// What a model binding asks of an executor, and what an executor answers. The model decides what is looked for and
// within what; the executor alone knows how a locator is interpreted and what a target is.
import {
  nodeOf,
  nodesOf,
  type Id,
  type Model,
  type Node,
  type NodeType,
} from "./model.ts";

/** An AccessibleLocator with everything it references resolved. */
export type AccessibleQuery = Readonly<{
  type: "AccessibleLocator";
  id: Id;
  role?: string;
  name?: string;
  description?: string;
  features: Readonly<Record<string, string>>;
  relations: readonly Readonly<{ type: string; target: LocatorQuery }>[];
  within: readonly LocatorQuery[];
}>;

/** A CustomLocator, whose extensions only an adapter can interpret. */
export type CustomQuery = Readonly<{
  type: "CustomLocator";
  id: Id;
  extensions: Readonly<Record<string, unknown>>;
}>;

export type LocatorQuery = AccessibleQuery | CustomQuery;

/** A concrete object. The executor owns it, and it means nothing outside the reading that found it. */
declare const owned: unique symbol;
export type Target = Readonly<{ [owned]: true }>;

/** The targets that some locators stand for here, so that a row's button is that row's. */
export type Scope = ReadonlyMap<Id, Target>;

/** What an executor can tell about one situation of its page. */
export type View = Readonly<{
  /** The targets that match every query, in presentation order. Each lies `inside` one of those, when given. */
  find(
    queries: readonly LocatorQuery[],
    scope: Scope,
    inside?: readonly Target[],
  ): Promise<readonly Target[]>;
  describe(target: Target): Promise<Readonly<{ role?: string; name?: string }>>;
  /** The observed value of an accessibility feature. */
  featureOf(target: Target, feature: string): Promise<string | undefined>;
  /** `targets` in presentation order, whatever found them, each with those among them that contain it or equal it. */
  arrange(targets: readonly Target[]): Promise<
    readonly Readonly<{
      target: Target;
      inside: readonly Target[];
      equal: readonly Target[];
    }>[]
  >;
}>;

/** A View whose targets can be acted on, through one modality. Every method fails if it did not do what it says. */
export type Hand = View &
  Readonly<{
    pointAt(target: Target): Promise<void>;
    /** Performs the default action of the object pointed at, which has to be `target` when one is given. */
    activate(target?: Target): Promise<void>;
    enter(target: Target, value: string): Promise<void>;
  }>;

/** A page that changed while it was read. It says nothing about what is there. */
export class Unsettled extends Error {}

export const locatorTypes = [
  "AccessibleLocator",
  "CustomLocator",
] as const satisfies readonly NodeType[];

/** The locators in whose objects `locator` is looked for. */
export function contextsOf(model: Model, locator: Id): readonly Id[] {
  const node = nodeOf(model, locator, ...locatorTypes);
  return node.type === "AccessibleLocator" ? (node.contextLocators ?? []) : [];
}

function messageOf(model: Model, id: Id): string {
  const { defaultLocale } = nodeOf(model, id, "MessageMeta");
  const message = nodesOf(model, "Message").find(
    ({ messageMeta, locale }) => messageMeta === id && locale === defaultLocale,
  );
  if (!message) throw new Error(`${id} has no message in its default locale`);
  return message.messageValue;
}

export function queryOf(model: Model, id: Id): LocatorQuery {
  const locator = nodeOf(model, id, ...locatorTypes);
  if (locator.type === "CustomLocator")
    return { type: locator.type, id, extensions: locator.extensions };
  const { role, accessibleName, accessibleDescription } = locator;
  return {
    type: locator.type,
    id,
    ...(role !== undefined && { role }),
    ...(accessibleName && { name: messageOf(model, accessibleName) }),
    ...(accessibleDescription && {
      description: messageOf(model, accessibleDescription),
    }),
    features: Object.fromEntries(
      (locator.accessibleFeatures ?? [])
        .map((feature) => nodeOf(model, feature, "AccessibleFeature"))
        .map((item) => [
          item.accessibleFeatureName,
          item.accessibleFeatureValue,
        ]),
    ),
    relations: (locator.accessibleRelations ?? [])
      .map((relation) => nodeOf(model, relation, "AccessibleRelation"))
      .map(({ accessibleRelationType, targetLocator }) => ({
        type: accessibleRelationType,
        target: queryOf(model, targetLocator),
      })),
    within: contextsOf(model, id).map((context) => queryOf(model, context)),
  };
}

export const queriesOf = (
  model: Model,
  { locators }: Node<"ObservationBinding" | "ObservableCondition">,
) => locators.map((locator) => queryOf(model, locator));
