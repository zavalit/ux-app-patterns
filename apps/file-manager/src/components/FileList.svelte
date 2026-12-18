<script lang="ts">
  import MenuButton from "@ux-app-patterns/design-system/menu-button";
  import type { FileItem } from "../fixtures";
  import styles from "./FileList.module.css";
  let {
    files,
    selected,
    onselect,
    onaction,
    activeDescendant = false,
    archiveNames = [],
  }: {
    files: FileItem[];
    selected: number[];
    onselect: (id: number) => void;
    onaction: (name: string, id: number) => void;
    activeDescendant?: boolean;
    archiveNames?: string[];
  } = $props();
</script>

<ul class={styles.list} aria-label="Files">
  {#each files as file (file.id)}<li aria-label={file.name}>
      <label>
        <input
          type="checkbox"
          checked={selected.includes(file.id)}
          onchange={() => onselect(file.id)}
        />
        {file.name}
      </label>
      <span class={styles.meta}>{file.size} KB</span>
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
                  file.folder === "Archive" || archiveNames.includes(file.name),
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
    </li>{/each}
</ul>
