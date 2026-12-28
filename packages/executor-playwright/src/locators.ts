import type {
  ElementHandle,
  Locator as PlaywrightLocator,
  Page,
} from "@playwright/test";
import {
  assertNever,
  type AccessibleLocator,
  type Description,
  type ExpectationQuery,
  type Locator,
  type MatchResult,
  type OrderedItem,
  type OrderedMatchResult,
  type View,
} from "@ux-app-patterns/execution-model";
import { parse } from "yaml";

/** Interprets what a CustomLocator states under one extension key. */
export type LocatorAdapter = (
  page: Page,
  payload: unknown,
) => PlaywrightLocator;
export type LocatorAdapters = Readonly<Record<string, LocatorAdapter>>;

type RoleOptions = NonNullable<Parameters<Page["getByRole"]>[1]>;

const computed = [
  "checked",
  "disabled",
  "expanded",
  "pressed",
  "selected",
] as const satisfies readonly (keyof RoleOptions)[];
type Computed = (typeof computed)[number];
const isComputed = (feature: string): feature is Computed =>
  (computed as readonly string[]).includes(feature);

const attributes: Readonly<Record<string, string>> = {
  "has-popup": "aria-haspopup",
};
const attributeOf = (feature: string) =>
  attributes[feature] ?? `aria-${feature}`;

function roleOptions({ features, name, description }: AccessibleLocator) {
  const options: RoleOptions = { exact: true };
  if (name !== undefined) options.name = name;
  if (description !== undefined) options.description = description;
  for (const feature of Object.keys(features).filter(isComputed)) {
    const value = features[feature];
    if (value !== "true" && value !== "false") continue;
    options[feature] = value === "true";
  }
  return options;
}

/** Order-invariant JSON serialization for locator memoization within one look. */
export function canonicalKey(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalKey).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalKey(entry)}`).join(",")}}`;
}

/** The role and name that the first line of an accessibility snapshot states. */
export function readSnapshot(snapshot: string): Description {
  const [item] = parse(snapshot) ?? [];
  const line = typeof item === "string" ? item : Object.keys(item ?? {})[0];
  const [, role, name] =
    /^(\S+)(?: ("(?:[^"\\]|\\.)*"))?/.exec(line ?? "") ?? [];
  return { role, name: name && (JSON.parse(name) as string) };
}

/** Whether `error` indicates a browser lifecycle, detachment, or navigation interruption rather than a semantic failure. */
export const isInterrupted = (error: unknown): boolean =>
  error instanceof Error &&
  /context was destroyed|Cannot find context with specified id|Timeout .* exceeded|not attached|Execution context/i.test(
    error.message,
  );

export type ResolvedElement = Readonly<{
  handle: ElementHandle<HTMLElement>;
  locator: PlaywrightLocator;
}>;

async function disposeHandles(handles: readonly ElementHandle[]) {
  await Promise.all(handles.map((handle) => handle.dispose().catch(() => {})));
}

function basePlaywrightLocator(
  page: Page,
  adapters: LocatorAdapters,
  query: Locator,
): PlaywrightLocator | undefined {
  switch (query.kind) {
    case "custom": {
      const [key, ...more] = Object.keys(query.extensions).filter((name) =>
        Object.hasOwn(adapters, name),
      );
      if (key === undefined || more.length) return undefined;
      return adapters[key]!(page, query.extensions[key]);
    }
    case "accessible": {
      const { role, features, relations } = query;
      if (role === undefined || relations.some(({ type }) => type !== "owns"))
        return undefined;
      let locator = page.getByRole(
        role as Parameters<Page["getByRole"]>[0],
        roleOptions(query),
      );
      for (const [feature, value] of Object.entries(features)) {
        // No selector sees what a text control holds now; `resolveLocatorHandles` reads it.
        if (feature === "value") continue;
        if (!isComputed(feature)) {
          locator = locator.and(
            page.locator(`[${attributeOf(feature)}=${JSON.stringify(value)}]`),
          );
        } else if (feature === "checked" && value === "mixed") {
          locator = locator.and(
            page.locator(":indeterminate, [aria-checked=mixed]"),
          );
        } else if (value !== "true" && value !== "false") {
          return undefined;
        }
      }
      return locator;
    }
    default:
      return assertNever(query, "Unexpected locator");
  }
}

async function filterRelated(
  page: Page,
  candidates: readonly ResolvedElement[],
  others: readonly ResolvedElement[],
  relation: "within" | "owning" | "at or within" | "same",
): Promise<readonly ResolvedElement[]> {
  if (!candidates.length) return [];
  if (!others.length) return [];
  const keep = await page.evaluate(
    ({ a, b, relation }) =>
      a.map((el) =>
        b.some((other) => {
          if (relation === "same") return el === other;
          if (el === other) return relation === "at or within";
          return relation === "owning"
            ? el.contains(other)
            : other.contains(el);
        }),
      ),
    {
      a: candidates.map((entry) => entry.handle),
      b: others.map((entry) => entry.handle),
      relation,
    },
  );
  return candidates.filter((_, index) => keep[index]);
}

/** The text controls among `candidates` that hold exactly `value` now. */
async function filterHolding(
  page: Page,
  candidates: readonly ResolvedElement[],
  value: string,
): Promise<readonly ResolvedElement[]> {
  const keep = await page.evaluate(
    ({ elements, value }) =>
      elements.map(
        (el) =>
          (el instanceof HTMLInputElement ||
            el instanceof HTMLTextAreaElement) &&
          el.value === value,
      ),
    { elements: candidates.map(({ handle }) => handle), value },
  );
  return candidates.filter((_, index) => keep[index]);
}

async function sortByDocumentOrder(
  page: Page,
  items: readonly ResolvedElement[],
): Promise<readonly ResolvedElement[]> {
  if (items.length <= 1) return items;
  const order = await page.evaluate(
    (elements) =>
      elements
        .map((el, index) => ({ el, index }))
        .sort((left, right) => {
          if (left.el === right.el) return 0;
          return left.el.compareDocumentPosition(right.el) &
            Node.DOCUMENT_POSITION_FOLLOWING
            ? -1
            : 1;
        })
        .map(({ index }) => index),
    items.map((item) => item.handle),
  );
  return order.map((index) => items[index]!);
}

/** Resolves one Locator to out-of-band ElementHandles, recording all created handles in `pool` for disposal. */
async function resolveLocatorHandles(
  page: Page,
  adapters: LocatorAdapters,
  query: Locator,
  pool: ElementHandle[],
): Promise<readonly ResolvedElement[] | undefined> {
  const base = basePlaywrightLocator(page, adapters, query);
  if (!base) return undefined;
  const raw = (await base.elementHandles()) as ElementHandle<HTMLElement>[];
  pool.push(...raw);
  let matched: readonly ResolvedElement[] = raw.map((handle, index) => ({
    handle,
    locator: base.nth(index),
  }));

  for (const context of query.within) {
    const containers = await resolveLocatorHandles(
      page,
      adapters,
      context,
      pool,
    );
    if (!containers) return undefined;
    matched = await filterRelated(page, matched, containers, "within");
  }

  if (query.kind === "accessible") {
    const { value } = query.features;
    if (value !== undefined)
      matched = await filterHolding(page, matched, value);
    for (const relation of query.relations) {
      const targets = await resolveLocatorHandles(
        page,
        adapters,
        relation.target,
        pool,
      );
      if (!targets) return undefined;
      matched = await filterRelated(page, matched, targets, "owning");
    }
  }

  if (query.unique && matched.length !== 1) return undefined;
  return matched;
}

/** Resolves the intersection of `query.locators` (optionally inside `query.inside`) into out-of-band handles. */
async function resolveQueryHandles(
  page: Page,
  adapters: LocatorAdapters,
  query: ExpectationQuery,
  pool: ElementHandle[],
): Promise<readonly ResolvedElement[] | undefined> {
  if (!query.locators.length) return [];
  let found: readonly ResolvedElement[] | undefined;
  for (const locator of query.locators) {
    const next = await resolveLocatorHandles(page, adapters, locator, pool);
    if (!next) return undefined;
    found = found ? await filterRelated(page, found, next, "same") : next;
  }
  if (!found) return [];
  if (query.inside) {
    const containers: ResolvedElement[] = [];
    for (const root of query.inside) {
      const resolved = await resolveLocatorHandles(page, adapters, root, pool);
      if (!resolved?.length) return undefined;
      containers.push(...resolved);
    }
    found = await filterRelated(page, found, containers, "at or within");
  }
  return sortByDocumentOrder(page, found);
}

/** Acquires the single element matching `locators` out-of-band and guarantees handle disposal. */
export async function withUniqueElement<T>(
  page: Page,
  adapters: LocatorAdapters,
  locators: readonly Locator[],
  work: (resolved: ResolvedElement) => Promise<T>,
): Promise<T> {
  const pool: ElementHandle[] = [];
  try {
    const found = await resolveQueryHandles(page, adapters, { locators }, pool);
    if (!found || found.length !== 1)
      throw new Error(
        `Physical target matched ${found?.length ?? 0} objects; expected exactly 1`,
      );
    return await work(found[0]!);
  } finally {
    await disposeHandles(pool);
  }
}

/** Acquires a retained handle for a unique target (caller is responsible for disposing `handle`). */
export async function acquireUniqueElement(
  page: Page,
  adapters: LocatorAdapters,
  locators: readonly Locator[],
): Promise<ResolvedElement> {
  const pool: ElementHandle[] = [];
  let keep: ElementHandle | undefined;
  try {
    const found = await resolveQueryHandles(page, adapters, { locators }, pool);
    if (!found || found.length !== 1)
      throw new Error(
        `Physical target matched ${found?.length ?? 0} objects; expected exactly 1`,
      );
    keep = found[0]!.handle;
    return found[0]!;
  } finally {
    await disposeHandles(pool.filter((handle) => handle !== keep));
  }
}

async function describeElement(
  locator: PlaywrightLocator,
): Promise<Description> {
  const snapshot = await locator.ariaSnapshot({ timeout: 1000 });
  return readSnapshot(snapshot);
}

/** Reads an element's accessible role and name for diagnostics, returning empty on browser lifecycle interruptions. */
export async function describeLocator(
  locator: PlaywrightLocator,
): Promise<Description> {
  try {
    const snapshot = await locator.ariaSnapshot({ timeout: 500 });
    return readSnapshot(snapshot);
  } catch (error) {
    if (!isInterrupted(error)) throw error;
    return {};
  }
}

/** Black-box View implementation using portable locators and disposed out-of-band handles. */
export class Look implements View {
  private readonly page: Page;
  private readonly adapters: LocatorAdapters;

  constructor(page: Page, adapters: LocatorAdapters) {
    this.page = page;
    this.adapters = adapters;
  }

  async match(query: ExpectationQuery): Promise<MatchResult> {
    const pool: ElementHandle[] = [];
    try {
      const found = await resolveQueryHandles(
        this.page,
        this.adapters,
        query,
        pool,
      );
      if (!found) return { kind: "unknown" };
      const items = await Promise.all(
        found.map((entry) => describeElement(entry.locator)),
      );
      return { kind: "matched", count: items.length, items };
    } finally {
      await disposeHandles(pool);
    }
  }

  async matchOrdered(
    queries: readonly ExpectationQuery[],
  ): Promise<OrderedMatchResult> {
    const pool: ElementHandle[] = [];
    try {
      const perGroup: (readonly ResolvedElement[])[] = [];
      for (const query of queries) {
        const found = await resolveQueryHandles(
          this.page,
          this.adapters,
          query,
          pool,
        );
        if (!found) return { kind: "unknown" };
        perGroup.push(found);
      }
      const flat = perGroup.flatMap((group, groupIndex) =>
        group.map((entry) => ({ ...entry, groupIndex })),
      );
      if (!flat.length) return { kind: "matched", items: [] };
      const grouped = await this.page.evaluate(
        (entries) => {
          const distinct: {
            el: HTMLElement;
            firstIndex: number;
            groups: number[];
          }[] = [];
          for (let index = 0; index < entries.length; index++) {
            const { el, groupIndex } = entries[index]!;
            const existing = distinct.find((item) => item.el === el);
            if (existing) {
              if (!existing.groups.includes(groupIndex))
                existing.groups.push(groupIndex);
            } else {
              distinct.push({ el, firstIndex: index, groups: [groupIndex] });
            }
          }
          distinct.sort((left, right) =>
            left.el.compareDocumentPosition(right.el) &
            Node.DOCUMENT_POSITION_FOLLOWING
              ? -1
              : 1,
          );
          return distinct.map(({ firstIndex, groups }) => ({
            firstIndex,
            groups,
          }));
        },
        flat.map(({ handle, groupIndex }) => ({ el: handle, groupIndex })),
      );
      const items: OrderedItem[] = await Promise.all(
        grouped.map(async ({ firstIndex, groups }) => ({
          groups,
          description: await describeElement(flat[firstIndex]!.locator),
        })),
      );
      return { kind: "matched", items };
    } finally {
      await disposeHandles(pool);
    }
  }
}

/** One black-box read that treats browser lifecycle/navigation races as retryable undefined. */
export async function readOnce<T>(
  page: Page,
  work: () => Promise<T>,
): Promise<T | undefined> {
  const beforeUrl = page.url();
  const beforeOrigin = await page
    .evaluate(() => performance.timeOrigin)
    .catch(() => undefined);
  if (beforeOrigin === undefined) return undefined;
  const sameDocument = async () => {
    const afterOrigin = await page
      .evaluate(() => performance.timeOrigin)
      .catch(() => undefined);
    return afterOrigin === beforeOrigin && page.url() === beforeUrl;
  };
  try {
    const result = await work();
    return (await sameDocument()) ? result : undefined;
  } catch (error) {
    if (!isInterrupted(error) && (await sameDocument())) throw error;
    return undefined;
  }
}
