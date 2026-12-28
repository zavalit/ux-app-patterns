# Mesh Evidence Data Contracts

Every data product participating in Mesh evidence aggregation declares a versioned schema or identifiable native artifact format. All JSON documents are UTF-8 encoded, and every `path` in `manifest.json` is a portable POSIX relative path rooted at the suite execution directory.

## Generated JSON Schemas (Draft-07)

Structured schemas are generated directly from their authoritative TypeScript domain types via `pnpm schemas:generate` (verified by `pnpm schemas:check`) and validated at runtime with `ajv`:

| Contract ID                 | Authoritative Type                                                                                                                                                                    | Generated Schema                                                                                     | Purpose                                                                                                                                                                                                                              |
| :-------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mesh/evidence-manifest/v1` | `EvidenceCollection` ([collection.ts](../packages/host/src/evidence/collection.ts))                                                                                                   | [manifest.schema.json](../packages/host/src/evidence/schemas/manifest.schema.json)                   | Journey-agnostic `EvidenceCollection` (`manifest.json`): execution identity, planned/finalized `scopes`, collection `availability`, and portable `entries` (`scope`, `path`, `contract`, `mediaType?`, `producer?`, `availability`). |
| `mesh/execution-outcome/v1` | `PersistedLiveExecutionOutcome` ([live-outcome.ts](../packages/host/src/evidence/live-outcome.ts)) over `ExecutionOutcome` ([binding.ts](../packages/execution-model/src/binding.ts)) | [execution-outcome.schema.json](../packages/host/src/evidence/schemas/execution-outcome.schema.json) | Live execution outcome preserving full `ExecutionOutcome` (`ExecutionStep`s, `failedStep`, `error`), operational `session` state (`completed`, `failed`, `not-started`), `lifecycleErrors?`, and run identity.                       |

## Native Artifact Contracts

Native artifacts are owned by their producer and registered without Mesh interpreting their contents:

| Contract ID        | Media type        | Producer                                                           | Format                                                                               |
| :----------------- | :---------------- | :----------------------------------------------------------------- | :----------------------------------------------------------------------------------- |
| `playwright/trace` | `application/zip` | `{ "name": "@playwright/test", "version": "<installed version>" }` | Native Playwright trace archive produced by `BrowserContext.tracing.stop({ path })`. |
