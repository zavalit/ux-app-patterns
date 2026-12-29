// What a suite prepares before its journeys: an operation that provides a value to what depends on it.
import type { ArtifactDirectory } from "./executor.ts";

/** What a component is given, by the names it declares. It validates each value before using it. */
export type Inputs = Readonly<Record<string, unknown>>;

export type PreparationRequest = Readonly<{
  inputs: Inputs;
  /** Where the component may publish data products of its own. Nothing else that it handles is persisted. */
  artifacts: ArtifactDirectory;
}>;

/** How the lifetime of one preparation went. Says nothing about how its dependents fared. */
export type PreparationOutcome<R> =
  /** The preparation itself failed, so its dependents did not run. */
  | Readonly<{ kind: "not-provided"; error: Error }>
  /** The dependents ran while the value was available. Releasing it afterwards may have failed. */
  | Readonly<{
      kind: "provided";
      result: R;
      releaseErrors: readonly Error[];
    }>;

/**
 * Provides a value for the duration of `use`, the computation that depends on it. The component
 * awaits `use` within its own lifetime. `use` never rejects: a failure of the dependents is part of
 * the result, which is passed on as it is, so the errors stated here are the component's own.
 */
export type Preparation<Value = unknown> = <R>(
  request: PreparationRequest,
  use: (value: Value) => Promise<R>,
) => Promise<PreparationOutcome<R>>;

type Produced<Value> =
  | Readonly<{ kind: "produced"; value: Value }>
  | Readonly<{ kind: "failed"; error: Error }>;

async function produce<Value>(
  operation: () => Promise<Value>,
): Promise<Produced<Value>> {
  try {
    return { kind: "produced", value: await operation() };
  } catch (cause) {
    const error =
      cause instanceof Error ? cause : new Error(String(cause), { cause });
    return { kind: "failed", error };
  }
}

/** A preparation that only produces a value, and so has nothing to release. */
export const finite =
  <Value>(
    operation: (request: PreparationRequest) => Promise<Value>,
  ): Preparation<Value> =>
  async (request, use) => {
    const produced = await produce(() => operation(request));
    return produced.kind === "failed"
      ? { kind: "not-provided", error: produced.error }
      : {
          kind: "provided",
          result: await use(produced.value),
          releaseErrors: [],
        };
  };
