<script lang="ts">
  import { onMount, tick } from "svelte";
  import Shell from "@ux-app-patterns/design-system/shell";
  import Button from "@ux-app-patterns/design-system/button";
  import s from "@ux-app-patterns/design-system/layout.module.css";
  import FolderTree from "./FolderTree.svelte";
  import FileList from "./FileList.svelte";
  import { freshFiles, initialFolders } from "../fixtures";
  let {
    activeDescendant = false,
    declared = false,
  }: { activeDescendant?: boolean; declared?: boolean } = $props();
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
    undoFile = $state<ReturnType<typeof freshFiles>[number] | null>(null);
  let dialog: HTMLDialogElement,
    heading: HTMLHeadingElement,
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
    current = $derived(files.find((f) => f.id === subject));
  function navigate() {
    let decoded;try{decoded=decodeURIComponent(location.hash.slice(1))}catch{decoded="Documents"}
    if (decoded === "content") return;
    overview = decoded === "overview";
    folder = folders.includes(decoded) ? decoded : "Documents";
    selected = [];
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
  }
  async function open(
    a: string,
    id = 0,
    trigger: HTMLElement | null = document.activeElement as HTMLElement,
  ) {
    if (a === "Archive") {
      const file = files.find((f) => f.id === id);
      if (file) {
        file.folder = "Archive";
        selected = selected.filter((x) => x !== id);
        message = "Moved " + file.name + " to Archive";
        await tick();
        heading?.focus();
      }
      return;
    }
    action = a;
    subject = id;
    name = a === "Rename" ? (files.find((f) => f.id === id)?.name ?? "") : "";
    destination = folders.find((f) => f !== folder) ?? "";
    invoker = trigger;
    await tick();
    dialog.showModal();
  }
  async function dismiss() {
    dialog.close();
    await tick();
    if (invoker?.isConnected) invoker.focus();
    else heading?.focus();
  }
  async function commit() {
    const file = current;
    if (action === "Move" && file) {
      file.folder = destination;
      message = "Moved " + file.name + " to " + destination;
    }
    if (action === "Delete" && file) {
      undoFile = { ...file };
      files = files.filter((f) => f.id !== subject);
      message = "Deleted " + file.name;
    }
    if (action === "Rename" && file) {
      file.name = name.trim();
      message = "Renamed to " + file.name;
    }
    if (action === "New folder") {
      folders = [...folders, overview?name.trim():folder+"/"+name.trim()];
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

<Shell
  name="File Manager"
  title={overview ? "Drive overview" : folder.split("/").at(-1)!}
>
  {#snippet nav()}<a href="#overview">Drive overview</a><a href="#Documents"
      >Browse files</a
    >{/snippet}
  {#snippet actions()}<Button
      primary
      onclick={(e) => open("New folder", 0, e.currentTarget)}>New folder</Button
    >{/snippet}
  {#if overview}<section class={s.panel}>
      <h2>Folders</h2>
      {#each folders as f (f)}<a href={"#" + encodeURIComponent(f)}>{f}</a
        >{/each}
    </section>{:else}
    <div class={s.columns}>
      <aside class={s.side} aria-label="Drive">
        <h2>My drive</h2>
        <FolderTree {folders} current={folder} {declared} /><label
          >Storage <meter
            min="0"
            max="200"
            value={files.reduce((sum, f) => sum + f.size, 0)}
          ></meter></label
        >
      </aside>
      <section class={s.panel} aria-label={folder + " files"}>
        <nav aria-label="Breadcrumb">
          <a href="#overview">My drive</a> / {#each folder.split("/") as part, i (i)}{#if i === folder.split("/").length - 1}<span
                aria-current="page">{part}</span
              >{:else}<a
                href={"#" +
                  encodeURIComponent(
                    folder
                      .split("/")
                      .slice(0, i + 1)
                      .join("/"),
                  )}>{part}</a
              > /
            {/if}{/each}
        </nav>
        <h2 tabindex="-1" bind:this={heading}>Files</h2>
        <div class={s.row}>
          <label
            >Search files <input
              type="search"
              value={query}
              oninput={(e) => search(e.currentTarget.value)}
            /></label
          ><label
            >Type <select bind:value={filter} onchange={() => (page = 0)}
              ><option>All</option><option>PDF</option><option>Text</option
              ></select
            ></label
          ><Button onclick={() => (ascending = !ascending)}
            >{ascending ? "Oldest first" : "Newest first"}</Button
          >
        </div>
        <label
          ><input
            type="checkbox"
            checked={!!visible.length &&
              visible.every((f) => selected.includes(f.id))}
            indeterminate={visible.some((f) => selected.includes(f.id)) &&
              !visible.every((f) => selected.includes(f.id))}
            onchange={(e) =>
              (selected = e.currentTarget.checked
                ? [...new Set([...selected, ...visible.map((f) => f.id)])]
                : selected.filter((id) => !visible.some((f) => f.id === id)))}
          />Select all on this page</label
        >
        {#if loading}<p role="status">Searching…</p>{/if}{#if !visible.length}<p
          >
            {query || filter !== "All"
              ? "No matching files"
              : "This folder is empty"}
          </p>{:else}<FileList
            files={visible}
            {selected}
            onselect={select}
            onaction={open}
            {activeDescendant}
          />{/if}
        {#if matches.length > 4}<div class={s.row}>
            <Button disabled={page === 0} onclick={() => page--}
              >Previous page</Button
            ><span>Page {page + 1}</span><Button
              disabled={(page + 1) * 4 >= matches.length}
              onclick={() => page++}>Next page</Button
            >
          </div>{/if}
      </section>
    </div>{/if}
  <p role="status" class={s.notice}>{message}</p>
  {#if undoFile}<Button
      onclick={() => {
        if (undoFile) {
          files = [...files, undoFile];
          undoFile = null;
          message = "File restored";
        }
      }}>Undo delete</Button
    >{/if}
  <dialog
    bind:this={dialog}
    role={action === "Delete" ? "alertdialog" : undefined}
    aria-labelledby="file-action-title"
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
        {action}{current ? " " + current.name : ""}
      </h2>
      {#if action === "Move"}<label
          >Destination <select bind:value={destination}
            >{#each folders.filter((f) => f !== folder) as f (f)}<option
                >{f}</option
              >{/each}</select
          ></label
        >{:else if action === "Rename" || action === "New folder"}<label
          >Name <input required bind:value={name} /></label
        >{:else if action === "Details" && current}<p>
          {current.kind} · {current.size} KB · {current.folder}
        </p>{/if}
      <div class={s.row}>
        <Button onclick={dismiss}
          >{action === "Details" ? "Close" : "Cancel"}</Button
        >{#if action !== "Details"}<Button
            primary
            type="submit"
            disabled={(action === "Rename" || action === "New folder") &&
              (!name.trim() || name.includes("/") ||
                (action === "New folder" && folders.includes(overview?name.trim():folder+"/"+name.trim())))}
            >{action === "New folder" ? "Create" : action}</Button
          >{/if}
      </div>
    </form>
  </dialog></Shell
>
