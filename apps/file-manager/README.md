# File Manager

A client-memory drive with nested folders, search, filter, sort, paging, selection, and move, rename, delete and undo. Reloading restores the fixtures.

| Route                    | Variant                                                                            |
| ------------------------ | ---------------------------------------------------------------------------------- |
| `/`                      | Computed tree properties, DOM-focus menus; activation keeps focus in the tree      |
| `/declared-tree/`        | Explicit tree levels, positions and set sizes                                      |
| `/navigation-tree/`      | Activating a link focuses the content heading                                      |
| `/active-descendant/`    | Menus keep focus on their container                                                |
| `/broken-focus-restore/` | Deliberate defect: closing a dialog does not return focus to the opener            |
| `/broken-focus-order/`   | Deliberate defect: Tab reaches the search box first, against the order of the page |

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

| Entries                                   | Resolver             | Where the way comes from |
| ----------------------------------------- | -------------------- | ------------------------ |
| `unselected-file*`, `cancelled-bulk-move` | `model-ujg/scenario` | A Scenario in the model  |
| `focus-restore`, `focus-restore-broken`   | `focus/invocations`  | Derived from the Graph   |
| `shortcuts`, `shortcuts-broken`           | `focus/invocations`  | Derived from the Graph   |
| `fallback`                                | `focus/invocations`  | Derived from the Graph   |

All but the Scenario entries search the whole Graph for dialogs and check that focus returns to the opener of each. The `-broken` ones do so on the defective route, so their paths complete with findings. They also declare how the keyboard route is derived (`materialisation:`):

- **`focus-restore`** walks to the command that leaves the dialog, canonically from the page structure, with a safe fallback. Only Go to folder is left by Escape, because no walk leads back to its button.
- **`shortcuts`** leaves every dialog and menu by Escape. It has no fallback: the shortcut has to work.
- **`fallback`** walks like `focus-restore`, but on `/broken-focus-order/`. Wherever Tab starts before the search box, the canonical route misses, and the fallback has to find the way. Without it, those runs are red.

The shortcuts of the row menu itself, Escape and the arrow keys of its submenu, are not tested, because the Graph has no Transitions for them.

Of the nine dialog returns, seven pass, by walking and by shortcut: the two of New folder, Go to folder, and Details, Move, Rename and Delete of a row. **The suite stays red** for the findings of the defective route, and for the other two, where the path that the Graph describes cannot be walked on the page:

- **Move selected and Delete selected:** the Graph offers them in every folder, but the page disables them until a file is selected.

## Not covered yet

The suite does not test these behaviours, because neither `mesh.yaml` nor the model can declare them so far:

| Behaviour        | What a test has to show                                                                        | Missing (see below) |
| ---------------- | ---------------------------------------------------------------------------------------------- | ------------------- |
| Search           | Searching for a file's name shows that file, and it can be selected                            | 1, 2, 4             |
| Move             | A moved file is in the destination folder and no longer in the old one, also after coming back | 1, 2, 3, 5          |
| Sort and filter  | Sorting keeps the current file; a type filter leads to a matching one                          | 1, 3                |
| Neighbouring row | Moving from a row reaches the row beside it                                                    | 3                   |

What is missing:

1. **Input values:** a Scenario cannot say what is typed or chosen, such as `Z–A` or `PDF`.
2. **Remembered values:** “search for the name of this file” or “return to the first folder”.
3. **More than one way:** the `scenario` resolver takes the one transition that leads from a Step to the next, and refuses if there is none or more than one. If both Steps have the same subject, only a transition that stays at the same member counts. A guarded transition counts only if the Step it leaves declares its Condition, which the run then assumes.
4. **Plain States:** a Step can only name a CompositeState, so none can stand for a pending search.
5. **Different ways per layout:** on a phone, the navigation has to be expanded before a folder in the tree can be opened.

The executed path is the evidence: each State on it was recognized by its Surface, and the observable Conditions of each Step were observed there. An Effect stays unverified, because the pinned UJG Effect names no Condition that shows that it happened.

### Which keyboard route was taken

A run prints when the canonical route failed and the fallback stepped in. `--report <file>` saves that, with every executed or replayed path and its findings. The suite does not state which route is expected.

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
- **A file row** is one State with two Surfaces, ticked and not ticked. Ticking is a self-transition, so the row stays the same.
- **Dialogs** are invoked Journeys. Cancel resumes the source; Confirm enters the affected experience afresh. New folder has one Journey per source, because the results differ.
- **A row's menu** and the dialogs it leads to are one invoked Journey, `file-actions`. Choosing an item closes the menu, so the dialog replaces it, and Cancel returns to the row that opened the menu. If an item invoked its dialog, Cancel would return to a menu that is closed.
- **The contents of Move and Delete** are Journeys that the row and the bulk commands share. The CompositeState around them has the Cancel, because `model-ujg` does not follow `fromExit` yet.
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
