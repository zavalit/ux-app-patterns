<script lang="ts">
  import { tick } from "svelte";
  import st from "./LayoutGrid.module.css";
  type Item = { key: string; label: string; href?: string };
  let {
    label,
    items,
    columns = 3,
    remove,
    returnFocus,
    linkId,
  }: {
    label: string;
    items: Item[];
    columns?: number;
    remove?: (key: string) => void;
    returnFocus?: () => void;
    linkId?: (key: string) => string;
  } = $props();
  let width = $state(640),
    active = $state(0);
  let controls: HTMLElement[] = [];
  let count = $derived(Math.max(1, Math.min(columns, Math.floor(width / 140)))),
    rows = $derived(
      Array.from({ length: Math.ceil(items.length / count) }, (_, i) =>
        items.slice(i * count, (i + 1) * count),
      ),
    );
  let current = $derived(Math.min(active, items.length - 1));
  async function discard(i: number) {
    if (!remove) return;
    remove(items[i].key);
    await tick();
    if (!items.length) {
      returnFocus?.();
      return;
    }
    focus(Math.min(i, items.length - 1));
  }
  function focus(i: number) {
    active = i;
    controls[i]?.focus();
  }
  function key(e: KeyboardEvent, i: number) {
    const col = i % count;
    let next = i;
    switch (e.key) {
      case "ArrowRight":
        next = i + 1;
        break;
      case "ArrowLeft":
        next = i - 1;
        break;
      case "ArrowDown":
        next = Math.min(items.length - 1, i + count);
        break;
      case "ArrowUp":
        next = i - count;
        break;
      case "Home":
        next = e.ctrlKey ? 0 : i - col;
        break;
      case "End":
        next = e.ctrlKey
          ? items.length - 1
          : Math.min(items.length - 1, i - col + count - 1);
        break;
      case "Delete":
      case "Backspace":
        if (!remove) return;
        discard(i);
        break;
      default:
        return;
    }
    e.preventDefault();
    if (
      e.key !== "Delete" &&
      e.key !== "Backspace" &&
      next >= 0 &&
      next < items.length
    )
      focus(next);
  }
</script>

<div role="grid" aria-label={label} bind:clientWidth={width} class={st.grid}>
  {#each rows as row, r (row[0].key)}<div
      role="row"
      class={st.row}
      style:--columns={count}
    >
      {#each row as item, c (item.key)}{@const i = r * count + c}
        <div role="gridcell">
          {#if item.href}<a
              id={linkId?.(item.key)}
              href={item.href}
              bind:this={controls[i]}
              tabindex={current === i ? 0 : -1}
              onfocus={() => (active = i)}
              onkeydown={(e) => key(e, i)}>{item.label}</a
            >{:else}<button
              bind:this={controls[i]}
              tabindex={current === i ? 0 : -1}
              onfocus={() => (active = i)}
              onkeydown={(e) => key(e, i)}
              onclick={() => discard(i)}>{item.label}</button
            >{/if}
        </div>{/each}
    </div>{/each}
</div>
