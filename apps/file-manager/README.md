# File Manager

A client-memory drive with nested folders, contextual file actions, scoped search, filters, ordering, pagination, mixed selection and bulk move/delete. Each folder lists its own contents: immediate child folders, which open that folder, followed by the files directly in it. Cancel preserves membership; delete offers one-level undo. Reload starts fresh fixtures. File names are unique within each folder, not across the drive.

- `/`: computed tree properties and DOM-focus command menus; activation keeps focus in the tree.
- `/declared-tree/`: explicit tree levels, positions and set sizes.
- `/navigation-tree/`: link activation focuses the content heading; returning to the tree selects the current location.
- `/active-descendant/`: command menus and their submenus retain focus on their menu containers.

Every route uses the same domain operations. The header switches between two view modes, Drive overview and Browse files. Activating the mode already shown changes nothing, and Browse files returns to the last browsed folder, Documents at first. “Go to folder” is available in both modes and during a pending search; choosing a folder enters it afresh, even when it is the current one, and abandons the pending search. Folder rows, the tree, ancestor breadcrumbs and “Go to folder” are real fragment links to the same folder experience. The current breadcrumb is non-interactive. Search matches folder and file names in the current folder; a type filter keeps matching files only; folders precede files in either name order; pagination counts both. A pending search replaces the previous rows, count and empty message with a progress status, and disables every command that depends on a result until that result is applied: filter, order, select all, Move selected, Delete selected, New folder and Undo delete; an empty folder and an empty result are stated differently. Only files are selectable. Selected files that the current page, search or filter hides stay selected, and the selection status reports them as hidden; bulk operations and their dialogs include them. Select All cycles through all, none and the last partial selection on the visible page. Undo restores the latest deleted batch after any conflicting file name is resolved. Duplicate names within a destination are rejected.

From the repository root:

```sh
# Develop or inspect the app manually in a browser
pnpm --filter @ux-app-patterns/file-manager dev

# Build, type-check, and validate the UJG model
pnpm --filter @ux-app-patterns/file-manager build
pnpm --filter @ux-app-patterns/file-manager check
.venv/bin/python - <<'PY'
from scripts.validate_models import ROOT, validate_app
validate_app(ROOT / "apps/file-manager")
PY

# Run the suite in apps/file-manager/mesh.yaml via the CLI
pnpm mesh apps/file-manager/mesh.yaml --list
pnpm mesh apps/file-manager/mesh.yaml --serve apps/file-manager/dist --headed --test moved-file
pnpm mesh apps/file-manager/mesh.yaml --serve apps/file-manager/dist --materialise --replay
pnpm mesh apps/file-manager/mesh.yaml --serve apps/file-manager/dist --replay

# Or target an already-running dev server
pnpm mesh apps/file-manager/mesh.yaml --base-url http://localhost:4321/ --headed --test searched-file
```

Automated E2E and materialisation tests live in `packages/host/tests` (`pnpm --filter @ux-app-patterns/host test:e2e`).

The model uses Core, Graph, Surface, Localization, Observability, Conditions and Effect from the [pinned ED revision](../../vendor/ujg-ed/README.md).

- **Browser:** navigation and folder browsing are sibling Journeys. Navigation has two entries without a default: collapsed (Folders button with `expanded=false`) or exposed (panel containing the tree and storage meter). Opening or closing the panel changes only the navigation State. Opening a tree item takes the existing CompositionTransition to `entry-browse`, retaining the navigation occurrence. Creating a folder no longer opens the navigation panel automatically; it is still revealed in the tree when the panel is opened.
- **Folder:** each folder is a composite of two co-present Journeys. `controls` holds Search, Clear search and Clear selection, and stays current throughout. `contents` is either `pending-contents` or `established-contents`, never both.
- **Pending and established** are told apart by the busy state of the Contents region. The “Searching…” status sits outside that region, so it can be announced while the region is busy.
- **Established contents** are a composite of `view-controls`, which holds filter, order, paging, select all, bulk operations, New folder and Undo delete, and `content-rows`. A dialog can therefore only be invoked from established contents, and no search can complete behind it.
- **Rows:** `folder-contents` is one StateCollection with folder rows, file rows and an empty State. Entering it establishes a concrete row or, only when the established contents have no rows, `empty-contents`.
- **Commands** belong to the State where the user acts. Folder rows open; file rows select, inspect, move, rename, delete and archive; the controls search, filter, sort, page and select.
- **Search and Clear search** are CompositionTransitions with a Command: the controls stay current and the contents become pending. `search-completed` is an ApplicationTransition to the established contents: the application owns the search and takes it when the latest one completes. A consumer has nothing to invoke; it recognizes the established contents.
- **Filter, sort and paging** are CompositionTransitions to the entry of the row collection. Targeting `established-contents`, which is already current, would retain it and establish nothing.
- **View modes** are the two existing Transitions between `browser` and `overview`. Only the unpressed button offers one, so there is no self-transition for the mode already shown.
- **Go to folder** is an invoked Journey over the StateCollection `folder-options`. `overview` and `folder-controls` share one InvokingTransition. Dismissing the menu reaches the exit and resumes the source; choosing an option enters `entry-browse-from-folder-chooser`. The menu is not modal, so a search can complete while it is open.
- **Opening a folder row** enters `entry-child-folder`, the folder the row represents. Confirming a dialog enters `entry-browse`, the current folder.
- **Selection:** selecting and deselecting are self-transitions of one file row whose Command bindings require an unchecked or checked checkbox; `selected-file` and `unselected-file` ObservableConditions describe Scenario Step and effect verification states. A selected file that the view hides is not a row of the collection. The visible “N selected · M hidden” status is observable as `surface-selection-status`.
- **Name validation** is interaction behaviour, not topology. Create and Rename stay enabled. An unacceptable name leaves the dialog State and the data unchanged and shows an error, which clears as soon as the name is corrected. `folder-name-available` and `name-available` are prerequisites of the successful commit. They are separate from the observable `invalid` property, which an untouched empty input does not expose.
- **Dialogs** are invoked Journeys. Cancel or Close reaches their only exit and resumes the source. Confirm is an OutgoingTransition that enters the affected experience afresh, even though the page, query and filter stay as they are. Creating a folder has one Journey per source, because the results differ: the folder contents or the drive overview.

The application alone decides which files a command affects, which folder a re-entry shows, and whether a proposed name, destination or undo batch conflicts. Plain Conditions name such unobservable rules without defining them, while control enablement and checked state live on Command ObservationBindings. Effects describe outcomes that recognizing a State does not prove. Opening a file menu and moving focus stay below Graph.

### Recognition limits

Locators use only semantics the application exposes to assistive technology. Dialogs, row menus and the folder region have names that contain a file or folder name, so they are recognized by a distinctive object they own, such as the Destination field. Commands are scoped to the dialog, row, menu or control group they belong to.

Specification gaps at the pinned revision:

- **Names with a variable part.** Localization can declare `argumentNames`, but no module defines how a computed name such as “Move Report.pdf” matches a message with arguments. Locators therefore recognize the Move dialog but not which file it concerns.
- **Instance recognition.** The browsed folder member is recognized by the current item of the breadcrumb list, independently of navigation. The item is keyed by its actual folder path in the application markup, so opening a different folder replaces it. The breadcrumb, tree items and folder chooser expose the full folder path as their accessible name; the resolver can express the intended destination using that observed name, but it does not serve as a core identity key. Its folder-controls child State is recognized in the separate contents region. Locators identify these objects and declare their own `contextLocators`; no added instance-key property or accessible-name identity policy is used. Members use their live object references and cannot establish persistence across replacement.
- **Exclusion.** A locator cannot say “not this name”. The ancestor breadcrumb command uses a CustomLocator excluding the overview link; the pinned ED cannot express that exclusion by an accessible locator alone. It is an actual member transition of the browsed folder collection. The tree has its own command and uses accessible locators.
- **Presence and absence together.** One binding cannot require both an established Contents region and no rows in it. `binding-empty-contents` states only the absence, which also holds during a search. Recognize `established-contents` first, then its empty child State.
- **Meaning of `owns`.** Observability suggests the relation name without defining it. The model uses the WAI-ARIA sense, in which an element owns its descendants.

One ambiguity belongs to the application: New folder opens the same dialog from a folder and from the drive overview, and the modal dialog hides the page behind it. `folder-name` and `top-folder-name`, with their Create and Cancel commands, have the same evidence. Only the InvokingTransition that was taken tells them apart.

On narrow screens the Folders disclosure has a stable accessible name, exposes its expanded state and controls the actual panel. On wide screens the panel is always exposed and the disclosure is absent. The same Graph represents both experiences. An unspecified child entry is established only when exactly one declared entry is recognized, on entry or re-entry into its composite. The root Journey still requires a default entry to open its client. The close relationship is structurally offered whenever the panel is exposed; without the expanded Folders button it has no Command affordance and is refused before interaction. ObservableCondition belongs to Scenario Steps rather than transitions, so no transition guard is needed. This is not a device rule in the core.

### Generated materialisation

The demos use the resolver's semantic intent, the Graph Command and its ObservationBindings to derive gestures. No authored Operability sequence is required for a visible command. Folder row, tree, overview and chooser commands expose their own affordances. The selected folder is recognized through its existing locator after the action. An explicit command-object choice entering a collection must also specify the intended member choice; recognition of the old folder is not success. Retention is decided only after that destination is recognized. For example, move-and-revisit remembers the original observed folder path as intent, chooses the matching tree command, and explicitly requires that destination after activation. It does not retain an obsolete element reference or establish member continuity across visits.

Selection addition and removal have fixture-level effect verifiers using the modeled ObservableConditions. The core merely calls the verifier and reports its outcome; it does not interpret file-manager effects. A declared effect without a verifier is explicitly reported as unverified, including membership change: seeing a row with the same name in another folder does not prove file identity.

`searched-file` and `moved-file` each run with pointer and keyboard in `apps/file-manager/mesh.yaml`. The same resolver selects the same modeled relationships and reads the search value from a recognized file. Pointer reaches the text control by hover and click; keyboard reaches it by actual focus movement. Both edit text using keyboard input and verify the resulting value. The search must actually recognize Pending and then the results; the application transition performs no gesture. The trace lists each focus-moving key, the object reached and the generated mutation. These are execution records, not authored Operability documents.

Keyboard generation covers forward and reverse Tab traversal, up/down moves between focused items in the same vertical tree or menu, and activation by Enter or Space. A target that cannot be reached by this route is refused. It does not claim complete canonical APG coverage, active-descendant navigation, shortcut support, or keyboard mutation of native selects. Pointer selection of native options still uses the existing Playwright selection operation.

Touch is a concrete profile of the standard UJG pointer modality, not a new term in UJG. The `searched-file-portrait` and `moved-file-portrait` runs use the same model and resolvers in a touch-enabled 390 × 844 phone viewport, with tap and keyboard (simulating an attached keyboard). The same Scenario also establishes an unselected file with the navigation collapsed. Search never opens navigation; the move resolver explicitly takes expand, open folder and collapse when returning through the tree on the narrow layout. No materialiser reveals an unavailable command on its own.

Tap generates real touch activation, with no hover or mouse activation; text editing uses browser input after the tap has focused the field. The browser may scroll the target into view. This does not reproduce an OS soft keyboard, swipes or a canonical touch scrolling path. Touch adjacency remains unsupported. Live viewport changes during a run are not modeled by this example.

The Graph still describes Details and the other row-menu commands. Revealing a closed menu, authored canonical materialisations and fallback are deferred. A command that is not available is refused without interaction, not approximated by a fixture script. The neighboring-file demonstration selects the neighboring file and cancels its directly available Move dialog, preserving the invocation-return check.

### Portable execution & replay

`pnpm demo:materialisation` (or `pnpm mesh apps/file-manager/mesh.yaml --serve apps/file-manager/dist --materialise --replay`) generates one `Materialisation` JSON artifact per configured file-manager run in `.materialisations/`, closes its discovery session, and replays each saved file in a fresh session. Add `--headed` to watch in a visible browser. To replay existing artifacts without discovering another route, use `pnpm mesh apps/file-manager/mesh.yaml --serve apps/file-manager/dist --replay` (the file-manager must have been built). The replay API itself (`@ux-app-patterns/runner`) needs only an executor and the artifact.

Each relationship identifies its modeled source and recognized destination, with pre- and post-observations and actual physical steps. Move kinds are platform-neutral (including focus moves), activation uses the concrete modality profile, and MutationStep carries the actual input value. The search Pending observation is required while input is being performed or immediately afterwards; the subsequent ApplicationTransition has no input. Ambiguous targets are refused, not re-selected. Indistinguishable custom-locator tiles remain a live-only demonstration; an explicitly unique CustomLocator can be executed from JSON.

The JSON is a consumer execution artifact, **not** a canonical/fallback Operability declaration. It contains neither element references nor Frame snapshots. Concrete observed names narrow locators; they do not prove member identity across sessions. A verified effect includes its own modeled observation requirements; unverified effects and assumed Conditions are reported separately. Arbitrary resolver assertions and effect callbacks are not serialized into executable code. A verifier that cannot produce modeled observation requirements is not portable in this checkpoint.

Changing a viewport, locale, fixture or application may invalidate a materialisation. Execution checks each captured requirement and fails at the relationship that no longer works; it never consults a resolver to repair a saved route. No support for authored Operability, canonical/fallback publication, external effect providers, or Journey Mesh integration is claimed here.
