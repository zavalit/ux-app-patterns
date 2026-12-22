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
  FocusMovement,
  Query,
  Ref,
  View,
} from "./executor.ts";

import { keyboard, pointer, tap } from "./executor.ts";
export { pointer } from "./executor.ts";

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
  return { role, name: name && (JSON.parse(name) as string) };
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

const isPointedAt = (page: Page, ref: Ref) =>
  page.evaluate(
    (ref) => window.__ujg.elementOf(ref)?.matches(":hover") ?? false,
    ref,
  );

const pointerOn = (page: Page, timeout: number): Hand => ({
  async pointAt(ref) {
    await (await handleOf(page, ref)).hover({ timeout });
  },
  async activate(ref) {
    if (ref !== undefined && !(await isPointedAt(page, ref)))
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
    else await editText(page, ref, value);
  },
});

const touchOn = (page: Page, timeout: number): Hand => ({
  async pointAt() {
    throw new Error("Touch does not hover");
  },
  async activate() {
    throw new Error("Touch activation requires a tap");
  },
  async tap(ref) {
    await (await handleOf(page, ref)).tap({ timeout });
  },
  enter: (ref, value) => editText(page, ref, value),
});

/** Read focus, never assign it. The exact target is the already selected rendered object. */
const focused = (page: Page) =>
  page.evaluate(() =>
    window.__ujg.refOf(document.activeElement ?? document.body),
  );

async function requireFocus(page: Page, ref: Ref) {
  if ((await focused(page)) !== ref)
    throw new Error("The object does not have keyboard focus");
}

/** A text mutation is actual input, not assignment to a DOM property. */
async function editText(page: Page, ref: Ref, value: string) {
  await requireFocus(page, ref);
  const element = await handleOf(page, ref);
  if (
    !(await element.evaluate(
      (node) =>
        node instanceof HTMLTextAreaElement ||
        (node instanceof HTMLInputElement &&
          ["text", "search", "email", "url", "tel", "password"].includes(
            node.type,
          )),
    ))
  )
    throw new Error("Unsupported: text mutation requires a text control");
  await page.keyboard.press("ControlOrMeta+A");
  if (value) await page.keyboard.type(value);
  else await page.keyboard.press("Backspace");
  await requireFocus(page, ref);
  if (
    (await element.evaluate(
      (node) => (node as HTMLInputElement | HTMLTextAreaElement).value,
    )) !== value
  )
    throw new Error("The text mutation did not establish the requested value");
}

/** Tab between controls; use the vertical composite pattern when both objects are in the same tree or menu. */
async function focusKey(page: Page, target: Ref): Promise<string> {
  return page.evaluate((ref) => {
    const aim = window.__ujg.elementOf(ref);
    if (!aim) throw new Error("The focus target is no longer present");
    const at = document.activeElement;
    const owner = aim.closest('[role="tree"], [role="menu"]');
    if (
      at &&
      owner &&
      at.closest('[role="tree"], [role="menu"]') === owner &&
      at.matches(
        '[role="treeitem"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]',
      ) &&
      aim.matches(
        '[role="treeitem"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]',
      )
    )
      return at.compareDocumentPosition(aim) & Node.DOCUMENT_POSITION_FOLLOWING
        ? "ArrowDown"
        : "ArrowUp";
    return "Tab";
  }, target);
}

async function moveFocus(
  page: Page,
  target: Ref,
  timeout: number,
  record: (move: FocusMovement) => void,
) {
  const visited = new Set<string>();
  const deadline = Date.now() + timeout;
  let at = await focused(page);
  while (at !== target) {
    if (visited.has(at) || visited.size >= 80 || Date.now() >= deadline)
      throw new Error(
        "The target is not reachable by the generated keyboard route",
      );
    visited.add(at);
    const key = await focusKey(page, target);
    await page.keyboard.press(key);
    at = await focused(page);
    const description = readSnapshot(
      await page
        .locator(":focus")
        .ariaSnapshot({ timeout: 500 })
        .catch(() => ""),
    );
    record({ key, ...description });
  }
}

const keyboardOn = (page: Page, timeout: number): Hand => ({
  async pointAt() {
    throw new Error("A keyboard cannot point at an object");
  },
  moveFocus: (ref, record) => moveFocus(page, ref, timeout, record),
  async activate(ref) {
    if (ref === undefined)
      throw new Error("Keyboard activation requires a target");
    await requireFocus(page, ref);
    const space = await (
      await handleOf(page, ref)
    ).evaluate((node) =>
      node.matches(
        'input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"]',
      ),
    );
    await page.keyboard.press(space ? "Space" : "Enter");
  },
  enter: (ref, value) => editText(page, ref, value),
});

const stateOf = (page: Page) =>
  page.evaluate(() => `${window.__ujg.document}/${window.__ujg.changes}`);

/** Whether `error` says that the page changed, not that something was asked wrongly. */
const isInterrupted = (error: unknown): boolean =>
  error instanceof Error &&
  /context was destroyed|Cannot find context with specified id|Timeout .* exceeded/i.test(
    error.message,
  );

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
  phone?: "portrait" | "landscape";
}>;

export const playwrightExecutor = (
  { headless = true, timeoutMs = 5000, phone }: PlaywrightOptions,
  client: Client,
  adapters: LocatorAdapters = {},
): Executor => ({
  async withSession(entry, work) {
    const browser = await chromium.launch({ headless });
    try {
      const page = await browser.newPage(
        phone
          ? {
              hasTouch: true,
              isMobile: true,
              viewport:
                phone === "portrait"
                  ? { width: 390, height: 844 }
                  : { width: 844, height: 390 },
              deviceScaleFactor: 2,
            }
          : {},
      );

      await page.addInitScript(install);
      await page.goto(client.urlOf(entry));
      return await work({
        modalities: phone ? [tap] : [pointer, keyboard],
        timeoutMs,
        async read(read) {
          try {
            return await readOnce(page, () => read(new Look(page, adapters)));
          } catch (error) {
            if (isInterrupted(error)) return undefined;
            throw error;
          }
        },
        hand(modality) {
          if (phone && modality === tap) return touchOn(page, timeoutMs);
          if (!phone && modality === pointer) return pointerOn(page, timeoutMs);
          if (!phone && modality === keyboard)
            return keyboardOn(page, timeoutMs);
          throw new Error(`Unsupported: the modality ${modality}`);
        },
      });
    } finally {
      await browser.close();
    }
  },
});
