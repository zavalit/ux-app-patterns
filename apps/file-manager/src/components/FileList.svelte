<script lang="ts" module>
  import type { FileItem } from "../fixtures";
  /** One row of the current folder's contents: an immediate child folder or a file directly in it. */
  export type Entry =
    | { kind: "folder"; path: string; name: string }
    | { kind: "file"; file: FileItem };
  export const entryName = (entry: Entry) =>
    entry.kind === "folder" ? entry.name : entry.file.name;
</script>

<script lang="ts">
  import MenuButton from "@ux-app-patterns/design-system/menu-button";
  import styles from "./FileList.module.css";
  let {
    entries,
    selected,
    onselect,
    onaction,
    activeDescendant = false,
    archiveNames = [],
    busy = false,
  }: {
    entries: Entry[];
    selected: number[];
    onselect: (id: number) => void;
    onaction: (name: string, id: number) => void;
    activeDescendant?: boolean;
    archiveNames?: string[];
    /** The rows of the previous result while a new search result is pending. */
    busy?: boolean;
  } = $props();
</script>

<ul class={styles.list} aria-label="Contents" aria-busy={busy || undefined}>
  {#each entries as entry (entry.kind === "folder" ? "folder:" + entry.path : entry.file.id)}{#if entry.kind === "folder"}<li
        aria-label={entry.name}
      >
        <a class={styles.name} href={"#" + encodeURIComponent(entry.path)}>
          {entry.name}
        </a>
        <span class={styles.meta}>Folder</span>
      </li>{:else}{@const file = entry.file}
      <li aria-label={file.name}>
        <label class={styles.name}>
          <input
            type="checkbox"
            checked={selected.includes(file.id)}
            onchange={() => onselect(file.id)}
          />
          {file.name}
        </label>
        <span class={styles.meta}>
          <span>{file.kind}</span>
          <span class={styles.separator} aria-hidden="true">·</span>
          <span>{file.size} KB</span>
        </span>
        <MenuButton
          label={"Actions for " + file.name}
          compact
          {activeDescendant}
          items={[
            { label: "Details", run: () => onaction("Details", file.id) },
            {
              label: "Move",
              children: [
                {
                  label: "Choose destination…",
                  run: () => onaction("Move", file.id),
                },
                {
                  label: "Move to Archive",
                  disabled:
                    file.folder === "Archive" ||
                    archiveNames.includes(file.name),
                  description:
                    file.folder === "Archive"
                      ? "Already in Archive"
                      : archiveNames.includes(file.name)
                        ? "Archive already contains this name"
                        : undefined,
                  run: () => onaction("Archive", file.id),
                },
              ],
            },
            { label: "Rename", run: () => onaction("Rename", file.id) },
            { label: "Delete", run: () => onaction("Delete", file.id) },
          ]}
        />
      </li>{/if}{/each}
</ul>
