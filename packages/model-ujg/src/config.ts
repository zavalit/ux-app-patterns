// The subset of the Journey Mesh suite configuration that this package runs. What it does not know, it refuses.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parse } from "yaml";

export type ComponentConfig = Readonly<{
  use: string;
  options: Readonly<Record<string, unknown>>;
}>;

export type JourneyConfig = Readonly<{
  id: string;
  /** Absolute path of the model document. */
  source: string;
  select: string;
  executor: string;
  /** One of a model extension, or one that resolves the Scenario it names. */
  resolver: Readonly<{ use: string; scenario?: string }>;
}>;

export type SuiteConfig = Readonly<{
  model: ComponentConfig;
  /** By the id that resolver names start with. */
  extensions: ReadonlyMap<string, ComponentConfig>;
  executors: ReadonlyMap<string, ComponentConfig & { client: ComponentConfig }>;
  modalitySelectors: ReadonlyMap<string, ComponentConfig>;
  tests: ReadonlyMap<
    string,
    Readonly<{
      journeys: readonly JourneyConfig[];
      /** Modality selector names by journey id. */
      inputModes: ReadonlyMap<string, ReadonlyMap<string, string>>;
    }>
  >;
}>;

/** The mapping at `path`, with exactly the settings in `known`. */
function mapping(
  value: unknown,
  path: string,
  known?: readonly string[],
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error(`${path} must be a mapping`);
  const unknown =
    known && Object.keys(value).find((key) => !known.includes(key));
  if (unknown) throw new Error(`${path}.${unknown} is not supported`);
  return value as Record<string, unknown>;
}

function text(value: unknown, path: string): string {
  if (typeof value !== "string" || !value)
    throw new Error(`${path} must be a nonempty string`);
  return value;
}

function items(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value) || !value.length)
    throw new Error(`${path} must be a nonempty list`);
  return value;
}

/** The named entries of the mapping at `path`. */
const named = <T>(
  value: unknown,
  path: string,
  read: (item: unknown, path: string) => T,
): ReadonlyMap<string, T> =>
  new Map(
    Object.entries(mapping(value, path)).map(([name, item]) => [
      name,
      read(item, `${path}.${name}`),
    ]),
  );

/** The entries of the list at `path` by their `id`. */
function identified<T>(
  value: unknown,
  path: string,
  read: (item: unknown, path: string) => T & { id: string },
): ReadonlyMap<string, T & { id: string }> {
  const found = new Map<string, T & { id: string }>();
  for (const [index, item] of items(value, path).entries()) {
    const entry = read(item, `${path}[${index}]`);
    if (found.has(entry.id)) throw new Error(`${path} repeats ${entry.id}`);
    found.set(entry.id, entry);
  }
  return found;
}

/** The component at `path`, whose mapping may also hold `extra`. */
function component(
  value: unknown,
  path: string,
  extra: readonly string[] = [],
): ComponentConfig {
  const { use, options = {} } = mapping(value, path, [
    "use",
    "options",
    ...extra,
  ]);
  return {
    use: text(use, `${path}.use`),
    options: mapping(options, `${path}.options`),
  };
}

function extension(value: unknown, path: string) {
  const { id } = mapping(value, path);
  return { id: text(id, `${path}.id`), ...component(value, path, ["id"]) };
}

function executor(value: unknown, path: string) {
  const { client } = mapping(value, path);
  return {
    ...component(value, path, ["client"]),
    client: component(client, `${path}.client`),
  };
}

const journeyIn =
  (directory: string) =>
  (value: unknown, path: string): JourneyConfig => {
    const { id, source, select, executor, resolver } = mapping(value, path, [
      "id",
      "source",
      "select",
      "executor",
      "resolver",
    ]);
    const { use, scenario } = mapping(resolver, `${path}.resolver`, [
      "use",
      "scenario",
    ]);
    return {
      id: text(id, `${path}.id`),
      source: resolve(directory, text(source, `${path}.source`)),
      select: text(select, `${path}.select`),
      executor: text(executor, `${path}.executor`),
      resolver: {
        use: text(use, `${path}.resolver.use`),
        ...(scenario !== undefined && {
          scenario: text(scenario, `${path}.resolver.scenario`),
        }),
      },
    };
  };

function inputMode(value: unknown, path: string) {
  const { id, journeys } = mapping(value, path, ["id", "journeys"]);
  return {
    id: text(id, `${path}.id`),
    selectors: named(journeys, `${path}.journeys`, text),
  };
}

const testIn = (directory: string) => (value: unknown, path: string) => {
  const raw = mapping(value, path, ["journeys", "inputModes"]);
  const journeys = identified(
    raw.journeys,
    `${path}.journeys`,
    journeyIn(directory),
  );
  const inputModes = identified(
    raw.inputModes,
    `${path}.inputModes`,
    inputMode,
  );
  return {
    journeys: [...journeys.values()],
    inputModes: new Map(
      [...inputModes.values()].map(({ id, selectors }) => [id, selectors]),
    ),
  };
};

/** Replaces `${NAME}` and `${NAME:-default}` in every string. */
function interpolate(value: unknown, env: NodeJS.ProcessEnv): unknown {
  if (typeof value === "string")
    return value.replace(
      /\$\{(\w+)(?::-([^}]*))?\}/g,
      (_match, name: string, fallback?: string) => {
        const found = env[name] || fallback;
        if (found === undefined) throw new Error(`${name} is not set`);
        return found;
      },
    );
  if (Array.isArray(value)) return value.map((item) => interpolate(item, env));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, interpolate(item, env)]),
  );
}

export function loadConfig(
  file: string,
  env: NodeJS.ProcessEnv = process.env,
): SuiteConfig {
  const root = "configuration";
  const suite = mapping(
    interpolate(parse(readFileSync(file, "utf8")), env),
    root,
    ["kind", "model", "tests", "executors", "modalitySelectors"],
  );
  if (suite.kind !== "suite") throw new Error(`${root}.kind must be suite`);
  const { extensions } = mapping(suite.model, "model");
  return {
    model: component(suite.model, "model", ["extensions"]),
    extensions: identified(extensions, "model.extensions", extension),
    executors: named(suite.executors, "executors", executor),
    modalitySelectors: named(
      suite.modalitySelectors,
      "modalitySelectors",
      (value, path) => component(value, path),
    ),
    tests: named(suite.tests, "tests", testIn(dirname(resolve(file)))),
  };
}
