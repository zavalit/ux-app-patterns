<script module lang="ts">
  export interface MenuAction {
    label: string;
    run?: () => void;
    /** Navigates after `run`, when both are given. */
    href?: string;
    disabled?: boolean;
    description?: string;
    checked?: boolean;
    role?: "menuitemcheckbox" | "menuitemradio";
    children?: MenuAction[];
  }
</script>

<script lang="ts">
  import { tick } from "svelte";
  import Icon from "../Icon/Icon.svelte";
  import styles from "./MenuButton.module.css";
  let {
    label,
    compact = false,
    items,
    activeDescendant = false,
    menubar = false,
    tabIndex,
    triggerId,
    ontriggerfocus,
    onside,
  }: {
    label: string;
    compact?: boolean;
    items: MenuAction[];
    activeDescendant?: boolean;
    menubar?: boolean;
    tabIndex?: number;
    triggerId?: string;
    ontriggerfocus?: () => void;
    onside?: (delta: number) => void;
  } = $props();
  const id = $props.id();
  let trigger: HTMLButtonElement, popup: HTMLDivElement;
  let sub = $state<HTMLDivElement>();
  let buttons: HTMLElement[] = [],
    subButtons: HTMLElement[] = [];
  let opened = $state(false),
    active = $state(0),
    branch = $state(-1),
    child = $state(0);
  let stacked = $state(false);
  function position(panel: HTMLElement, anchor: HTMLElement, side = false) {
    const box = anchor.getBoundingClientRect(),
      size = panel.getBoundingClientRect();
    if (side) {
      const parent = popup.getBoundingClientRect();
      // When neither side fits, replace the parent view with a nested menu.
      // The parent remains open so Escape/Left can restore its exact focus.
      stacked =
        parent.right + size.width + 4 > innerWidth &&
        parent.left - size.width - 4 < 0;
      panel.style.left =
        (stacked
          ? Math.max(4, Math.min(innerWidth - size.width - 4, parent.left))
          : parent.right + size.width + 4 <= innerWidth
            ? parent.right + 4
            : parent.left - size.width - 4) + "px";
      panel.style.top =
        Math.max(
          4,
          Math.min(
            innerHeight - size.height - 4,
            stacked ? parent.top : box.top,
          ),
        ) + "px";
      return;
    }
    const left = box.left;
    const top =
      box.bottom + size.height <= innerHeight
        ? box.bottom
        : box.top - size.height;
    panel.style.left =
      Math.max(4, Math.min(innerWidth - size.width - 4, left)) + "px";
    panel.style.top =
      Math.max(4, Math.min(innerHeight - size.height - 4, top)) + "px";
  }
  function highlight(i: number, nested = false) {
    const count = nested
      ? (items[branch]?.children?.length ?? 0) + (stacked ? 1 : 0)
      : items.length;
    if (!count) return;
    const next = (i + count) % count;
    if (nested) {
      child = next;
      if (activeDescendant) sub?.focus();
      else subButtons[next]?.focus();
    } else {
      active = next;
      if (activeDescendant) popup.focus();
      else buttons[next]?.focus();
    }
  }
  async function open(i = 0) {
    if (!items.length) return;
    popup.showPopover();
    opened = true;
    await tick();
    position(popup, trigger);
    highlight(i);
  }
  async function collapse(restore = true) {
    if (branch < 0) return;
    sub?.hidePopover();
    branch = -1;
    stacked = false;
    if (restore) {
      await tick();
      highlight(active);
    }
  }
  function close(restore = true) {
    collapse(false);
    popup.hidePopover();
    opened = false;
    if (restore) trigger.focus();
  }
  async function expand(i: number) {
    active = i;
    branch = i;
    child = 0;
    await tick();
    sub?.showPopover();
    if (sub) position(sub, buttons[i], true);
    await tick();
    if (sub) position(sub, buttons[i], true);
    highlight(0, true);
  }
  function choose(i: number, nested = false) {
    if (nested && stacked && i === items[branch]?.children?.length) {
      collapse();
      return;
    }
    const item = nested ? items[branch]?.children?.[i] : items[i];
    if (!item || item.disabled) return;
    if (item.children) {
      expand(i);
      return;
    }
    close();
    item.run?.();
    if (item.href) location.assign(item.href);
  }
  function key(e: KeyboardEvent, nested = false) {
    e.stopPropagation();
    const k = e.key;
    if (k === "Tab") {
      close();
      return;
    }
    const index = nested ? child : active;
    const list = nested
      ? [
          ...(items[branch]?.children ?? []),
          ...(stacked ? [{ label: "Back" }] : []),
        ]
      : items;
    if (k === "ArrowDown") highlight(index + 1, nested);
    else if (k === "ArrowUp") highlight(index - 1, nested);
    else if (k === "Home") highlight(0, nested);
    else if (k === "End") highlight(list.length - 1, nested);
    else if (k === "Escape") {
      if (nested) collapse();
      else close();
    } else if (k === "ArrowRight" && !nested && items[index]?.children)
      expand(index);
    else if (k === "ArrowLeft" && nested) collapse();
    else if ((k === "ArrowRight" || k === "ArrowLeft") && onside) {
      close(false);
      onside(k === "ArrowRight" ? 1 : -1);
    } else if (k === "Enter" || k === " ") choose(index, nested);
    else if (k.length === 1) {
      const next = [...list.slice(index + 1), ...list.slice(0, index + 1)].find(
        (it) => it.label.toLowerCase().startsWith(k.toLowerCase()),
      );
      if (next) highlight(list.indexOf(next), nested);
    } else return;
    e.preventDefault();
  }
  $effect(() => {
    if (!opened) return;
    async function align() {
      position(popup, trigger);
      if (branch >= 0 && sub?.matches(":popover-open")) {
        position(sub, buttons[branch], true);
        await tick();
        if (branch < 0 || !sub?.matches(":popover-open")) return;
        position(sub, buttons[branch], true);
        if (!stacked && child >= (items[branch].children?.length ?? 0))
          highlight((items[branch].children?.length ?? 1) - 1, true);
      }
    }
    window.addEventListener("resize", align);
    window.addEventListener("scroll", align, true);
    return () => {
      window.removeEventListener("resize", align);
      window.removeEventListener("scroll", align, true);
    };
  });
</script>

<button
  class={[styles.trigger, compact && styles.compact]}
  id={triggerId}
  bind:this={trigger}
  role={menubar ? "menuitem" : undefined}
  tabindex={tabIndex}
  onfocus={ontriggerfocus}
  aria-haspopup="menu"
  aria-label={compact ? label : undefined}
  aria-expanded={opened}
  aria-controls={id}
  onclick={() => (opened ? close() : open())}
  onkeydown={(e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.stopPropagation();
      e.preventDefault();
      open(e.key === "ArrowUp" ? items.length - 1 : 0);
    }
  }}
>
  {#if compact}<Icon name="more" />{:else}{label}{#if !menubar}<Icon
        name="down"
      />{/if}{/if}
</button>
<div
  bind:this={popup}
  {id}
  class={styles.menu}
  class:stacked
  popover="auto"
  role="menu"
  aria-label={label}
  tabindex="-1"
  aria-activedescendant={opened && activeDescendant
    ? id + "-" + active
    : undefined}
  ontoggle={(e) => {
    opened = e.newState === "open";
    if (!opened) collapse(false);
  }}
  onkeydown={(e) => key(e)}
>
  {#each items as item, i (item.label)}{#if item.href}<a
        bind:this={buttons[i]}
        href={item.href}
        id={id + "-" + i}
        role="menuitem"
        tabindex="-1"
        class:active={active === i}
        onclick={() => {
          close();
          item.run?.();
        }}
      >
        {item.label}
      </a>{:else}<button
        bind:this={buttons[i]}
        id={id + "-" + i}
        role={item.role ?? "menuitem"}
        tabindex="-1"
        aria-checked={item.checked}
        aria-haspopup={item.children ? "menu" : undefined}
        aria-expanded={item.children ? branch === i : undefined}
        aria-disabled={item.disabled || undefined}
        class:active={active === i}
        onclick={() => choose(i)}
      >
        {item.label}{#if item.children}<Icon name="chevron" />{/if}
      </button>{/if}{/each}
  {#if branch >= 0}<div
      bind:this={sub}
      class={styles.menu}
      popover="auto"
      role="menu"
      aria-label={items[branch].label}
      tabindex="-1"
      aria-activedescendant={activeDescendant
        ? id + "-sub-" + child
        : undefined}
      onkeydown={(e) => key(e, true)}
    >
      {#each items[branch].children ?? [] as item, i (item.label)}<button
          bind:this={subButtons[i]}
          id={id + "-sub-" + i}
          class:active={child === i}
          tabindex="-1"
          role={item.role ?? "menuitem"}
          aria-checked={item.checked}
          aria-disabled={item.disabled || undefined}
          aria-label={item.description ? item.label : undefined}
          aria-describedby={item.description
            ? id + "-sub-description-" + i
            : undefined}
          onclick={() => choose(i, true)}
        >
          {item.label}{#if item.description}<small
              id={id + "-sub-description-" + i}
            >
              {item.description}
            </small>{/if}
        </button>{/each}
      {#if stacked}<button
          bind:this={subButtons[items[branch].children!.length]}
          id={id + "-sub-" + items[branch].children!.length}
          class:active={child === items[branch].children!.length}
          tabindex="-1"
          role="menuitem"
          onclick={() => collapse()}
        >
          ‹ Back
        </button>{/if}
    </div>{/if}
</div>
