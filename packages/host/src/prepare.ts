// Performs what a suite prepares. Every component owns its lifetime; this nests one in the other,
// in the declared order, and publishes how each of them went.
import { resolve as resolvePath } from "node:path";
import {
  assertNever,
  type PreparationOutcome,
} from "@ux-app-patterns/execution-model";
import { asError, errorMessage } from "./errors.ts";
import {
  planScope,
  preparationContract,
  preparationOutcomeContract,
  publishJson,
  toPreparationIdentity,
  toPreparationOutcome,
  withEvidence,
  type EvidenceScope,
  type EvidenceSuiteTarget,
} from "./evidence/index.ts";
import {
  inputsFrom,
  type ConfiguredPreparation,
  type LoadedSuite,
  type Provided,
} from "./suite.ts";

/** What became of the computation that depends on the preparations. */
export type Dependents<R> =
  | Readonly<{ kind: "returned"; result: R }>
  | Readonly<{ kind: "failed"; error: Error }>
  /** A preparation returned no result of theirs. Its own error says why. */
  | Readonly<{ kind: "no-result" }>;

/** An error of one preparation itself, never of what depends on it. */
export type PreparationError = Readonly<{
  id: string;
  /** `unexpected`: it threw instead of returning an outcome, so it is not known in which part it failed. */
  kind: "not-provided" | "release" | "unexpected";
  error: Error;
}>;

export type Composition<R> = Readonly<{
  dependents: Dependents<R>;
  preparationErrors: readonly PreparationError[];
  evidenceErrors: readonly string[];
}>;

/** How a preparation ended, including by a rejection, which its contract does not allow. */
export type PreparationEnd<R> =
  PreparationOutcome<R> | Readonly<{ kind: "unexpected"; error: Error }>;

async function endOf<R>(
  outcome: () => Promise<PreparationOutcome<R>>,
): Promise<PreparationEnd<R>> {
  try {
    return await outcome();
  } catch (cause) {
    return { kind: "unexpected", error: asError(cause) };
  }
}

/** Each preparation has one scope, which its id alone determines. */
const scopeOf = (
  { executionId, rootDir }: EvidenceSuiteTarget,
  { id }: ConfiguredPreparation,
): EvidenceScope => ({
  id: `prepare/${id}`,
  suiteExecution: executionId,
  directory: { path: resolvePath(rootDir, "prepare", id) },
});

function planPreparation(
  suite: EvidenceSuiteTarget,
  preparation: ConfiguredPreparation,
): void {
  const scope = planScope(scopeOf(suite, preparation));
  publishJson(scope, {
    fileName: "preparation.json",
    data: toPreparationIdentity(scope, preparation),
    contract: preparationContract,
  });
}

/** A composition in which nothing else went wrong so far. */
const endedWith = <R>(dependents: Dependents<R>): Composition<R> => ({
  dependents,
  preparationErrors: [],
  evidenceErrors: [],
});

async function performDependents<R>(
  work: () => Promise<R>,
): Promise<Composition<R>> {
  try {
    return endedWith({ kind: "returned", result: await work() });
  } catch (cause) {
    return endedWith({ kind: "failed", error: asError(cause) });
  }
}

/** Never rejects, so what a preparation awaits cannot be mistaken for an error of its own. */
async function compose<R>(
  suite: EvidenceSuiteTarget,
  [next, ...later]: readonly ConfiguredPreparation[],
  provided: Provided,
  dependents: (provided: Provided) => Promise<R>,
): Promise<Composition<R>> {
  if (!next) return performDependents(() => dependents(provided));
  const { id, inputs, prepare } = next;
  const scope = scopeOf(suite, next);
  try {
    const { output, errors } = await withEvidence(
      scope,
      () =>
        endOf(() =>
          prepare(
            {
              inputs: inputsFrom(inputs, provided),
              artifacts: scope.directory,
            },
            (value) =>
              compose(
                suite,
                later,
                new Map([...provided, [id, value]]),
                dependents,
              ),
          ),
        ),
      (outcome) => ({
        fileName: "outcome.json",
        data: toPreparationOutcome(scope, next, outcome),
        contract: preparationOutcomeContract,
      }),
    );
    switch (output.kind) {
      case "not-provided":
      case "unexpected":
        return {
          ...endedWith({ kind: "no-result" }),
          preparationErrors: [{ id, kind: output.kind, error: output.error }],
          evidenceErrors: errors,
        };
      case "provided":
        return {
          dependents: output.result.dependents,
          preparationErrors: [
            ...output.result.preparationErrors,
            ...output.releaseErrors.map(
              (error) => ({ id, kind: "release", error }) as const,
            ),
          ],
          evidenceErrors: [...output.result.evidenceErrors, ...errors],
        };
      default:
        return assertNever(output, "Unexpected preparation outcome");
    }
  } catch (cause) {
    // `endOf` never rejects, so the scope was refused and the preparation never started.
    return {
      ...endedWith({ kind: "no-result" }),
      evidenceErrors: [
        `preparation scope (${scope.id}): ${errorMessage(cause)}`,
      ],
    };
  }
}

/** Performs `dependents` while everything that `suite` prepares is available. Never rejects. */
export async function withPreparations<R>(
  suite: EvidenceSuiteTarget & Pick<LoadedSuite, "preparations">,
  dependents: (provided: Provided) => Promise<R>,
): Promise<Composition<R>> {
  try {
    for (const item of suite.preparations) planPreparation(suite, item);
  } catch (cause) {
    return {
      ...endedWith({ kind: "no-result" }),
      evidenceErrors: [`preparation scopes: ${errorMessage(cause)}`],
    };
  }
  return compose(suite, suite.preparations, new Map(), dependents);
}
