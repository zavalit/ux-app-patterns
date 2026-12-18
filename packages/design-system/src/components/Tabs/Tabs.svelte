<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import styles from "./Tabs.module.css";
  let {
    label,
    tabs,
    active = $bindable(),
    manual = false,
    panel,
  }: {
    label: string;
    tabs: string[];
    active: string;
    manual?: boolean;
    panel: Snippet<[string]>;
  } = $props();
  const id = $props.id();
  let buttons: HTMLButtonElement[] = [];
  async function key(e: KeyboardEvent, i: number) {
    let n = i;
    switch (e.key) {
      case "ArrowRight":
        n = (i + 1) % tabs.length;
        break;
      case "ArrowLeft":
        n = (i + tabs.length - 1) % tabs.length;
        break;
      case "Home":
        n = 0;
        break;
      case "End":
        n = tabs.length - 1;
        break;
      default:
        return;
    }
    e.preventDefault();
    if (!manual) active = tabs[n];
    await tick();
    buttons[n].focus();
  }
</script>

<div>
  <div role="tablist" aria-label={label} class={styles.bar}>
    {#each tabs as tab, i (tab)}<button
        bind:this={buttons[i]}
        role="tab"
        id={id + "-tab-" + i}
        aria-selected={active === tab}
        tabindex={active === tab ? 0 : -1}
        aria-controls={id + "-panel-" + i}
        onkeydown={(e) => key(e, i)}
        onclick={() => (active = tab)}>{tab}</button
      >{/each}
  </div>
  {#each tabs as tab, i (tab)}<div
      class={styles.panel}
      role="tabpanel"
      hidden={active !== tab}
      id={id + "-panel-" + i}
      aria-labelledby={id + "-tab-" + i}
      tabindex="0"
    >
      {#if tab === active}{@render panel(tab)}{/if}
    </div>{/each}
</div>
