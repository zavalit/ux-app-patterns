
# Mesh Architecture

## 1. Architectural Purpose

Mesh is a contract-driven composition and execution framework for
user journeys, with independently accessible execution evidence.

Its responsibilities are:

- Domain-driven journey execution.
- Composition of independently implemented capabilities.
- Verification of declared requirements.
- Coordination of resource lifetimes.
- Preservation and correlation of execution evidence.

Mesh is independent of application technology, infrastructure,
interaction platforms, and reporting technology.

Architecture evolves through concrete use cases. This document
describes architectural boundaries, not a requirement to implement
every anticipated capability.

## 2. Functional Domain Modeling

Domain operations are expressed through meaningful values,
invariants, and transformations.

Separate three responsibilities:

- Observation: acquire information from the outside world.
- Derivation: interpret information and produce domain decisions.
- Interpretation: execute decisions through external capabilities.

Pure derivation operates synchronously over immutable data.
Effectful operations belong at explicit capability boundaries.

External schema and ontology types are classified once at their
owning boundary. Downstream operations consume semantic descriptors
rather than inspecting raw upstream representations.

Use explicit contracts and algebraic data types for meaningful
domain concepts and alternatives.

Do not confuse functional composition with configurable composition.
An internal composable function does not automatically require a
public component contract.

## 3. Package Architecture

Maintain an acyclic dependency graph with explicit domain ownership.

### Execution Core

| Package | Dependencies | Responsibility |
|---|---|---|
| execution-model | None | Portable execution contracts, observations, expectations, outcomes |
| runner | execution-model | Model-free Materialisation replay, continuation authorization, check dispatch |
| model-ujg | execution-model, yaml | UJG topology, frame semantics, resolution and realization |

`execution-model` contains no Node built-ins, Playwright, YAML,
UJG concepts, platform UX concepts, execution loops, runtime
handles, or synthetic locator derivation.

`runner` contains no UJG or Playwright knowledge.

`model-ujg` contains no Playwright, input-mode, gesture, or focus
semantics.

### Interaction Implementations

| Package | Dependencies | Responsibility |
|---|---|---|
| executor-playwright | execution-model, @playwright/test, yaml | Browser resources, recognition, physical interpretation, native diagnostics |

The executor owns physical interaction mechanisms, not the
semantic meaning of journeys or input actions.

External consumers use executor-playwright/contract rather than
importing the executor implementation.

### Concern Packages

Focus is divided by semantic responsibility:

- focus/invocations → model-ujg
- focus/restore → model-ujg, execution-model
- focus/observer → execution-model, executor-playwright/contract
- focus/navigation-tree → execution-model, executor-playwright/contract
- focus/shortcuts → execution-model, executor-playwright/contract
- focus/materialisation-fallback →
  execution-model, executor-playwright/contract

Focus owns focus-specific domain knowledge, expected progression,
canonical navigation, shortcuts, behavioral checks, and recovery.

### Vendor Packages

| Package | Dependencies | Responsibility |
|---|---|---|
| vendor-nextcloud | execution-model | Nextcloud applications started from a Compose file, accounts and files that exist for as long as something depends on them, verification of federated shares, where a client opens Nextcloud |

A vendor package holds what is true of one application product
wherever it is tested. It contributes ordinary components, and no
other package depends on it.

- Whoever provides an application owns how it runs and how it is
  reached. What depends on it receives addresses by logical name.
- Using something does not imply owning it. A component that uses what
  exists provides the same as one that creates and removes it.
- It offers what the product itself has, such as accounts, files and
  shares, never the arrangement of one use case. That is composed in
  the suite.
- What one component makes, others refer to as an input. An account
  provides its login and its federated ID. So a suite states each of
  them once, and nothing repeats a password.
- It knows neither the model nor a journey. Which transition enters a
  login or a federated ID is stated by the journey of the suite.
- What verifies an Artifact only reads, and keeps the login that it
  reads with to itself. It knows the Artifact by the id that the suite
  states, and everything else about it from the occurrence.
- Server settings are native configuration of the deployment. Accounts
  and other state that a journey needs are prepared by declared
  components, never by the deployment. tests/mesh looks for signs of
  the latter in the Compose files and image builds of examples. It
  cannot tell what a health check or an image does.
- What already exists is refused. State is removed as precisely as the
  application can identify it: a file by its version, an account only
  by its name. Accounts are therefore disposable,
  with names that nobody else uses meanwhile.
- A change that did not succeed is uncertain, unless the application
  confirms that nothing changed. What may be left is reported.
- An error states the operation, the project or address, and the exit
  code or status. What Docker or an application wrote is left out,
  because errors are printed and published, and it may repeat
  credentials.
- Each component validates what it is given, also when another one of
  the package provided it.

### Composition and Presentation

| Package | Dependencies | Responsibility |
|---|---|---|
| host | execution-model, runner, yaml | Component loading and composition, preflight, nesting of preparations, execution scopes, independent run operations, evidence publication and discovery |
| cli | execution-model, host | Command interface, configuration, direct composition of the requested run operations within what the suite prepares, presentation |

Neither host nor CLI depends directly on model-ujg,
executor-playwright, focus, or application-specific implementations.

A component is what a suite names with `use:`. The name is a module,
resolved from the suite file like any import: a package that the
suite's project depends on, or a path. The module exports by default
one Component: its role, what it is compatible with, and create.
There is no registry and no list of known components.

- The place in the suite determines the required role. `prepare` takes
  two: `preparation` and `artifact-verifier`. The host verifies role and compatibility before any session opens, and
  refuses a component that does not state what it is compatible with.
- The model binding is created once per suite, and a client that has
  inputs once per run. An executor component and its observers are
  created once per entry in `executors`, whether a journey uses it or
  not, so their options are validated before anything is prepared. Each
  run connects an executor of its own to its client and the checks of
  its journey. Everything else is created per journey.
- A preparation and a client may declare inputs, each referring to an
  earlier preparation. A client without inputs is created when the
  suite is loaded, one with inputs once they are provided.
- What a journey enters may refer to one text that a preparation
  provides, by its name.
- A preparation is created with its options and the directory of the
  suite file. A component resolves the paths among its own options
  from there. The host does not interpret options.
- Domain contracts receive what a component creates, never the
  component itself. Only a resolver is created by the model binding,
  because it needs the loaded model.

### Development Tooling

Inspector is development-only and framework-agnostic.

- inspector/manifest → model-ujg, execution-model
  - Compiles ObservationBindings into portable locator manifests.
  - Produces exact source file references.
  - Contains no Astro or DOM dependencies.

- inspector/overlay → execution-model, dom-accessibility-api
  - Owns browser overlay behavior.
  - Contains no UJG or Astro dependencies.

Inspector is never part of normal application builds or execution.

### Examples

Application-specific models, fixtures, components, and behavioral
verification belong outside generic packages.

Nothing in packages/ or tests/mesh refers to a particular app in apps/
or example in examples/.

The package that holds a suite declares the packages its suite names.

tests/mesh contains dependency-boundary verification.

## 4. Domain Vocabulary

| Concept | Meaning |
|---|---|
| Condition | UJG ontology concept |
| Expectation | Portable observation requirement |
| Touchpoint | Where somebody acts. Each has a client, input values and a session of its own |
| Check | Concern-declared behavioral requirement |
| Invocation | UJG semantic concept |
| InteractionIntent | Desired semantic interaction |
| PhysicalStep | Platform-interpreted action |
| AttemptOutcome | Observed state after an interaction attempt |
| Materialisation | Reusable execution document |
| ExecutionOutcome | Result of an actual journey execution |
| SessionResult | Semantic result and executor lifecycle information |
| Evidence | Independently produced execution data |
| Report | Derived interpretation of collected data |
| Preparation | Operation that provides a value to what depends on it |
| PreparationOutcome | How the lifetime of one preparation went |
| Artifact | What the model names and its Effects produce or consume |
| ArtifactOccurrence | One Artifact of one realized Effect |
| ArtifactVerifier | Establishes whether an Effect did to its Artifact what the model says |

Condition remains inside model-ujg. Use normative
ObservableCondition.collection rather than heuristic locator scans.

Expectation belongs to execution-model and expresses portable
opening, before, or after requirements.

Check is a concern-specific requirement persisted in a
Materialisation and verified through an Observer.

An Artifact is a concept of the model. ArtifactDirectory and
ArtifactRef are about files with evidence and have nothing to do with it.

Do not overload Invocation with suite execution identity.

Materialisation and execution evidence are different concepts.
A Materialisation describes executable requirements; evidence
describes what happened during a particular execution.

## 5. Execution Architecture

A prepared journey operates within an existing Session.

The host composes the prepared journey with the executor's lifecycle.

A journey of a suite takes place in one session, or in one session at
each Touchpoint. The suite states for each of them where it is reached
and what is entered. The model alone determines what happens there and
in which order. A Step takes place at the one Touchpoint whose Journey
declares its subject, and consecutive Steps at the same Touchpoint are
one prepared journey.

Each of these prepared journeys is performed only if the one before it
was completed, otherwise it is skipped and reported as not performed.
What checks and verifiers find fails the command, but does not say
that the journey ended early, so the next one is still performed. This
is the only dependency between runs, and a suite cannot declare one.
Nothing passes from one session to the next, except through the
applications themselves.

Refused before a session opens: a Step without exactly one Touchpoint,
a Touchpoint that only the suite or only the model names, and a return
to a Touchpoint whose session has ended.

The model alone determines which cases a journey has. What is entered
is bound to a prepared journey afterwards, and refused before a session
opens if the model cannot enter it.

The model owns semantic realization. The strategy owns canonical
derivation and recovery knowledge. The executor interprets physical
steps and provides relevant observations.

### Canonical Materialisation

Canonical materialisation consists of:

1. Acquire read-only observations.
2. Prepare explicit canonical context.
3. Derive physical steps synchronously from context and intent.

Multiple canonical materialisers are evaluated in declared order.

Prepared context compatibility is established through Contract IDs.

Canonical derivation does not access Session, View, live focus,
keyboard probes, execution failures, or recovery operations.

Canonical progression is explicit immutable data owned by the
relevant concern, not hidden executor state.

### Recovery

Recovery is a distinct capability.

The runner owns continuation authorization. Recovery may run only
when AttemptOutcome is unchanged and the before Expectations
still hold.

Live observed focus and effectful probes are recovery capabilities,
not canonical derivation inputs.

Preserve canonical failures honestly, including when recovery
subsequently succeeds or fails.

### Shortcuts

A shortcut is not a separate materialiser role or a fallback.

It has to work at its declared place.

The concern knows which physical key expresses the shortcut.
The path declares semantic return through `returns`.
The executor interprets the physical key.

### Physical Interpretation

Only the executor touches platform interaction APIs.

Playwright keyboard interpretation accepts named keys and text,
with declared focus requirements (`moves` or `at`) and option
selection requirements (`chooses`).

The executor does not determine the semantic meaning of these keys.

Intermediate focus movements omit target. The last targeted
movement, or the action itself when there is no movement, carries
the modeled locator.

Targeted steps fail closed when their locators do not resolve uniquely.

Malformed or unsupported physical steps are rejected before
interpretation. Observation and recovery must not disguise an
invalid step schema as an ordinary unchanged interaction failure.

### Observers

Observers receive read-only observation capabilities.

Observation, derivation, and recovery capabilities remain separate
at both compile time and runtime.

A narrower TypeScript type is insufficient if the runtime object
still contains effectful capabilities.

Observers own concern-specific observation and verification.
They do not own general evidence aggregation.

### Verification of Effects

Recognition and verification are independent. Recognition says that a
relationship was experienced. Whether its Effect took place, only the
application can tell, and neither result changes the other.

- The model says which Artifacts an Effect produces and consumes. The
  Effect is resolved before the interaction and handed on as data.
- After the checks of a step, each Artifact of its Effect is one
  occurrence with a result of its own: `verified`, `failed` or
  `unverified`. Results are never merged.
- What verifies is bound to the Artifact alone, by one entry of
  `prepare`. A suite does not name the Effects, journeys or Touchpoints
  where that applies.
- That entry is a preparation like any other. Its role only says that
  the host hands the provided verifier to the runs.
- A verifier observes and changes nothing. It is given what it observes
  with as inputs, like every component, and publishes what it observed.
- Without a verifier, an occurrence is `unverified`. A verifier that
  would never be asked, because no Effect of the models refers to its
  Artifact, is refused before the first journey, and so is a second one
  for the same Artifact.
- A Materialisation records the Effect, never a result. A replay
  verifies anew, with the same function as a live run. Materialising
  verifies nothing.

### Model-free Replay

The runner interprets a saved Materialisation without requiring
the original semantic model or rediscovering canonical routes.

Replay and live realization share physical interpretation
capabilities, not semantic strategy requirements.

The host validates Materialisation compatibility before execution.

## 6. Observation and Configuration Invariants

### Portable Locators

Execution-model uses authored, portable locators.

Do not introduce address, portable, project, NotPortable, Ref,
RefQuery, or synthetic urn:derived:accessible-object abstractions.

Recognition stays inside the owning observation layer.

Do not invoke expensive recognition operations merely to test
existence when a narrower capability is sufficient.

Normal execution, including replay, must not inject addInitScript,
MutationObserver, or window globals into the application under test.

Needed runtime element identity remains out-of-band in the
executor and is released on session closure.

### Suite Configuration

- One composite inputMode per executor.
- One executor per journey, also if it names Touchpoints.
- A journey that names Touchpoints cannot declare a materialisation or
  checks.
- An executor states how a platform is operated: its options, input mode
  and observers. Where an application is reached and what is entered
  belongs to the journey.
- Direct, in-place use declarations.
- Ordered canonical materialisers and an optional fallback.
- No undifferentiated policy abstraction.
- No expected physical route or expected finding in the suite.
- No model.extensions, modalitySelectors, model.effects,
  hardcoded scenario selection, or speculative resolver knobs.

Component-specific settings remain owned by the relevant component.

For successful applicable verification, every declared check
must execute.

### Input Values

A journey owns transitionValues: for a transition a text, a model
resource, or a text that a preparation provides. There is one value per
transition and session. A client only knows how the application is
reached: its addresses, and the proxy that answers there, if any.

A scenario declares intent, not the physical input mechanism.

Values do not silently propagate between transitions.

### Preflight

Validate applicable:

- Model contracts.
- Platform contracts.
- Options of every executor and its observers, used or not.
- Prepared context contracts.
- Observer input-mode requirements.
- Check identifiers and observer bindings.
- Check kinds.
- Materialisation compatibility.

Perform preflight before opening a session, and before performing any
preparation. What depends on a provided value is validated as soon as
the value is there, still before a session opens.

Never silently omit a requirement or substitute an unrelated
component to compensate for a configuration error.

## 7. Resource Lifecycle

Resource acquisition and interpretation are independent responsibilities.

The executor owns browser or device session resources.
Infrastructure providers own their acquired infrastructure resources.
The host composes the lifetimes of the resources that its configured
components acquire.

Mesh composes the capabilities required for journey execution. An
application may already be available or be made available by
independent infrastructure tooling. Mesh does not implicitly acquire
ownership of infrastructure resources when consuming their
capabilities.

The endpoint that a client binds to is such a capability. Mesh neither
starts, reconfigures nor stops what serves it, and an unavailable
endpoint is an ordinary execution failure. A suite that names a
preparation leaves all of that to the preparation.

An application can be tested at its own addresses while something else
answers there. A preparation provides the proxy that answers, the client
passes it on, and the executor sends the requests of the session to it.
A proxy that answers https itself states the key that it does so with.
The session accepts this key and no other certificate that it would
refuse otherwise. Mesh does not know what is behind the proxy, and does
not isolate the session: a browser can also communicate without a proxy,
for example by WebRTC. Whoever must rule that out does so around Mesh.

Distinguish:

- Binding externally owned resources.
- Acquiring resources with an owned lifetime.

Release acquired resources even when work fails.
Handle partial acquisition failures.
Attempt remaining cleanup operations when one cleanup fails.

Preserve semantic outcomes and successfully produced artifacts
when cleanup or persistence fails.

Semantic verification, operational completion, and evidence
availability are distinct aspects of execution.

### Preparations

`prepare` lists operations that a suite performs before its journeys,
in the declared order. There is no other order, and no dependency
graph.

A preparation provides its value for as long as the computation that
depends on it runs: the later preparations and the journeys. One that
only produces a value has nothing to release. The host does not tell
the two apart.

- The component owns its resource. It awaits its dependents within its
  own lifetime and releases through the native mechanism of its tool.
  The host holds no handles and collects no release callbacks.
- The component returns its own outcome: it provided nothing, or it
  provided a value and states what went wrong while releasing it.
- A failure of the dependents is a value to the component, never an
  error that it awaits, and never changes its outcome.
- A component that throws instead of returning an outcome failed
  unexpectedly, and the host publishes that as its outcome. It does not
  infer in which part, and does not repair a component that ends before
  its dependents.
- A component whose evidence scope cannot be used is not started. That
  is an evidence error, not an error of the component.
- A component receives only the inputs it declares. They arrive
  unchecked, and the component validates each of them.
- A component provides a value only if a dependent needs a result of
  its work. Later preparations and the journeys run within its lifetime
  in any case, so state that it prepared needs no value to stand for it.

Nothing is performed to load or to list a suite.

## 8. Infrastructure and Service Composition

This section defines constraints for service capabilities, not a
framework that must be implemented in advance. Such a capability is a
preparation; generic packages know none of them.

Compose responsibilities rather than infrastructure technologies.

Potential independent contributions include:

- Source acquisition.
- Application artifact production.
- Application availability.
- Initial state preparation.
- Device availability.
- Diagnostics.
- Resource acquisition and release.

A provider may fulfill one or several responsibilities.

There is no mandatory universal build/deploy/install/configure
sequence.

Docker, Dagger, Kubernetes, native processes, remote infrastructure,
and existing applications are possible implementations.

Interaction platforms such as Playwright and Appium are independent
of infrastructure selection.

Do not introduce a universal Runtime interface or reproduce a
container manipulation API as a generic infrastructure contract.

Vendor SDK objects and mutable runtime handles remain private to
their implementations.

Compose explicit dependencies through compatible output and input
contracts. Where lifecycle coordination is required, use the native
mechanisms of the responsible infrastructure tool rather than a
universal Mesh resource-management abstraction.

Do not introduce a general-purpose workflow engine.

## 9. Evidence

Evidence is independently published, self-describing data.
Publishing it is not observation, verification, execution, or
interpretation.

The filesystem is the authoritative representation. The convention
is specified in [evidence-contracts.md](evidence-contracts.md).

### Data Contract Invariant

Every published data product must declare a reliable data contract.

Structured data requires a defined, versioned, independently
decodable serialized representation.

Native artifacts require an identifiable format and sufficient
compatibility information for selecting a suitable reader.

An arbitrary classification string is not a data contract.
A TypeScript type alone is not a persisted schema.

### Publication and Discovery

Each producer publishes into the scope it was given and coordinates
with no other producer. There is no central index to register with,
update or finalize.

- An execution record states identity and lifecycle. It references
  neither scopes nor data.
- A scope record states identity and availability. It contains no
  journey-specific information. What a scope is for is a data product
  of its own, published when the scope is planned.
- Metadata next to a data product states its contract or format, and
  is written after the data. Data without metadata is unpublished.
- Published data and metadata are never replaced, and a scope is used
  once.

EvidenceCollection is a value derived by reading an execution
directory. Execution never depends on it.

### Contribution Patterns

Native artifacts:
Producers write into allocated scoped destinations, publish format
metadata next to the artifact, and return contract-aware references
to what they published. A failed publication is a lifecycle error.

Domain values:
Operations return meaningful outcomes that can be serialized at
natural lifecycle boundaries.

Progressive data:
Producers may write independently scoped logs or structured
streams. Structured records have declared schemas and readable
framing. Their availability must distinguish ongoing production
from completion or interruption.

Pure domain functions do not receive evidence-writing dependencies.

Do not introduce pervasive recording callbacks or a universal
event stream.

### Ownership

| Responsibility | Owner |
|---|---|
| Execution identity and scope allocation | Host |
| Native data and its format metadata | Producer |
| Semantic execution values | Owning domain |
| Serialization and publication of Mesh outcomes | Evidence persistence boundary |
| Correlation and discovery | EvidenceCollection |
| Interpretation | Consumer |

Maintain one owner of identity and directory allocation.

Do not erase previously published evidence because a later
operation fails.

Recording an interruption must not hide the error that caused it.

Do not automatically persist secrets, component settings, or what
components are given and provide. A component publishes the data it
selects, under a contract of its own.

### Consumers

Mesh reporting is one consumer of collected execution data.

Operational debugging, infrastructure diagnostics, accessibility,
performance, and UX evaluation are additional possible consumers.

Consumers must be able to discover and interpret compatible data
without executing the original journey.

Reports are derived views, not canonical evidence storage.

Do not introduce consumer-specific evaluation semantics into Mesh.

## 10. Architectural Evolution

Introduce abstractions when their semantics are established by
concrete composition requirements.

A public contract should state a meaningful responsibility and have
an identifiable consumer.

Keep internal operations composable without exposing every operation
as a public component.

When a responsibility changes ownership, remove its obsolete
representations from the previous owner. Retain neither duplicate
domain knowledge nor unnecessary compatibility layers.

Audit changes to shared contracts across live execution,
materialisation, replay, components, and existing consumers.

Preserve structural purity and runtime capability separation.

Mechanical dependency checks and focused invariant checks protect
architectural boundaries.

Behavioral verification is primarily expressed through executable
Mesh YAML scenarios.

Detailed instructions for a feature belong in its implementation
specification, not this architecture reference.

## 11. Architectural Non-goals

Mesh does not implement:

- A universal infrastructure or container API.
- A general-purpose workflow engine.
- A universal application domain model.
- A universal evidence payload or event hierarchy.
- A central event bus for domain implementation details.
- A generic evaluator for UX or infrastructure quality.
- A speculative framework for every anticipated extension.
- A mandatory architecture-refinement phase before feature delivery.

The measure of architectural quality is the ability to introduce
new capabilities without changing unrelated domain semantics.
