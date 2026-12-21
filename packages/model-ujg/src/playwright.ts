// A Playwright executor: it finds what a query describes, acts on it with the pointer, and reads role and accessible
// name. It knows no model and no application.
import {
  chromium,
  errors,
  type Locator,
  type Page as Tab,
} from "@playwright/test";
import { parse } from "yaml";
import type { Client, Executor } from "./components.ts";
import { Unsettled, type AccessibleQuery } from "./observation.ts";

export const pointer =
  "https://ujg.specs.openuji.org/ed/ns/observability#pointer";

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
};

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

function find(root: Finder, tab: Tab, query: AccessibleQuery): Locator {
  const [context, ...more] = query.within;
  if (more.length)
    throw new Error("Unsupported: a locator has several context locators");
  const scope = context ? find(root, tab, context) : root;
  let found = scope.getByRole(query.role as Parameters<Tab["getByRole"]>[0], {
    ...(query.name === undefined ? {} : { name: query.name, exact: true }),
    ...roleOptions(query.features),
  });
  for (const [feature, value] of Object.entries(query.features)) {
    if ((computed as readonly string[]).includes(feature)) continue;
    const attribute = stated[feature];
    if (!attribute) throw new Error(`Unsupported: the feature ${feature}`);
    found = found.and(tab.locator(`[${attribute}=${JSON.stringify(value)}]`));
  }
  for (const owned of query.owns)
    found = found.filter({ has: find(tab, tab, owned) });
  return found;
}

const findAll = (tab: Tab, queries: readonly AccessibleQuery[]): Locator =>
  queries
    .map((query) => find(tab, tab, query))
    .reduce((found, other) => found.and(other));

/**
 * Role and accessible name as Playwright computes them: its snapshot starts with `- role "name"`, and is empty for an
 * object that is no longer there.
 */
async function describe(object: Locator) {
  const snapshot = await object.ariaSnapshot({ timeout: 1000 });
  const [first] = (parse(snapshot) ?? []) as readonly (string | object)[];
  const line = typeof first === "string" ? first : Object.keys(first ?? {})[0];
  const [, role, name] =
    /^(\w+)(?: ("(?:[^"\\]|\\.)*"))?/.exec(line ?? "") ?? [];
  if (!role) throw new Unsettled("An object left the page while it was read");
  return { role, name: name ? (JSON.parse(name) as string) : "" };
}

async function objectsOn(tab: Tab, queries: readonly AccessibleQuery[]) {
  try {
    return await Promise.all((await findAll(tab, queries).all()).map(describe));
  } catch (error) {
    if (error instanceof errors.TimeoutError)
      throw new Unsettled("The page changed while it was read", {
        cause: error,
      });
    throw error;
  }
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

export function playwrightExecutor(
  options: Readonly<Record<string, unknown>>,
  client: Client,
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
        return await work({
          page: {
            count: (queries) => findAll(tab, queries).count(),
            objects: (queries) => objectsOn(tab, queries),
          },
          modalities: [pointer],
          async perform(modality, target, value) {
            if (modality !== pointer)
              throw new Error(`Unsupported: the modality ${modality}`);
            const object = findAll(tab, target);
            await tab.waitForTimeout(pause);
            await object.click();
            if (value !== undefined) await object.fill(value);
          },
          timeoutMs: timeout,
        });
      } finally {
        await browser.close();
      }
    },
  };
}
