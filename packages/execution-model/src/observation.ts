// An observation is a predicate over a rendered interface, not a semantic state or a record of past evidence.
import { assertNever, type Id } from "./core.ts";
import type { Query, PortableQuery, Ref, View } from "./executor.ts";

export type Predicate<Q = Query> = Readonly<{
  locators: readonly Q[];
  count?: number;
  inside?: readonly Q[];
}>;
export type Check = Predicate<PortableQuery> &
  Readonly<{
    subject: Id;
    absent?: true;
  }>;

export type Observation =
  | Readonly<{ kind: "matched"; refs: readonly Ref[] }>
  | Readonly<{ kind: "unmatched" }>
  | Readonly<{ kind: "unknown" }>;

export async function intersection(view: View, queries: readonly Query[]) {
  let found: readonly Ref[] | undefined;
  for (const query of queries) {
    const refs = await view.find(query);
    if (!refs) return undefined;
    found = found ? found.filter((ref) => refs.includes(ref)) : refs;
  }
  return found ?? [];
}

/** Unknown is distinct from absence, including when a required scope is missing. */
export async function observe(
  view: View,
  predicate: Predicate,
): Promise<Observation> {
  const { locators, count, inside } = predicate;
  let found = await intersection(view, locators);
  if (!found) return { kind: "unknown" };
  if (inside) {
    const roots = await Promise.all(inside.map((root) => view.find(root)));
    if (roots.some((refs) => !refs?.length)) return { kind: "unknown" };
    found = await view.inside(
      found,
      roots.flatMap((refs) => refs ?? []),
    );
  }
  if (count === 0)
    for (const query of locators)
      if (query.kind !== "ref")
        for (const context of query.within)
          if (!(await view.find(context))?.length) return { kind: "unknown" };
  return (count === undefined ? found.length > 0 : count === found.length)
    ? { kind: "matched", refs: found }
    : { kind: "unmatched" };
}

export async function holds(view: View, check: Check): Promise<boolean> {
  const result = await observe(view, check);
  switch (result.kind) {
    case "unknown":
      return false;
    case "matched":
      return !check.absent;
    case "unmatched":
      return Boolean(check.absent);
    default:
      return assertNever(result, "Unexpected observation");
  }
}

export class NotPortable extends Error {
  override name = "NotPortable";
}

/** A concrete locator constrains a fresh lookup. It never asserts the identity of a replacement element. */
export async function address(
  view: View,
  ref: Ref,
  hints: readonly Query[] = [],
): Promise<readonly PortableQuery[]> {
  const locators = await Promise.all(
    hints.map((query) => portable(view, query)),
  );
  const identifies = async (queries: readonly PortableQuery[]) => {
    const found = await intersection(view, queries);
    return found?.length === 1 && found[0] === ref;
  };
  const unique = locators.length > 0 && (await identifies(locators));
  if (
    unique &&
    locators.some(
      (query) => query.kind === "custom" || query.name !== undefined,
    )
  )
    return locators;
  const { role, name } = await view.describe(ref);
  // A member may be the only row now but not the same row in a fresh experience.
  // Keep the observed address, even when the broad authored locator suffices today.
  if (unique && name === undefined) return locators;
  if (role) {
    const concrete: PortableQuery = {
      kind: "accessible",
      locator: "urn:derived:accessible-object",
      role,
      ...(name !== undefined && { name }),
      features: {},
      relations: [],
      within: [],
    };
    const narrowed = [...locators, concrete];
    if (await identifies(narrowed)) return narrowed;
  }
  throw new NotPortable("A concrete object has no unique portable locator");
}

export async function portable(
  view: View,
  query: Query,
): Promise<PortableQuery> {
  switch (query.kind) {
    case "ref": {
      const addressed = await address(view, query.ref).catch((error) => {
        if (error instanceof NotPortable && query.hints?.length)
          return address(view, query.ref, query.hints);
        throw error;
      });
      if (addressed.length !== 1)
        throw new NotPortable("A bound context has no single portable locator");
      return { ...addressed[0]!, unique: true };
    }
    case "custom":
      return {
        ...query,
        within: await Promise.all(
          query.within.map((context) => portable(view, context)),
        ),
      };
    case "accessible":
      return {
        ...query,
        within: await Promise.all(
          query.within.map((context) => portable(view, context)),
        ),
        relations: await Promise.all(
          query.relations.map(async ({ type, target }) => ({
            type,
            target: await portable(view, target),
          })),
        ),
      };
    default:
      return assertNever(query, "Unexpected query");
  }
}

export async function project(
  view: View,
  subject: Id,
  predicate: Predicate,
  absent?: true,
): Promise<Check> {
  return {
    subject,
    locators: await Promise.all(
      predicate.locators.map((query) => portable(view, query)),
    ),
    ...(predicate.count !== undefined && { count: predicate.count }),
    ...(predicate.inside && {
      inside: await Promise.all(
        predicate.inside.map((query) => portable(view, query)),
      ),
    }),
    ...(absent && { absent }),
  };
}
