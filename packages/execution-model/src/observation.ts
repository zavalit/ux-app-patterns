// Pure portable locator predicates over a black-box View. No runtime Refs or synthetic locators.
import { assertNever, type Id } from "./core.ts";

export interface AccessibleLocator {
  readonly kind: "accessible";
  readonly locator: Id;
  /** A bound context must still name exactly one object in a fresh session. */
  readonly unique?: true;
  readonly role?: string;
  readonly name?: string;
  readonly description?: string;
  readonly features: Readonly<Record<string, string>>;
  readonly relations: readonly Readonly<{ type: string; target: Locator }>[];
  /** The object lies within one that each of these finds. */
  readonly within: readonly Locator[];
}

export interface CustomLocator {
  readonly kind: "custom";
  readonly locator: Id;
  readonly unique?: true;
  readonly extensions: Readonly<Record<string, unknown>>;
  /** The object lies within one that each of these finds. */
  readonly within: readonly Locator[];
}

/** Authored/portable locator. Every locator in execution-model is portable JSON data. */
export type Locator = AccessibleLocator | CustomLocator;

export type Description = Readonly<{
  role?: string | undefined;
  name?: string | undefined;
}>;

export type ExpectationQuery = Readonly<{
  locators: readonly Locator[];
  inside?: readonly Locator[];
}>;

export type MatchResult =
  | Readonly<{
      kind: "matched";
      count: number;
      items: readonly Description[];
    }>
  | Readonly<{ kind: "unknown" }>;

/** One matched item across a multi-query ordered read, tagged with every matching group index. */
export type OrderedItem = Readonly<{
  groups: readonly number[];
  description: Description;
}>;

export type OrderedMatchResult =
  | Readonly<{ kind: "matched"; items: readonly OrderedItem[] }>
  | Readonly<{ kind: "unknown" }>;

/** One consistent, black-box look at the interface using portable locators only. */
export interface View {
  /**
   * Evaluates the intersection of `query.locators` (optionally constrained to lie
   * inside `query.inside`), returning presentation-ordered descriptions or `unknown`
   * when any locator or required scope cannot be evaluated.
   */
  match(query: ExpectationQuery): Promise<MatchResult>;
  /**
   * Evaluates multiple queries in one consistent look and returns every distinct matched
   * object in presentation order with the indices of every query group that matched it.
   */
  matchOrdered?(
    queries: readonly ExpectationQuery[],
  ): Promise<OrderedMatchResult>;
}

export type Predicate = Readonly<{
  locators: readonly Locator[];
  count?: number;
  inside?: readonly Locator[];
}>;

/** Portable locator predicate asserting that an opening, before, after, or effect expectation holds. */
export type Expectation = Predicate &
  Readonly<{
    subject: Id;
    absent?: true;
  }>;

export type Observation =
  | Readonly<{ kind: "matched"; count: number; items: readonly Description[] }>
  | Readonly<{ kind: "unmatched" }>
  | Readonly<{ kind: "unknown" }>;

/** Whether `found` objects are as many as a predicate asks for: exactly `count`, or any at all without one. */
export const meetsCount = (count: number | undefined, found: number) =>
  count === undefined ? found > 0 : found === count;

/** Unknown is distinct from absence, including when a required scope is missing. */
export async function observe(
  view: View,
  predicate: Predicate,
): Promise<Observation> {
  const { locators, count, inside } = predicate;
  if (count === 0) {
    for (const locator of locators) {
      for (const context of locator.within) {
        const scope = await view.match({ locators: [context] });
        if (scope.kind !== "matched" || scope.count === 0)
          return { kind: "unknown" };
      }
    }
  }
  const result = await view.match({
    locators,
    ...(inside !== undefined && { inside }),
  });
  switch (result.kind) {
    case "unknown":
      return { kind: "unknown" };
    case "matched":
      return meetsCount(count, result.count)
        ? { kind: "matched", count: result.count, items: result.items }
        : { kind: "unmatched" };
    default:
      return assertNever(result, "Unexpected match result");
  }
}

export async function holds(
  view: View,
  expectation: Expectation,
): Promise<boolean> {
  const result = await observe(view, expectation);
  switch (result.kind) {
    case "unknown":
      return false;
    case "matched":
      return !expectation.absent;
    case "unmatched":
      return Boolean(expectation.absent);
    default:
      return assertNever(result, "Unexpected observation");
  }
}

export async function holdsAll(
  view: View,
  expectations: readonly Expectation[],
): Promise<boolean> {
  for (const expectation of expectations)
    if (!(await holds(view, expectation))) return false;
  return true;
}
