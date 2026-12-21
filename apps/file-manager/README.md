# File Manager

A client-memory drive with nested folders, contextual file actions, scoped search, filters, ordering, pagination, mixed selection and bulk move/delete. Each folder lists its own contents: immediate child folders, which open that folder, followed by the files directly in it. Cancel preserves membership; delete offers one-level undo. Reload starts fresh fixtures, in which every file has its own name.

- `/`: computed tree properties and DOM-focus command menus; activation keeps focus in the tree.
- `/declared-tree/`: explicit tree levels, positions and set sizes.
- `/navigation-tree/`: link activation focuses the content heading; returning to the tree selects the current location.
- `/active-descendant/`: command menus and their submenus retain focus on their menu containers.

Every route uses the same domain operations. Folder rows, the tree, the breadcrumb and “Go to folder” are real fragment links to the same folder experience. Search matches folder and file names in the current folder; a type filter keeps matching files only; folders precede files in either name order; pagination counts both. A pending search keeps the previous rows, marked busy, and never reports emptiness; an empty folder and an empty result are stated differently. Only files are selectable. Selected files that the current page, search or filter hides stay selected, and the selection status reports them as hidden; bulk operations and their dialogs include them. Select All cycles through all, none and the last partial selection on the visible page. Undo restores the latest deleted batch after any conflicting file name is resolved. Duplicate names within a destination are rejected.

From the repository root:

```sh
pnpm --filter @ux-app-patterns/file-manager build
pnpm --filter @ux-app-patterns/file-manager check
.venv/bin/python - <<'PY'
from scripts.validate_models import ROOT, validate_app
validate_app(ROOT / "apps/file-manager")
PY
```

The app has no browser tests at the moment.

The model uses Core, Graph, Surface, Localization, Observability, Conditions and Effect from the [pinned ED revision](../../vendor/ujg-ed/README.md).

- **Folder:** each folder is a composite of two co-present Journeys. `controls` holds the search, filter, order, page and selection controls. `contents` holds the rows.
- **Rows:** `folder-contents` is one StateCollection with folder rows, file rows and an empty State. Entering it establishes a concrete row or, only when the application states emptiness, `empty-contents`. A pending search is neither.
- **Commands** belong to the State where the user acts. Folder rows open; file rows select, inspect, move, rename, delete and archive; the controls search, filter, sort, page and run bulk operations.
- **Search, filter, sort and paging** are CompositionTransitions: the controls stay current and the contents are established again.
- **Opening a folder row** uses an EntrySelector, because the destination depends on the row. The row’s link address identifies the folder; the application supplies one entry of the `browse` Journey per folder when the transition is taken, so no folder name is written into the Graph. Confirming a dialog keeps a fixed entry and re-enters the current folder.
- **Selection:** selecting is a self-transition of one file row, guarded by the `selected-file` and `unselected-file` ObservableConditions. A selected file that the view hides is not a row of the collection. The visible “N selected · M hidden” status is observable as `surface-selection-status`.
- **Dialogs** are invoked Journeys. Cancel or Close reaches their only exit and resumes the source. Confirm is an OutgoingTransition that enters the affected experience afresh, even though the page, query and filter stay as they are. Creating a folder has one Journey per source, because the results differ: the folder contents or the drive overview.

The application alone decides which files a command affects, which folder a re-entry shows, and what the query, filter and page are. Plain Conditions name such rules without defining them. Effects describe outcomes that recognizing a State does not prove. Opening a menu and moving focus stay below Graph.
