<script lang="ts">
  import { tick } from "svelte";
  import st from "./Combobox.module.css";
  let {
    label,
    options,
    value = $bindable(""),
    mode = "manual",
    onchoose,
  }: {
    label: string;
    options: string[];
    value?: string;
    mode?: "select" | "none" | "manual" | "automatic" | "inline";
    onchoose?: (v: string) => void;
  } = $props();
  const id = $props.id();
  let open = $state(false),
    draft = $state(""),
    active = $state(-1),
    input: HTMLInputElement,
    button: HTMLButtonElement,
    holder: HTMLDivElement,
    choices: HTMLElement[] = [];
  let filtered = $derived(
    mode === "select" || mode === "none"
      ? options
      : options.filter((v) => v.toLowerCase().startsWith(draft.toLowerCase())),
  );
  function choose(v: string) {
    value = v;
    draft = "";
    open = false;
    active = -1;
    onchoose?.(v);
  }
  async function selectIndex(i: number) {
    active = i;
    await tick();
    choices[i]?.scrollIntoView({ block: "nearest" });
  }
  function show() {
    if (!open) {
      draft = "";
      active = mode === "select" ? options.indexOf(value) : -1;
      open = true;
    }
  }
  async function edit(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    value = el.value;
    draft = value;
    open = true;
    active =
      (mode === "automatic" || mode === "inline") && filtered.length ? 0 : -1;
    if (mode === "inline" && active === 0 && draft) {
      const prefix = draft;
      await tick();
      el.value = filtered[0];
      el.setSelectionRange(prefix.length, el.value.length);
    }
  }
  function key(e: KeyboardEvent) {
    const k = e.key;
    if (k === "Escape" && open) {
      open = false;
      active = -1;
      if (input) input.value = value;
      e.preventDefault();
      return;
    }
    if (k === "Tab") {
      if (
        open &&
        active >= 0 &&
        (mode === "select" || mode === "inline" || mode === "automatic")
      )
        choose(filtered[active]);
      open = false;
      return;
    }
    if (k === "Enter" || (mode === "select" && k === " ")) {
      if (open && active >= 0) choose(filtered[active]);
      else if (!open) show();
      else open = false;
      e.preventDefault();
      return;
    }
    if (k === "ArrowDown" || k === "ArrowUp") {
      const was = open;
      show();
      if (filtered.length)
        selectIndex(
          !was && mode === "select"
            ? Math.max(0, options.indexOf(value))
            : Math.max(
                0,
                Math.min(
                  filtered.length - 1,
                  active + (k === "ArrowDown" ? 1 : -1),
                ),
              ),
        );
      e.preventDefault();
      return;
    }
    if (mode === "select") {
      if (k === "Home" || k === "End") {
        show();
        selectIndex(k === "Home" ? 0 : filtered.length - 1);
        e.preventDefault();
      } else if (k.length === 1) {
        const next = options.findIndex((v) =>
          v.toLowerCase().startsWith(k.toLowerCase()),
        );
        if (next >= 0) {
          show();
          selectIndex(next);
        }
      }
    }
  }
</script>

<div
  class={st.field}
  bind:this={holder}
  onfocusout={(e) => {
    if (!holder.contains(e.relatedTarget as Node)) {
      if (open && active >= 0 && (mode === "automatic" || mode === "inline"))
        choose(filtered[active]);
      open = false;
    }
  }}
>
  <label id={id + "-label"} for={id}>{label}</label
  >{#if mode === "select"}<button
      bind:this={button}
      {id}
      role="combobox"
      aria-labelledby={id + "-label"}
      aria-expanded={open}
      aria-controls={id + "-list"}
      aria-activedescendant={open && active >= 0
        ? id + "-opt-" + active
        : undefined}
      onclick={() => (open ? (open = false) : show())}
      onkeydown={key}>{value || "Choose an option"} ▾</button
    >{:else}<input
      bind:this={input}
      {id}
      role="combobox"
      aria-autocomplete={mode === "inline"
        ? "both"
        : mode === "none"
          ? "none"
          : "list"}
      aria-expanded={open}
      aria-controls={id + "-list"}
      aria-activedescendant={open && active >= 0
        ? id + "-opt-" + active
        : undefined}
      {value}
      oninput={edit}
      onclick={show}
      onkeydown={key}
    />{/if}
  <div
    class={st.list}
    hidden={!open}
    id={id + "-list"}
    role="listbox"
    aria-label={label}
  >
    {#each filtered as opt, i (opt)}<div
        role="option"
        aria-selected={active === i}
        id={id + "-opt-" + i}
        bind:this={choices[i]}
        onpointerdown={(e) => e.preventDefault()}
        onclick={() => {
          choose(opt);
          (mode === "select" ? button : input).focus();
        }}
      >
        {opt}
      </div>{/each}
  </div>
</div>
