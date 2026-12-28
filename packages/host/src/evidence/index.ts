import type { EvidenceReference } from "./collection.ts";
import { decodePersistedOutcome, type PersistedOutcome } from "./outcomes.ts";
import { readEvidenceJson } from "./persistence.ts";

export {
  addEvidence,
  decodeManifest,
  emptyCollection,
  EVIDENCE_MANIFEST_CONTRACT,
  evidenceManifestSchema,
  finalizeCollection,
  transitionScope,
  type EvidenceAvailability,
  type EvidenceCollection,
  type EvidenceReference,
  type EvidenceScope,
  type ScopeAvailability,
} from "./collection.ts";
export {
  decodePersistedOutcome,
  LIVE_EXECUTION_OUTCOME_CONTRACT,
  liveExecutionOutcomeSchema,
  MATERIALISE_OUTCOME_CONTRACT,
  materialiseOutcomeSchema,
  REPLAY_OUTCOME_CONTRACT,
  replayOutcomeSchema,
  serializeLiveOutcome,
  serializeMaterialiseOutcome,
  serializeNotStartedOutcome,
  serializeReplayOutcome,
  type OutcomeRun,
  type PersistedLiveExecutionOutcome,
  type PersistedMaterialiseOutcome,
  type PersistedOutcome,
  type PersistedReplayOutcome,
  type PersistedSession,
} from "./outcomes.ts";
export {
  hostProducer,
  readEvidenceCollection,
  readEvidenceJson,
  relativizeEvidencePath,
  resolveEvidencePath,
  writeEvidenceJson,
  writeManifest,
  type LoadedEvidenceCollection,
} from "./persistence.ts";

export function readPersistedOutcome(
  rootDir: string,
  entry: EvidenceReference,
): PersistedOutcome {
  const outcome = decodePersistedOutcome(readEvidenceJson(rootDir, entry));
  if (outcome.contract !== entry.contract)
    throw new Error(
      `Outcome contract mismatch for ${entry.path}: manifest declares ${entry.contract}, file contains ${outcome.contract}`,
    );
  if (outcome.scope !== entry.scope)
    throw new Error(
      `Outcome scope mismatch for ${entry.path}: manifest declares ${entry.scope}, file contains ${outcome.scope}`,
    );
  return outcome;
}
