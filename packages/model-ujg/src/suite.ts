// Reads a suite configuration and composes the components it names. Configuration selects; it says nothing about
// transitions, members or Conditions.
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { parse } from "yaml";
import type { Client, Executor, ModalitySelector } from "./executor.ts";
import { loadModel, defaultEntryOf, type Id, type Model } from "./model.ts";
import {
  executeMaterialisation,
  type Materialisation,
  type RelationshipMaterialisation,
} from "./materialisation.ts";
import type { Check } from "./observation.ts";
import type { EffectVerifier, Step } from "./realize.ts";
import { open, resolve, type Resolver } from "./resolve.ts";
import { scenarioResolver } from "./scenario.ts";

type Settings = Readonly<Record<string, unknown>>;
type Component = Readonly<{ use: string; options: Settings }>;
type Factory<T, D extends unknown[] = []> = (
  options: Settings,
  ...given: D
) => T;

/** Creates a resolver for one run from the settings beside its name. */
export type ResolverFactory = (model: Model, settings: Settings) => Resolver;
/** What an extension adds to the model binding. */
export type ModelExtension = Readonly<{
  resolvers: Readonly<Record<string, ResolverFactory>>;
  effects?: Readonly<Record<Id, EffectVerifier>>;
}>;

/** The components that `use` can name. */
export type Registry = Readonly<{
  extensions: Readonly<Record<string, Factory<ModelExtension>>>;
  executors: Readonly<Record<string, Factory<Executor, [Client]>>>;
  clients: Readonly<Record<string, Factory<Client>>>;
  modalitySelectors: Readonly<Record<string, Factory<ModalitySelector>>>;
}>;

function lookUp<T>(
  known: Readonly<Record<string, T>>,
  name: string,
  kind: string,
) {
  if (!Object.hasOwn(known, name))
    throw new Error(
      `There is no ${kind} ${name}; there is ${Object.keys(known).join(", ") || "none"}`,
    );
  return known[name]!;
}

/** Reads one mapping. Every key has to be asked for, so that a misspelled one is an error. */
class Section {
  private readonly rest: Map<string, unknown>;
  private readonly label: string;

  constructor(value: unknown, label: string) {
    if (typeof value !== "object" || value === null || Array.isArray(value))
      throw new Error(`${label} must be a mapping`);
    this.rest = new Map(Object.entries(value));
    this.label = label;
  }
  take(key: string): unknown {
    const value = this.rest.get(key);
    this.rest.delete(key);
    return value;
  }
  text(key: string): string {
    const value = this.take(key);
    if (typeof value !== "string" || !value)
      throw new Error(`${this.label}.${key} must be a text`);
    return value;
  }
  section(key: string): Section {
    return new Section(this.take(key) ?? {}, `${this.label}.${key}`);
  }
  list(key: string): Section[] {
    const value = this.take(key) ?? [];
    if (!Array.isArray(value))
      throw new Error(`${this.label}.${key} must be a list`);
    return value.map(
      (item, at) => new Section(item, `${this.label}.${key}[${at}]`),
    );
  }
  /** Every remaining key, each a mapping. */
  sections(): [string, Section][] {
    const names = [...this.rest.keys()];
    return names.map((name) => [name, this.section(name)]);
  }
  remaining(): Settings {
    const settings = Object.fromEntries(this.rest);
    this.rest.clear();
    return settings;
  }
  component(): Component {
    return {
      use: this.text("use"),
      options: this.section("options").remaining(),
    };
  }
  end(): void {
    const [unknown] = this.rest.keys();
    if (unknown !== undefined)
      throw new Error(`Unknown setting ${this.label}.${unknown}`);
  }
}

/** Replaces `${NAME}` and `${NAME:-default}` by the environment. */
const interpolate = (text: string) =>
  text.replace(
    /\$\{(\w+)(?::-([^}]*))?\}/g,
    (_, name: string, other?: string) => {
      const value = process.env[name] ?? other;
      if (value === undefined) throw new Error(`${name} is not set`);
      return value;
    },
  );

export type Run = Readonly<{
  test: string;
  journey: string;
  inputMode: string;
  /** Leads the experience in a session of its own, and gives the reason why it is complete. */
  execute(record: (step: Step) => void | Promise<void>): Promise<string>;
  materialise(
    record?: (step: Step) => void | Promise<void>,
  ): Promise<Materialisation>;
  verify(
    materialisation: Materialisation,
  ): ReturnType<typeof executeMaterialisation>;
}>;

/** Everything `file` configures, composed from `registry`. A wrong configuration fails before anything is opened. */
export function loadSuite(file: string, registry: Registry): readonly Run[] {
  const suite = new Section(
    parse(interpolate(readFileSync(file, "utf8"))),
    "suite",
  );
  if (suite.text("kind") !== "suite") throw new Error(`${file} is not a suite`);

  const binding = suite.section("model");
  if (binding.text("use") !== "model-ujg")
    throw new Error("The model has to use model-ujg");
  const extensions = Object.fromEntries(
    binding.list("extensions").map((item) => {
      const id = item.text("id");
      const { use, options } = item.component();
      item.end();
      return [id, lookUp(registry.extensions, use, "model extension")(options)];
    }),
  );
  binding.end();
  const effects: Record<Id, EffectVerifier> = {};
  for (const extension of Object.values(extensions))
    for (const [id, verifier] of Object.entries(extension.effects ?? {})) {
      if (Object.hasOwn(effects, id))
        throw new Error(`Two verifiers for ${id}`);
      effects[id] = verifier;
    }

  const executors = Object.fromEntries(
    suite
      .section("executors")
      .sections()
      .map(([name, item]) => {
        const { use, options } = item.component();
        const of = item.section("client");
        const { use: client, options: given } = of.component();
        of.end();
        item.end();
        return [
          name,
          lookUp(
            registry.executors,
            use,
            "executor",
          )(options, lookUp(registry.clients, client, "client")(given)),
        ];
      }),
  );
  const selectors = Object.fromEntries(
    suite
      .section("modalitySelectors")
      .sections()
      .map(([name, item]) => {
        const { use, options } = item.component();
        item.end();
        return [
          name,
          lookUp(registry.modalitySelectors, use, "modality selector")(options),
        ];
      }),
  );

  const resolverFrom = (item: Section, model: Model) => {
    const [name = "", ...rest] = item.text("use").split("/");
    if (!rest.length && name === "scenario") {
      const scenario = item.text("scenario");
      item.end();
      return () => scenarioResolver(model, scenario);
    }
    const { resolvers } = lookUp(extensions, name, "model extension");
    const create = lookUp(resolvers, rest.join("/"), "resolver");
    const settings = item.remaining();
    return () => create(model, settings);
  };

  const runs = suite
    .section("tests")
    .sections()
    .flatMap(([test, item]) => {
      const modes = item.list("inputModes").map((mode) => ({
        id: mode.text("id"),
        assigned: mode.section("journeys").remaining(),
      }));
      const journeys = item.list("journeys").map((journey) => {
        const model = loadModel(
          resolvePath(dirname(file), journey.text("source")),
        );
        const select: Id = journey.text("select");
        const composed = {
          id: journey.text("id"),
          model,
          select,
          entry: defaultEntryOf(model, select),
          executor: lookUp(executors, journey.text("executor"), "executor"),
          createResolver: resolverFrom(journey.section("resolver"), model),
        };
        composed.createResolver();
        journey.end();
        return composed;
      });
      item.end();
      return modes.flatMap(({ id: inputMode, assigned }) =>
        journeys.map((journey): Run => {
          const modality = lookUp(
            selectors,
            String(lookUp(assigned, journey.id, "input mode for the journey")),
            "modality selector",
          );
          const { model, select, entry, executor, createResolver } = journey;
          return {
            test,
            journey: journey.id,
            inputMode,
            execute: (record) =>
              executor.withSession(entry, async (session) => {
                const experience = { model, session, modality, effects };
                const frame = await open(experience, select);
                return resolve(experience, createResolver(), frame, record);
              }),
            materialise: (record) =>
              executor.withSession(entry, async (session) => {
                const experience = {
                  model,
                  session,
                  modality,
                  effects,
                  materialising: true as const,
                };
                let opening: readonly Check[] = [];
                const frame = await open(experience, select, (checks) => {
                  opening = checks;
                });
                const relationships: RelationshipMaterialisation[] = [];
                await resolve(
                  experience,
                  createResolver(),
                  frame,
                  async (step) => {
                    relationships.push(step.materialisation!);
                    await record?.(step);
                  },
                );
                return { version: 2, entry, opening, relationships };
              }),
            verify: (materialisation) => {
              if (materialisation.entry !== entry)
                throw new Error("Materialisation has a different entry");
              return executeMaterialisation(executor, materialisation);
            },
          };
        }),
      );
    });
  suite.end();
  return runs;
}
