# File Manager

A client-memory drive with nested folders, contextual file actions, scoped search, filters, ordering, pagination, mixed selection and bulk move/delete. Each folder lists its own contents: immediate child folders, which open that folder, followed by the files directly in it. Cancel preserves membership; delete offers one-level undo. Reload starts fresh fixtures, in which every file has its own name; tests that need a name conflict create it through the application.

- `/`: computed tree properties and DOM-focus command menus; activation keeps focus in the tree.
- `/declared-tree/`: explicit tree levels, positions and set sizes.
- `/navigation-tree/`: link activation focuses the content heading; returning to the tree selects the current location.
- `/active-descendant/`: command menus and their submenus retain focus on their menu containers.

Every route uses the same domain operations. Folder rows, the tree, the breadcrumb and “Go to folder” are real fragment links to the same folder experience. Search matches folder and file names in the current folder; a type filter keeps matching files only; folders precede files in either name order; pagination counts both. A pending search keeps the previous rows, marked busy, and never reports emptiness; an empty folder and an empty result are stated differently. Only files are selectable. Selected files that the current page, search or filter hides stay selected, and the selection status reports them as hidden; bulk operations and their dialogs include them. Select All cycles through all, none and the last partial selection on the visible page. Undo restores the latest deleted batch after any conflicting file name is resolved. Duplicate names within a destination are rejected.

From the repository root:

```sh
pnpm --filter @ux-app-patterns/file-manager build
pnpm --filter @ux-app-patterns/file-manager check
pnpm --filter @ux-app-patterns/file-manager test:e2e
.venv/bin/python - <<'PY'
from scripts.validate_models import ROOT, validate_app
validate_app(ROOT / "apps/file-manager")
PY
```

The app-local Playwright configuration serves only this built application. Chromium covers domain flows, keyboard paths, axe scans, initial screenshot baselines and intermediate renders at 1366, 800 and 375 pixels. Firefox and WebKit cover native modal focus/containment, deletion, undo and storage changes. Intermediate images are written to `test-results/`; the initial images and narrow submenu have committed regression baselines. No screen-reader/AT session has been run.

The model uses Core, Graph, Surface, Localization, Observability, Conditions and Effect from the existing [pinned ED revision](../../vendor/ujg-ed/README.md). Each folder member contains co-present `contents` and `file-members` Journeys: the persistent `listing` context offers search, filtering, pagination, selection clearing and operations, while `folder-files` describes the repeated rows. Search progress and results are observable surfaces of that same contents context, not alternative vertices. Selecting a file changes its observable checkbox state without leaving the sibling contents context. `selected-file` and `unselected-file` are member predicates; `selection-present` instead recognizes the current folder's enabled Clear selection control, including when every selected row is hidden. It is not an existential interpretation of the per-file predicate.

Contextual and bulk dialogs invoke their existing operation Journeys from `listing`; both cancellation and completion resume that stable source directly. Moving or deleting a row therefore does not require returning to a removed row or reconstructing a search-results state. Row/menu locators and their controls relation identify the concrete contextual affordance. Opening a menu, addressing its file and moving keyboard focus add no Graph progression or checkbox command. `clear-selection` acts within the contents context and does not clear the query, filter or page. The correspondence tests in `tests/model.spec.ts` exercise these available actions, actual confirmation subjects, mutations and retained UI context; `tests/refinements.spec.ts` retains the direct unchecked-file move check.

Ordinary folder member transitions retain the browsing Journey. Drive overview leaves the browser composite; Browse files re-enters it and initializes a fresh browsing child. `tests/revisit.spec.ts` verifies retained/replaced UI contexts and persistent data, not a future resolver's internal occurrence IDs. No Runtime/Mapping trace, resolver or application-state execution model is implemented.

The pin's [Graph semantics](https://github.com/openuji/spec-ujg/blob/f5753905b1670fea667caded85dd304668841b4c/specs/ed/graph/index.md) provide command identity and invocation retention, but no command arguments or binding from an operation to a concrete collection member or selected set. Its [ObservableCondition semantics](https://github.com/openuji/spec-ujg/blob/f5753905b1670fea667caded85dd304668841b4c/specs/ed/modules/observability/index.md) test one identified member; they neither choose a member nor aggregate all checked members. Effects describe consumed/produced resources without binding them to those subjects. For example, with Notes.txt selected and hidden by a PDF filter plus a Report search, contextual Move on unchecked Report.pdf must move only Report.pdf and leave Notes.txt selected; Move selected in that same view must target hidden Notes.txt instead. The model expresses availability, invocation/return and membership effects, and the browser tests verify both target sets. It cannot derive these target bindings, selected-set cleanup, or concrete retained query/filter/page values from the pinned vocabulary alone. No invented parameter, quantifier, synchronization edge or automatic addressing transition is used to claim otherwise.
