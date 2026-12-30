
# Engineering Rules

Mesh is a contract-driven journey execution and evidence aggregation
framework. Functional domain modeling is mandatory.


## Design

- Model domain values, invariants, inputs and outputs before implementing behavior.
- Prefer pure transformations and composition over imperative domain orchestration.
- Pure operations are synchronous and accept immutable data only: no Session, View, runtime handles or mutable accumulators.
- Separate effectful observation from pure derivation and evaluation.
- Use explicit types for meaningful domain alternatives. Avoid implicit property probes, mode flags and arbitrary tagged payloads.
- Return outcomes and progression as values. No shared recording state or pervasive callbacks.

## Boundaries

- Follow package ownership and execution invariants in [docs/architecture.md](docs/architecture.md).
- Keep read-only and effectful capabilities separate at compile time AND runtime.
- The host composes capabilities; implementations own their technology-specific effects.
- Executors interpret physical operations. Domain concerns own canonical decisions and recovery semantics.
- Materialisation replay remains model-free.
- When transferring a responsibility, remove obsolete flags, wrappers, state and semantics from its previous owner.
- Audit live execution, materialisation, replay and other callers before changing contracts.
- Never introduce fake capabilities or casts to repair an incompatible contract.

## Infrastructure and Evidence

- Compose responsibilities, not infrastructure platforms. No universal Runtime or container API. Application availability is an input; using an endpoint does not mean owning it.
- Preserve explicit resource ownership and release semantics.
- Publish independent data products with adjacent schema or format metadata; correlate them through execution and scope identity, without a central manifest.
- Every aggregated data product must declare a reliable schema or native format contract.
- Published evidence contract identifiers identify stable schemas. Incompatible changes require a new contract identifier.
- Preserve partial outcomes and evidence on execution or cleanup failure.
- Keep reusable materialisation, execution evidence and derived reports distinct.

## Declarative Composition and Deployment

- Examples declare deployment configuration, initial state and component dependencies as data.
- Prefer the native configuration and provisioning interfaces of the responsible technology.
- Do not hide application preparation in custom entrypoints, installation hooks, startup scripts or container initialization scripts.
- Application-specific effects belong to explicitly declared components, not implicit infrastructure lifecycle events.
- Infrastructure providers must not own journey-specific accounts, fixtures or application state.
- Never introduce arbitrary command execution as a substitute for declarative component configuration.

## Delivery and Verification

- Deliver concrete functionality in each increment. Refactor only what it requires.
- Justify new public abstractions through actual domain or composition requirements.
- Prefer existing Mesh YAML E2E scenarios to new unit tests.
- Add isolated tests only for important invariants not adequately covered by scenarios.
- Run applicable existing checks and demonstrate real feature behavior.
- Before handoff, review the diff against these rules and report verification limitations.
