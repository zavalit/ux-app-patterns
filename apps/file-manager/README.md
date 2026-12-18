# File Manager

A client-memory drive with nested folders, contextual file actions, scoped search, filters, ordering, pagination, mixed selection and bulk move/delete. Cancel preserves membership; delete offers one-level undo. Reload starts fresh fixtures.

- `/`: computed tree properties and DOM-focus command menus; activation keeps focus in the tree.
- `/declared-tree/`: explicit tree levels, positions and set sizes.
- `/navigation-tree/`: link activation focuses the content heading; returning to the tree selects the current location.
- `/active-descendant/`: command menus and their submenus retain focus on their menu containers.

Every route uses the same domain operations. “Go to folder” is a navigation menu of real fragment links. Search applies to the current folder. Select All cycles through all, none and the last partial selection on the visible page. Undo restores the latest deleted batch after any conflicting file name is resolved. Duplicate names within a destination are rejected.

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

The model uses Core, Graph, Surface, Localization, Observability, Conditions and Effect from the existing [pinned ED revision](../../vendor/ujg-ed/README.md). Folder members are composites containing a file journey and file collection; contextual locators distinguish repeated names. Stable form controls recognize each dialog independently of its changing file name. Ordinary folder member transitions retain the browsing Journey. Drive overview leaves the browser composite; Browse files re-enters it and initializes a fresh browsing child. The browser tests verify retained/replaced UI contexts and persistent data, not a future resolver's internal occurrence IDs. Creation and details use invocation/return; mutating dialogs use child exits so a removed file returns to the current listing. Keyboard focus movements and popup traversal are not semantic progression. No Runtime/Mapping trace or resolver is implemented; the pinned Graph invocation semantics are modeled without claiming runtime mapping support.
