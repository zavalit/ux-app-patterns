// What an Effect of the model does to Artifacts, and how that is verified. Recognition says that a relationship was
// experienced. Whether its Effect took place, a verifier establishes on its own, and neither decides about the other.
import type { Id } from "./core.ts";
import type { ArtifactDirectory } from "./executor.ts";

/** Something that the model names and that Effects produce or consume, wherever that happens. */
export type Artifact = Readonly<{
  id: Id;
  /** @minLength 1 */
  name?: string;
  /** The Touchpoint where it is made available, and those where it is used. */
  source?: Id;
  targets?: readonly Id[];
}>;

/** An Effect with the Artifacts it refers to, so that nothing about it has to be looked up in the model again. */
export type Effect = Readonly<{
  id: Id;
  produced: readonly Artifact[];
  consumed: readonly Artifact[];
}>;

export type ArtifactRelation = "produced" | "consumed";

/** One Artifact of one realized Effect. */
export type ArtifactOccurrence = Readonly<{
  /** Unique within one run. Contains only letters, digits and "-", so that a file can be named after it. */
  id: string;
  /** Index of the relationship among those that the run has taken. */
  step: number;
  relationship: Id;
  effect: Id;
  relation: ArtifactRelation;
  artifact: Artifact;
}>;

/** What a verifier established. */
export type ArtifactVerdict =
  | Readonly<{ kind: "verified" }>
  | Readonly<{ kind: "failed"; message: string }>;

/** Provided for as long as journeys depend on it, and bound to nothing but the Artifact. */
export type ArtifactVerifier = Readonly<{
  /** The Artifact of the model that it verifies, whichever Effect produces or consumes it. */
  artifact: Id;
  /** Only observes. Publishes what it observed into `evidence`, in files named after the occurrence. */
  verify(
    occurrence: ArtifactOccurrence,
    evidence: ArtifactDirectory,
  ): Promise<ArtifactVerdict>;
}>;

/** What verifies the Artifacts of one run, and where it publishes. */
export type EffectVerification = Readonly<{
  verifiers: readonly ArtifactVerifier[];
  evidence: ArtifactDirectory;
}>;

export type ArtifactResult = Readonly<{
  occurrence: ArtifactOccurrence["id"];
  relation: ArtifactRelation;
  artifact: Id;
  /** `unverified`: nothing verifies this Artifact. */
  verification: ArtifactVerdict | Readonly<{ kind: "unverified" }>;
}>;

/** The results of one realized Effect, one for each Artifact. Without any, nothing about the Effect was verified. */
export type EffectResult = Readonly<{
  id: Id;
  artifacts: readonly ArtifactResult[];
}>;

type Place = Pick<ArtifactOccurrence, "step" | "relationship">;

/** One for each Artifact that `effect` produces, and one for each that it consumes. */
export const occurrencesOf = (
  effect: Effect,
  { step, relationship }: Place,
): readonly ArtifactOccurrence[] =>
  (["produced", "consumed"] as const).flatMap((relation) =>
    effect[relation].map((artifact, at) => ({
      id: `${step}-${relation}-${at + 1}`,
      step,
      relationship,
      effect: effect.id,
      relation,
      artifact,
    })),
  );

async function verifyOccurrence(
  occurrence: ArtifactOccurrence,
  verification?: EffectVerification,
): Promise<ArtifactResult["verification"]> {
  const verifier = verification?.verifiers.find(
    ({ artifact }) => artifact === occurrence.artifact.id,
  );
  if (!verification || !verifier) return { kind: "unverified" };
  try {
    return await verifier.verify(occurrence, verification.evidence);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return { kind: "failed", message };
  }
}

/** Verifies what a relationship did, once it has been recognized. Never rejects, so what was experienced stands. */
export async function verifyEffect(
  effect: Effect,
  place: Place,
  verification?: EffectVerification,
): Promise<EffectResult> {
  const artifacts: ArtifactResult[] = [];
  for (const occurrence of occurrencesOf(effect, place))
    artifacts.push({
      occurrence: occurrence.id,
      relation: occurrence.relation,
      artifact: occurrence.artifact.id,
      verification: await verifyOccurrence(occurrence, verification),
    });
  return { id: effect.id, artifacts };
}
