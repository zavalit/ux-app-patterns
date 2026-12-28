# Mesh Evidence Data Contracts

Every data product participating in Mesh evidence aggregation declares a versioned schema or identifiable native artifact format. All JSON documents are UTF-8 encoded, and every `path` in `manifest.json` is a portable POSIX relative path rooted at the suite execution directory.

## Authoritative Schemas (JSON Schema Draft 2020-12)

Each structured contract has one authoritative Draft 2020-12 JSON Schema exported by its owning package and enforced at runtime:

| Contract ID                   | Owner                                                                                       | Authoritative Schema Export  | Purpose                                                                                                                                                                                                                                                                                                                                          |
| :---------------------------- | :------------------------------------------------------------------------------------------ | :--------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mesh/evidence-manifest/v1`   | `@ux-app-patterns/host`                                                                     | `evidenceManifestSchema`     | Journey-agnostic `EvidenceCollection` (`manifest.json`): execution identity, planned/finalized `scopes` (`planned`, `in-progress`, `complete`, `interrupted`, `skipped`), collection `availability` (`in-progress`, `complete`, `interrupted`), and portable `entries` (`scope`, `path`, `contract`, `mediaType?`, `producer?`, `availability`). |
| `mesh/execution-outcome/v1`   | `@ux-app-patterns/host` + `@ux-app-patterns/execution-model` (`executionOutcomeSchemaDefs`) | `liveExecutionOutcomeSchema` | Live execution outcome preserving full `ExecutionOutcome` (`ExecutionStep`s including `outcome`, `trace`, `materialisation?`, `failedStep`, `error`), `session` operational state (`completed`, `failed`, `not-started`), `lifecycleErrors?`, and run identity.                                                                                  |
| `mesh/materialise-outcome/v1` | `@ux-app-patterns/host` + `@ux-app-patterns/execution-model` (`executionOutcomeSchemaDefs`) | `materialiseOutcomeSchema`   | Materialisation execution outcome preserving full `MaterialiseOutcome` step history (`ExecutionStep`s, `failedStep`, `error`), operational `session` state, `lifecycleErrors?`, and run identity. The standalone reusable `Materialisation` document remains separate in `--out`.                                                                |
| `mesh/replay-outcome/v1`      | `@ux-app-patterns/host` + `@ux-app-patterns/execution-model` (`executionOutcomeSchemaDefs`) | `replayOutcomeSchema`        | Replay execution outcome preserving full `MaterialisationOutcome` (`TakenStep`s, `MaterialisationResult`, `failedStep`, `error`), optional `materialisationPath`, operational `session` state, `lifecycleErrors?`, and run identity.                                                                                                             |

## Separation of Dimensions

- **Evidence availability**: tracked solely in `mesh/evidence-manifest/v1` (`availability` on the collection, each scope, and each entry).
- **Operational completion**: tracked in each outcome's `session.kind` (`completed`, `failed`, `not-started`) and `lifecycleErrors`.
- **Semantic verification**: tracked inside `session.outcome` (`kind: "completed" | "failed"`, steps, check results, canonical failures, `failedStep`).

## Native Artifact Contracts

Native artifacts are owned by their producer and registered without Mesh interpreting their contents:

| Contract ID        | Media type        | Producer                                                           | Format                                                                               |
| :----------------- | :---------------- | :----------------------------------------------------------------- | :----------------------------------------------------------------------------------- |
| `playwright/trace` | `application/zip` | `{ "name": "@playwright/test", "version": "<installed version>" }` | Native Playwright trace archive produced by `BrowserContext.tracing.stop({ path })`. |
