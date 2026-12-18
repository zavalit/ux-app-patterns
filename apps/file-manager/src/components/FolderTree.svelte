<script lang="ts">
  import { tick } from "svelte";
  import st from "./FolderTree.module.css";
  let {
    folders,
    current,
    declared = false,
  }: { folders: string[]; current: string; declared?: boolean } = $props();
  let expanded = $state(["Documents"]),
    active = $state("Documents");
  const id = $props.id();
  const parent = (f: string) => f.split("/").slice(0, -1).join("/");
  const name = (f: string) => f.split("/").at(-1)!;
  const children = (p: string) => folders.filter((f) => parent(f) === p);
  let visible = $derived.by(() => {
    const list: string[] = [];
    function visit(p: string) {
      for (const f of children(p)) {
        list.push(f);
        if (expanded.includes(f)) visit(f);
      }
    }
    visit("");
    return list;
  });
  function toggle(f: string) {
    expanded = expanded.includes(f)
      ? expanded.filter((x) => x !== f)
      : [...expanded, f];
  }
  async function focus(f: string) {
    active = f;
    await tick();
    document.getElementById(id + f)?.focus();
  }
  function go(f: string) {
    focus(f);
    location.hash = encodeURIComponent(f);
  }
  function key(e: KeyboardEvent, f: string) {
    e.stopPropagation();
    const index = visible.indexOf(f);
    if (e.key === "ArrowDown")
      focus(visible[Math.min(visible.length - 1, index + 1)]);
    else if (e.key === "ArrowUp") focus(visible[Math.max(0, index - 1)]);
    else if (e.key === "Home") focus(visible[0]);
    else if (e.key === "End") focus(visible[visible.length - 1]);
    else if (e.key === "ArrowRight") {
      if (children(f).length) {
        if (!expanded.includes(f)) toggle(f);
        else focus(children(f)[0]);
      }
    } else if (e.key === "ArrowLeft") {
      if (expanded.includes(f) && children(f).length) toggle(f);
      else if (parent(f)) focus(parent(f));
    } else if (e.key === "Enter" || e.key === " ") go(f);
    else if (e.key.length === 1) {
      const result = [
        ...visible.slice(index + 1),
        ...visible.slice(0, index + 1),
      ].find((v) => name(v).toLowerCase().startsWith(e.key.toLowerCase()));
      if (result) focus(result);
    } else return;
    e.preventDefault();
  }
</script>

{#snippet branch(p: string, level: number)}{#each children(p) as f, i (f)}<li
      role="none"
    >
      <a
        href={"#" + encodeURIComponent(f)}
        id={id + f}
        role="treeitem"
        class={st.line}
        tabindex={active === f ? 0 : -1}
        aria-owns={children(f).length && expanded.includes(f)
          ? id + "-group-" + f
          : undefined}
        aria-current={f === current ? "page" : undefined}
        aria-selected={f === current}
        aria-expanded={children(f).length ? expanded.includes(f) : undefined}
        aria-level={declared ? level : undefined}
        aria-posinset={declared ? i + 1 : undefined}
        aria-setsize={declared ? children(p).length : undefined}
        onkeydown={(e) => key(e, f)}
        onclick={(e) => {
          e.preventDefault();
          go(f);
        }}
      >
        {#if children(f).length}<span
            aria-hidden="true"
            class={st.caret}
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              toggle(f);
              focus(f);
            }}>{expanded.includes(f) ? "▾" : "▸"}</span
          >{/if}{name(f)}</a
      >
      {#if children(f).length && expanded.includes(f)}<ul
          role="group"
          id={id + "-group-" + f}
        >
          {@render branch(f, level + 1)}
        </ul>{/if}
    </li>{/each}{/snippet}
<ul class={st.tree} role="tree" aria-label="Folders">
  {@render branch("", 1)}
</ul>
