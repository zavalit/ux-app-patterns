<script lang="ts">
  import type { Snippet } from "svelte";
  import styles from "./AppShell.module.css";
  let {
    name,
    title,
    nav,
    actions,
    children,
    footer,
  }: {
    name: string;
    title: string;
    nav?: Snippet;
    actions?: Snippet;
    children: Snippet;
    footer?: Snippet;
  } = $props();
</script>

<a
  class={styles.skip}
  href="#content"
  onclick={(e) => {
    e.preventDefault();
    document.getElementById("content")?.focus();
  }}
>
  Skip to content
</a>
<div class={styles.window}>
  <header class={styles.bar}>
    <div class={styles.brand}>
      <span aria-hidden="true" class={styles.mark}></span>
      {name}
    </div>
    {#if nav}<nav aria-label="Main">{@render nav()}</nav>{/if}
  </header>
  <main id="content" tabindex="-1" class={styles.main}>
    <div class={styles.heading}>
      <h1>{title}</h1>
      {#if actions}<div>{@render actions()}</div>{/if}
    </div>
    {@render children()}
  </main>
  {#if footer}<footer class={styles.credits}>{@render footer()}</footer>{/if}
</div>
