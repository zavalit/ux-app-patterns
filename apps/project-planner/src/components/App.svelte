<script lang="ts">
  import { tick, onDestroy } from "svelte";
  import DatePicker from "@ux-app-patterns/design-system/date-picker";
  import Shell from "@ux-app-patterns/design-system/shell";
  import Button from "@ux-app-patterns/design-system/button";
  import s from "@ux-app-patterns/design-system/layout.module.css";
  import w from "./Planner.module.css";
  import { freshTasks, initialActivity, type Task } from "../fixtures";
  let {
    variant = "row-first",
  }: { variant?: "row-first" | "cell-first" | "cell-only" | "data-grid" } =
    $props();
  let tasks = $state(freshTasks()),
    expanded = $state([1]),
    selected = $state<number[]>([]),
    row = $state(1),
    column = $state(variant === "row-first" ? -1 : 0),
    editing = $state(false),
    draft = $state(""),
    newName = $state(""),
    parent = $state(0),
    sort = $state(false),
    dates = $state(true),
    onlyOpen = $state(false),
    history = $state(initialActivity().map((name, i) => ({ name, id: i }))),
    limit = $state(3),
    busy = $state(false);
  let cells=$state<string[]>([]),anchor=$state<{id:number;col:number}|null>(null);
  let nextTask = 6,
    eventId = 9,
    timer: ReturnType<typeof setTimeout>;
  let area: HTMLTableElement, edit: HTMLInputElement, feed: HTMLDivElement;
  let grid = $derived(variant === "data-grid"),
    cols = $derived(dates ? 3 : 2);
  let due = $derived(tasks.find((t) => t.id === row)?.due ?? "");
  let visible = $derived.by(() => {
    let base = tasks.filter((t) => !onlyOpen || t.status === "Open");
    if (sort) base = base.toSorted((a, b) => a.name.localeCompare(b.name));
    return grid
      ? base
      : base
          .filter((t) => !t.parent)
          .flatMap((t) => [
            t,
            ...(expanded.includes(t.id)
              ? base.filter((child) => child.parent === t.id)
              : []),
          ]);
  });
  function log(name: string) {
    history.unshift({ name, id: eventId++ });
  }
  async function focus(id: number, c = column) {
    row = id;
    column = Math.max(
      variant === "cell-only" || grid ? 0 : -1,
      Math.min(cols - 1, c),
    );
    await tick();
    document.getElementById("task-" + id + "-" + column)?.focus();
  }
  function toggle(id: number) {
    expanded = expanded.includes(id)
      ? expanded.filter((x) => x !== id)
      : [...expanded, id];
  }
  function choose(id: number) {
    selected = selected.includes(id)
      ? selected.filter((x) => x !== id)
      : [...selected, id];
  }
  async function start(t: Task) {
    if (column === 1) {
      t.status = t.status === "Open" ? "Done" : "Open";
      log(t.name + " marked " + t.status);
      if (!visible.some((x) => x.id === row) && visible[0])
        focus(visible[0].id);
      return;
    }
    editing = true;
    draft = column === 2 ? t.due : t.name;
    await tick();
    edit.focus();
    edit.select();
  }
  function finish(t: Task, commit: boolean) {
    if (commit && draft.trim()) {
      if (column === 2) t.due = draft;
      else t.name = draft.trim();
      log("Updated " + t.name);
    }
    editing = false;
    focus(t.id, column);
  }
  function key(e: KeyboardEvent, t: Task) {
    if (editing) return;
    if(grid){
      if(e.key===' '&&e.ctrlKey){cells=visible.map(item=>item.id+'-'+column);e.preventDefault();return}
      if(e.key===' '&&!e.shiftKey){const cell=t.id+'-'+column;cells=cells.includes(cell)?cells.filter(v=>v!==cell):[...cells,cell];anchor={id:t.id,col:column};e.preventDefault();return}
      const shifts:Record<string,[number,number]>={ArrowDown:[1,0],ArrowUp:[-1,0],ArrowLeft:[0,-1],ArrowRight:[0,1]};
      if(e.shiftKey&&e.key in shifts){anchor??={id:t.id,col:column};const [dy,dx]=shifts[e.key];const next=Math.max(0,Math.min(visible.length-1,visible.indexOf(t)+dy)),col=Math.max(0,Math.min(cols-1,column+dx));const first=visible.findIndex(v=>v.id===anchor?.id);cells=[];for(let i=Math.min(first,next);i<=Math.max(first,next);i++)for(let j=Math.min(anchor.col,col);j<=Math.max(anchor.col,col);j++)cells.push(visible[i].id+'-'+j);focus(visible[next].id,col);e.preventDefault();return}
      if(!e.shiftKey)anchor=null;
    }
    const idx = visible.indexOf(t),
      k = e.key,
      p = tasks.some((x) => x.parent === t.id);
    if (k === "ArrowDown" || k === "ArrowUp")
      focus(
        visible[
          Math.max(
            0,
            Math.min(visible.length - 1, idx + (k === "ArrowDown" ? 1 : -1)),
          )
        ].id,
      );
    else if (k === "Home" || k === "End") {
      if (e.ctrlKey || column === -1)
        focus(visible[k === "Home" ? 0 : visible.length - 1].id);
      else focus(t.id, k === "Home" ? 0 : cols - 1);
    } else if (k === "ArrowRight") {
      if (!grid && column <= 0 && p && !expanded.includes(t.id)) toggle(t.id);
      else focus(t.id, Math.min(cols - 1, column + 1));
    } else if (k === "ArrowLeft") {
      if (!grid && column <= 0 && p && expanded.includes(t.id)) toggle(t.id);
      else if (column <= 0 && t.parent) focus(t.parent, column);
      else focus(t.id, column - 1);
    } else if (k === " ") choose(t.id);
    else if (k === "Enter" || k === "F2") {
      if (column === -1) focus(t.id, 0);
      else start(t);
    } else return;
    e.preventDefault();
  }
  function bulk() {
    for (const t of tasks) if (selected.includes(t.id)) t.status = "Done";
    log(selected.length + " tasks completed");
    selected = [];
    if (visible[0]) row = visible[0].id;
  }
  function more() {
    if (busy || limit >= history.length) return;
    busy = true;
    timer = setTimeout(() => {
      limit += 3;
      busy = false;
    }, 220);
  }
  async function articleKey(e: KeyboardEvent, i: number) {
    if(e.ctrlKey&&(e.key==="End"||e.key==="Home")){e.preventDefault();document.getElementById(e.key==="End"?"activity-end":"task-board")?.focus();return}
    if (e.key !== "PageDown" && e.key !== "PageUp") return;
    e.preventDefault();
    const n = Math.max(
      0,
      Math.min(history.length - 1, i + (e.key === "PageDown" ? 1 : -1)),
    );
    if (n >= limit) {
      limit = n + 1;
    }
    await tick();
    document.getElementById("activity-" + history[n].id)?.focus();
  }
  onDestroy(() => clearTimeout(timer));
</script>

<Shell name="Project Planner" title="Exhibition schedule"
  ><section class={s.panel} aria-label="Task board">
    <div class={s.row}>
      <h2 id="task-board" tabindex="-1">Tasks</h2>
      <label
        ><input
          type="checkbox"
          bind:checked={onlyOpen}
          onchange={() => {
            if (visible.length) row = visible[0].id;
          }}
        />Open only</label
      ><label
        ><input
          type="checkbox"
          bind:checked={dates}
          onchange={() => (column = Math.min(column, cols - 1))}
        />Show dates</label
      ><Button disabled={!selected.length} onclick={bulk}
        >Complete selected</Button
      >
    </div>
    <div class={s.scroll}>
      <table
        bind:this={area}
        class={w.grid}
        role={grid ? "grid" : "treegrid"}
        aria-label="Project tasks"
        aria-multiselectable="true"
      >
        <thead
          ><tr role="row"
            ><th role="columnheader" aria-sort={sort ? "ascending" : "none"}
              ><Button onclick={() => (sort = !sort)}>Task name</Button></th
            ><th role="columnheader">Status</th>{#if dates}<th
                role="columnheader">Due date</th
              >{/if}</tr
          ></thead
        ><tbody>
          {#each visible as t (t.id)}<tr
              role="row"
              id={"task-" + t.id + "--1"}
              aria-level={grid ? undefined : t.parent ? 2 : 1}
              aria-expanded={!grid && tasks.some((c) => c.parent === t.id)
                ? expanded.includes(t.id)
                : undefined}
              aria-selected={selected.includes(t.id)}
              tabindex={variant === "cell-only" || grid
                ? undefined
                : row === t.id && column === -1
                  ? 0
                  : -1}
              onkeydown={(e) => key(e, t)}
            >
              {#each dates ? ["name", "status", "due"] : ["name", "status"] as field, j (field)}<td
                  role="gridcell"
                  aria-selected={grid?cells.includes(t.id+"-"+j):undefined}
                  tabindex={row === t.id && column === j ? 0 : -1}
                  id={"task-" + t.id + "-" + j}
                  onclick={() => {
                    if (!editing) focus(t.id, j);
                  }}
                  ondblclick={() => start(t)}
                >
                  {#if editing && row === t.id && column === j}<input
                      aria-label={j === 2 ? "Edit date" : "Edit task name"}
                      type={j === 2 ? "date" : "text"}
                      bind:this={edit}
                      bind:value={draft}
                      onkeydown={(e) => {
                        if (e.key === "Escape" || e.key === "Enter") {
                          e.stopPropagation();
                          e.preventDefault();
                          finish(t, e.key === "Enter");
                        }
                      }}
                    />
                  {:else if j === 0}<div
                      class={[w.tree, t.parent && !grid && w.child]}
                    >
                      {#if !grid && tasks.some((x) => x.parent === t.id)}<button
                          tabindex="-1"
                          aria-label={(expanded.includes(t.id)
                            ? "Collapse "
                            : "Expand ") + t.name}
                          onclick={(e) => {
                            e.stopPropagation();
                            toggle(t.id);
                            focus(t.id, 0);
                          }}>{expanded.includes(t.id) ? "−" : "+"}</button
                        >{/if}{t.name}
                    </div>
                  {:else}{j === 1 ? t.status : t.due}{/if}</td
                >{/each}</tr
            >{/each}</tbody
        >
      </table>
    </div>
    <div class={s.row}>
      <Button
        disabled={!visible.some((t) => t.id === row)}
        onclick={() => {
          const t = tasks.find((t) => t.id === row);
          if (t) {
            column = 0;
            start(t);
          }
        }}>Edit task</Button
      ><Button
        disabled={!visible.some((t) => t.id === row)}
        onclick={() => choose(row)}>Toggle task selection</Button
      >
    </div>
    <form
      class={s.row}
      onsubmit={(e) => {
        e.preventDefault();
        const task = tasks.find((t) => t.id === row);
        if (task) {
          task.due = due;
          log("Changed due date for " + task.name);
        }
      }}
    >
      <DatePicker label="Due date" bind:value={due} combobox /><Button
        type="submit"
        disabled={!due || due === tasks.find((t) => t.id === row)?.due}
        >Save due date</Button
      >
    </form>
    <form
      class={s.row}
      onsubmit={(e) => {
        e.preventDefault();
        if (!newName.trim()) return;
        tasks.push({
          id: nextTask++,
          parent: parent || null,
          name: newName.trim(),
          due: "",
          status: "Open",
        });
        if (parent && !expanded.includes(parent)) expanded.push(parent);
        log("Added " + newName.trim());
        newName = "";
      }}
    >
      <label>New task<input bind:value={newName} required /></label><label
        >Parent<select bind:value={parent}
          ><option value={0}>Project</option
          >{#each tasks.filter((t) => !t.parent) as t (t.id)}<option
              value={t.id}>{t.name}</option
            >{/each}</select
        ></label
      ><Button type="submit" primary disabled={!newName.trim()}>Add task</Button
      >
    </form>
  </section>
  <section class={s.panel}>
    <h2>Activity history</h2>
    <div
      class={w.feed}
      bind:this={feed}
      role="feed"
      aria-label="Project activity"
      aria-busy={busy}
      onscroll={() => {
        if (feed.scrollHeight - feed.scrollTop - feed.clientHeight < 8) more();
      }}
    >
      {#each history.slice(0, limit) as event, i (event.id)}<article
          id={"activity-" + event.id}
          aria-label={event.name}
          aria-posinset={i + 1}
          aria-setsize={history.length}
          tabindex="0"
          onkeydown={(e) => articleKey(e, i)}
        >
          <h3>{event.name}</h3>
        </article>{/each}
    </div>
    {#if limit < history.length}<Button disabled={busy} onclick={more}
        >{busy ? "Loading activity…" : "Load older activity"}</Button
      >{/if}
  <a id="activity-end" href="#task-board">Back to tasks</a></section></Shell
>
