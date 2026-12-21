// A Playwright executor: it interprets locators, owns the elements they find, and acts on them with the pointer. It
// knows no model and no application.
import {
  chromium,
  errors,
  type ElementHandle,
  type Locator,
  type Page as Tab,
} from "@playwright/test";
import { parse } from "yaml";
import type { Client, Executor } from "./components.ts";
import {
  Unsettled,
  type AccessibleQuery,
  type CustomQuery,
  type Hand,
  type LocatorQuery,
  type Scope,
  type Target,
  type View,
} from "./locator.ts";

export const pointer =
  "https://ujg.specs.openuji.org/ed/ns/observability#pointer";

/** Interprets what a CustomLocator states under one extension key. */
export type LocatorAdapter = (tab: Tab, payload: unknown) => Locator;
export type LocatorAdapters = Readonly<Record<string, LocatorAdapter>>;

type RoleOptions = NonNullable<Parameters<Tab["getByRole"]>[1]>;
type Finder = Pick<Tab, "getByRole">;

/** Features that Playwright computes from the accessible object. */
const computed = [
  "checked",
  "disabled",
  "expanded",
  "pressed",
  "selected",
] as const satisfies readonly (keyof RoleOptions)[];

/** Features it does not compute, and the attribute that states them. */
const stated: Readonly<Record<string, string>> = {
  busy: "aria-busy",
  current: "aria-current",
  "has-popup": "aria-haspopup",
  posinset: "aria-posinset",
};

function attributeOf(feature: string): string {
  const attribute = stated[feature];
  if (!attribute) throw new Error(`Unsupported: the feature ${feature}`);
  return attribute;
}

function roleOptions(features: AccessibleQuery["features"]): RoleOptions {
  const options: RoleOptions = {};
  for (const feature of computed) {
    const value = features[feature];
    if (value === undefined) continue;
    if (value !== "true" && value !== "false")
      throw new Error(`Unsupported: ${feature} is ${value}`);
    options[feature] = value === "true";
  }
  return options;
}

function findAccessible(
  root: Finder,
  tab: Tab,
  adapters: LocatorAdapters,
  query: AccessibleQuery,
): Locator {
  if (query.role === undefined)
    throw new Error(`Unsupported: ${query.id} names no role`);
  const [context, ...more] = query.within;
  if (more.length)
    throw new Error(`Unsupported: ${query.id} has several context locators`);
  const scope = context ? find(root, tab, adapters, context) : root;
  let found = scope.getByRole(query.role as Parameters<Tab["getByRole"]>[0], {
    ...(query.name !== undefined && { name: query.name }),
    ...(query.description !== undefined && { description: query.description }),
    exact: true,
    ...roleOptions(query.features),
  });
  for (const [feature, value] of Object.entries(query.features)) {
    if ((computed as readonly string[]).includes(feature)) continue;
    found = found.and(
      tab.locator(`[${attributeOf(feature)}=${JSON.stringify(value)}]`),
    );
  }
  for (const { type, target } of query.relations) {
    if (type !== "owns")
      throw new Error(`Unsupported: ${query.id} has the relation ${type}`);
    found = found.filter({ has: find(tab, tab, adapters, target) });
  }
  return found;
}

function findCustom(
  tab: Tab,
  adapters: LocatorAdapters,
  { id, extensions }: CustomQuery,
): Locator {
  const [known, ...more] = Object.keys(extensions).filter((key) =>
    Object.hasOwn(adapters, key),
  );
  if (known === undefined || more.length)
    throw new Error(`Unsupported: not one adapter interprets ${id}`);
  return adapters[known]!(tab, extensions[known]);
}

const find = (
  root: Finder,
  tab: Tab,
  adapters: LocatorAdapters,
  query: LocatorQuery,
): Locator =>
  query.type === "CustomLocator"
    ? findCustom(tab, adapters, query)
    : findAccessible(root, tab, adapters, query);

/** The locators of `query` and its contexts, the innermost first. */
const chainOf = (query: LocatorQuery): readonly LocatorQuery[] => [
  query,
  ...(query.type === "AccessibleLocator" ? query.within.flatMap(chainOf) : []),
];

/** Role and accessible name as Playwright computes them: a snapshot of an object starts with `- role "name"`. */
function readSnapshot(snapshot: string) {
  const [first] = (parse(snapshot) ?? []) as readonly (string | object)[];
  const line = typeof first === "string" ? first : Object.keys(first ?? {})[0];
  const [, role, name] =
    /^(\w+)(?: ("(?:[^"\\]|\\.)*"))?/.exec(line ?? "") ?? [];
  return role === undefined || role === "text"
    ? {}
    : { role, ...(name && { name: JSON.parse(name) as string }) };
}

type Element = ElementHandle<HTMLElement | SVGElement>;
/** An element, and where the locator that found it has it. */
type Found = Readonly<{ element: Element; at: Locator }>;

/** Runs in the page: `elements` in document order without repetition, each with those that contain it or equal it. */
function arrangement(elements: readonly (HTMLElement | SVGElement)[]) {
  const indexed = elements.map((element, index) => ({ element, index }));
  indexed.sort((one, other) => {
    const position = one.element.compareDocumentPosition(other.element);
    if (position & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return position & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 0;
  });
  return indexed
    .filter(({ element, index }) => elements.indexOf(element) === index)
    .map(({ element, index }) => {
      const others = indexed.filter((other) => other.index !== index);
      const [equal, different] = [true, false].map((same) =>
        others.filter((other) => (other.element === element) === same),
      ) as [typeof others, typeof others];
      return {
        index,
        inside: different
          .filter((other) => other.element.contains(element))
          .map((other) => other.index),
        equal: equal.map((other) => other.index),
      };
    });
}

/** One situation of `tab`. Its targets are forgotten when `work` is done. */
async function withView<T>(
  tab: Tab,
  adapters: LocatorAdapters,
  work: (view: View, elementOf: (target: Target) => Element) => Promise<T>,
): Promise<T> {
  const owned = new Map<Target, Found>();
  const foundAs = (target: Target): Found => {
    const found = owned.get(target);
    if (!found) throw new Error("A target was used outside its situation");
    return found;
  };
  const elementOf = (target: Target) => foundAs(target).element;

  const view: View = {
    async find(queries, scope, inside) {
      const locator = queries
        .map((query) => find(tab, tab, adapters, query))
        .reduce((found, other) => found.and(other));
      const elements = (await locator.elementHandles()) as Element[];
      const bounds = queries.flatMap((query) => boundsOf(query, scope));
      const kept = await tab.evaluate(
        ({ elements, within, equal, inside }) =>
          elements.map(
            (element) =>
              within.every((item) => item.contains(element)) &&
              equal.every((item) => item === element) &&
              (!inside || inside.some((item) => item.contains(element))),
          ),
        {
          elements,
          within: bounds
            .filter(({ self }) => !self)
            .map(({ target }) => elementOf(target)),
          equal: bounds
            .filter(({ self }) => self)
            .map(({ target }) => elementOf(target)),
          inside: inside?.map(elementOf),
        },
      );
      return elements.flatMap((element, index) => {
        if (!kept[index]) return [];
        const target = {} as Target;
        owned.set(target, { element, at: locator.nth(index) });
        return [target];
      });
    },
    async describe(target) {
      const { element, at } = foundAs(target);
      const snapshot = await at.ariaSnapshot({ timeout: 1000 });
      const same = await at.evaluate((now, then) => now === then, element, {
        timeout: 1000,
      });
      if (!same) throw new Unsettled("An object moved while it was read");
      return readSnapshot(snapshot);
    },
    async featureOf(target, feature) {
      const attribute = attributeOf(feature);
      return (await elementOf(target).getAttribute(attribute)) ?? undefined;
    },
    async arrange(targets) {
      const arranged = await tab.evaluate(arrangement, targets.map(elementOf));
      const back = (indexes: readonly number[]) =>
        indexes.map((index) => targets[index]!);
      return arranged.map(({ index, inside, equal }) => ({
        target: targets[index]!,
        inside: back(inside),
        equal: back(equal),
      }));
    },
  };

  try {
    return await work(view, elementOf);
  } catch (error) {
    if (error instanceof errors.TimeoutError || isDetached(error))
      throw new Unsettled("The page changed while it was read", {
        cause: error,
      });
    throw error;
  } finally {
    await Promise.allSettled(
      [...owned.values()].map(({ element }) => element.dispose()),
    );
  }
}

const isDetached = (error: unknown): boolean =>
  error instanceof Error &&
  /not attached|Execution context was destroyed|navigation/.test(error.message);

/** What `scope` says about the locators of `query`: which target it is, and which ones it lies within. */
const boundsOf = (query: LocatorQuery, scope: Scope) =>
  chainOf(query).flatMap(({ id }) => {
    const target = scope.get(id);
    return target ? [{ target, self: id === query.id }] : [];
  });

type Point = Readonly<{ x: number; y: number }>;

const isHit = (element: Element, point: Point): Promise<boolean> =>
  element.evaluate(
    (node, { x, y }) => node.contains(document.elementFromPoint(x, y)),
    point,
  );

/** `act`, whose failure is never taken for a page that was only read: it may have had an effect. */
const acting =
  <A extends unknown[]>(act: (...args: A) => Promise<void>) =>
  async (...args: A): Promise<void> => {
    try {
      await act(...args);
    } catch (cause) {
      throw new Error("The pointer did not finish its action", { cause });
    }
  };

/** A pointer on `tab`. */
function pointerOn(tab: Tab, pause: number) {
  let at: Point | undefined;
  return (view: View, elementOf: (target: Target) => Element): Hand => ({
    ...view,
    pointAt: acting(async (target: Target) => {
      const element = elementOf(target);
      await element.waitForElementState("stable");
      await element.scrollIntoViewIfNeeded();
      const box = await element.boundingBox();
      if (!box) throw new Error("The object to point at is not visible");
      at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await tab.mouse.move(at.x, at.y);
      if (!(await isHit(element, at)))
        throw new Error("The pointer did not reach its object");
    }),
    activate: acting(async (target?: Target) => {
      if (!at) throw new Error("The pointer is at no object");
      if (target) {
        const element = elementOf(target);
        if (!(await isHit(element, at)))
          throw new Error("The pointer is not at the object to activate");
        await element.waitForElementState("enabled");
      }
      await tab.waitForTimeout(pause);
      await tab.mouse.down();
      await tab.mouse.up();
    }),
    enter: acting((target: Target, value: string) =>
      elementOf(target).fill(value),
    ),
  });
}

/** An option that a configuration states as a boolean or, from the environment, as text. */
function flag(value: unknown, name: string): boolean {
  if (typeof value === "boolean") return value;
  if (value === "true" || value === "false") return value === "true";
  throw new Error(`${name} must be true or false`);
}

function duration(value: unknown, name: string): number {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0)
    throw new Error(`${name} must be a number of milliseconds`);
  return number;
}

/** Builds the executor, with `adapters` for the CustomLocators it can interpret, by extension key. */
export function playwrightExecutor(
  options: Readonly<Record<string, unknown>>,
  client: Client,
  adapters: LocatorAdapters = {},
): Executor {
  const {
    headless = true,
    pauseMs = 0,
    timeoutMs = 5000,
    ...unknown
  } = options;
  const [name] = Object.keys(unknown);
  if (name) throw new Error(`The playwright executor has no option ${name}`);
  const launch = { headless: flag(headless, "headless") };
  // Only interactions wait. Playwright's own slowMo would slow recognition too, which then misses short-lived states.
  const pause = duration(pauseMs, "pauseMs");
  const timeout = duration(timeoutMs, "timeoutMs");

  return {
    async withSession(entry, work) {
      const url = client.urlOf(entry);
      const browser = await chromium.launch(launch);
      try {
        const tab = await browser.newPage();
        tab.setDefaultTimeout(timeout);
        await tab.goto(url.href);
        const pointing = pointerOn(tab, pause);
        return await work({
          read: (look) => withView(tab, adapters, look),
          modalities: [pointer],
          interact(modality, act) {
            if (modality !== pointer)
              throw new Error(`Unsupported: the modality ${modality}`);
            return withView(tab, adapters, (view, elementOf) =>
              act(pointing(view, elementOf)),
            );
          },
          timeoutMs: timeout,
        });
      } finally {
        await browser.close();
      }
    },
  };
}
