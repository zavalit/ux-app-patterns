<script lang="ts">
  import type { HTMLButtonAttributes } from "svelte/elements";
  import styles from "./Button.module.css";
  let {
    children,
    label,
    primary = false,
    danger = false,
    ...props
  }: HTMLButtonAttributes & {
    primary?: boolean;
    /** The main action of a dialog that removes something. */
    danger?: boolean;
    label?: string;
  } = $props();
</script>

<button
  type="button"
  class={[styles.button, primary && styles.primary, danger && styles.danger]}
  {...props}
>
  {#if children}{@render children()}{:else}{label}{/if}
</button>
