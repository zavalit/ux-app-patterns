# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Developers and designers who study the app as a worked example of accessible interaction patterns. They look at how the patterns behave in a realistic product, by pointer, keyboard and touch, in order to build the same thing themselves.

The app also serves the project's own journey mesh, which runs against it. That is a use of the app, not a second audience to design for.

## Product Purpose

File Manager is a drive with nested folders, search, filter, sort, paging, selection, and move, rename, delete and undo. It shows tree, menus, dialogs, selection and search working together in one believable app, not as isolated demos.

It succeeds when a developer or designer can copy these patterns correctly into their own product.

Its variants and deliberate defects have a second purpose: they verify that the underlying mesh finds what it should find.

## Positioning

One realistic app is described by a UJG model, and the mesh walks that model on the running page. The same app is published with different valid patterns and with deliberate defects, so a claim about its behaviour can be checked and not only read.

## Operating Context

- Everything lives in client memory. Reloading restores the fixtures.
- Each variant and each defect has its own route. The [README](README.md) lists and explains them.
- [mesh.yaml](mesh.yaml) runs the app by pointer, by keyboard and by touch on a phone in portrait.
- The app is one of several reference apps that share `packages/design-system`.

## Capabilities and Constraints

- **The model and the mesh stay valid.** Design work alone does not change the roles, accessible names, states or focus behaviour that the UJG model and `mesh.yaml` observe. A change that needs this is a model change, to be decided separately.
- **No roles or labels are added only so that the model can recognize something.** Either the app is really wrong and gets fixed, or the gap is documented.
- **Every variant and defect stays.** A redesign never fixes, hides or softens a deliberate defect, and it applies to all routes alike.
- **APG and native semantics stay the reference.** [coverage.md](../../coverage.md) names the W3C APG examples that this app covers. Native elements are preferred over custom roles.
- **The shared design system stays.** The app uses its components and tokens and gets no separate look. A change to the design system reaches the other reference apps too.

Terms in the interface: My drive, Drive overview, Browse files, Go to folder, Folders, Contents.

## Brand Commitments

- The name is File Manager.
- The interface stays a plain product. Nothing on the page says that it is a reference, or which variant or defect a route shows. That is explained outside the app, such as in the README.

## Evidence on Hand

- Files and folders: [src/fixtures.ts](src/fixtures.ts). They are invented sample data.
- Journeys, States and messages: [model/](model/model.yamlld).
- What is tested, what is red on purpose and what is not covered: [README.md](README.md).
- APG coverage: [coverage.md](../../coverage.md). Its entries for this app cite tests in `apps/file-manager/tests`, which no longer exist, so they do not prove the current state.

There are no users, testimonials, usage figures or conformance reports. Do not invent any.

## Product Principles

1. **Correct enough to copy.** People will reproduce what they see on the regular routes, so a detail that looks right but behaves wrongly does harm.
2. **Believable first.** Patterns earn their place by serving someone who manages files, not by being on display.
3. **A defect is content.** Each defective route is wrong in its one intended way and otherwise the same as the regular app.
4. **Behaviour is declared.** What the app does and what the model says stay the same thing.

## Accessibility & Inclusion

The project sets its own requirements and claims no WCAG level. What counts as right is the behaviour of the chosen APG or native pattern on each regular route. Different patterns for the same task are intended, and so are the defects on the `/broken-*` routes: they are there for the mesh to find.

An accessibility finding on a `/broken-*` route is therefore first compared with the defect that the README describes. Only what goes beyond it is a real problem.
