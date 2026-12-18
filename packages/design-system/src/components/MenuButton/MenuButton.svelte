<script module lang="ts">
  export interface MenuAction {
    label: string;
    run?: () => void;
    href?: string;
    disabled?: boolean;
    checked?: boolean;
    role?: "menuitemcheckbox" | "menuitemradio";
    children?: MenuAction[];
  }
</script>

<script lang="ts">
  import { tick } from "svelte";
  import styles from "./MenuButton.module.css";
  let {
    label,
    items,
    activeDescendant = false,
    menubar = false,
    tabIndex,
    triggerId,
    ontriggerfocus,
    onside,
  }: {
    label: string;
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
  function position(panel: HTMLElement, anchor: HTMLElement, side = false) {
    const box = anchor.getBoundingClientRect(),
      size = panel.getBoundingClientRect();
    const left = side
      ? box.right + size.width <= innerWidth
        ? box.right
        : box.left - size.width
      : box.left;
    const top = side
      ? box.top
      : box.bottom + size.height <= innerHeight
        ? box.bottom
        : box.top - size.height;
    panel.style.left =
      Math.max(4, Math.min(innerWidth - size.width - 4, left)) + "px";
    panel.style.top =
      Math.max(4, Math.min(innerHeight - size.height - 4, top)) + "px";
  }
  function highlight(i: number, nested = false) {
    const count = nested
      ? (items[branch]?.children?.length ?? 0)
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
  function collapse(restore = true) {
    if (branch < 0) return;
    sub?.hidePopover();
    branch = -1;
    if (restore) highlight(active);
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
    highlight(0, true);
  }
  function choose(i: number, nested = false) {
    const item = nested ? items[branch]?.children?.[i] : items[i];
    if (!item || item.disabled) return;
    if (item.children) {
      expand(i);
      return;
    }
    close();
    if (item.href) location.assign(item.href);
    else item.run?.();
  }
  function key(e: KeyboardEvent, nested = false) {
    e.stopPropagation();
    const k = e.key;
    if (k === "Tab") {
      close();
      return;
    }
    const index = nested ? child : active;
    const list = nested ? (items[branch]?.children ?? []) : items;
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
    function align() {
      position(popup, trigger);
      if (branch >= 0 && sub?.matches(":popover-open"))
        position(sub, buttons[branch], true);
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
  class={styles.trigger}
  id={triggerId}
  bind:this={trigger}
  role={menubar ? "menuitem" : undefined}
  tabindex={tabIndex}
  onfocus={ontriggerfocus}
  aria-haspopup="menu"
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
  {label}
</button>
<div
  bind:this={popup}
  {id}
  class={styles.menu}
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
        onclick={() => close()}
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
        {item.label}{#if item.children}<span aria-hidden="true">›</span>{/if}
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
          onclick={() => choose(i, true)}
        >
          {item.label}
        </button>{/each}
    </div>{/if}
</div>
