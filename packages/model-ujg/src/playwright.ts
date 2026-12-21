// An executor for the web that uses Playwright. It interprets locators, owns the elements they find and moves a pointer.
// Whatever is particular to a browser is in this file.
import { chromium, type Locator, type Page } from "@playwright/test";
import { parse } from "yaml";
import type {
  AccessibleQuery,
  Client,
  Description,
  Executor,
  Hand,
  Query,
  Ref,
  View,
} from "./executor.ts";

export const pointer =
  "https://ujg.specs.openuji.org/ed/ns/observability#pointer";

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

/** What the page keeps for this executor: names for its elements, and how often it changed. */
type Registry = {
  document: string;
  changes: number;
  refOf(element: Element): string;
  elementOf(ref: string): Element | undefined;
};
declare global {
  interface Window {
    __ujg: Registry;
  }
}

/** Runs in the page before anything else does. */
function install() {
  const refs = new WeakMap<Element, string>();
  const elements = new Map<string, WeakRef<Element>>();
  const document_ = crypto.randomUUID();
  const registry: Registry = {
    document: document_,
    changes: 0,
    refOf(element) {
      const known = refs.get(element);
      if (known !== undefined) return known;
      const ref = `${document_}/${elements.size}`;
      refs.set(element, ref);
      elements.set(ref, new WeakRef(element));
      return ref;
    },
    elementOf(ref) {
      const element = elements.get(ref)?.deref();
      return element?.isConnected ? element : undefined;
    },
  };
  window.__ujg = registry;
  new MutationObserver(() => registry.changes++).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  // What a person enters or checks changes no node.
  for (const type of ["input", "change"])
    addEventListener(type, () => registry.changes++, true);
}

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

/** The role and name that the first line of an accessibility snapshot states. */
function readSnapshot(snapshot: string): Description {
  const [item] = parse(snapshot) ?? [];
  const line = typeof item === "string" ? item : Object.keys(item ?? {})[0];
  const [, role, name] =
    /^(\S+)(?: ("(?:[^"\\]|\\.)*"))?/.exec(line ?? "") ?? [];
  return {
    ...(role !== undefined && { role }),
    ...(name !== undefined && { name: JSON.parse(name) as string }),
  };
}

/** One look at `page`. What it finds is remembered only for this look. */
class Look implements View {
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
    const key = JSON.stringify(query);
    const known = this.found.get(key);
    if (known) return known;
    const finding = this.search(query);
    this.found.set(key, finding);
    return finding;
  }

  private async search(query: Query): Promise<readonly Ref[] | undefined> {
    if ("ref" in query) return this.inside([query.ref], [query.ref]);
    if ("extensions" in query) {
      const [key, ...more] = Object.keys(query.extensions).filter((name) =>
        Object.hasOwn(this.adapters, name),
      );
      if (key === undefined || more.length) return undefined;
      return this.refsOf(this.adapters[key]!(this.page, query.extensions[key]));
    }
    return this.searchAccessible(query);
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
    let refs = await this.refsOf(locator);
    for (const context of within) {
      const containers = await this.find(context);
      if (!containers) return undefined;
      refs = await this.related(refs, containers, "within");
    }
    for (const { target } of relations) {
      const owned = await this.find(target);
      if (!owned) return undefined;
      refs = await this.related(refs, owned, "owning");
    }
    return refs;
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
    if (!locator) return {};
    return readSnapshot(await locator.ariaSnapshot({ timeout: 1000 }));
  }

  featureOf(ref: Ref, feature: string): Promise<string | undefined> {
    return this.page.evaluate(
      ({ ref, name }) =>
        window.__ujg.elementOf(ref)?.getAttribute(name) ?? undefined,
      { ref, name: attributeOf(feature) },
    );
  }

  isPointedAt(ref: Ref): Promise<boolean> {
    return this.page.evaluate(
      (ref) => window.__ujg.elementOf(ref)?.matches(":hover") ?? false,
      ref,
    );
  }
}

async function handleOf(page: Page, ref: Ref) {
  const handle = await page.evaluateHandle(
    (ref) => window.__ujg.elementOf(ref) as HTMLElement | undefined,
    ref,
  );
  const element = handle.asElement();
  if (!element) throw new Error("The object is not there any more");
  return element;
}

const pointerOn = (page: Page, view: () => View, timeout: number): Hand => ({
  async pointAt(ref) {
    await (await handleOf(page, ref)).hover({ timeout });
  },
  async activate(ref) {
    if (ref !== undefined && !(await view().isPointedAt(ref)))
      throw new Error("The pointer is not at the object to activate");
    await page.mouse.down();
    await page.mouse.up();
  },
  async enter(ref, value) {
    const element = await handleOf(page, ref);
    const isSelect = await element.evaluate(
      (node) => node instanceof HTMLSelectElement,
    );
    if (isSelect) await element.selectOption({ label: value }, { timeout });
    else await element.fill(value, { timeout });
  },
});

const stateOf = (page: Page) =>
  page.evaluate(() => `${window.__ujg.document}/${window.__ujg.changes}`);

/** Whether `error` says that the page changed, not that something was asked wrongly. */
const isInterrupted = (error: unknown): boolean =>
  error instanceof Error &&
  /context was destroyed|navigat|Timeout .* exceeded/i.test(error.message);

async function readOnce<T>(
  page: Page,
  work: () => Promise<T>,
): Promise<T | undefined> {
  const before = await stateOf(page);
  const isSame = async () => (await stateOf(page)) === before;
  try {
    const result = await work();
    return (await isSame()) ? result : undefined;
  } catch (error) {
    // What was not found in a page that changed meanwhile says nothing about the page.
    if (!isInterrupted(error) && (await isSame())) throw error;
    return undefined;
  }
}

export type PlaywrightOptions = Readonly<{
  headless?: boolean;
  timeoutMs?: number;
}>;

export const playwrightExecutor = (
  { headless = true, timeoutMs = 5000 }: PlaywrightOptions,
  client: Client,
  adapters: LocatorAdapters = {},
): Executor => ({
  async withSession(entry, work) {
    const browser = await chromium.launch({ headless });
    try {
      const page = await browser.newPage();
      await page.addInitScript(install);
      await page.goto(client.urlOf(entry));
      const look = () => new Look(page, adapters);
      return await work({
        modalities: [pointer],
        timeoutMs,
        async read(read) {
          try {
            return await readOnce(page, () => read(look()));
          } catch (error) {
            if (isInterrupted(error)) return undefined;
            throw error;
          }
        },
        hand(modality) {
          if (modality !== pointer)
            throw new Error(`Unsupported: the modality ${modality}`);
          return pointerOn(page, look, timeoutMs);
        },
      });
    } finally {
      await browser.close();
    }
  },
});
