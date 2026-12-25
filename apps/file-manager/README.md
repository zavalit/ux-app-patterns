# File Manager

A client-memory drive with nested folders, search, filter, sort, paging, selection, and move, rename, delete and undo. Reloading restores the fixtures.

| Route                    | Variant                                                                       |
| ------------------------ | ----------------------------------------------------------------------------- |
| `/`                      | Computed tree properties, DOM-focus menus; activation keeps focus in the tree |
| `/declared-tree/`        | Explicit tree levels, positions and set sizes                                 |
| `/navigation-tree/`      | Activating a link focuses the content heading                                 |
| `/active-descendant/`    | Menus keep focus on their container                                           |
| `/broken-focus-restore/` | Deliberate defect: closing a dialog does not return focus to the opener       |

## Commands

From the repository root:

```sh
pnpm --filter @ux-app-patterns/file-manager dev
pnpm --filter @ux-app-patterns/file-manager build
pnpm --filter @ux-app-patterns/file-manager check

# Every entry of mesh.yaml, live and then replayed. Build first.
pnpm --filter @ux-app-patterns/file-manager test:e2e

# One entry, in a visible browser
pnpm mesh:file-manager --headed --test unselected-file
```

`pnpm mesh --help` lists all options.

## Test suite

[mesh.yaml](mesh.yaml) and the model declare everything the suite tests. There are no scripts behind it: [tests/mesh/registry.ts](../../tests/mesh/registry.ts) only maps component names to packages. A resolver finds the way through the Graph:

| Entries                                 | Resolver             | Where the way comes from |
| --------------------------------------- | -------------------- | ------------------------ |
| `unselected-file*`                      | `model-ujg/scenario` | A Scenario in the model  |
| `focus-restore`, `focus-restore-broken` | `focus/invocations`  | Derived from the Graph   |

Both focus entries search the whole Graph for dialogs and check that focus returns to the opener of each. `focus-restore-broken` does so on the defective route and sets `expectedChecks: failed`, so the suite fails if the defect goes undetected. Both also declare how the keyboard route is derived (`materialisation:`): canonically from the page structure, with a safe fallback.

Of the nine dialog returns, only the two of New folder pass. **The suite stays red** for the other seven, which cannot run by keyboard yet:

- **Row Details, Move, Rename and Delete:** the command is in a closed menu, and nothing opens it.
- **Move selected and Delete selected:** the command is disabled until a file is selected, and the derived way selects none.
- **Go to folder:** Tab closes the menu before focus reaches the button that is modeled as its cancel command.

## Not covered yet

The suite does not test these behaviours, because neither `mesh.yaml` nor the model can declare them so far:

| Behaviour           | What a test has to show                                                                          | Missing (see below) |
| ------------------- | ------------------------------------------------------------------------------------------------ | ------------------- |
| Search              | Searching for a file's name shows that file, and it can be selected                              | 1, 2, 3, 4, 6       |
| Move                | A moved file is in the destination folder and no longer in the old one, also after coming back   | 1, 2, 3, 4, 5, 6    |
| Sort and filter     | Sorting keeps the current file; a type filter leads to a matching one                            | 1, 3, 6             |
| Cancel a bulk move  | After Cancel, the file is still selected. The `move-selected` return above covers only the focus | 3, 6                |
| Neighbouring row    | Moving from a row reaches the row beside it                                                      | 3, 6                |
| Effect of selecting | Select and Deselect change the checkbox of that file                                             | 6, 7                |

What is missing:

1. **Input values:** a Scenario cannot say what is typed or chosen, such as `Z–A` or `PDF`.
2. **Remembered values:** “search for the name of this file” or “return to the first folder”.
3. **Several Steps and a choice of member:** UJG Scenarios can order Steps, but the `scenario` resolver supports one. A Step cannot say which of several matching rows is meant.
4. **Assumed Conditions:** `current-search-completed` and `destination-available` cannot be observed, and nothing declares that a run may assume them.
5. **Different ways per layout:** on a phone, the navigation has to be expanded before a folder in the tree can be opened.
6. **Outcome checks:** `focus/restore` is the only check. Others would have to be declared under `checks:`, so that they also run on replay.
7. **Proof of an Effect:** the pinned UJG Effect names resources, but no Condition that shows that it happened. The suite reports such an Effect as unverified.

### Open: which keyboard route is expected

Both focus entries declare a canonical route and a fallback, but `mesh.yaml` cannot say which of them a run should use. Three cases are therefore not tested in a browser:

| Case                                                                        | What is missing                                                                                 |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| The canonical route works on its own                                        | A run stays green when the fallback had to step in, and a live run does not report it           |
| The canonical route misses, the page is unchanged, and the fallback goes on | A deliberately broken route such as `/broken-focus-order/`, where Tab leaves the expected order |
| The page may have changed, so the fallback is refused                       | A deliberately broken route such as `/changing-on-tab/`, where Tab changes the page             |

A possible setting, not implemented:

```yaml
materialisation:
  canonical: "@ux-app-patterns/focus/navigation-tree"
  fallback: "@ux-app-patterns/focus/materialisation-fallback"
  expected: fallback # canonical (default) | fallback | refused
```

To consider: `focus/invocations` searches the whole Graph, so each new entry would also find the seven dialogs that cannot run yet. Two entries would raise the suite from 20 to 38 runs, and the red ones from 14 to 28.

### Open: `tests/` is in the wrong place

[tests/invariants.spec.ts](tests/invariants.spec.ts) mostly checks rules of `packages/model-ujg`, for example that an ambiguous command is refused. An app must not verify a package that it depends on, so these tests should not stay here. Until that is decided, they run with `pnpm --filter @ux-app-patterns/file-manager test:invariants`.

| Tests                                                                                  | Where they belong                                                         |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Rules of the engine (most of the 18)                                                   | `packages/model-ujg`, with a small model and no app                       |
| Portrait navigation opens and closes; desktop has no collapse command                  | `mesh.yaml` and the model; not declarable yet                             |
| Opening a child folder and returning; tree navigation replaces only the browsed folder | Both: the rule in `packages/model-ujg`, the behaviour as in the row above |

To decide: whether `packages/model-ujg` may check these rules without a browser. Real timing, such as a pending state seen while the page still changes, would then only be exercised by the runs of `mesh.yaml`.

## Model

The model uses the [pinned UJG Editor's Draft](../../vendor/ujg-ed/README.md). Decisions that the files do not explain by themselves:

- **Navigation and browsing** are sibling Journeys, so opening the Folders panel does not affect the browsed folder. Navigation has two entries and no default; the one that is recognized is established.
- **Search** leads to `pending-contents`. The application, not the user, takes `search-completed`.
- **Filter, sort and paging** enter the row collection again. Targeting `established-contents`, which is already current, would establish nothing.
- **Dialogs** are invoked Journeys. Cancel resumes the source; Confirm enters the affected experience afresh. New folder has one Journey per source, because the results differ.
- **Go to folder** is an invoked Journey too, but not modal: a search can complete while it is open.
- **Name validation** is not topology. An unacceptable name keeps the dialog open and shows an error.
- **Plain Conditions** name rules that only the application knows, such as `destination-available`.

### Gaps in the pinned specification

- **Names with a variable part:** a locator cannot match “Move Report.pdf” against a message with an argument. The Move dialog is recognized, but not which file it concerns.
- **Instances:** members have no identity across replacement. An observed name narrows a choice but does not prove that it is the same file.
- **Exclusion:** a locator cannot say “not this name”. The ancestor breadcrumb therefore uses a CustomLocator.
- **Presence and absence together:** one binding cannot require a Contents region without rows. Recognize `established-contents` first, then `empty-contents`.
- **`owns`:** the relation is not defined. The model uses the WAI-ARIA meaning.
- **Subject of a bulk selection:** the model cannot bind the selected files to the command that acts on them.
