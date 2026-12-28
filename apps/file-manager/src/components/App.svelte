<script lang="ts">
  import { onMount, tick } from "svelte";
  import Shell from "@ux-app-patterns/design-system/shell";
  import MenuButton from "@ux-app-patterns/design-system/menu-button";
  import styles from "./App.module.css";
  import Button from "@ux-app-patterns/design-system/button";
  import Icon from "@ux-app-patterns/design-system/icon";
  import s from "@ux-app-patterns/design-system/layout.module.css";
  import FolderArt from "./FolderArt.svelte";
  import FolderTree from "./FolderTree.svelte";
  import FileList, { entryName, type Entry } from "./FileList.svelte";
  import { freshFiles, initialFolders } from "../fixtures";
  let {
    activeDescendant = false,
    declared = false,
    navigationTree = false,
    brokenFocusRestore = false,
    brokenFocusOrder = false,
    brokenSearch = false,
    brokenFilter = false,
    brokenSort = false,
  }: {
    activeDescendant?: boolean;
    declared?: boolean;
    navigationTree?: boolean;
    /** Deliberate defect: a closed dialog never gives focus back to its opener. */
    brokenFocusRestore?: boolean;
    /** Deliberate defect: Tab reaches the search box first, against the order of the page. */
    brokenFocusOrder?: boolean;
    /** Deliberate defect: a search completes, but the contents ignore it. */
    brokenSearch?: boolean;
    /** Deliberate defect: the type can be chosen, but the contents ignore it. */
    brokenFilter?: boolean;
    /** Deliberate defect: the order can be chosen, but the contents ignore it. */
    brokenSort?: boolean;
  } = $props();
  let files = $state(freshFiles()),
    folders = $state([...initialFolders]),
    folder = $state("Documents"),
    overview = $state(false),
    selected = $state<number[]>([]),
    query = $state(""),
    appliedQuery = $state(""),
    filter = $state("All"),
    ascending = $state(true),
    page = $state(0),
    loading = $state(false);
  let folderNavOpen = $state(false),
    revealFolder = $state("");
  let action = $state(""),
    subject = $state(0),
    name = $state(""),
    destination = $state(""),
    message = $state(""),
    submissionAttempted = $state(false),
    undoFiles = $state<ReturnType<typeof freshFiles>>([]),
    subjects = $state<number[]>([]),
    lastPartial = $state<number[]>([]);
  let dialog: HTMLDialogElement,
    heading = $state<HTMLHeadingElement>(),
    invoker: HTMLElement | null = null,
    timer: ReturnType<typeof setTimeout>;
  const parentOf = (path: string) => path.split("/").slice(0, -1).join("/");
  const breadcrumbs = $derived(
    folder.split("/").map((name, i, parts) => ({
      name,
      path: parts.slice(0, i + 1).join("/"),
    })),
  );
  const itemsIn = (path: string) =>
    folders.filter((f) => parentOf(f) === path).length +
    files.filter((f) => f.folder === path).length;
  let counts = $derived(
    Object.fromEntries(folders.map((f) => [f, itemsIn(f)])),
  );
  let used = $derived(files.reduce((sum, f) => sum + f.size, 0));
  // The current folder's own contents: immediate child folders and the files directly in it.
  let contents = $derived<Entry[]>([
    ...folders
      .filter((f) => parentOf(f) === folder)
      .map((path) => ({
        kind: "folder" as const,
        path,
        name: path.split("/").at(-1)!,
        items: counts[path],
      })),
    ...files
      .filter((f) => f.folder === folder)
      .map((file) => ({ kind: "file" as const, file })),
  ]);
  // Folders precede files in both orders; names order each group.
  let matches = $derived(
    contents
      .filter(
        (entry) =>
          (brokenSearch ||
            entryName(entry)
              .toLowerCase()
              .includes(appliedQuery.toLowerCase())) &&
          (brokenFilter ||
            filter === "All" ||
            (entry.kind === "file" && entry.file.kind === filter)),
      )
      .sort(
        (a, b) =>
          (a.kind === b.kind ? 0 : a.kind === "folder" ? -1 : 1) ||
          (ascending || brokenSort ? 1 : -1) *
            entryName(a).localeCompare(entryName(b), "en"),
      ),
  );
  // A pending search has no established rows; the previous result is not shown for it.
  let visibleEntries = $derived(
      loading ? [] : matches.slice(page * 4, page * 4 + 4),
    ),
    visible = $derived(
      visibleEntries.flatMap((entry) =>
        entry.kind === "file" ? [entry.file] : [],
      ),
    ),
    current = $derived(files.find((f) => f.id === subject)),
    targets = $derived(files.filter((f) => subjects.includes(f.id))),
    recalled = $derived(
      lastPartial.filter((id) => visible.some((f) => f.id === id)),
    ),
    willRecall = $derived(
      !!visible.length &&
        !visible.some((f) => selected.includes(f.id)) &&
        !!recalled.length,
    ),
    undoConflict = $derived(
      undoFiles.some(
        (deleted) =>
          files.some(
            (f) => f.folder === deleted.folder && f.name === deleted.name,
          ) || folders.includes(deleted.folder + "/" + deleted.name),
      ),
    ),
    moveConflict = $derived(
      targets.some(
        (target) =>
          files.some(
            (f) =>
              f.folder === destination &&
              f.name === target.name &&
              !subjects.includes(f.id),
          ) || folders.includes(destination + "/" + target.name),
      ),
    );
  // Whether the name is acceptable now. The dialog shows it only after a failed submission.
  let nameError = $derived.by(() => {
    if (action !== "Rename" && action !== "New folder") return "";
    const value = name.trim();
    if (!value) return "Enter a name.";
    if (value === "." || value === ".." || /[/\\\\\u0000-\u001f]/.test(value))
      return "Use a name without slashes or control characters; . and .. are not valid names.";
    if (
      action === "New folder" &&
      overview &&
      ["overview", "content"].includes(value)
    )
      return "This name is reserved. Choose another name.";
    const parent = overview ? "" : folder;
    if (
      folders.includes(parent ? parent + "/" + value : value) ||
      files.some(
        (f) =>
          f.folder === parent &&
          f.name === value &&
          (action !== "Rename" || f.id !== subject),
      )
    )
      return "A file or folder with this name already exists here.";
    return "";
  });
  let shownNameError = $derived(submissionAttempted ? nameError : "");
  function navigate() {
    let decoded;
    try {
      decoded = decodeURIComponent(location.hash.slice(1));
    } catch {
      decoded = "Documents";
    }
    if (decoded === "content") return;
    dialog?.close();
    overview = decoded === "overview";
    // The overview keeps the last browsed folder, so that Browse files returns to it.
    if (!overview) folder = folders.includes(decoded) ? decoded : "Documents";
    selected = [];
    lastPartial = [];
    page = 0;
    query = "";
    appliedQuery = "";
    filter = "All";
    message = "";
    loading = false;
    clearTimeout(timer);
  }
  // The mode that is already shown stays exactly as it is.
  function show(drive: boolean) {
    if (drive !== overview)
      location.hash = drive ? "overview" : encodeURIComponent(folder);
  }
  // Choosing the folder already in the address changes no fragment, so it is entered afresh here.
  function enterCurrent(path: string) {
    if (location.hash === "#" + encodeURIComponent(path)) navigate();
  }
  onMount(() => {
    heading = document.querySelector("main h1") as HTMLHeadingElement;
    heading?.setAttribute("tabindex", "-1");
    navigate();
    // A folder row or breadcrumb link that navigated away is gone; continue at the new folder's heading.
    const changed = async () => {
      navigate();
      await tick();
      if (!document.activeElement || document.activeElement === document.body)
        heading?.focus();
    };
    window.addEventListener("hashchange", changed);
    return () => {
      window.removeEventListener("hashchange", changed);
      clearTimeout(timer);
    };
  });
  // Selected files the current view does not show stay selected and are reported as hidden.
  let hiddenSelected = $derived(
    loading
      ? 0
      : selected.filter((id) => !visible.some((f) => f.id === id)).length,
  );
  function select(id: number) {
    selected = selected.includes(id)
      ? selected.filter((x) => x !== id)
      : [...selected, id];
    const partial = visible
      .filter((f) => selected.includes(f.id))
      .map((f) => f.id);
    if (partial.length && partial.length < visible.length)
      lastPartial = partial;
  }
  function selectPage() {
    const onPage = visible.filter((f) => selected.includes(f.id));
    const remembered = lastPartial.filter((id) =>
      visible.some((f) => f.id === id),
    );
    const next =
      onPage.length === visible.length
        ? []
        : !onPage.length && remembered.length
          ? remembered
          : visible.map((f) => f.id);
    selected = [
      ...selected.filter((id) => !visible.some((f) => f.id === id)),
      ...next,
    ];
  }
  async function open(
    a: string,
    id = 0,
    trigger: HTMLElement | null = document.activeElement as HTMLElement,
  ) {
    if (a === "Archive") {
      const file = files.find((f) => f.id === id);
      if (file) {
        if (
          file.folder === "Archive" ||
          files.some((f) => f.folder === "Archive" && f.name === file.name) ||
          folders.includes("Archive/" + file.name)
        )
          return;
        file.folder = "Archive";
        page = Math.min(page, Math.max(0, Math.ceil(matches.length / 4) - 1));
        selected = selected.filter((x) => x !== id);
        message = "Moved " + file.name + " to Archive";
        await tick();
        heading?.focus();
      }
      return;
    }
    action = a;
    subject = id;
    // Creating a folder concerns no files, whatever is selected.
    subjects = id ? [id] : a === "New folder" ? [] : [...selected];
    submissionAttempted = false;
    name = a === "Rename" ? (files.find((f) => f.id === id)?.name ?? "") : "";
    destination =
      folders.find(
        (f) =>
          f !== folder &&
          !targets.some((target) => folders.includes(f + "/" + target.name)) &&
          !files.some(
            (existing) =>
              existing.folder === f &&
              targets.some((target) => target.name === existing.name),
          ),
      ) ?? "";
    invoker = trigger;
    await tick();
    dialog.showModal();
  }
  async function dismiss() {
    dialog.close();
    await tick();
    if (
      !brokenFocusRestore &&
      invoker?.isConnected &&
      !(invoker instanceof HTMLButtonElement && invoker.disabled)
    )
      invoker.focus();
    else heading?.focus();
  }
  async function commit() {
    if (
      nameError ||
      (action === "Move" &&
        (!folders.includes(destination) ||
          destination === folder ||
          moveConflict)) ||
      ((action === "Move" || action === "Delete") && !targets.length)
    ) {
      submissionAttempted = true;
      return;
    }
    const file = current;
    if (action === "Move" && targets.length && !moveConflict) {
      // Single and multi-selection share the same domain operation.
      for (const target of targets) target.folder = destination;
      message =
        "Moved " +
        (targets.length === 1 ? targets[0].name : targets.length + " files") +
        " to " +
        destination;
    }
    if (action === "Delete" && targets.length) {
      undoFiles = targets.map((f) => ({ ...f }));
      files = files.filter((f) => !subjects.includes(f.id));
      message =
        "Deleted " +
        (undoFiles.length === 1
          ? undoFiles[0].name
          : undoFiles.length + " files");
    }
    if (action === "Rename" && file) {
      file.name = name.trim();
      message = "Renamed to " + file.name;
    }
    if (action === "New folder") {
      revealFolder = overview ? name.trim() : folder + "/" + name.trim();
      folders = [...folders, revealFolder];
      message = "Created " + name.trim();
    }
    selected = selected.filter((id) =>
      files.some((f) => f.id === id && f.folder === folder),
    );
    page = Math.min(page, Math.max(0, Math.ceil(matches.length / 4) - 1));
    await dismiss();
  }
  function search(value: string) {
    query = value;
    loading = true;
    clearTimeout(timer);
    timer = setTimeout(() => {
      // The latest query applies. Its result starts at the first page.
      appliedQuery = query;
      page = 0;
      loading = false;
    }, 180);
  }
</script>

<div class={[styles.app, !overview && styles.browsing]}>
  <Shell
    name="File Manager"
    title={overview ? "Drive overview" : folder.split("/").at(-1)!}
  >
    {#snippet nav()}<div
        class={styles.modes}
        role="group"
        aria-label="View mode"
      >
        <button aria-pressed={overview} onclick={() => show(true)}>
          Drive overview
        </button>
        <button aria-pressed={!overview} onclick={() => show(false)}>
          Browse files
        </button>
      </div>
      <MenuButton
        label="Go to folder"
        items={folders.map((f) => ({
          label: f,
          href: "#" + encodeURIComponent(f),
          run: () => enterCurrent(f),
        }))}
      />{/snippet}
    {#if overview}<section class={styles.overview}>
        <div class={styles.folderHeader}>
          <h2>Folders</h2>
          <Button
            primary
            onclick={(e) => open("New folder", 0, e.currentTarget)}
          >
            <Icon name="plus" /> New folder
          </Button>
        </div>
        <ul class={styles.folders}>
          {#each folders as f (f)}<li>
              <span class={styles.art}><FolderArt /></span>
              <a href={"#" + encodeURIComponent(f)}>{f}</a>
              <span class={styles.hint}>
                {counts[f] === 1 ? "1 item" : counts[f] + " items"}
              </span>
            </li>{/each}
        </ul>
      </section>{:else}
      <div class={styles.workspace}>
        <button
          class={styles.folderToggle}
          aria-expanded={folderNavOpen}
          aria-controls="folder-navigation"
          onclick={() => (folderNavOpen = !folderNavOpen)}
        >
          Folders <Icon name="down" />
        </button>
        <aside
          id="folder-navigation"
          class={[styles.sidebar, folderNavOpen && styles.navOpen]}
          aria-label="Drive"
        >
          <h2>My drive</h2>
          <FolderTree
            {folders}
            {counts}
            current={folder}
            {revealFolder}
            {declared}
            {navigationTree}
          />
          <label>
            Storage <meter
              aria-label="Storage"
              min="0"
              max="200"
              value={used}
            ></meter>
            <span>{used} of 200 KB</span>
          </label>
        </aside>
        <section class={styles.contents} aria-label={folder + " contents"}>
          <div class={styles.folderHeader}>
            <nav aria-label="Breadcrumb">
              <ol class={styles.breadcrumb} role="list">
                <li><a href="#overview">My drive</a></li>
                {#each breadcrumbs as { name, path } (path)}
                  {#if path === folder}
                    <li aria-current="page" aria-label={path}>{name}</li>
                  {:else}
                    <li>
                      <a
                        href={"#" + encodeURIComponent(path)}
                        aria-label={path}
                      >
                        {name}
                      </a>
                    </li>
                  {/if}
                {/each}
              </ol>
            </nav>
            <Button
              primary
              disabled={loading}
              onclick={(e) => open("New folder", 0, e.currentTarget)}
            >
              <Icon name="plus" /> New folder
            </Button>
          </div>
          <div class={styles.toolbar}>
            <div
              class={styles.search}
              role="search"
              aria-label="Current folder"
            >
              <label class={styles.field}>
                <Icon name="search" />
                Search this folder
                <input
                  type="search"
                  tabindex={brokenFocusOrder ? 1 : undefined}
                  value={query}
                  oninput={(e) => search(e.currentTarget.value)}
                />
              </label>
              <Button disabled={!query} onclick={() => search("")}>
                Clear search
              </Button>
            </div>
            <div class={styles.viewControls}>
              <label class={styles.field}>
                Type <select
                  bind:value={filter}
                  disabled={loading}
                  onchange={() => (page = 0)}
                >
                  <option>All</option>
                  <option>PDF</option>
                  <option>Text</option>
                </select>
              </label>
              <label class={styles.field}>
                Sort by name <select
                  bind:value={ascending}
                  disabled={loading}
                  onchange={() => (page = 0)}
                >
                  <option value={true}>A–Z</option>
                  <option value={false}>Z–A</option>
                </select>
              </label>
            </div>
            <div class={styles.selection}>
              <label>
                <input
                  type="checkbox"
                  checked={!!visible.length &&
                    visible.every((f) => selected.includes(f.id))}
                  indeterminate={visible.some((f) => selected.includes(f.id)) &&
                    !visible.every((f) => selected.includes(f.id))}
                  disabled={!visible.length}
                  aria-describedby={willRecall ? "selection-recall" : undefined}
                  onchange={selectPage}
                />
                Select all files on this page
              </label>
              <div
                class={styles.bulkActions}
                role="group"
                aria-label="Selected file actions"
              >
                <span role="status">
                  {selected.length} selected in this folder{hiddenSelected
                    ? ` · ${hiddenSelected} hidden by page or filter`
                    : ""}
                </span>
                <Button
                  aria-label="Clear selection"
                  disabled={!selected.length}
                  onclick={() => {
                    selected = [];
                    lastPartial = [];
                  }}
                >
                  Clear
                  <span class={styles.longLabel}>selection</span>
                </Button>
                <Button
                  aria-label="Move selected"
                  disabled={loading || !selected.length}
                  onclick={(e) => open("Move", 0, e.currentTarget)}
                >
                  Move
                  <span class={styles.longLabel}>selected</span>
                </Button>
                <Button
                  aria-label="Delete selected"
                  disabled={loading || !selected.length}
                  onclick={(e) => open("Delete", 0, e.currentTarget)}
                >
                  Delete
                  <span class={styles.longLabel}>selected</span>
                </Button>
              </div>
            </div>
            {#if willRecall}<p id="selection-recall" class={styles.hint}>
                Select all will restore {recalled.length} previously selected {recalled.length ===
                1
                  ? "file"
                  : "files"} on this page.
              </p>{/if}
          </div>
          {#if loading}<p role="status" aria-label="Search progress">
              Searching…
            </p>{:else if appliedQuery}<p
              role="status"
              aria-label="Search results"
            >
              {matches.length}
              {matches.length === 1 ? "match" : "matches"} in {folder}
            </p>{/if}
          <!-- The status stays outside, because assistive technology may hold back changes inside a busy region. -->
          <section
            class={styles.results}
            aria-label="Contents"
            aria-busy={loading}
          >
            {#if !loading}{#if !contents.length}<p class={styles.empty}>
                  This folder is empty
                </p>{:else if !matches.length}<p
                  class={styles.empty}
                  role="status"
                >
                  Nothing in this folder matches the {appliedQuery
                    ? "search"
                    : ""}{appliedQuery && filter !== "All"
                    ? " and "
                    : ""}{filter !== "All" ? "type filter" : ""}.
                </p>{:else}<FileList
                  entries={visibleEntries}
                  {selected}
                  onselect={select}
                  onaction={open}
                  {activeDescendant}
                  archiveNames={[
                    ...files
                      .filter((f) => f.folder === "Archive")
                      .map((f) => f.name),
                    ...folders
                      .filter(
                        (f) =>
                          f.split("/").slice(0, -1).join("/") === "Archive",
                      )
                      .map((f) => f.split("/").at(-1)!),
                  ]}
                />{/if}{/if}
          </section>
          {#if !loading && matches.length > 4}<div class={styles.pager}>
              <Button disabled={page === 0} onclick={() => page--}>
                Previous page
              </Button>
              <span>Page {page + 1}</span>
              <Button
                disabled={(page + 1) * 4 >= matches.length}
                onclick={() => page++}
              >
                Next page
              </Button>
            </div>{/if}
        </section>
      </div>{/if}
    <div class={styles.notice}>
      <p role="status" class={styles.feedback}>{message}</p>
      {#if undoFiles.length}<Button
          disabled={loading || undoConflict}
          onclick={() => {
            if (undoConflict) return;
            files = [...files, ...undoFiles];
            undoFiles = [];
            message = "Files restored";
            heading?.focus();
          }}
        >
          Undo delete
        </Button>{/if}
      {#if undoConflict}<p role="status">
          Cannot restore {undoFiles
            .map((f) => f.name + " in " + f.folder)
            .join(", ")}: a file or folder with the same name already exists.
          Rename or move the conflicting item, then undo.
        </p>{/if}
    </div>
    <dialog
      bind:this={dialog}
      role={action === "Delete" ? "alertdialog" : undefined}
      aria-labelledby="file-action-title"
      aria-describedby={action === "Delete"
        ? "delete-description affected-files"
        : action === "Move"
          ? "affected-files"
          : undefined}
      onkeydown={(e) => {
        if (e.key !== "Tab") return;
        const controls = [
          ...e.currentTarget.querySelectorAll<HTMLElement>(
            "button:not(:disabled), input:not(:disabled), select:not(:disabled)",
          ),
        ];
        const first = controls[0],
          last = controls.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }}
      oncancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
    >
      <form
        class={s.stack}
        novalidate
        onsubmit={(e) => {
          e.preventDefault();
          commit();
        }}
      >
        <h2 id="file-action-title">
          {action}{current
            ? " " + current.name
            : subjects.length > 1
              ? " " + subjects.length + " files"
              : ""}
        </h2>
        {#if action === "Delete"}<p id="delete-description">
            Delete {targets.length === 1
              ? targets[0]?.name
              : targets.length + " files"} from {folder}? You can undo this
            deletion until the next delete.
          </p>{/if}
        {#if action === "Delete" || action === "Move"}<div id="affected-files">
            <p>
              {targets.length}
              {targets.length === 1 ? "file" : "files"} in {folder}:
            </p>
            <ul class={styles.affectedFiles}>
              {#each targets as target (target.id)}<li>
                  {target.name}{#if !visible.some((f) => f.id === target.id)}&nbsp;
                    <span class={styles.hint}>
                      (hidden by page or filter)
                    </span>{/if}
                </li>{/each}
            </ul>
          </div>{/if}
        {#if action === "Move"}<label>
            Destination <select
              bind:value={destination}
              aria-invalid={moveConflict || !destination}
              aria-describedby={moveConflict || !destination
                ? "destination-error"
                : undefined}
            >
              {#each folders.filter((f) => f !== folder) as f (f)}<option>
                  {f}
                </option>{/each}
            </select>
          </label>
          {#if moveConflict || !destination}<p
              id="destination-error"
              role="alert"
            >
              {moveConflict
                ? "A file or folder with this name already exists in the destination. Choose another folder."
                : "Choose an available destination folder."}
            </p>{/if}{:else if action === "Rename" || action === "New folder"}<label
          >
            Name <input
              required
              bind:value={name}
              aria-invalid={shownNameError ? "true" : undefined}
              aria-describedby={shownNameError ? "name-error" : undefined}
            />
          </label>
          {#if shownNameError}<p id="name-error" role="alert">
              {shownNameError}
            </p>{/if}{:else if action === "Details" && current}<p>
            {current.kind} · {current.size} KB · {current.folder}
          </p>{/if}
        <div class={styles.answers}>
          <Button onclick={dismiss}>
            {action === "Details" ? "Close" : "Cancel"}
          </Button>{#if action !== "Details"}<Button
              primary={action !== "Delete"}
              danger={action === "Delete"}
              type="submit"
              disabled={action === "Move" && (!destination || moveConflict)}
            >
              {action === "New folder" ? "Create" : action}
            </Button>{/if}
        </div>
      </form>
    </dialog>
  </Shell>
</div>
