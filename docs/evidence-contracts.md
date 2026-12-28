# Mesh Evidence Data Contracts

Every data product participating in Mesh evidence aggregation declares an explicit data contract so independent consumers can discover, validate, and decode persisted evidence without depending on TypeScript types, directory conventions, or rerunning the application.

All JSON files are UTF-8 encoded. All paths inside a manifest are portable POSIX relative paths (`/` separator, no leading `/`, no `.` or `..` segments) rooted at the suite execution directory containing `manifest.json`.

---

## 1. Evidence Manifest — `mesh/evidence-manifest/v1`

- **Contract ID**: `"mesh/evidence-manifest/v1"`
- **Media type**: `"application/json"`
- **File**: `manifest.json` at the root of a suite execution directory (e.g. `.mesh/runs/<suiteExecutionId>/manifest.json`).

`EvidenceCollection` is journey-agnostic: scopes are opaque execution scope identifiers (`ExecutionScopeId`), allowing future infrastructure, service, or diagnostic producers to contribute evidence without artificial journey metadata.

### Structure

```json
{
  "version": 1,
  "contract": "mesh/evidence-manifest/v1",
  "suiteExecution": "2026-12-28T15-00-00-000Z-a1b2c3d4",
  "availability": "complete",
  "scopes": [
    {
      "id": "search-then-filter--browse--web-default--default--1a2b3c4d/execute",
      "availability": "complete"
    }
  ],
  "entries": [
    {
      "scope": "search-then-filter--browse--web-default--default--1a2b3c4d/execute",
      "path": "search-then-filter--browse--web-default--default--1a2b3c4d/execute/outcome.json",
      "contract": "mesh/execution-outcome/v1",
      "mediaType": "application/json",
      "producer": {
        "name": "@ux-app-patterns/host",
        "version": "0.1.0"
      },
      "availability": "complete"
    },
    {
      "scope": "search-then-filter--browse--web-default--default--1a2b3c4d/execute",
      "path": "search-then-filter--browse--web-default--default--1a2b3c4d/execute/playwright-trace.zip",
      "contract": "playwright/trace",
      "mediaType": "application/zip",
      "producer": {
        "name": "@playwright/test",
        "version": "1.64.1"
      },
      "availability": "complete"
    }
  ]
}
```

### Field Invariants

| Field                    | Type                                           | Required | Semantics                                                                                                                                                                                                                                                                                                         |
| :----------------------- | :--------------------------------------------- | :------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`                | `1`                                            | Yes      | Schema major version. Consumers must reject unknown versions.                                                                                                                                                                                                                                                     |
| `contract`               | `"mesh/evidence-manifest/v1"`                  | Yes      | Declares the manifest schema.                                                                                                                                                                                                                                                                                     |
| `suiteExecution`         | non-empty string                               | Yes      | Unique suite execution identifier.                                                                                                                                                                                                                                                                                |
| `availability`           | `"in-progress" \| "complete" \| "interrupted"` | Yes      | Availability of the evidence collection itself (independent of semantic test pass/fail). `"in-progress"` while execution is running or abruptly terminated; `"complete"` when all planned scopes were accounted for without persistence errors; `"interrupted"` if any scope or persistence step was interrupted. |
| `scopes`                 | array of `EvidenceScope`                       | Yes      | Unique declared/planned execution scopes (`{ id, availability }`) enabling consumers to distinguish missing outcomes from completed collections. Scope `availability` is one of `"planned"`, `"in-progress"`, `"complete"`, `"interrupted"`, `"skipped"`.                                                         |
| `entries`                | array of `EvidenceReference`                   | Yes      | Unique by `(scope, path)`. Every `entry.scope` must appear in `scopes`.                                                                                                                                                                                                                                           |
| `entries[].scope`        | non-empty string                               | Yes      | Correlates the entry with an execution scope in `scopes`.                                                                                                                                                                                                                                                         |
| `entries[].path`         | portable POSIX relative path                   | Yes      | Path relative to the manifest directory; must not escape the execution root.                                                                                                                                                                                                                                      |
| `entries[].contract`     | non-empty string                               | Yes      | Versioned schema ID or native artifact format identifier.                                                                                                                                                                                                                                                         |
| `entries[].mediaType`    | non-empty string                               | No       | IANA/standard media type (e.g. `"application/json"`, `"application/zip"`).                                                                                                                                                                                                                                        |
| `entries[].producer`     | `{ name: string, version?: string }`           | No       | Producer identity and version for compatible reader selection.                                                                                                                                                                                                                                                    |
| `entries[].availability` | `"in-progress" \| "complete" \| "interrupted"` | Yes      | Availability of this individual data product.                                                                                                                                                                                                                                                                     |

---

## 2. Semantic Execution Outcome Contracts

Live execution, materialisation, and replay each declare a distinct versioned contract while sharing a common operational envelope.

Semantic verification, operational completion, and evidence availability remain distinct:

- **Evidence availability** is tracked in `manifest.json`.
- **Operational completion** is tracked by `session.kind` (`"completed"`, `"failed"`, `"not-started"`), `lifecycleErrors`, and `operationalError`.
- **Semantic verification** is tracked inside `session.outcome` (`kind: "completed" | "failed"`, recorded steps, check results, canonical failures, and `failedStep`).

### Shared Envelope

All three outcome contracts share:

```json
{
  "contract": "<contract-id>",
  "version": 1,
  "suiteExecution": "<suiteExecutionId>",
  "scope": "<executionScopeId>",
  "run": {
    "runId": "<runId>",
    "test": "<test-name>",
    "journey": "<journey-id>",
    "caseId": "<optional-case-id>",
    "executor": "<executor-name>",
    "inputMode": "<input-mode>",
    "declaredChecks": ["<check-id>"]
  },
  "session": { "kind": "completed | failed | not-started", "...": "..." },
  "lifecycleErrors": ["<optional teardown/cleanup error strings>"],
  "operationalError": {
    "name": "Error",
    "message": "<optional post-session error>"
  }
}
```

`session` is a discriminated union on `kind`:

- `{ "kind": "completed", "outcome": <SemanticOutcome> }`: the executor session completed and returned a semantic outcome.
- `{ "kind": "failed", "error": { "name": string, "message": string } }`: the executor session failed operationally (for example, browser launch or initial navigation failure).
- `{ "kind": "not-started", "error": { "name": string, "message": string } }`: the operation was rejected before opening a session (for example, missing Materialisation file or preflight incompatibility).

### 2.1 Live Execution Outcome — `mesh/execution-outcome/v1`

Preserves the full `ExecutionOutcome` including full `ExecutionStep` records (`relationship`, `performed`, `outcome`, `trace`, optional `canonicalFailure`, optional `checks`, optional `materialisation`):

- `session.outcome` when `kind === "completed"`:
  `{ "kind": "completed", "steps": ExecutionStep[], "summary": string }`
- `session.outcome` when `kind === "failed"`:
  `{ "kind": "failed", "steps": ExecutionStep[], "failedStep"?: FailedStep, "error": SerializedError }`

### 2.2 Materialisation Outcome — `mesh/materialise-outcome/v1`

Preserves the full `MaterialiseOutcome` step history (`ExecutionStep[]`, including each step's `materialisation` record) while keeping the standalone reusable `Materialisation` document separate in `--out`:

- `session.outcome` when `kind === "completed"`:
  `{ "kind": "completed", "steps": ExecutionStep[], "materialisationPath"?: string }`
  (`materialisationPath` is present only when the reusable Materialisation file was written successfully; if writing failed, `operationalError` records the write failure while preserving `session.outcome.steps` and `lifecycleErrors`.)
- `session.outcome` when `kind === "failed"`:
  `{ "kind": "failed", "steps": ExecutionStep[], "failedStep"?: FailedStep, "error": SerializedError }`

### 2.3 Replay Outcome — `mesh/replay-outcome/v1`

Preserves the full `MaterialisationOutcome` returned by `@ux-app-patterns/runner`:

- Optional top-level `materialisationPath?: string` identifying the reusable Materialisation document targeted by the replay (present even when `session.kind === "not-started"` or `"failed"`).
- `session.outcome` when `kind === "completed"`:
  `{ "kind": "completed", "steps": TakenStep[], "result": { "unverified": string[], "assumed": string[], "checks": CheckResult[], "canonicalFailures": CanonicalFailure[] } }`
- `session.outcome` when `kind === "failed"`:
  `{ "kind": "failed", "steps": TakenStep[], "failedStep"?: FailedStep, "error": SerializedError }`

---

## 3. Native Artifact Contracts

Native artifacts are owned by their producer and registered without Mesh interpreting their contents.

### 3.1 Playwright Trace — `playwright/trace`

- **Contract ID**: `"playwright/trace"`
- **Media type**: `"application/zip"`
- **Producer**: `{ "name": "@playwright/test", "version": "<installed Playwright version>" }`
- **Contents**: Native Playwright trace archive written by `BrowserContext.tracing.stop({ path })`, readable by Playwright Trace Viewer matching the declared producer version.
