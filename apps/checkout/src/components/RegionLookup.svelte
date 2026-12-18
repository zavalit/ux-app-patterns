<script lang="ts">
  import { tick } from "svelte";
  import s from "@ux-app-patterns/design-system/layout.module.css";
  let {
    options,
    country,
    value = $bindable(""),
  }: { options: string[]; country: string; value: string } = $props();
  const id = $props.id();
  let open = $state(false),
    row = $state(0),
    col = $state(0),
    input: HTMLInputElement;
  let shown = $derived(
    options.filter((v) => v.toLowerCase().includes(value.toLowerCase())),
  );
  function choose(v: string) {
    value = v;
    open = false;
    input.focus();
  }
  function key(e: KeyboardEvent) {
    if (e.key === "Escape") {
      open = false;
      return;
    }
    if (e.key === "Tab") {
      open = false;
      return;
    }
    if (e.key === "Enter" && open && shown[row]) choose(shown[row]);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      row = open
        ? Math.max(
            0,
            Math.min(shown.length - 1, row + (e.key === "ArrowDown" ? 1 : -1)),
          )
        : 0;
      open = true;
    } else if (open && (e.key === "ArrowRight" || e.key === "ArrowLeft"))
      col = e.key === "ArrowRight" ? 1 : 0;
    else return;
    e.preventDefault();
    tick().then(() =>
      document
        .getElementById(id + row + "-" + col)
        ?.scrollIntoView({ block: "nearest" }),
    );
  }
</script>

<div class={s.stack}>
  <label for={id}>Region</label><input
    {id}
    bind:this={input}
    role="combobox"
    aria-haspopup="grid"
    aria-autocomplete="list"
    aria-expanded={open}
    aria-controls={id + "-grid"}
    aria-activedescendant={open && shown.length
      ? id + row + "-" + col
      : undefined}
    bind:value
    required
    oninput={() => {
      open = true;
      row = 0;
      col = 0;
    }}
    onkeydown={key}
    onblur={() => (open = false)}
  />
  <table
    role="grid"
    aria-label="Region suggestions"
    hidden={!open}
    id={id + "-grid"}
  >
    <tbody
      >{#each shown as item, i (item)}<tr
          role="row"
          aria-selected={row === i}
          onpointerdown={(e) => e.preventDefault()}
          onclick={() => choose(item)}
          ><td role="gridcell" id={id + i + "-0"}>{item}</td><td
            role="gridcell"
            id={id + i + "-1"}>{country}</td
          ></tr
        >{/each}</tbody
    >
  </table>
</div>
