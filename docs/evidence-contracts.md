# Mesh Evidence Data Contracts

Every execution publishes its evidence as files that describe themselves. There is no manifest: the directory is the record. All JSON is UTF-8 encoded.

## Layout

```
<execution directory>/
  execution.json
  prepare/<preparation>/
    scope.json
    preparation.json
    preparation.json.schema.json
    outcome.json
    outcome.json.schema.json
  <run>/<phase>/
    scope.json
    run.json
    run.json.schema.json
    outcome.json
    outcome.json.schema.json
    playwright-trace.zip
    playwright-trace.zip.format.json
    federated-share.3-consumed-1.json
    federated-share.3-consumed-1.json.schema.json
```

Directory names carry no meaning. To discover evidence:

1. Read `execution.json` in the execution directory.
2. Every directory below it that contains `scope.json` is a scope.
3. In a scope, a data product is a file with exactly one metadata file. The metadata file has the **full name of the data file** plus a suffix, so it always names one file:

| Suffix         | Describes       | Content                                                                                        |
| :------------- | :-------------- | :--------------------------------------------------------------------------------------------- |
| `.schema.json` | Structured data | A valid JSON Schema (Draft-07) of the data. Its `$id` is the contract.                         |
| `.format.json` | Native artifact | `mesh/data-format/v1`: the `format`, and where known its `mediaType` and `producer` (version). |

Nothing but this file is needed to consume Mesh evidence. `readEvidenceCollection` ([collection.ts](../packages/host/src/evidence/collection.ts)) implements the same steps.

## Publication

- Data is validated, then written, then its metadata is written. **A file without usable metadata is unpublished** and must not be taken for evidence. `readEvidenceCollection` lists such files with the reason.
- A producer publishes its own data and metadata, and returns a reference to an artifact only after both were written.
- What components are given and what they provide to each other is not persisted. A preparation publishes the data it selects, such as the source revision it built, into its own scope and under its own contract. Its error messages are persisted, so they must not contain secrets.
- Published data and metadata are never replaced: each file is written under a temporary name and appears complete under its final one. Only the two records, `execution.json` and `scope.json`, change.
- Execution and scope directories are created exclusively; existing ones are refused. A scope is used once: its work is refused before it starts unless the scope is still `planned`. This guards against reuse, not against concurrent processes.
- Discovery checks that a schema is valid, not that the data matches it. Decoding a product against its schema is up to the consumer; `readPersistedOutcome` does it for Mesh outcomes and checks that they belong to their scope and execution.

## Execution lifecycle

`execution.json` (`mesh/execution/v1`) holds the execution identity and its `lifecycle`. It lists neither scopes nor data.

| `lifecycle`   | Meaning                                                                                                    |
| :------------ | :--------------------------------------------------------------------------------------------------------- |
| `running`     | Requested operations are still being performed, or the process died.                                       |
| `finished`    | Every requested operation was performed, whether or not the journey succeeded.                             |
| `interrupted` | A preparation provided nothing, or an unexpected error stopped the execution. Later scopes stay `planned`. |

## Scope availability

`scope.json` (`mesh/evidence-scope/v1`) holds the scope identity, its execution and its `availability`. It contains no journey-specific information. That is in `run.json` (`mesh/run/v2`: phase, test, journey, Touchpoint, case, executor, input mode and declared checks), published when the scope is planned, so it is also there for scopes that were skipped or never reached.

The scope of a preparation has `preparation.json` (`mesh/preparation/v1`: its id and the component it uses) instead. It has neither a run nor a phase. Its work lasts until the preparation has released what it provided, so it encloses the scopes of everything that depends on it.

| `availability` | Meaning                                                                                                                                        |
| :------------- | :--------------------------------------------------------------------------------------------------------------------------------------------- |
| `planned`      | Allocated, not started. The scopes of all preparations are planned before the first one starts, those of all runs once everything is prepared. |
| `in-progress`  | Its work started and has not ended, or the process died.                                                                                       |
| `complete`     | Its work returned, its producers have stopped, and its outcome and every scope record change were written.                                     |
| `interrupted`  | The work of a run ended unexpectedly, or the outcome or a scope record change could not be written.                                            |
| `skipped`      | Its work was not going to run: a replay without a written document, or a run whose predecessor failed.                                         |

`complete` is about evidence, not about success: a failed journey with a published outcome is `complete`, and so is a preparation that provided nothing or threw. After one that threw, nothing says whether it released everything or finished its own data products. If a preparation provided nothing, the runs have no scopes. It also does not promise an optional native artifact. If a producer could not publish one, the scope has no such product, the outcome names the failure in `lifecycleErrors`, and a leftover file shows up as unpublished.

## Contracts

The contracts of runs name the Touchpoint, if the journey has several. Since version 3, the outcomes of runs contain the Effect of each step with its Artifacts, and, unless it was only materialised, one result for each of them. `readPersistedOutcome` does not decode earlier versions. Their schemas still lie next to such data.

Schemas are generated from their TypeScript types by `pnpm schemas:generate`, verified by `pnpm schemas:check`, and enforced with `ajv` before publication and on read.

| Contract ID                   | Authoritative type                                                                                                 | Purpose                                                                                                                                             |
| :---------------------------- | :----------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mesh/execution/v1`           | `ExecutionRecord` ([contracts.ts](../packages/host/src/evidence/contracts.ts))                                     | `execution.json`                                                                                                                                    |
| `mesh/evidence-scope/v1`      | `ScopeRecord` ([contracts.ts](../packages/host/src/evidence/contracts.ts))                                         | `scope.json`                                                                                                                                        |
| `mesh/run/v2`                 | `PersistedRunIdentity` ([outcomes.ts](../packages/host/src/evidence/outcomes.ts))                                  | `run.json`: what the scope is for.                                                                                                                  |
| `mesh/data-format/v1`         | `DataFormat` ([executor.ts](../packages/execution-model/src/executor.ts))                                          | `*.format.json`                                                                                                                                     |
| `mesh/execution-outcome/v3`   | `PersistedLiveExecutionOutcome` ([outcomes.ts](../packages/host/src/evidence/outcomes.ts)) over `ExecutionOutcome` | Live outcome: steps, `failedStep`, `error`, `session` state, `lifecycleErrors`, run identity.                                                       |
| `mesh/materialise-outcome/v3` | `PersistedMaterialiseOutcome` ([outcomes.ts](../packages/host/src/evidence/outcomes.ts)) over `MaterialiseOutcome` | Materialisation outcome, with the `write` result of the reusable document when the materialisation completed.                                       |
| `mesh/replay-outcome/v3`      | `PersistedReplayOutcome` ([outcomes.ts](../packages/host/src/evidence/outcomes.ts)) over `MaterialisationOutcome`  | Replay outcome, with the `materialisationPath` it replayed.                                                                                         |
| `mesh/preparation/v1`         | `PersistedPreparationIdentity` ([outcomes.ts](../packages/host/src/evidence/outcomes.ts))                          | `preparation.json`: which preparation the scope is for.                                                                                             |
| `mesh/preparation-outcome/v1` | `PersistedPreparationOutcome` ([outcomes.ts](../packages/host/src/evidence/outcomes.ts)) over `PreparationOutcome` | `not-provided` with its error, `provided` with its release errors, or `unexpected` with the error it threw. Says nothing about what depended on it. |

| Native format      | Media type        | Producer                                 | Written by                                                      |
| :----------------- | :---------------- | :--------------------------------------- | :-------------------------------------------------------------- |
| `playwright/trace` | `application/zip` | `@playwright/test` and installed version | `executor-playwright`, after `tracing.stop({ path })` succeeded |

### Verified Artifacts

The outcome of a run lists for each step the result of every Artifact that its Effect produces or consumes: `verified`, `failed` with a message, or `unverified` if the suite binds nothing to it. Each has an `occurrence`, such as `3-consumed-1`, which is unique within the run.

What a verifier observed is a data product of its own, in the scope of the run. It states the same occurrence, so it can be read without the outcome and still be assigned. There is one only where something was observed: none for `unverified`, and none if the application did not say which shares there are. That something was not found is an observation. If only reading the document broke off, the shares are published without a `documentStatus`, and the outcome says what happened.

| Contract ID                           | Written by                                                                                      | Purpose                                                                                                                                                     |
| :------------------------------------ | :---------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vendor-nextcloud/federated-share/v2` | [artefact-effect.ts](../packages/vendor-nextcloud/src/artefact-effect.ts) in `vendor-nextcloud` | `federated-share.<occurrence>.json`: the shares that the recipient has of the document, with owner, origin, both ids and state, and whether it can be read. |

It does not show that this step caused the share. The shares are found by the name of the document, so one that existed before looks the same. Accounts that are created for the execution make that unlikely.
