<script lang="ts">
  import { tick } from "svelte";
  import st from "./DatePicker.module.css";
  let {
    label,
    value = $bindable(""),
    combobox = false,
  }: { label: string; value?: string; combobox?: boolean } = $props();
  const id = $props.id(),
    today = "2026-12-17";
  let active = $state(today),
    open = $state(false);
  let dialog: HTMLDialogElement,
    input: HTMLInputElement,
    button: HTMLButtonElement,
    origin: HTMLElement;
  const date = (v: string) => new Date(v + "T12:00:00Z");
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const named = (v: string, format: Intl.DateTimeFormatOptions) =>
    date(v).toLocaleDateString("en-GB", { ...format, timeZone: "UTC" });
  let first = $derived(date(active.slice(0, 7) + "-01"));
  let offset = $derived((first.getUTCDay() + 6) % 7);
  let days = $derived(
    new Date(
      Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
    ).getUTCDate(),
  );
  let weeks = $derived(
    Array.from({ length: Math.ceil((offset + days) / 7) }, (_, week) =>
      Array.from({ length: 7 }, (_, i) => week * 7 + i - offset + 1),
    ),
  );
  async function focusDate(day: string) {
    active = day;
    await tick();
    document.getElementById(id + day)?.focus();
  }
  function month(n: number) {
    const d = date(active),
      day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + n);
    const last = new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0),
    ).getUTCDate();
    d.setUTCDate(Math.min(day, last));
    return iso(d);
  }
  async function show(from: HTMLElement) {
    origin = from;
    const parsed = date(value);
    active =
      !Number.isNaN(parsed.valueOf()) && iso(parsed) === value ? value : today;
    open = true;
    dialog.showModal();
    await focusDate(active);
  }
  function close() {
    dialog.close();
    open = false;
    origin.focus();
  }
  function commit(day: string) {
    value = day;
    close();
  }
  function key(e: KeyboardEvent) {
    const d = date(active);
    const weekDay = (d.getUTCDay() + 6) % 7;
    const shifts: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
      Home: -weekDay,
      End: 6 - weekDay,
    };
    if (e.key in shifts) {
      d.setUTCDate(d.getUTCDate() + shifts[e.key]);
      focusDate(iso(d));
    } else if (e.key === "PageUp" || e.key === "PageDown")
      focusDate(month((e.key === "PageUp" ? -1 : 1) * (e.shiftKey ? 12 : 1)));
    else return;
    e.preventDefault();
  }
</script>

<div class={st.field}>
  <label for={id + "-field"}>{label}</label><input
    id={id + "-field"}
    bind:this={input}
    role={combobox ? "combobox" : undefined}
    aria-expanded={combobox ? open : undefined}
    aria-haspopup={combobox ? "dialog" : undefined}
    aria-controls={combobox ? id + "-calendar" : undefined}
    aria-describedby={id + "-format"}
    placeholder="YYYY-MM-DD"
    pattern={"[0-9]{4}-[0-9]{2}-[0-9]{2}"}
    bind:value
    onkeydown={(e) => {
      if (combobox && e.key === "ArrowDown") {
        e.preventDefault();
        show(input);
      }
    }}
  /><button
    bind:this={button}
    aria-label={"Choose " + label.toLowerCase()}
    onclick={() => show(button)}>Choose {label.toLowerCase()}</button
  ><small id={id + "-format"}>YYYY-MM-DD</small>
</div>
<dialog
  bind:this={dialog}
  id={id + "-calendar"}
  aria-labelledby={id + "-title"}
  oncancel={(e) => {
    e.preventDefault();
    close();
  }}
>
  <div class={st.body}>
    <h2 id={id + "-title"}>Choose {label.toLowerCase()}</h2>
    <div class={st.month}>
      <button aria-label="Previous month" onclick={() => (active = month(-1))}
        >‹</button
      ><strong aria-live="polite"
        >{named(active, { month: "long", year: "numeric" })}</strong
      ><button aria-label="Next month" onclick={() => (active = month(1))}
        >›</button
      >
    </div>
    <table role="grid" aria-label="Calendar dates">
      <thead
        ><tr
          >{#each ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as day (day)}<th
              >{day}</th
            >{/each}</tr
        ></thead
      ><tbody
        >{#each weeks as week, i (i)}<tr
            >{#each week as day (day)}{@const stamp =
                active.slice(0, 7) + "-" + String(day).padStart(2, "0")}<td
                aria-selected={day > 0 && day <= days
                  ? stamp === value
                  : undefined}
                >{#if day > 0 && day <= days}<button
                    id={id + stamp}
                    tabindex={stamp === active ? 0 : -1}
                    aria-label={named(stamp, {
                      day: "numeric",
                      month: "long",
                      year: "numeric",
                    })}
                    onkeydown={key}
                    onclick={() => commit(stamp)}>{day}</button
                  >{/if}</td
              >{/each}</tr
          >{/each}</tbody
      >
    </table>
    <button onclick={close}>Cancel</button>
  </div>
</dialog>
