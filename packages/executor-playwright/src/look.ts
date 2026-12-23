import type { Locator, Page } from "@playwright/test";
import {
  assertNever,
  type AccessibleQuery,
  type Description,
  type Query,
  type Ref,
  type View,
} from "@ux-app-patterns/execution-model";
import { parse } from "yaml";
import { withElement } from "./dom-registry.ts";

/** Interprets what a CustomLocator states under one extension key. */
export type LocatorAdapter = (page: Page, payload: unknown) => Locator;
export type LocatorAdapters = Readonly<Record<string, LocatorAdapter>>;

type RoleOptions = NonNullable<Parameters<Page["getByRole"]>[1]>;

/** Features that Playwright computes from the accessible object. */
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

/** The attribute that states a feature Playwright does not compute, where it is not the name with a prefix. */
const attributes: Readonly<Record<string, string>> = {
  "has-popup": "aria-haspopup",
};
const attributeOf = (feature: string) =>
  attributes[feature] ?? `aria-${feature}`;

function roleOptions({ features, name, description }: AccessibleQuery) {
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

/** Order-invariant JSON serialization for query memoization within one look. */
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

/** One look at `page`. What it finds is remembered only for this look. */
export class Look implements View {
  private readonly found = new Map<
    string,
    Promise<readonly Ref[] | undefined>
  >();
  private readonly at = new Map<Ref, Locator>();
  private readonly page: Page;
  private readonly adapters: LocatorAdapters;

  constructor(page: Page, adapters: LocatorAdapters) {
    this.page = page;
    this.adapters = adapters;
  }

  find(query: Query) {
    const key = canonicalKey(query);
    const known = this.found.get(key);
    if (known) return known;
    const finding = this.search(query).then((refs) =>
      query.kind !== "ref" && query.unique && refs?.length !== 1
        ? undefined
        : refs,
    );
    this.found.set(key, finding);
    return finding;
  }

  private async search(query: Query): Promise<readonly Ref[] | undefined> {
    switch (query.kind) {
      case "ref":
        return this.inside([query.ref], [query.ref]);
      case "custom": {
        const [key, ...more] = Object.keys(query.extensions).filter((name) =>
          Object.hasOwn(this.adapters, name),
        );
        if (key === undefined || more.length) return undefined;
        const [found, containers] = await Promise.all([
          this.refsOf(this.adapters[key]!(this.page, query.extensions[key])),
          Promise.all(query.within.map((context) => this.find(context))),
        ]);
        if (containers.some((refs) => !refs)) return undefined;
        const constrained = await Promise.all(
          containers.map((refs) => this.related(found, refs!, "within")),
        );
        return found.filter((ref) =>
          constrained.every((group) => group.includes(ref)),
        );
      }
      case "accessible":
        return this.searchAccessible(query);
      default:
        return assertNever(query, "Unexpected query");
    }
  }

  private async searchAccessible(
    query: AccessibleQuery,
  ): Promise<readonly Ref[] | undefined> {
    const { role, features, relations, within } = query;
    if (role === undefined || relations.some(({ type }) => type !== "owns"))
      return undefined;
    let locator = this.page.getByRole(
      role as Parameters<Page["getByRole"]>[0],
      roleOptions(query),
    );
    for (const [feature, value] of Object.entries(features))
      if (!isComputed(feature))
        locator = locator.and(
          this.page.locator(
            `[${attributeOf(feature)}=${JSON.stringify(value)}]`,
          ),
        );
      else if (feature === "checked" && value === "mixed")
        locator = locator.and(
          this.page.locator(":indeterminate, [aria-checked=mixed]"),
        );
      else if (value !== "true" && value !== "false") return undefined;
    // These constraints describe the same look. Resolve them concurrently, not as a sequence of UI operations.
    const [found, containers, owned] = await Promise.all([
      this.refsOf(locator),
      Promise.all(within.map((context) => this.find(context))),
      Promise.all(relations.map(({ target }) => this.find(target))),
    ]);
    if (containers.some((refs) => !refs) || owned.some((refs) => !refs))
      return undefined;
    const constrained = await Promise.all([
      ...containers.map((refs) => this.related(found, refs!, "within")),
      ...owned.map((refs) => this.related(found, refs!, "owning")),
    ]);
    return found.filter((ref) =>
      constrained.every((group) => group.includes(ref)),
    );
  }

  private async refsOf(locator: Locator): Promise<readonly Ref[]> {
    const refs = (await locator.evaluateAll((elements) =>
      elements.map((element) => window.__ujg.refOf(element)),
    )) as Ref[];
    refs.forEach((ref, index) => this.at.set(ref, locator.nth(index)));
    return refs;
  }

  /** Those of `refs` that lie inside, or contain, one of `others`. */
  private related(
    refs: readonly Ref[],
    others: readonly Ref[],
    relation: "within" | "owning" | "at or within",
  ): Promise<readonly Ref[]> {
    return this.page.evaluate(
      ({ refs, others, relation }) => {
        const { elementOf } = window.__ujg;
        const elements = others.flatMap((ref) => elementOf(ref) ?? []);
        return refs.filter((ref) => {
          const element = elementOf(ref);
          return (
            element &&
            elements.some((other) =>
              other === element
                ? relation === "at or within"
                : relation === "owning"
                  ? element.contains(other)
                  : other.contains(element),
            )
          );
        });
      },
      { refs, others, relation },
    );
  }

  inside(refs: readonly Ref[], containers: readonly Ref[]) {
    return this.related(refs, containers, "at or within");
  }

  arrange(refs: readonly Ref[]): Promise<readonly Ref[]> {
    return this.page.evaluate((refs) => {
      const { elementOf } = window.__ujg;
      return [...refs].sort((one, other) => {
        const [a, b] = [elementOf(one), elementOf(other)];
        if (!a || !b) return 0;
        return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING
          ? -1
          : 1;
      });
    }, refs);
  }

  async describe(ref: Ref): Promise<Description> {
    const locator = this.at.get(ref);
    if (!locator) {
      const isFocused = await withElement(this.page, ref, (handle) =>
        handle.evaluate(
          (node) => node !== document.body && node === document.activeElement,
        ),
      );
      // Focus may have arrived at a control that no model locator previously found.
      if (isFocused)
        return readSnapshot(
          await this.page.locator(":focus").ariaSnapshot({ timeout: 1000 }),
        );
      return {};
    }
    return readSnapshot(await locator.ariaSnapshot({ timeout: 1000 }));
  }
}
