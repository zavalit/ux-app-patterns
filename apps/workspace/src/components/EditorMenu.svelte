<script lang="ts">
  import { tick } from "svelte";
  import MenuButton from "@ux-app-patterns/design-system/menu-button";
  import type { MenuAction } from "@ux-app-patterns/design-system/menu-button";
  import st from "./App.module.css";
  let { file, format }: { file: MenuAction[]; format: MenuAction[] } = $props();
  let index = $state(0);
  const id = $props.id();
  async function move(to: number, open = false) {
    index = (to + 2) % 2;
    await tick();
    const trigger = document.getElementById(id + index);
    trigger?.focus();
    if (open) trigger?.click();
  }
  function key(e: KeyboardEvent) {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      move(index + (e.key === "ArrowRight" ? 1 : -1));
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      move(e.key === "Home" ? 0 : 1);
    }
  }
</script>

<div
  class={st.tools}
  role="menubar"
  aria-label="Editor commands"
  onkeydown={key}
>
  {#each ["File", "Format"] as label, i (label)}<MenuButton
      {label}
      items={i ? format : file}
      menubar
      tabIndex={i === index ? 0 : -1}
      triggerId={id + i}
      ontriggerfocus={() => (index = i)}
      onside={(d) => move(i + d, true)}
    />{/each}
</div>
