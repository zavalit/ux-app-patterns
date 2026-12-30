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
| `/broken-search/`        | Deliberate defect: a search completes, but the contents ignore it                  |
| `/broken-filter/`        | Deliberate defect: the type can be chosen, but the contents ignore it              |
| `/broken-sort/`          | Deliberate defect: the order can be chosen, but the contents ignore it             |

## Commands

From the repository root:

```sh
pnpm --filter @ux-app-patterns/file-manager dev
pnpm --filter @ux-app-patterns/file-manager build
pnpm --filter @ux-app-patterns/file-manager check
```

`pnpm mesh --help` lists all options of Mesh.

### Run the suite

Mesh runs against an application that is already available. It does not start or stop one. Serve the build in one terminal:

```sh
pnpm --filter @ux-app-patterns/file-manager build
pnpm --filter @ux-app-patterns/file-manager preview
```

Then run the suite in another, as often as needed:

```sh
# Every entry of mesh.yaml
pnpm mesh:file-manager

# One entry, in a visible browser
pnpm mesh:file-manager --headed --test unselected-file

# The same suite against a deployment, a CI preview or any other server
pnpm mesh:file-manager --base-url "$PREVIEW_URL"
```

Without `--base-url`, the suite uses `http://localhost:4321/`, the address of `preview`.

These commands start `preview` themselves and stop it afterwards. They take no further options:

| Command                                                | What it runs                            | Builds first |
| ------------------------------------------------------ | --------------------------------------- | ------------ |
| `pnpm mesh:file-manager:local`                         | Every entry, live                       | Yes          |
| `pnpm demo:propagation`                                | Every entry, live, in a visible browser | Yes          |
| `pnpm demo:materialisation`                            | Every entry, materialised and replayed  | Yes          |
| `pnpm --filter @ux-app-patterns/file-manager test:e2e` | Every entry, live and then replayed     | No           |

**Stop `dev` before using them.** It has the same port as `preview`, 4321. If the port is taken, Astro moves `preview` to the next one without failing, and the suite tests whatever is on 4321.

### Let Mesh build and serve the app

```sh
pnpm mesh:file-manager:provisioned
```

[mesh.provisioned.yaml](mesh.provisioned.yaml) runs `unselected-file` like `mesh.yaml`, but gets the address from two preparations of its own:

| Preparation   | Component                            | What it does                                                                     |
| ------------- | ------------------------------------ | -------------------------------------------------------------------------------- |
| `site`        | [prepare/build.ts](prepare/build.ts) | Runs `pnpm build` and publishes the Git revision it built as `source.json`       |
| `application` | [prepare/serve.ts](prepare/serve.ts) | Serves that build with Vite on a free port, and stops when the journeys are done |

It needs no server and no free port 4321. It does replace `dist`, so do not run it twice at the same time, or while a `preview` of the same build is being tested.

### Run it on Linux and Windows too

A run on macOS alone is not enough. The suite also has to run on Linux and on Windows, because the open list of a native select differs: on macOS it is a system menu that gets no keys from Playwright, so choosing an option in the open list by keyboard can only be tested on the other two.

| Platform | State                                                                                        |
| -------- | -------------------------------------------------------------------------------------------- |
| macOS    | The whole suite runs. An option that one letter does not reach is red by keyboard            |
| Linux    | Only `search-then-filter-keyboard` and `sort-within-media-keyboard` have been run, both pass |
| Windows  | Not run yet                                                                                  |

No CI does this yet, and the commands above have not been tried on Windows.

## Test suite

[mesh.yaml](mesh.yaml) and the model declare everything the suite tests. There are no scripts behind it: every `use:` names a module of a package in the `devDependencies` of [package.json](package.json). Only [mesh.provisioned.yaml](mesh.provisioned.yaml) also names modules of this app, and those prepare the application without taking part in the journeys. A resolver finds the way through the Graph:

| Entries                                     | Resolver             | Where the way comes from |
| ------------------------------------------- | -------------------- | ------------------------ |
| `unselected-file*`, `cancelled-bulk-move`   | `model-ujg/scenario` | A Scenario in the model  |
| `search-then-filter*`, `sort-within-media*` | `model-ujg/scenario` | A Scenario in the model  |
| `focus-restore`, `focus-restore-broken`     | `focus/invocations`  | Derived from the Graph   |
| `shortcuts`, `shortcuts-broken`             | `focus/invocations`  | Derived from the Graph   |
| `fallback`                                  | `focus/invocations`  | Derived from the Graph   |

### Search, filter and order

The Scenario says what the user intends, the journey of the suite says what is entered (`transitionValues`), and only what is observed afterwards counts as evidence:

- **`search-then-filter`** searches for `Report` and then restricts the type to `Text`. The contents have to be pending in between. At the end the search box holds `Report`, the type is `Text`, and the established contents say that nothing matches. If the page ignored the search, `Notes.txt` would be left; if it ignored the type, `Report.pdf` would be. Both files are in the folder from the start, so `Report.pdf` being shown after the search does not prove that the search was applied. Only the last Step does.
- **`sort-within-media`** opens `#Media` and sorts from Z to A. `Transcript.txt`, a file of the second page, has to come to the first. This is one consequence of the order: it verifies neither the complete order nor how to get to Media.

Their `-broken` entries run the same Scenarios on the defective routes, so they have to be red.

Both also run by keyboard and by touch, as `-keyboard` and `-touch`. Scenario, model and values are the same. Only the executor differs, and the keyboard entries name how the route is derived. By pointer and touch, the option of a select is set directly after the control is activated, because the browser's own list is not part of the page. By keyboard, the control is reached with Tab. Then a letter chooses the option if it leads there at once, as `T` and `Z` do here. Otherwise the list is opened, walked and committed, so that the page is told of one choice only. The latter [cannot be tested on macOS](#run-it-on-linux-and-windows-too).

**One value for each transition:** a journey binds one value to a transition, wherever a path takes it. A Scenario that searches for two terms cannot be expressed. The value is a text or a `MessageMeta` of the model; other resources are refused.

**Observing the opening is not supported:** a Scenario is refused if observable Conditions of its first Step already hold where the Journey opens. No relationship leads there, so a replay would not check them. A first Step that still has to choose a row, as in `unselected-file`, records its Conditions with that choice. Plain Conditions, which say how the Step is left, are no problem.

**The pending search is short:** the page shows it for 180 ms, and one look at it takes about 70 ms on an idle machine. With several browsers running at once, a run can miss it and turn red with “The temporary destination was not observed”. It never passes without having seen it.

### Dialog returns

All but the Scenario entries search the whole Graph for dialogs and check that focus returns to the opener of each. The `-broken` ones do so on the defective route, so their paths complete with findings. They also declare how the keyboard route is derived (`materialisation:`):

- **`focus-restore`** walks to the command that leaves the dialog, canonically from the page structure, with a safe fallback. Only Go to folder is left by Escape, because no walk leads back to its button.
- **`shortcuts`** leaves every dialog and menu by Escape. It has no fallback: the shortcut has to work.
- **`fallback`** walks like `focus-restore`, but on `/broken-focus-order/`. Wherever Tab starts before the search box, the canonical route misses, and the fallback has to find the way. Without it, those runs are red.

The shortcuts of the row menu itself, Escape and the arrow keys of its submenu, are not tested, because the Graph has no Transitions for them.

Of the nine dialog returns, seven pass, by walking and by shortcut: the two of New folder, Go to folder, and Details, Move, Rename and Delete of a row. **The suite stays red** for the defective routes, and for the other two, where the path that the Graph describes cannot be walked on the page:

- **Move selected and Delete selected:** the Graph offers them in every folder, but the page disables them until a file is selected.

## Not covered yet

The suite does not test these behaviours, because neither `mesh.yaml` nor the model can declare them so far:

| Behaviour        | What a test has to show                                                                        | Missing (see below) |
| ---------------- | ---------------------------------------------------------------------------------------------- | ------------------- |
| Search           | The file that was found can be selected, and it is the one searched for                        | 1                   |
| Move             | A moved file is in the destination folder and no longer in the old one, also after coming back | 1, 2, 3             |
| Sort             | Sorting keeps the current file; the whole order is right                                       | 1, 2                |
| Neighbouring row | Moving from a row reaches the row beside it                                                    | 2                   |

What is missing:

1. **Remembered values:** “search for the name of this file” or “return to the first folder”.
2. **More than one way:** the `scenario` resolver takes the one transition that leads from a Step to the next, and refuses if there is none or more than one. A Step says which one is meant by declaring its Condition, which the run then assumes; a transition whose Condition is not declared is no way. Without a declared Condition, if both Steps have the same subject, only a transition that stays at the same member counts.
3. **Different ways per layout:** on a phone, the navigation has to be expanded before a folder in the tree can be opened.

The executed path is the evidence: each State on it was recognized by its Surface, and the observable Conditions of each Step were observed there. An Effect stays unverified, because nothing in the suite verifies what it produces or consumes, and the model names no Artifact that a verifier could be bound to.

### Which keyboard route was taken

A run prints when the canonical route failed and the fallback stepped in. Every execution automatically publishes one outcome per scope (including executed or replayed steps, canonical failures and check results) and optional traces under `.mesh/runs/<executionId>/`, each next to its schema or format. The suite does not state which route is expected.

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
