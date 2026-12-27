# Engineering & Architecture Guide

## Package Isolation

Use separate workspace packages to isolate independent concerns along a strict acyclic dependency graph—keeping execution contracts, model-free execution, runtime executors, semantic models, concern packages, and host composition decoupled from one another. Enforce package and layer boundaries with automated tests rather than conventions alone.

### Target Package DAG

- `execution-model` → `[]` — pure contracts, portable locator observation predicates, and run events; zero Node built-ins, zero Playwright, zero UJG, zero platform UX concepts (`focus`, `pointer`, `keyboard`, `tap`), zero execution loop, zero `Ref` or synthetic locator derivation.
- `runner` → `[execution-model]` — model-free `Materialisation` replay, continuation gate, and check dispatch; zero Playwright, zero UJG.
- `model-ujg` → `[execution-model, yaml]` — UJG `ModelBinding` and topology/frame semantics; zero Playwright, zero input modes or gestures, zero focus.
- `executor-playwright` → `[execution-model, @playwright/test, yaml]` — Web executor, isolated input modes, and `playwrightContract`; zero UJG.
- `host` → `[execution-model, runner, yaml]` — suite configuration parsing and contract-ID preflight; zero `model-ujg`, zero `executor-playwright`, zero `focus`.
- `focus` → strictly split by subpath:
  - `./invocations` → `[model-ujg]`
  - `./restore` → `[model-ujg, execution-model]`
  - `./observer`, `./navigation-tree`, `./shortcuts`, `./materialisation-fallback` → `[execution-model, executor-playwright/contract]`
- `cli` → `[execution-model, host, sirv-cli]` — loads a suite through `host`, performs its runs and lets listeners hear them; zero `model-ujg`, zero `executor-playwright`, zero `focus`. The components a suite names come from its own registry through `--plugins`.
- `inspector` → dev-server-only, framework-agnostic tooling, never in builds or runner runs:
  - `./manifest` → `[model-ujg, execution-model]` — compiles model `ObservationBinding`s into portable locator manifests and exact source file lists; zero Astro, zero DOM
  - `./overlay` → `[execution-model, dom-accessibility-api]` — browser overlay; zero UJG, zero Astro

### Examples Stay Outside Packages

- Nothing in `packages/` or `tests/mesh` refers to an app in `apps/`: no path, model IRI, plugin, fixture or test.
- A package's own tests use only that package and its DAG dependencies, and open no browser.
- What tests an app, or tests packages by means of an app, lives in that app. An app's behaviour is declared in its `mesh.yaml` and model, not scripted.
- `tests/mesh` holds only the boundary tests and the registry that maps component names to packages, which it uses only through their exports.

### Single-Responsibility Vocabulary & Execution Invariants

- **`Condition`** stays strictly a UJG ontology term inside `model-ujg` (using normative `ObservableCondition.collection` directly, never heuristic locator scans).
- **`Expectation`** is the `execution-model` portable locator predicate (`opening`, `before`, `after`, `effect`).
- **`Check`** is a concern-declared behavioral requirement persisted in `Materialisation` and verified by an `Observer`.
- **`RunEvent`** is what a run tells about itself, as data: that a step starts, was taken or failed, and what a check found. A live run and a replay take steps and verify checks through the same `takeStep` and `verifyCheck`, so they tell the same. An event names what happened and never what to think of it.
- **`Listener`** only hears; an `Observer` verifies. Telling is one-way: no run waits for a listener or learns that one failed, so listening never changes what is observed. The pause of `--headed` is therefore an explicit `pace`, not a listener.
- **Everything the CLI says and saves is made from the log** of what was told: console, `--report`, `--log` and exit code. `log`, `report` and `verdict` are pure functions of it. Only the edge (`index`, `listeners`) prints, writes or reads the clock, and nothing below `cli` does.
- **No bare `policy`**: `canonical` (intended derivation from UI structure) and `fallback` (safe recovery) are separate roles, and a materialiser has one of them. `canonical` takes a list, asked in the declared order; `fallback` takes one. A shortcut is neither a role nor a fallback: it has to work at its place. `focus/shortcuts` knows the key, the page shows the place, and the path says with `returns` that a step leaves what an earlier one opened.
- **Suite configuration**: one composite `inputMode` per executor (e.g. `default` = pointer + text-entry, `keyboard`, `touch` = tap + text-entry); singular `executor:` on journeys; the suite never states an expected finding or route, and every declared check has to run; direct in-place `use:` everywhere (no `model.extensions` table, no `modalitySelectors`, no `model.effects`, no hardcoded `"scenario"` or speculative resolver knobs).
- **Input values**: what a transition enters is configuration of the client (`transitionValues`, a text or a `resource:` of the model), one value per transition and client. A Scenario names only the intent, and a value never travels from one transition to another.
- **Authored/portable locators only in `execution-model`**: no `address` / `portable` / `project` / `NotPortable` / `Ref` / `RefQuery` or synthetic `urn:derived:accessible-object` locators.
- **Keyboard steps**: the executor alone touches `page.keyboard`. It only presses a named key or types a text and checks the focus (`focus: moves | at`) or the option that a key had to choose (`chooses`), and refuses a saved step with a setting it does not know; it knows no meaning of a key. A materialiser chooses the key and is the only one to know why. Presses on the way omit `target`; the last one that moves the focus (or the action itself when nothing moves) carries the UJG-modeled target locator, failing closed if it does not resolve uniquely.
- **Black-box execution**: normal runs (`runner` replaying a `Materialisation`) never inject `addInitScript`, `MutationObserver`, or `window.*` globals into the application under test; any needed runtime element identity stays out-of-band in the executor and is disposed on session close.
- **Fail-closed preflight**: every contract (`modelContract`, `platformContract`), check `id` binding, check `kind`, and observer `inputMode` requirement is validated before opening any session.
- **Continuation safety**: `canonical` derivation never reads live focus or execution failures; `fallback` runs only when `AttemptOutcome` is `unchanged` and `before` `Expectation`s still hold, keeping canonical failures recorded honestly.

## Design Principles (Preventing Coupling)

1. **Classify schema and ontology types once at the boundary.**
   Translate external graph or ontology type tags into orthogonal semantic descriptors in a single boundary module. Downstream modules must operate on the semantic dimension they own (such as topology, trigger, vertex role, or condition kind)—never re-switching on raw schema type names or reaching into raw node storage.

2. **Keep every layer speaking its own vocabulary.**
   Pass domain-local concepts across module seams rather than upstream schema types or internal state. For example, gesture derivation should accept an interaction intent (`reach`, `activate`, `mutate`) rather than a graph edge, and orchestration should ask the observation layer semantic questions rather than inspecting internal lookup state.

3. **Make contracts explicit, discriminated data—never implicit coupling.**
   - Use explicit `kind`-discriminated unions with compile-time exhaustive `switch` checks rather than untagged `"prop" in x` probes or tri-state `T | undefined | null` sentinels.
   - Never omit behavior in one stage assuming a later stage will silently patch it in; express cross-stage policies as inspectable data rather than opaque closures.

4. **Keep observation queries honest and resources clean.**
   Keep recognition logic inside the observation layer. Avoid invoking expensive operations (such as full DOM-sorted listings) merely to test existence, and keep runtime handles and element registries bounded and properly disposed.

5. **Optimize for clean contracts over speculative local APIs.**
   Keep boundaries lean and portable (including for future migration into `openuji/journey-mesh`) instead of inventing bespoke standalone composition knobs. Prefer clean internal contract improvements over backward-compatibility shims when they improve clarity.

## Pre-Checkpoint Self-Audit

Before any phase checkpoint or final handoff, verify every item (enforced mechanically by `tests/mesh/boundaries.test.ts` where applicable):

1. **Handle ownership**: Does any exported contract (`contract.ts`, `execution-model`) expose mutable/disposable runtime handles (`ElementHandle`, `Page`, `Browser`) instead of readonly data?
2. **Mocking smell**: Did any unit test need `as never`, `as any`, or fake stubs of unrelated methods to construct a contract object?
3. **Contract purity**: Does any `contract.ts` or `execution-model` file import a vendor runtime (`@playwright/test`, `yaml`) or `node:*` built-in?
4. **Transitive DOM/vendor types**: Does any non-executor package enable `"DOM"` in `tsconfig.json` or import an executor's root entry instead of `/contract`?
5. **Cross-stage patching**: Does a downstream stage silently skip or fall back (`?? arr[0]`) to compensate for an upstream stage's mismatch, or swallow errors with bare `catch {}` / `.catch(() => "")`?

## Verification

Before finishing changes, verify with the workspace checks:

- `pnpm test` (unit and boundary tests across workspace packages)
- `tsc`, `eslint`, and `prettier --check` on touched packages/files
- E2E and materialisation verification for runtime or behavioral changes
