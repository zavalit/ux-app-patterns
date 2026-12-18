<script lang="ts">
  import type { HTMLButtonAttributes } from "svelte/elements";
  import styles from "./Button.module.css";
  let {
    children,
    label,
    primary = false,
    ...props
  }: HTMLButtonAttributes & { primary?: boolean; label?: string } = $props();
</script>

<button
  type="button"
  class={[styles.button, primary && styles.primary]}
  {...props}
  >{#if children}{@render children()}{:else}{label}{/if}</button
>
