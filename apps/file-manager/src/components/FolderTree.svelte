<script lang="ts">
  import { tick, untrack } from "svelte";
  import Icon from "@ux-app-patterns/design-system/icon";
  import st from "./FolderTree.module.css";
  let {
    folders,
    counts,
    current,
    revealFolder = "",
    declared = false,
    navigationTree = false,
  }: {
    folders: string[];
    /** How many items each folder holds itself. */
    counts: Record<string, number>;
    current: string;
    revealFolder?: string;
    declared?: boolean;
    navigationTree?: boolean;
  } = $props();
  let expanded = $state(["Documents"]),
    active = $state("Documents");
  const id = $props.id();
  const parent = (f: string) => f.split("/").slice(0, -1).join("/");
  const name = (f: string) => f.split("/").at(-1)!;
  const children = (p: string) => folders.filter((f) => parent(f) === p);
  $effect(() => {
    const ancestors = revealFolder
      .split("/")
      .slice(0, -1)
      .map((_, i) =>
        revealFolder
          .split("/")
          .slice(0, i + 1)
          .join("/"),
      );
    untrack(() => {
      expanded = [...new Set([...expanded, ...ancestors])];
    });
  });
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
  $effect(() => {
    const ancestors = current
      .split("/")
      .slice(0, -1)
      .map((_, i) =>
        current
          .split("/")
          .slice(0, i + 1)
          .join("/"),
      );
    untrack(() => {
      expanded = [...new Set([...expanded, ...ancestors])];
    });
    active = current;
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
  async function go(f: string) {
    await focus(f);
    location.hash = encodeURIComponent(f);
    if (navigationTree) {
      const heading = document.querySelector("main h1") as HTMLElement | null;
      heading?.setAttribute("tabindex", "-1");
      heading?.focus();
    }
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
    } else if (e.key === "*") {
      expanded = [
        ...new Set([
          ...expanded,
          ...children(parent(f)).filter((sibling) => children(sibling).length),
        ]),
      ];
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
        aria-label={f}
        onfocus={() => (active = f)}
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
            class={[st.caret, expanded.includes(f) && st.open]}
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              toggle(f);
              focus(f);
            }}
          >
            <Icon name="chevron" />
          </span>{/if}
        <span class={st.icon}><Icon name="folder" /></span>
        <span class={st.label}>{name(f)}</span>
        <span class={st.count} data-count={counts[f]}></span>
      </a>
      {#if children(f).length && expanded.includes(f)}<ul
          role="group"
          id={id + "-group-" + f}
        >
          {@render branch(f, level + 1)}
        </ul>{/if}
    </li>{/each}{/snippet}
<nav aria-label="Folders">
  <ul
    class={st.tree}
    role="tree"
    aria-label="Folders"
    onfocusout={(e) => {
      if (
        navigationTree &&
        !e.currentTarget.contains(e.relatedTarget as Node)
      ) {
        active = current;
        expanded = [
          ...new Set([
            ...expanded,
            ...current
              .split("/")
              .slice(0, -1)
              .map((_, i) =>
                current
                  .split("/")
                  .slice(0, i + 1)
                  .join("/"),
              ),
          ]),
        ];
      }
    }}
  >
    {@render branch("", 1)}
  </ul>
</nav>
