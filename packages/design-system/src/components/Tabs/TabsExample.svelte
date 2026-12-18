<script lang="ts">
  import Tabs from "./Tabs.svelte";
  let { manual = false } = $props();
  let active = $state("Details");
</script>

<Tabs label="Inspector" tabs={["Details", "History"]} bind:active {manual}
  >{#snippet panel(tab: string)}<p>
      {tab === "Details" ? "Document information" : "Revision history"}
    </p>{/snippet}</Tabs
>
