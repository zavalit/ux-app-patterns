// Reads a suite configuration and composes plugins purely by Contract.id.
// Zero dependency on model-ujg, executor-playwright, or any concern package.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import type {
  ArtifactDirectory,
  BoundCheck,
  BoundExecutorCheck,
  CanonicalMaterialiser,
  CanonicalMaterialiserPlugin,
  CheckProviderPlugin,
  Client,
  ClientPlugin,
  ExecutionOutcome,
  ExecutorPlugin,
  FallbackMaterialiser,
  FallbackMaterialiserPlugin,
  Id,
  InteractionStrategy,
  JourneyRunOptions,
  Materialisation,
  MaterialisationOutcome,
  MaterialiseOutcome,
  MaterialiserRole,
  ModelPlugin,
  ObserverPlugin,
  Plugin,
  ResolverPlugin,
  SessionResult,
  Settings,
} from "@ux-app-patterns/execution-model";
import {
  authorizeContinuation,
  executeMaterialisation,
} from "@ux-app-patterns/runner";
import { parse } from "yaml";
import {
  addEvidence,
  emptyCollection,
  finalizeCollection,
  hostProducer,
  LIVE_EXECUTION_OUTCOME_CONTRACT,
  MATERIALISE_OUTCOME_CONTRACT,
  relativizeEvidencePath,
  REPLAY_OUTCOME_CONTRACT,
  serializeLiveOutcome,
  serializeMaterialiseOutcome,
  serializeNotStartedOutcome,
  serializeReplayOutcome,
  transitionScope,
  writeEvidenceJson,
  writeManifest,
  type EvidenceCollection,
  type PersistedOutcome,
} from "./evidence/index.ts";

/** Direct in-place plugin lookup table keyed by `use:` specifier. */
export type Registry = Readonly<Record<string, Plugin>>;

type PluginOf<K extends Plugin["kind"]> = Extract<Plugin, { kind: K }>;

function lookUp<K extends Plugin["kind"]>(
  registry: Registry,
  use: string,
  expectedKind: K,
): PluginOf<K> {
  if (!Object.hasOwn(registry, use))
    throw new Error(
      `There is no ${expectedKind} ${use}; available: ${Object.keys(registry).join(", ") || "none"}`,
    );
  const plugin = registry[use]!;
  if (plugin.kind !== expectedKind)
    throw new Error(`${use} is a ${plugin.kind}, expected ${expectedKind}`);
  return plugin as PluginOf<K>;
}

/** Reads one YAML mapping. Every key must be consumed so misspelled keys fail closed. */
class Section {
  private readonly rest: Map<string, unknown>;
  private readonly label: string;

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

  component(): Readonly<{ use: string; options: Settings }> {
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

/** Parses either a bare specifier string or `{ use, options? }`. */
function parseComponentRef(
  value: unknown,
  label: string,
): Readonly<{ use: string; options: Settings }> {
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

type ConfiguredExecutor = Readonly<{
  name: string;
  plugin: ExecutorPlugin;
  inputMode: Id;
  options: Settings;
  client: Client;
  checks: Readonly<Record<string, BoundExecutorCheck>>;
}>;

export type SuiteExecutionId = string;
export type RunId = string;
export type ExecutionPhase = "execute" | "materialise" | "replay";
export type ExecutionScopeId = string;

export type ExecutionScope = Readonly<{
  id: ExecutionScopeId;
  suiteExecution: SuiteExecutionId;
  runId: RunId;
  phase: ExecutionPhase;
  directory: ArtifactDirectory;
}>;

export type MaterialisationSource =
  Materialisation | Readonly<{ file: string }>;

export type Run = Readonly<{
  id: RunId;
  suiteExecution: SuiteExecutionId;
  test: string;
  journey: string;
  caseId?: string;
  executor: string;
  inputMode: Id;
  /** The ids of the checks this journey declares; each of them has to run. */
  checks: readonly string[];
  execute(
    options?: JourneyRunOptions,
  ): Promise<SessionResult<ExecutionOutcome>>;
  materialise(
    options?: JourneyRunOptions,
  ): Promise<SessionResult<MaterialiseOutcome>>;
  verify(
    materialisation: MaterialisationSource,
    options?: JourneyRunOptions,
  ): Promise<SessionResult<MaterialisationOutcome>>;
}>;

export type LoadedSuite = Readonly<{
  executionId: SuiteExecutionId;
  rootDir: string;
  manifestPath: string;
  runs: readonly Run[];
  /**
   * Executes a planned selection of runs and phases under one finalized EvidenceCollection.
   * Pre-allocates all planned scopes upfront, persists outcomes and native artifacts
   * automatically, and rejects if mandatory evidence persistence fails.
   */
  runExecution<T>(
    planned: readonly Run[],
    phases: readonly ExecutionPhase[],
    work: () => Promise<T>,
  ): Promise<T>;
}>;

const errorMessage = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

const isFileSource = (
  source: MaterialisationSource,
): source is Readonly<{ file: string }> =>
  typeof source === "object" && source !== null && "file" in source;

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

function runSlugOf(
  run: Pick<Run, "test" | "journey" | "executor" | "inputMode" | "caseId">,
): string {
  const parts = [run.test, run.journey, run.executor, run.inputMode];
  if (run.caseId !== undefined) parts.push(run.caseId);
  return parts.map(sanitizePathSegment).join("--");
}

function parseExecutor(
  name: string,
  section: Section,
  registry: Registry,
): ConfiguredExecutor {
  const { use, options } = section.component();
  const plugin: ExecutorPlugin = lookUp(registry, use, "executor");
  const inputMode = section.text("inputMode");
  if (!plugin.supportedInputModes.includes(inputMode))
    throw new Error(
      `Executor ${name}: unsupported inputMode ${inputMode}; supported: ${plugin.supportedInputModes.join(", ")}`,
    );

  const clientSection = section.section("client");
  const { use: clientUse, options: clientOptions } = clientSection.component();
  clientSection.end();
  const clientPlugin: ClientPlugin = lookUp(registry, clientUse, "client");
  const client = clientPlugin.create(clientOptions);

  const checks: Record<string, BoundExecutorCheck> = {};
  if (section.has("checks")) {
    for (const [checkId, checkSection] of section
      .section("checks")
      .sections()) {
      const observerUse = checkSection.text("observer");
      const observerOptions = checkSection.section("options").remaining();
      checkSection.end();
      const observer: ObserverPlugin = lookUp(
        registry,
        observerUse,
        "observer",
      );
      if (observer.platformContract.id !== plugin.platformContract.id)
        throw new Error(
          `Executor ${name}.checks.${checkId}: observer ${observerUse} targets ${observer.platformContract.id}, incompatible with ${plugin.platformContract.id}`,
        );
      if (
        observer.requiredInputModes &&
        !observer.requiredInputModes.includes(inputMode)
      )
        throw new Error(
          `Executor ${name}.checks.${checkId}: observer ${observerUse} requires inputMode ${observer.requiredInputModes.join(" or ")}, got ${inputMode}`,
        );
      checks[checkId] = { id: checkId, observer, options: observerOptions };
    }
  }
  section.end();
  return { name, plugin, inputMode, options, client, checks };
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

/** Everything `file` configures, composed and preflight-checked before opening any session. */
export function loadSuite(
  file: string,
  registry: Registry,
  options?: LoadSuiteOptions,
): LoadedSuite {
  const baseArtifactsDir = options?.artifactsDir
    ? resolvePath(options.artifactsDir)
    : resolvePath(process.cwd(), ".mesh", "runs");
  const executionId: SuiteExecutionId = newInvocationId();
  const invocationRoot = resolvePath(baseArtifactsDir, executionId);
  const manifestPath = resolvePath(invocationRoot, "manifest.json");
  const allocateRunId = (
    run: Pick<Run, "test" | "journey" | "executor" | "inputMode" | "caseId">,
  ): RunId => `${runSlugOf(run)}--${randomUUID().slice(0, 8)}`;
  const suite = new Section(
    parse(interpolate(readFileSync(file, "utf8"))),
    "suite",
  );
  if (suite.text("kind") !== "suite") throw new Error(`${file} is not a suite`);

  const modelSection = suite.section("model");
  const { use: modelUse, options: modelOptions } = modelSection.component();
  modelSection.end();
  const modelPlugin: ModelPlugin = lookUp(registry, modelUse, "model");
  const modelBinding = modelPlugin.create(modelOptions);

  const executors = Object.fromEntries(
    suite
      .section("executors")
      .sections()
      .map(([name, item]) => [name, parseExecutor(name, item, registry)]),
  );

  const runs: Run[] = [];
  let collection: EvidenceCollection | undefined;
  let inBatchExecution = false;
  let batchPersistenceErrors: string[] = [];
  const runAllocators = new Map<
    RunId,
    (phase: ExecutionPhase, override?: ArtifactDirectory) => ExecutionScope
  >();
  const plannedQueues = new Map<string, ExecutionScope[]>();

  const ensureCollection = (): EvidenceCollection =>
    (collection ??= emptyCollection(executionId));

  const claimScope = (
    runId: RunId,
    phase: ExecutionPhase,
    override?: ArtifactDirectory,
  ): ExecutionScope => {
    if (override === undefined) {
      const queued = plannedQueues.get(`${runId}\0${phase}`)?.shift();
      if (queued !== undefined) return queued;
    }
    return runAllocators.get(runId)!(phase, override);
  };

  const skipPlannedReplay = (runId: RunId, errors: string[]) => {
    const remaining = plannedQueues.get(`${runId}\0replay`);
    if (!remaining?.length) return;
    while (remaining.length) {
      const skipped = remaining.shift()!;
      collection = transitionScope(ensureCollection(), skipped.id, "skipped");
    }
    try {
      writeManifest(manifestPath, collection!);
    } catch (cause) {
      errors.push(`manifest update (${runId}/replay): ${errorMessage(cause)}`);
    }
  };

  async function runScopedPhase<T>(
    runMeta: Pick<
      Run,
      "id" | "test" | "journey" | "caseId" | "executor" | "inputMode" | "checks"
    >,
    phase: ExecutionPhase,
    contractId:
      | typeof LIVE_EXECUTION_OUTCOME_CONTRACT
      | typeof MATERIALISE_OUTCOME_CONTRACT
      | typeof REPLAY_OUTCOME_CONTRACT,
    override: ArtifactDirectory | undefined,
    materialisationPath: string | undefined,
    work: (scope: ExecutionScope) => Promise<SessionResult<T>>,
    serialize: (
      scope: ExecutionScope,
      session: SessionResult<T>,
    ) => PersistedOutcome,
    shouldSkipPlannedReplay?: (session: SessionResult<T>) => boolean,
  ): Promise<SessionResult<T>> {
    const scope = claimScope(runMeta.id, phase, override);
    const scopeErrors: string[] = [];
    collection = transitionScope(ensureCollection(), scope.id, "in-progress");
    try {
      writeManifest(manifestPath, collection);
    } catch (cause) {
      scopeErrors.push(`manifest write (${scope.id}): ${errorMessage(cause)}`);
    }

    let session: SessionResult<T>;
    try {
      session = await work(scope);
    } catch (operationError) {
      const notStarted = serializeNotStartedOutcome(
        contractId,
        scope,
        runMeta,
        operationError,
        materialisationPath,
      );
      try {
        const outcomePath = writeEvidenceJson(
          invocationRoot,
          scope.directory.path,
          "outcome.json",
          notStarted,
        );
        collection = addEvidence(collection, {
          scope: scope.id,
          path: outcomePath,
          contract: notStarted.contract,
          mediaType: "application/json",
          producer: hostProducer,
          availability: "complete",
        });
        collection = transitionScope(collection, scope.id, "complete");
      } catch (cause) {
        scopeErrors.push(
          `outcome persistence (${scope.id}): ${errorMessage(cause)}`,
        );
        collection = transitionScope(collection, scope.id, "interrupted");
      }
      if (phase === "materialise") skipPlannedReplay(runMeta.id, scopeErrors);
      if (!inBatchExecution) collection = finalizeCollection(collection);
      try {
        writeManifest(manifestPath, collection);
      } catch (cause) {
        scopeErrors.push(
          `manifest write (${scope.id}): ${errorMessage(cause)}`,
        );
      }
      if (scopeErrors.length && inBatchExecution)
        batchPersistenceErrors.push(...scopeErrors);
      throw operationError;
    }

    const outcome = serialize(scope, session);
    try {
      const outcomePath = writeEvidenceJson(
        invocationRoot,
        scope.directory.path,
        "outcome.json",
        outcome,
      );
      collection = addEvidence(collection, {
        scope: scope.id,
        path: outcomePath,
        contract: outcome.contract,
        mediaType: "application/json",
        producer: hostProducer,
        availability: "complete",
      });
    } catch (cause) {
      scopeErrors.push(
        `outcome persistence (${scope.id}): ${errorMessage(cause)}`,
      );
    }

    for (const artifact of session.artifacts) {
      try {
        const portablePath = relativizeEvidencePath(
          invocationRoot,
          scope.directory.path,
          artifact.path,
        );
        collection = addEvidence(collection, {
          scope: scope.id,
          path: portablePath,
          contract: artifact.contract,
          ...(artifact.mediaType !== undefined && {
            mediaType: artifact.mediaType,
          }),
          ...(artifact.producer !== undefined && {
            producer: artifact.producer,
          }),
          availability: "complete",
        });
      } catch (cause) {
        scopeErrors.push(
          `artifact registration (${scope.id}, ${artifact.path}): ${errorMessage(cause)}`,
        );
      }
    }

    collection = transitionScope(
      collection,
      scope.id,
      scopeErrors.length ? "interrupted" : "complete",
    );
    if (shouldSkipPlannedReplay?.(session))
      skipPlannedReplay(runMeta.id, scopeErrors);
    if (!inBatchExecution) collection = finalizeCollection(collection);
    try {
      writeManifest(manifestPath, collection);
    } catch (cause) {
      scopeErrors.push(`manifest write (${scope.id}): ${errorMessage(cause)}`);
    }

    if (scopeErrors.length) {
      if (inBatchExecution) {
        batchPersistenceErrors.push(...scopeErrors);
        return {
          ...session,
          lifecycleErrors: [...(session.lifecycleErrors ?? []), ...scopeErrors],
        };
      }
      throw new Error(
        `Evidence persistence failed (${scope.id}): ${scopeErrors.join("; ")}`,
      );
    }
    return session;
  }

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

      const source = resolvePath(dirname(file), journeySection.text("source"));
      const select: Id = journeySection.text("select");
      const executorName = journeySection.text("executor");
      const configuredExecutor = executors[executorName];
      if (!configuredExecutor)
        throw new Error(
          `Unknown executor ${executorName} for journey ${journeyId}`,
        );

      const resolverSection = journeySection.section("resolver");
      const { use: resolverUse, options: resolverOptions } =
        resolverSection.component();
      resolverSection.end();
      const resolverPlugin: ResolverPlugin = lookUp(
        registry,
        resolverUse,
        "resolver",
      );
      if (resolverPlugin.modelContract.id !== modelBinding.modelContract.id)
        throw new Error(
          `Journey ${journeyId}: resolver ${resolverUse} targets ${resolverPlugin.modelContract.id}, incompatible with ${modelBinding.modelContract.id}`,
        );

      const parseMaterialiser = <R extends MaterialiserRole>(
        role: R,
        declared: unknown,
      ): Readonly<{
        plugin: R extends "canonical"
          ? CanonicalMaterialiserPlugin
          : FallbackMaterialiserPlugin;
        options: Settings;
      }> => {
        const { use, options } = parseComponentRef(
          declared,
          `tests.${test}.${journeyId}.materialisation.${role}`,
        );
        const plugin = lookUp(registry, use, "materialiser");
        const { platformContract } = configuredExecutor.plugin;
        if (plugin.role !== role)
          throw new Error(`Journey ${journeyId}: ${use} is no ${role}`);
        if (plugin.platformContract.id !== platformContract.id)
          throw new Error(
            `Journey ${journeyId}: ${role} ${use} targets ${plugin.platformContract.id}, incompatible with executor ${executorName} (${platformContract.id})`,
          );
        if (
          plugin.requiredInputModes &&
          !plugin.requiredInputModes.includes(configuredExecutor.inputMode)
        )
          throw new Error(
            `Journey ${journeyId}: ${role} ${use} requires inputMode ${plugin.requiredInputModes.join(" or ")}, got ${configuredExecutor.inputMode}`,
          );
        return {
          plugin: plugin as R extends "canonical"
            ? CanonicalMaterialiserPlugin
            : FallbackMaterialiserPlugin,
          options,
        };
      };
      let canonical: readonly Readonly<{
        plugin: CanonicalMaterialiserPlugin;
        options: Settings;
      }>[] = [];
      let fallback:
        | Readonly<{
            plugin: FallbackMaterialiserPlugin;
            options: Settings;
          }>
        | undefined;
      if (journeySection.has("materialisation")) {
        const matSection = journeySection.section("materialisation");
        const declared = matSection.take("canonical") ?? [];
        canonical = (Array.isArray(declared) ? declared : [declared]).map(
          (item) => parseMaterialiser("canonical", item),
        );
        if (matSection.has("fallback"))
          fallback = parseMaterialiser("fallback", matSection.take("fallback"));
        matSection.end();
      }

      const boundChecks: BoundCheck[] = [];
      const executorChecks: BoundExecutorCheck[] = [];
      if (journeySection.has("checks")) {
        const seenCheckIds = new Set<string>();
        for (const checkSection of journeySection.list("checks")) {
          const checkId = checkSection.text("id");
          if (seenCheckIds.has(checkId))
            throw new Error(
              `Duplicate check ${checkId} on journey ${journeyId}`,
            );
          seenCheckIds.add(checkId);
          const { use: checkUse, options: checkOptions } =
            checkSection.component();
          checkSection.end();
          const checkPlugin: CheckProviderPlugin = lookUp(
            registry,
            checkUse,
            "check-provider",
          );
          if (checkPlugin.modelContract.id !== modelBinding.modelContract.id)
            throw new Error(
              `Journey ${journeyId}.checks.${checkId}: provider ${checkUse} targets ${checkPlugin.modelContract.id}, incompatible with ${modelBinding.modelContract.id}`,
            );
          const boundObserver = configuredExecutor.checks[checkId];
          if (!boundObserver)
            throw new Error(
              `Journey ${journeyId} declares check ${checkId}, but executor ${executorName} binds no observer for it`,
            );
          if (boundObserver.observer.checkKind !== checkPlugin.checkKind)
            throw new Error(
              `Journey ${journeyId}.checks.${checkId}: provider kind ${checkPlugin.checkKind} does not match observer kind ${boundObserver.observer.checkKind}`,
            );
          boundChecks.push({
            id: checkId,
            plugin: checkPlugin,
            options: checkOptions,
          });
          executorChecks.push(boundObserver);
        }
      }

      journeySection.end();

      const executor = configuredExecutor.plugin.create({
        inputMode: configuredExecutor.inputMode,
        options: configuredExecutor.options,
        client: configuredExecutor.client,
        checks: executorChecks,
      });

      const strategy =
        canonical.length || fallback
          ? (() => {
              if (!canonical.length)
                throw new Error(
                  `Journey ${journeyId}: fallback materialiser requires a canonical materialiser`,
                );
              return composeStrategy(
                canonical.map(({ plugin, options }) => plugin.create(options)),
                fallback?.plugin.create(fallback.options),
              );
            })()
          : configuredExecutor.plugin.defaultStrategy?.(
              configuredExecutor.inputMode,
            );
      if (!strategy)
        throw new Error(
          `Journey ${journeyId}: inputMode ${configuredExecutor.inputMode} has no route of its own, so it needs a canonical materialiser`,
        );

      const { transitionValues } = configuredExecutor.client;
      const prepared = modelBinding.prepare({
        source,
        select,
        resolver: { plugin: resolverPlugin, options: resolverOptions },
        checks: boundChecks,
        strategy,
        continuation: authorizeContinuation,
        ...(transitionValues && { transitionValues }),
      });

      for (const item of prepared) {
        const meta = {
          test,
          journey: journeyId,
          ...(item.caseId !== undefined && { caseId: item.caseId }),
          executor: executorName,
          inputMode: configuredExecutor.inputMode,
        };
        const runId = allocateRunId(meta);
        const runRoot = resolvePath(invocationRoot, runId);
        const checks = boundChecks.map(({ id }) => id);
        const runMeta = { id: runId, ...meta, checks };
        const phaseCounts = new Map<ExecutionPhase, number>();
        const allocateScope = (
          phase: ExecutionPhase,
          override?: ArtifactDirectory,
        ): ExecutionScope => {
          const count = (phaseCounts.get(phase) ?? 0) + 1;
          phaseCounts.set(phase, count);
          const dirName = count === 1 ? phase : `${phase}-${count}`;
          return Object.freeze({
            id: `${runId}/${dirName}`,
            suiteExecution: executionId,
            runId,
            phase,
            directory: Object.freeze({
              path: (override ?? { path: resolvePath(runRoot, dirName) }).path,
            }),
          });
        };
        runAllocators.set(runId, allocateScope);
        runs.push({
          id: runId,
          suiteExecution: executionId,
          ...meta,
          checks,
          execute: (runOptions) =>
            runScopedPhase(
              runMeta,
              "execute",
              LIVE_EXECUTION_OUTCOME_CONTRACT,
              runOptions?.artifacts,
              undefined,
              (scope) =>
                executor.withSession(
                  item.entry,
                  (session) => item.execute(session),
                  {
                    ...(item.trackTargets
                      ? { trackTargets: item.trackTargets }
                      : {}),
                    artifacts: scope.directory,
                  },
                ),
              (scope, session) => serializeLiveOutcome(scope, runMeta, session),
            ),
          materialise: (runOptions) =>
            runScopedPhase(
              runMeta,
              "materialise",
              MATERIALISE_OUTCOME_CONTRACT,
              runOptions?.artifacts,
              undefined,
              (scope) =>
                executor.withSession(
                  item.entry,
                  (session) => item.materialise(session),
                  { artifacts: scope.directory },
                ),
              (scope, session) =>
                serializeMaterialiseOutcome(scope, runMeta, session),
              (session) =>
                session.kind === "failed" || session.result.kind === "failed",
            ),
          verify: (source, runOptions) => {
            const materialisationPath = isFileSource(source)
              ? source.file
              : undefined;
            return runScopedPhase(
              runMeta,
              "replay",
              REPLAY_OUTCOME_CONTRACT,
              runOptions?.artifacts,
              materialisationPath,
              async (scope) => {
                const materialisation = isFileSource(source)
                  ? (() => {
                      if (!existsSync(source.file))
                        throw new Error(
                          `Materialisation artifact not found: ${source.file}. Run with --materialise first (or --materialise --replay).`,
                        );
                      return JSON.parse(
                        readFileSync(source.file, "utf8"),
                      ) as Materialisation;
                    })()
                  : source;
                if (materialisation.entry !== item.entry)
                  throw new Error("Materialisation has a different entry");
                return executeMaterialisation(executor, materialisation, {
                  artifacts: scope.directory,
                });
              },
              (scope, session) =>
                serializeReplayOutcome(
                  scope,
                  runMeta,
                  session,
                  materialisationPath,
                ),
            );
          },
        });
      }
    }
    testSection.end();
  }
  suite.end();
  return {
    executionId,
    rootDir: invocationRoot,
    manifestPath,
    runs,
    async runExecution<T>(
      planned: readonly Run[],
      phases: readonly ExecutionPhase[],
      work: () => Promise<T>,
    ): Promise<T> {
      if (inBatchExecution)
        throw new Error("A suite execution is already in progress");
      inBatchExecution = true;
      batchPersistenceErrors = [];
      plannedQueues.clear();
      const plannedScopeIds: ExecutionScopeId[] = [];
      for (const run of planned) {
        const allocator = runAllocators.get(run.id);
        if (!allocator)
          throw new Error(
            `Run ${run.id} does not belong to suite execution ${executionId}`,
          );
        for (const phase of phases) {
          const scope = allocator(phase);
          plannedScopeIds.push(scope.id);
          const key = `${run.id}\0${phase}`;
          const queue = plannedQueues.get(key) ?? [];
          queue.push(scope);
          plannedQueues.set(key, queue);
        }
      }
      collection = emptyCollection(executionId, plannedScopeIds);
      try {
        writeManifest(manifestPath, collection);
      } catch (cause) {
        batchPersistenceErrors.push(`manifest write: ${errorMessage(cause)}`);
      }

      let workError: unknown;
      let hasWorkError = false;
      let result!: T;
      try {
        result = await work();
      } catch (cause) {
        workError = cause;
        hasWorkError = true;
      } finally {
        inBatchExecution = false;
        plannedQueues.clear();
        if (collection) {
          collection = finalizeCollection(collection);
          try {
            writeManifest(manifestPath, collection);
          } catch (cause) {
            batchPersistenceErrors.push(
              `manifest finalize: ${errorMessage(cause)}`,
            );
          }
        }
      }

      if (hasWorkError) {
        if (batchPersistenceErrors.length)
          throw new Error(
            `${errorMessage(workError)}\nEvidence persistence failed:\n${batchPersistenceErrors.map((e) => `  ${e}`).join("\n")}`,
            { cause: workError },
          );
        throw workError;
      }
      if (batchPersistenceErrors.length)
        throw new Error(
          `Evidence persistence failed:\n${batchPersistenceErrors.map((e) => `  ${e}`).join("\n")}`,
        );
      return result;
    },
  };
}
