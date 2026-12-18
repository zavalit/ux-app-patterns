<script lang="ts">
  import { onMount, tick } from "svelte";
  import Shell from "@ux-app-patterns/design-system/shell";
  import MenuButton from "@ux-app-patterns/design-system/menu-button";
  import styles from "./App.module.css";
  import Button from "@ux-app-patterns/design-system/button";
  import s from "@ux-app-patterns/design-system/layout.module.css";
  import FolderTree from "./FolderTree.svelte";
  import FileList from "./FileList.svelte";
  import { freshFiles, initialFolders } from "../fixtures";
  let {
    activeDescendant = false,
    declared = false,
    navigationTree = false,
  }: {
    activeDescendant?: boolean;
    declared?: boolean;
    navigationTree?: boolean;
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
  let action = $state(""),
    subject = $state(0),
    name = $state(""),
    destination = $state(""),
    message = $state(""),
    undoFiles = $state<ReturnType<typeof freshFiles>>([]),
    subjects = $state<number[]>([]),
    lastPartial = $state<number[]>([]);
  let dialog: HTMLDialogElement,
    heading = $state<HTMLHeadingElement>(),
    invoker: HTMLElement | null = null,
    timer: ReturnType<typeof setTimeout>;
  let matches = $derived(
    files
      .filter(
        (f) =>
          f.folder === folder &&
          f.name.toLowerCase().includes(appliedQuery.toLowerCase()) &&
          (filter === "All" || f.kind === filter),
      )
      .sort((a, b) => (ascending ? a.id - b.id : b.id - a.id)),
  );
  let visible = $derived(matches.slice(page * 4, page * 4 + 4)),
    current = $derived(files.find((f) => f.id === subject)),
    targets = $derived(files.filter((f) => subjects.includes(f.id))),
    undoConflict = $derived(
      undoFiles.some((deleted) =>
        files.some(
          (f) => f.folder === deleted.folder && f.name === deleted.name,
        ),
      ),
    ),
    moveConflict = $derived(
      targets.some((target) =>
        files.some(
          (f) =>
            f.folder === destination &&
            f.name === target.name &&
            !subjects.includes(f.id),
        ),
      ),
    );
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
    folder = folders.includes(decoded) ? decoded : "Documents";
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
  onMount(() => {
    navigate();
    window.addEventListener("hashchange", navigate);
    return () => {
      window.removeEventListener("hashchange", navigate);
      clearTimeout(timer);
    };
  });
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
        if (files.some((f) => f.folder === "Archive" && f.name === file.name))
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
    subjects = id ? [id] : [...selected];
    name = a === "Rename" ? (files.find((f) => f.id === id)?.name ?? "") : "";
    destination =
      folders.find(
        (f) =>
          f !== folder &&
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
      invoker?.isConnected &&
      !(invoker instanceof HTMLButtonElement && invoker.disabled)
    )
      invoker.focus();
    else heading?.focus();
  }
  async function commit() {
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
      folders = [
        ...folders,
        overview ? name.trim() : folder + "/" + name.trim(),
      ];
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
    page = 0;
    loading = true;
    clearTimeout(timer);
    timer = setTimeout(() => {
      appliedQuery = value;
      loading = false;
    }, 180);
  }
</script>

<div class={styles.app}>
  <Shell
    name="File Manager"
    title={overview ? "Drive overview" : folder.split("/").at(-1)!}
  >
    {#snippet nav()}<a href="#overview">Drive overview</a>
      <a href="#Documents">Browse files</a>
      <MenuButton
        label="Go to folder"
        items={folders.map((f) => ({
          label: f,
          href: "#" + encodeURIComponent(f),
        }))}
      />{/snippet}
    {#snippet actions()}<Button
        primary
        onclick={(e) => open("New folder", 0, e.currentTarget)}
      >
        New folder
      </Button>{/snippet}
    {#if overview}<section class={s.panel}>
        <h2>Folders</h2>
        <ul class={styles.folders}>
          {#each folders as f (f)}<li>
              <a href={"#" + encodeURIComponent(f)}>{f}</a>
            </li>{/each}
        </ul>
      </section>{:else}
      <div class={s.columns}>
        <aside class={s.side} aria-label="Drive">
          <h2>My drive</h2>
          <FolderTree {folders} current={folder} {declared} {navigationTree} />
          <label>
            Storage <meter
              min="0"
              max="200"
              value={files.reduce((sum, f) => sum + f.size, 0)}
            ></meter>
          </label>
        </aside>
        <section class={s.panel} aria-label={folder + " files"}>
          <nav class={styles.breadcrumb} aria-label="Breadcrumb">
            <a href="#overview">My drive</a>
            / {#each folder.split("/") as part, i (i)}{#if i === folder.split("/").length - 1}<span
                  aria-current="page"
                >
                  {part}
                </span>{:else}<a
                  href={"#" +
                    encodeURIComponent(
                      folder
                        .split("/")
                        .slice(0, i + 1)
                        .join("/"),
                    )}
                >
                  {part}
                </a>
                /
              {/if}{/each}
          </nav>
          <h2 tabindex="-1" bind:this={heading}>Files</h2>
          <div class={s.row} role="search" aria-label="Files in current folder">
            <label>
              Search files <input
                type="search"
                value={query}
                oninput={(e) => search(e.currentTarget.value)}
              />
            </label>
            <Button disabled={!query} onclick={() => search("")}>
              Clear search
            </Button>
            <label>
              Type <select bind:value={filter} onchange={() => (page = 0)}>
                <option>All</option>
                <option>PDF</option>
                <option>Text</option>
              </select>
            </label>
            <Button onclick={() => (ascending = !ascending)}>
              {ascending ? "Oldest first" : "Newest first"}
            </Button>
          </div>
          <label>
            <input
              type="checkbox"
              checked={!!visible.length &&
                visible.every((f) => selected.includes(f.id))}
              indeterminate={visible.some((f) => selected.includes(f.id)) &&
                !visible.every((f) => selected.includes(f.id))}
              disabled={!visible.length}
              onchange={selectPage}
            />
            Select all on this page
          </label>
          <div class={s.row} role="group" aria-label="Selected file actions">
            <span>{selected.length} selected</span>
            <Button
              disabled={!selected.length}
              onclick={(e) => open("Move", 0, e.currentTarget)}
            >
              Move selected
            </Button>
            <Button
              disabled={!selected.length}
              onclick={(e) => open("Delete", 0, e.currentTarget)}
            >
              Delete selected
            </Button>
          </div>
          {#if loading}<p
              role="status"
              aria-label="Search progress"
              aria-busy="true"
            >
              Searching…
            </p>{:else if appliedQuery}<p
              role="status"
              aria-label="Search results"
            >
              {matches.length} matching files in {folder}
            </p>{/if}{#if !visible.length}<p>
              {query || filter !== "All"
                ? "No matching files"
                : "This folder is empty"}
            </p>{:else}<FileList
              files={visible}
              {selected}
              onselect={select}
              onaction={open}
              {activeDescendant}
              archiveNames={files
                .filter((f) => f.folder === "Archive")
                .map((f) => f.name)}
            />{/if}
          {#if matches.length > 4}<div class={s.row}>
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
    <p role="status" class={s.notice}>{message}</p>
    {#if undoFiles.length}<Button
        disabled={undoConflict}
        onclick={() => {
          files = [...files, ...undoFiles];
          undoFiles = [];
          message = "Files restored";
          heading?.focus();
        }}
      >
        Undo delete
      </Button>{/if}
    {#if undoConflict}<p role="status">
        Rename the conflicting file before undoing this deletion.
      </p>{/if}
    <dialog
      bind:this={dialog}
      role={action === "Delete" ? "alertdialog" : undefined}
      aria-labelledby="file-action-title"
      aria-describedby={action === "Delete" ? "delete-description" : undefined}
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
        {#if action === "Move"}<label>
            Destination <select bind:value={destination}>
              {#each folders.filter((f) => f !== folder) as f (f)}<option>
                  {f}
                </option>{/each}
            </select>
          </label>
          {#if moveConflict}<p role="alert">
              A file with this name already exists in the destination.
            </p>{/if}{:else if action === "Rename" || action === "New folder"}<label
          >
            Name <input required bind:value={name} />
          </label>{:else if action === "Details" && current}<p>
            {current.kind} · {current.size} KB · {current.folder}
          </p>{/if}
        <div class={s.row}>
          <Button onclick={dismiss}>
            {action === "Details" ? "Close" : "Cancel"}
          </Button>{#if action !== "Details"}<Button
              primary
              type="submit"
              disabled={(action === "Move" && (!destination || moveConflict)) ||
                (action === "Rename" &&
                  files.some(
                    (f) =>
                      f.id !== subject &&
                      f.folder === folder &&
                      f.name === name.trim(),
                  )) ||
                ((action === "Rename" || action === "New folder") &&
                  (!name.trim() ||
                    name.includes("/") ||
                    (action === "New folder" &&
                      overview &&
                      ["overview", "content"].includes(name.trim())) ||
                    (action === "New folder" &&
                      folders.includes(
                        overview ? name.trim() : folder + "/" + name.trim(),
                      ))))}
            >
              {action === "New folder" ? "Create" : action}
            </Button>{/if}
        </div>
      </form>
    </dialog>
  </Shell>
</div>
