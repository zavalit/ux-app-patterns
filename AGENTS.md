# Engineering & Architecture Guide

## Package Isolation

Use separate workspace packages to isolate independent concerns along a strict acyclic dependency graph—keeping execution contracts, runtime executors, semantic models/engines, and host composition decoupled from one another. Prefer enforcing package and layer boundaries with automated tests rather than conventions alone.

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

## Verification

Before finishing changes, verify with the workspace checks:

- `pnpm test` (unit and boundary tests across workspace packages)
- `tsc`, `eslint`, and `prettier --check` on touched packages/files
- E2E and materialisation verification for runtime or behavioral changes
