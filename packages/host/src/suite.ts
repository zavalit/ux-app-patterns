// Reads a suite configuration and composes the components it names purely by Contract.id.
// Zero dependency on model-ujg, executor-playwright, or any concern package.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import type {
  ArtifactDirectory,
  ArtifactVerifier,
  ArtifactVerifierComponent,
  CanonicalMaterialiser,
  CanonicalMaterialiserComponent,
  CheckProviderComponent,
  Client,
  ClientComponent,
  Contract,
  ExecutionOutcome,
  ExecutorComponent,
  FallbackMaterialiser,
  FallbackMaterialiserComponent,
  Id,
  Inputs,
  InteractionStrategy,
  JourneyRunOptions,
  Materialisation,
  MaterialisationOutcome,
  MaterialiseOutcome,
  ModelComponent,
  ObserverComponent,
  Preparation,
  PreparationComponent,
  PreparedJourney,
  ResolverComponent,
  Selection,
  SessionResult,
  Settings,
  TransitionValue,
} from "@ux-app-patterns/execution-model";
import {
  authorizeContinuation,
  executeMaterialisation,
} from "@ux-app-patterns/runner";
import { parse } from "yaml";
import { loadComponent, type ComponentRef, type Loaded } from "./load.ts";

/** What a component has to state about itself. Two that state nothing are equal, but not compatible. */
function requireStated(what: string, name: string, value: unknown): string {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`${what} states no ${name}`);
  return value;
}

/** Refuses a component written for another model or platform; `owner` names what it has to fit. */
function requireContract(
  what: string,
  actual: Contract<unknown> | undefined,
  expected: Contract<unknown>,
  owner?: string,
): void {
  const id = requireStated(what, "contract id", actual?.id);
  if (id !== expected.id)
    throw new Error(
      `${what} targets ${id}, incompatible with ${owner ? `${owner} (${expected.id})` : expected.id}`,
    );
}

function requireInputMode(
  what: string,
  required: readonly Id[] | undefined,
  inputMode: Id,
): void {
  if (required && !required.includes(inputMode))
    throw new Error(
      `${what} requires inputMode ${required.join(" or ")}, got ${inputMode}`,
    );
}

/** Which preparation provides each input of a component, by the name of the input. */
export type References = Readonly<Record<string, string>>;

/** What preparations have provided so far, by their id. */
export type Provided = ReadonlyMap<string, unknown>;

/** The inputs a component declares, and nothing else that was provided. */
export const inputsFrom = (
  references: References,
  provided: Provided,
): Inputs =>
  Object.fromEntries(
    Object.entries(references).map(([name, id]) => [name, provided.get(id)]),
  );

/** Reads one YAML mapping. Every key must be consumed so misspelled keys fail closed. */
class Section {
  private readonly rest: Map<string, unknown>;
  readonly label: string;

  constructor(value: unknown, label: string) {
    if (typeof value !== "object" || value === null || Array.isArray(value))
      throw new Error(`${label} must be a mapping`);
    this.rest = new Map(Object.entries(value));
    this.label = label;
  }

  has(key: string): boolean {
    return this.rest.has(key);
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

  sections(): [string, Section][] {
    const names = [...this.rest.keys()];
    return names.map((name) => [name, this.section(name)]);
  }

  remaining(): Settings {
    const settings = Object.fromEntries(this.rest);
    this.rest.clear();
    return settings;
  }

  component(): ComponentRef {
    return {
      use: this.text("use"),
      options: this.section("options").remaining(),
    };
  }

  /** Reads `from: id`, where `earlier` are the ids it may refer to. */
  reference(earlier: readonly string[]): string {
    const from = this.text("from");
    if (!earlier.includes(from))
      throw new Error(
        `${this.label} refers to ${from}, which no earlier preparation provides`,
      );
    return from;
  }

  /** Reads `inputs: { name: { from: id } }`. */
  references(earlier: readonly string[]): References {
    return Object.fromEntries(
      this.section("inputs")
        .sections()
        .map(([name, input]) => {
          const from = input.reference(earlier);
          input.end();
          return [name, from];
        }),
    );
  }

  end(): void {
    const [unknown] = this.rest.keys();
    if (unknown !== undefined)
      throw new Error(`Unknown setting ${this.label}.${unknown}`);
  }
}

/** Parses either a bare specifier string or `{ use, options? }`. */
function parseComponentRef(value: unknown, label: string): ComponentRef {
  if (typeof value === "string" && value.length > 0)
    return { use: value, options: {} };
  const section = new Section(value, label);
  const component = section.component();
  section.end();
  return component;
}

/** Replaces `${NAME}` and `${NAME:-default}` from the environment. */
const interpolate = (text: string) =>
  text.replace(
    /\$\{(\w+)(?::-([^}]*))?\}/g,
    (_, name: string, other?: string) => {
      const value = process.env[name] ?? other;
      if (value === undefined) throw new Error(`${name} is not set`);
      return value;
    },
  );

/** A client that needs no preparation exists once the suite is loaded, any other once they are provided. */
type ClientBinding =
  | Readonly<{ kind: "ready"; client: Client }>
  | Readonly<{ kind: "waiting"; connect(provided: Provided): Client }>;

const clientOf = (binding: ClientBinding, provided: Provided): Client =>
  binding.kind === "ready" ? binding.client : binding.connect(provided);

/** What a transition enters: as the suite states it, or a text among what a preparation provides. */
type ConfiguredValue =
  | Readonly<{ kind: "stated"; value: TransitionValue }>
  | Readonly<{ kind: "provided"; from: string; property: string }>;

type ConfiguredValues = Readonly<Record<Id, ConfiguredValue>>;

function enteredFrom(
  values: ConfiguredValues,
  provided: Provided,
): Readonly<Record<Id, TransitionValue>> {
  const textOf = (transition: Id, from: string, property: string): string => {
    const all = provided.get(from);
    const text =
      typeof all === "object" && all !== null && Object.hasOwn(all, property)
        ? (all as Readonly<Record<string, unknown>>)[property]
        : undefined;
    // What is there instead is not repeated, because it may be confidential.
    if (typeof text !== "string" || !text)
      throw new Error(
        `${from} provides no text ${property}, which ${transition} enters`,
      );
    return text;
  };
  return Object.fromEntries(
    Object.entries(values).map(([transition, value]) => [
      transition,
      value.kind === "stated"
        ? value.value
        : textOf(transition, value.from, value.property),
    ]),
  );
}

/** Where a journey is performed in one session, and what is entered there. */
type Place = Readonly<{
  touchpoint?: Id;
  client: ClientBinding;
  values: ConfiguredValues;
}>;

/** Loaded and checked. The observers are created for each journey, the executor for each run. */
type ConfiguredExecutor = Loaded<ExecutorComponent> &
  Readonly<{
    inputMode: Id;
    observers: Readonly<Record<string, Loaded<ObserverComponent>>>;
  }>;

/** @minLength 1 */
export type SuiteExecutionId = string;
/** @minLength 1 */
export type RunId = string;
export type ExecutionPhase = "execute" | "materialise" | "replay";
/** @minLength 1 */
export type ExecutionScopeId = string;

export type ExecutionScope = Readonly<{
  id: ExecutionScopeId;
  suiteExecution: SuiteExecutionId;
  runId: RunId;
  phase: ExecutionPhase;
  directory: ArtifactDirectory;
}>;

export type RunDescriptor = Readonly<{
  test: string;
  journey: string;
  /** Where it is performed, if the journey names its Touchpoints. */
  touchpoint?: Id;
  caseId?: string;
  executor: string;
  inputMode: Id;
  /** The ids of the checks this journey declares; each of them has to run. */
  checks: readonly string[];
}>;

/** What the suite and its model alone say about a run. */
export type RunIdentity = RunDescriptor &
  Readonly<{
    id: RunId;
    /** This run is only performed if that one was completed. It is listed earlier. */
    after?: RunId;
  }>;

/** A run of which everything is known, so that it can be performed. */
export type Run = RunIdentity &
  Readonly<{
    suiteExecution: SuiteExecutionId;
    allocateScope(
      phase: ExecutionPhase,
      override?: ArtifactDirectory,
    ): ExecutionScope;
    execute(
      options?: JourneyRunOptions,
    ): Promise<SessionResult<ExecutionOutcome>>;
    materialise(
      options?: JourneyRunOptions,
    ): Promise<SessionResult<MaterialiseOutcome>>;
    verify(
      materialisation: Materialisation,
      options?: JourneyRunOptions,
    ): Promise<SessionResult<MaterialisationOutcome>>;
  }>;

/** A run of the suite. What its client and its values refer to may still have to be prepared. */
export type ConfiguredRun = RunIdentity &
  Readonly<{
    /** Throws when the client or the model refuses what is provided. */
    bind(provided: Provided): Run;
  }>;

/** One entry of `prepare`, not yet performed. */
export type ConfiguredPreparation = Readonly<{
  id: string;
  use: string;
  /** What becomes of the provided value. All of them are performed alike. */
  role: (PreparationComponent | ArtifactVerifierComponent)["role"];
  inputs: References;
  prepare: Preparation;
}>;

export type LoadedSuite = Readonly<{
  executionId: SuiteExecutionId;
  rootDir: string;
  /** In the order in which they are performed. */
  preparations: readonly ConfiguredPreparation[];
  runs: readonly ConfiguredRun[];
}>;

export type LoadSuiteOptions = Readonly<{
  /** Root directory where per-invocation execution artifact folders are stored (default: .mesh/runs). */
  artifactsDir?: string;
}>;

function sanitizePathSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
}

function newInvocationId(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${stamp}-${randomUUID().slice(0, 8)}`;
}

type RunNames = Pick<
  RunDescriptor,
  "test" | "journey" | "touchpoint" | "executor" | "inputMode" | "caseId"
>;

function runSlugOf({
  test,
  journey,
  touchpoint,
  executor,
  inputMode,
  caseId,
}: RunNames): string {
  return [test, journey, touchpoint, executor, inputMode, caseId]
    .filter((part) => part !== undefined)
    .map(sanitizePathSegment)
    .join("--");
}

async function configurePreparations(
  sections: readonly Section[],
  suiteFile: string,
): Promise<readonly ConfiguredPreparation[]> {
  const preparations: ConfiguredPreparation[] = [];
  for (const section of sections) {
    const id = section.text("id");
    // It names a directory, which not every file system tells apart by case.
    if (!/^\w[\w.-]*$/.test(id))
      throw new Error(
        `Preparation id ${id} may only contain letters, digits, "_", "-" and ".", and not start with "-" or "."`,
      );
    const earlier = preparations.map((preparation) => preparation.id);
    if (earlier.some((other) => other.toLowerCase() === id.toLowerCase()))
      throw new Error(`Duplicate preparation ${id}`);
    const inputs = section.references(earlier);
    const ref = section.component();
    section.end();
    const { use, options, component } = await loadComponent<
      PreparationComponent | ArtifactVerifierComponent
    >(suiteFile, ref, "preparation", "artifact-verifier");
    const prepare = component.create({
      options,
      suiteDirectory: dirname(suiteFile),
    });
    const { role } = component;
    preparations.push({ id, use, role, inputs, prepare });
  }
  return preparations;
}

const isVerifier = ({ role }: ConfiguredPreparation): boolean =>
  role === "artifact-verifier";

/** What a component of this role has to provide. Arrives unchecked, like everything that is provided. */
function requireVerifier(id: string, value: unknown): ArtifactVerifier {
  const { artifact, verify } = Object(value) as Partial<ArtifactVerifier>;
  if (typeof artifact !== "string" || !artifact || typeof verify !== "function")
    throw new Error(`${id} provides no verifier of an Artifact`);
  return value as ArtifactVerifier;
}

/**
 * The verifiers that a suite prepares. Refuses one that would never be asked, so that no verification which the
 * suite states is missing without anybody noticing. `artifacts` are those that the suite's models refer to.
 */
function verifiersFrom(
  preparations: readonly ConfiguredPreparation[],
  provided: Provided,
  artifacts: ReadonlySet<Id>,
): readonly ArtifactVerifier[] {
  const verifiers = new Map<Id, ArtifactVerifier>();
  for (const { id } of preparations.filter(isVerifier)) {
    const verifier = requireVerifier(id, provided.get(id));
    const { artifact } = verifier;
    if (!artifacts.has(artifact))
      throw new Error(
        `${id} verifies ${artifact}, which is no Artifact that an Effect of the model produces or consumes`,
      );
    if (verifiers.has(artifact))
      throw new Error(
        `${id} verifies ${artifact}, which an earlier preparation already does`,
      );
    verifiers.set(artifact, verifier);
  }
  return [...verifiers.values()];
}

async function configureExecutor(
  name: string,
  section: Section,
  suiteFile: string,
): Promise<ConfiguredExecutor> {
  const executor = await loadComponent<ExecutorComponent>(
    suiteFile,
    section.component(),
    "executor",
  );
  const { supportedInputModes, platformContract } = executor.component;
  const stating = `Executor ${name}: ${executor.use}`;
  requireStated(stating, "contract id", platformContract?.id);
  if (!Array.isArray(supportedInputModes))
    throw new Error(`${stating} states no supportedInputModes`);
  const inputMode = section.text("inputMode");
  if (!supportedInputModes.includes(inputMode))
    throw new Error(
      `Executor ${name}: unsupported inputMode ${inputMode}; supported: ${supportedInputModes.join(", ")}`,
    );

  const observers: Record<string, Loaded<ObserverComponent>> = {};
  if (section.has("checks")) {
    for (const [checkId, checkSection] of section
      .section("checks")
      .sections()) {
      const use = checkSection.text("observer");
      const options = checkSection.section("options").remaining();
      checkSection.end();
      const observer = await loadComponent<ObserverComponent>(
        suiteFile,
        { use, options },
        "observer",
      );
      const what = `Executor ${name}.checks.${checkId}: observer ${use}`;
      requireContract(
        what,
        observer.component.platformContract,
        platformContract,
      );
      requireInputMode(what, observer.component.requiredInputModes, inputMode);
      requireStated(what, "checkKind", observer.component.checkKind);
      observers[checkId] = observer;
    }
  }
  section.end();
  return { ...executor, inputMode, observers };
}

async function configureClient(
  section: Section,
  suiteFile: string,
  preparationIds: readonly string[],
): Promise<ClientBinding> {
  const ref = section.component();
  const inputs = section.references(preparationIds);
  section.end();
  const { component, options } = await loadComponent<ClientComponent>(
    suiteFile,
    ref,
    "client",
  );
  return Object.keys(inputs).length
    ? {
        kind: "waiting",
        connect: (provided) =>
          component.create({ options, inputs: inputsFrom(inputs, provided) }),
      }
    : { kind: "ready", client: component.create({ options, inputs: {} }) };
}

/** Reads a text, `{ resource }` or `{ from, property }`. */
function configuredValueOf(
  value: unknown,
  label: string,
  preparationIds: readonly string[],
): ConfiguredValue {
  if (typeof value === "string") return { kind: "stated", value };
  const section = new Section(value, label);
  const configured: ConfiguredValue = section.has("from")
    ? {
        kind: "provided",
        from: section.reference(preparationIds),
        property: section.text("property"),
      }
    : { kind: "stated", value: { resource: section.text("resource") } };
  section.end();
  return configured;
}

/** Reads `client` and `transitionValues`. */
async function configurePlace(
  section: Section,
  suiteFile: string,
  preparationIds: readonly string[],
  touchpoint?: Id,
): Promise<Place> {
  const values = section.section("transitionValues");
  return {
    ...(touchpoint !== undefined && { touchpoint }),
    client: await configureClient(
      section.section("client"),
      suiteFile,
      preparationIds,
    ),
    values: Object.fromEntries(
      Object.entries(values.remaining()).map(([transition, value]) => [
        transition,
        configuredValueOf(
          value,
          `${values.label}.${transition}`,
          preparationIds,
        ),
      ]),
    ),
  };
}

/** Reads either `select` and one place, for one session, or `touchpoints`, for one session at each of them. */
async function configurePlaces(
  journey: string,
  section: Section,
  suiteFile: string,
  preparationIds: readonly string[],
): Promise<Readonly<{ select: Selection; places: readonly Place[] }>> {
  if (!section.has("touchpoints"))
    return {
      select: { kind: "journey", journey: section.text("select") },
      places: [await configurePlace(section, suiteFile, preparationIds)],
    };

  for (const key of [
    "select",
    "client",
    "transitionValues",
    "materialisation",
    "checks",
  ])
    if (section.has(key))
      throw new Error(
        `Unsupported: journey ${journey} has ${key} together with touchpoints`,
      );
  const places: Place[] = [];
  const touchpoints = section.section("touchpoints").sections();
  if (!touchpoints.length)
    throw new Error(`Journey ${journey} names no touchpoints`);
  for (const [touchpoint, item] of touchpoints) {
    places.push(
      await configurePlace(item, suiteFile, preparationIds, touchpoint),
    );
    item.end();
  }
  return {
    select: {
      kind: "touchpoints",
      touchpoints: touchpoints.map(([touchpoint]) => touchpoint),
    },
    places,
  };
}

/** Composes ordered canonical materialisers and an optional fallback into a stateless InteractionStrategy. */
export function composeStrategy<R, E>(
  canonical: readonly CanonicalMaterialiser<R>[],
  fallback?: FallbackMaterialiser<E>,
): InteractionStrategy<R, E> {
  if (!canonical.length)
    throw new Error(
      "A composed strategy requires at least one canonical materialiser",
    );
  const preparers = canonical.filter((item) => item.prepare);
  if (preparers.length > 1)
    throw new Error(
      "At most one canonical materialiser may prepare shared progression state",
    );
  const preparer = preparers[0];
  if (preparer && !preparer.providesContext)
    throw new Error(
      "A canonical materialiser with prepare must declare providesContext",
    );
  for (const materialiser of canonical) {
    if (!materialiser.requiresContext) continue;
    if (!preparer?.providesContext)
      throw new Error(
        `Canonical materialiser requires context ${materialiser.requiresContext.id}, but no canonical materialiser prepares it`,
      );
    if (preparer.providesContext.id !== materialiser.requiresContext.id)
      throw new Error(
        `Canonical materialiser requires context ${materialiser.requiresContext.id}, incompatible with prepared context ${preparer.providesContext.id}`,
      );
  }
  const prepare = preparer?.prepare;

  return {
    async derive(observation, target, intent, progression) {
      const prepared = prepare
        ? await prepare(observation, target, progression)
        : { context: undefined, progression };
      const reasons: string[] = [];
      for (const materialiser of canonical) {
        const result = materialiser.derive({
          target,
          intent,
          context: prepared.context,
        });
        if (result.kind === "steps") {
          return {
            steps: result.steps,
            ...(prepared.progression !== undefined && {
              progression: prepared.progression,
            }),
          };
        }
        reasons.push(result.reason);
      }
      throw new Error(
        `Canonical interaction is unknown: ${reasons.join("; ")}`,
      );
    },
    ...(fallback
      ? {
          recover: (recovery, target, intent) =>
            fallback.recover(recovery, target, intent),
        }
      : {}),
  };
}

/**
 * Everything `file` configures, composed and preflight-checked. Performs none of it: only what
 * waits for a preparation is left for `bind`.
 */
export async function loadSuite(
  file: string,
  options?: LoadSuiteOptions,
): Promise<LoadedSuite> {
  const suiteFile = resolvePath(file);
  const baseArtifactsDir = options?.artifactsDir
    ? resolvePath(options.artifactsDir)
    : resolvePath(process.cwd(), ".mesh", "runs");
  const executionId: SuiteExecutionId = newInvocationId();
  const invocationRoot = resolvePath(baseArtifactsDir, executionId);
  const allocateRunId = (run: RunNames): RunId =>
    `${runSlugOf(run)}--${randomUUID().slice(0, 8)}`;
  const suite = new Section(
    parse(interpolate(readFileSync(suiteFile, "utf8"))),
    "suite",
  );
  if (suite.text("kind") !== "suite") throw new Error(`${file} is not a suite`);

  const modelSection = suite.section("model");
  const modelRef = modelSection.component();
  modelSection.end();
  const model = await loadComponent<ModelComponent>(
    suiteFile,
    modelRef,
    "model",
  );
  const { modelContract } = model.component;
  requireStated(`Model ${model.use}`, "contract id", modelContract?.id);
  const modelBinding = model.component.create(model.options);

  const preparations = await configurePreparations(
    suite.list("prepare"),
    suiteFile,
  );
  const preparationIds = preparations.map(({ id }) => id);

  const executors: Record<string, ConfiguredExecutor> = {};
  for (const [name, item] of suite.section("executors").sections())
    executors[name] = await configureExecutor(name, item, suiteFile);

  const runs: ConfiguredRun[] = [];
  const artifacts = new Set<Id>();
  for (const [test, testSection] of suite.section("tests").sections()) {
    const journeys = testSection.list("journeys");
    if (!journeys.length)
      throw new Error(`Test ${test} needs at least one journey`);
    const seenJourneys = new Set<string>();

    for (const journeySection of journeys) {
      const journeyId = journeySection.text("id");
      if (seenJourneys.has(journeyId))
        throw new Error(`Duplicate journey ${journeyId} in test ${test}`);
      seenJourneys.add(journeyId);

      const source = resolvePath(
        dirname(suiteFile),
        journeySection.text("source"),
      );
      const executorName = journeySection.text("executor");
      const configuredExecutor = executors[executorName];
      if (!configuredExecutor)
        throw new Error(
          `Unknown executor ${executorName} for journey ${journeyId}`,
        );
      const { select, places } = await configurePlaces(
        journeyId,
        journeySection,
        suiteFile,
        preparationIds,
      );

      const resolverSection = journeySection.section("resolver");
      const resolverRef = resolverSection.component();
      resolverSection.end();
      const resolver = await loadComponent<ResolverComponent>(
        suiteFile,
        resolverRef,
        "resolver",
      );
      requireContract(
        `Journey ${journeyId}: resolver ${resolver.use}`,
        resolver.component.modelContract,
        modelContract,
      );

      const requireFit = (
        part: "canonical" | "fallback",
        {
          use,
          component,
        }: Loaded<
          CanonicalMaterialiserComponent | FallbackMaterialiserComponent
        >,
      ) => {
        const what = `Journey ${journeyId}: ${part} ${use}`;
        requireContract(
          what,
          component.platformContract,
          configuredExecutor.component.platformContract,
          `executor ${executorName}`,
        );
        requireInputMode(
          what,
          component.requiredInputModes,
          configuredExecutor.inputMode,
        );
      };
      const canonical: Loaded<CanonicalMaterialiserComponent>[] = [];
      let fallback: Loaded<FallbackMaterialiserComponent> | undefined;
      if (journeySection.has("materialisation")) {
        const label = `tests.${test}.${journeyId}.materialisation`;
        const matSection = journeySection.section("materialisation");
        const declared = matSection.take("canonical") ?? [];
        for (const item of Array.isArray(declared) ? declared : [declared]) {
          const materialiser =
            await loadComponent<CanonicalMaterialiserComponent>(
              suiteFile,
              parseComponentRef(item, `${label}.canonical`),
              "canonical-materialiser",
            );
          requireFit("canonical", materialiser);
          canonical.push(materialiser);
        }
        if (matSection.has("fallback")) {
          fallback = await loadComponent<FallbackMaterialiserComponent>(
            suiteFile,
            parseComponentRef(matSection.take("fallback"), `${label}.fallback`),
            "fallback-materialiser",
          );
          requireFit("fallback", fallback);
        }
        matSection.end();
      }

      const checks: Readonly<{
        id: string;
        provider: Loaded<CheckProviderComponent>;
        observer: Loaded<ObserverComponent>;
      }>[] = [];
      if (journeySection.has("checks")) {
        const seenCheckIds = new Set<string>();
        for (const checkSection of journeySection.list("checks")) {
          const id = checkSection.text("id");
          if (seenCheckIds.has(id))
            throw new Error(`Duplicate check ${id} on journey ${journeyId}`);
          seenCheckIds.add(id);
          const providerRef = checkSection.component();
          checkSection.end();
          const provider = await loadComponent<CheckProviderComponent>(
            suiteFile,
            providerRef,
            "check-provider",
          );
          const what = `Journey ${journeyId}.checks.${id}: provider`;
          requireContract(
            `${what} ${provider.use}`,
            provider.component.modelContract,
            modelContract,
          );
          requireStated(
            `${what} ${provider.use}`,
            "checkKind",
            provider.component.checkKind,
          );
          const observer = configuredExecutor.observers[id];
          if (!observer)
            throw new Error(
              `Journey ${journeyId} declares check ${id}, but executor ${executorName} binds no observer for it`,
            );
          if (observer.component.checkKind !== provider.component.checkKind)
            throw new Error(
              `${what} kind ${provider.component.checkKind} does not match observer kind ${observer.component.checkKind}`,
            );
          checks.push({ id, provider, observer });
        }
      }

      journeySection.end();

      const boundChecks = checks.map(
        ({ id, observer: { component, options } }) => ({
          id,
          checkKind: component.checkKind,
          observer: component.create(options),
        }),
      );

      const strategy =
        canonical.length || fallback
          ? (() => {
              if (!canonical.length)
                throw new Error(
                  `Journey ${journeyId}: fallback materialiser requires a canonical materialiser`,
                );
              return composeStrategy(
                canonical.map(({ component, options }) =>
                  component.create(options),
                ),
                fallback?.component.create(fallback.options),
              );
            })()
          : configuredExecutor.component.defaultStrategy?.(
              configuredExecutor.inputMode,
            );
      if (!strategy)
        throw new Error(
          `Journey ${journeyId}: inputMode ${configuredExecutor.inputMode} has no route of its own, so it needs a canonical materialiser`,
        );

      const prepared = modelBinding.prepare({
        source,
        select,
        createResolver: (loaded) =>
          resolver.component.create({
            model: loaded,
            options: resolver.options,
            select,
          }),
        checks: checks.map(({ id, provider: { component, options } }) => ({
          id,
          provider: component.create(options),
        })),
        strategy,
        continuation: authorizeContinuation,
      });

      for (const item of prepared.flat())
        for (const artifact of item.artifacts) artifacts.add(artifact);

      const placeOf = ({ touchpoint }: PreparedJourney): Place => {
        const place = places.find((other) => other.touchpoint === touchpoint);
        if (!place)
          throw new Error(
            `Journey ${journeyId} is also performed at ${touchpoint}, which the suite does not name`,
          );
        return place;
      };
      for (const { touchpoint } of places)
        if (
          touchpoint !== undefined &&
          !prepared.flat().some((item) => item.touchpoint === touchpoint)
        )
          throw new Error(
            `Journey ${journeyId} is not performed at ${touchpoint}, which the suite names`,
          );

      const configure = (
        item: PreparedJourney,
        after?: RunId,
      ): ConfiguredRun => {
        const { client, values } = placeOf(item);
        const meta = {
          test,
          journey: journeyId,
          ...(item.touchpoint !== undefined && { touchpoint: item.touchpoint }),
          ...(item.caseId !== undefined && { caseId: item.caseId }),
          executor: executorName,
          inputMode: configuredExecutor.inputMode,
        };
        const run: RunIdentity = {
          id: allocateRunId(meta),
          ...meta,
          checks: checks.map(({ id }) => id),
          ...(after !== undefined && { after }),
        };
        const bind = (provided: Provided): Run => {
          const executor = configuredExecutor.component.create({
            inputMode: configuredExecutor.inputMode,
            options: configuredExecutor.options,
            client: clientOf(client, provided),
            checks: boundChecks,
          });
          const bound = item.bind(enteredFrom(values, provided));
          const verifiers = verifiersFrom(preparations, provided, artifacts);
          const runId = run.id;
          const runRoot = resolvePath(invocationRoot, runId);
          const phaseCounts = new Map<ExecutionPhase, number>();
          const allocateScope = (
            phase: ExecutionPhase,
            override?: ArtifactDirectory,
          ): ExecutionScope => {
            const count = (phaseCounts.get(phase) ?? 0) + 1;
            phaseCounts.set(phase, count);
            const dirName = count === 1 ? phase : `${phase}-${count}`;
            const directory: ArtifactDirectory = override ?? {
              path: resolvePath(runRoot, dirName),
            };
            return Object.freeze({
              id: `${runId}/${dirName}`,
              suiteExecution: executionId,
              runId,
              phase,
              directory: Object.freeze({ path: directory.path }),
            });
          };
          const resolveRunOptions = (
            phase: ExecutionPhase,
            override?: JourneyRunOptions,
          ): Required<JourneyRunOptions> => ({
            artifacts: override?.artifacts ?? allocateScope(phase).directory,
          });
          return {
            ...run,
            suiteExecution: executionId,
            allocateScope,
            execute: (runOptions) => {
              const { artifacts: evidence } = resolveRunOptions(
                "execute",
                runOptions,
              );
              return executor.withSession(
                item.entry,
                (session) => bound.execute(session, { verifiers, evidence }),
                {
                  ...(item.trackTargets
                    ? { trackTargets: item.trackTargets }
                    : {}),
                  artifacts: evidence,
                },
              );
            },
            materialise: (runOptions) =>
              executor.withSession(
                item.entry,
                (session) => bound.materialise(session),
                resolveRunOptions("materialise", runOptions),
              ),
            verify: (materialisation, runOptions) => {
              if (materialisation.entry !== item.entry)
                throw new Error("Materialisation has a different entry");
              const { artifacts: evidence } = resolveRunOptions(
                "replay",
                runOptions,
              );
              return executeMaterialisation(
                executor,
                materialisation,
                { artifacts: evidence },
                { verifiers, evidence },
              );
            },
          };
        };
        if (
          client.kind === "waiting" ||
          preparations.some(isVerifier) ||
          Object.values(values).some(({ kind }) => kind === "provided")
        )
          return { ...run, bind };
        const ready = bind(new Map());
        return { ...run, bind: () => ready };
      };
      for (const sequence of prepared) {
        let after: RunId | undefined;
        for (const item of sequence) {
          const run = configure(item, after);
          runs.push(run);
          after = run.id;
        }
      }
    }
    testSection.end();
  }
  suite.end();

  return {
    executionId,
    rootDir: invocationRoot,
    preparations,
    runs,
  };
}
