<script lang="ts">
  import { onMount, tick } from "svelte";
  import Shell from "@ux-app-patterns/design-system/shell";
  import Button from "@ux-app-patterns/design-system/button";
  import LayoutGrid from "@ux-app-patterns/design-system/layout-grid";
  import Combo from "@ux-app-patterns/design-system/combobox";
  import s from "@ux-app-patterns/design-system/layout.module.css";
  import w from "./Chat.module.css";
  import {
    freshChats,
    records,
    response,
    type Turn,
    type Conversation,
  } from "../fixtures";
  let {
    completion = "manual",
  }: { completion?: "none" | "manual" | "automatic" | "inline" } = $props();
  let chats = $state(freshChats()),
    selected = $state(1),
    query = $state(""),
    model = $state("Archivist"),
    mode = $state("Illustrated"),
    source = $state(""),
    preview = $state(""),
    origin = $state(""),
    announce = $state(true);
  let dialog: HTMLDialogElement, composer: HTMLTextAreaElement;
  let serial = 3,
    willFail = false;
  // Timer handles are private resources and do not drive rendering.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  let chat = $derived(chats.find((c) => c.id === selected)!),
    record = $derived(records.find((r) => r.id === source));
  function switchTo(c: Conversation) {
    selected = c.id;
    c.unread = false;
    source = "";
    history.replaceState(null, "", "#chat-" + c.id);
  }
  function route() {
    const hash = location.hash.slice(1);
    if (hash === "content") return;
    const match = /^source-(\d+)-(\d+)-(.+)$/.exec(hash);
    if (
      match &&
      chats.some(
        (c) => c.id === +match[1] && c.turns.some((t) => t.id === +match[2]),
      ) &&
      records.some((r) => r.id === match[3])
    ) {
      selected = +match[1];
      origin = match[2] + "-" + match[3];
      source = match[3];
      return;
    }
    const id = Number(hash.replace("chat-", ""));
    if (chats.some((c) => c.id === id)) selected = id;
    source = "";
    if (origin) {
      const previous = origin;
      origin = "";
      tick().then(() => document.getElementById("source-" + previous)?.focus());
    }
  }
  onMount(() => {
    route();
    willFail = new URLSearchParams(location.search).get("fixture") === "retry";
    window.addEventListener("hashchange", route);
    return () => {
      window.removeEventListener("hashchange", route);
      for (const t of timers.values()) clearTimeout(t);
    };
  });
  function stop(t: Turn) {
    clearTimeout(timers.get(t.id));
    timers.delete(t.id);
    t.phase = "stopped";
  }
  function generate(c: Conversation, t: Turn) {
    t.answer = "";
    t.phase = "pending";
    const chunks = response(t.prompt, t.model, t.mode);
    let part = 0;
    function advance() {
      if (willFail) {
        willFail = false;
        t.phase = "failed";
        timers.delete(t.id);
        return;
      }
      t.answer += chunks[part++];
      t.phase = part === chunks.length ? "complete" : "streaming";
      if (t.phase === "complete") {
        timers.delete(t.id);
        if (c.id !== selected) c.unread = true;
      } else timers.set(t.id, setTimeout(advance, 320));
    }
    timers.set(t.id, setTimeout(advance, 320));
  }
  function send(prompt: string) {
    if (
      !prompt.trim() ||
      chat.turns.some((t) => t.phase === "pending" || t.phase === "streaming")
    )
      return;
    chat.turns.push({
      id: serial++,
      prompt: prompt.trim(),
      answer: "",
      phase: "pending",
      rich: mode === "Illustrated",
      focus: "All",
      model,
      mode,
    });
    chat.draft = "";
    generate(chat, chat.turns[chat.turns.length - 1]);
    composer?.focus();
  }
  function newChat() {
    const id = serial++;
    chats.push({
      id,
      name: "Conversation " + id,
      draft: "",
      turns: [],
      unread: false,
    });
    switchTo(chats[chats.length - 1]);
    query = "";
    tick().then(() => composer.focus());
  }
</script>

<Shell name="Archive Assistant" title={record ? record.name : chat.name}
  >{#snippet actions()}<Button primary onclick={newChat}>New chat</Button
    >{/snippet}
  <div class={s.columns}>
    <aside class={s.side}>
      <h2>Conversations</h2>
      <Combo
        label="Search history"
        options={chats.map((c) => c.name)}
        bind:value={query}
        mode={completion}
        onchoose={(name) => {
          const c = chats.find((c) => c.name === name);
          if (c) switchTo(c);
        }}
      />
      <div class={w.history}>
        {#each chats.filter((c) => c.name
            .toLowerCase()
            .includes(query.toLowerCase())) as c (c.id)}<button
            aria-current={c.id === selected ? "true" : undefined}
            onclick={() => switchTo(c)}
            >{c.name}{c.unread
              ? " · Unread"
              : c.turns.some(
                    (t) => t.phase === "pending" || t.phase === "streaming",
                  )
                ? " · Generating"
                : ""}</button
          >{/each}
      </div>
    </aside>
    {#if record}<article class={s.panel}>
        <img class={w.photo} src={"/" + record.id + ".jpg"} alt={record.name} />
        <h2>Archive record</h2>
        <p>{record.info}</p>
        <p>Photograph courtesy of NASA.</p>
        <a href={"#chat-" + selected}>Return to answer</a>
      </article>{:else}
      <section class={s.panel} aria-label="Conversation">
        <div class={s.row}>
          <Combo
            label="Model"
            options={["Archivist", "Guide"]}
            mode="select"
            bind:value={model}
          /><label
            >Answer mode<select bind:value={mode}
              ><option>Illustrated</option><option>Detailed</option></select
            ></label
          ><button
            role="switch"
            aria-checked={announce}
            onclick={() => (announce = !announce)}>Announce updates</button
          >
        </div>
        <div
          role="log"
          aria-label="Messages"
          aria-live={announce ? "polite" : "off"}
          class={w.transcript}
        >
          {#each chat.turns as t, i (t.id)}<article
              class={w.turn}
              aria-label={"Answer " + (i + 1)}
            >
              <h2>{t.prompt}</h2>
              <p>
                {t.answer ||
                  (t.phase === "failed"
                    ? "The archive is unavailable."
                    : "Preparing answer…")}
              </p>
              <span class={s.meta}>{t.model} · {t.phase}</span>
              {#if t.phase === "pending" || t.phase === "streaming"}<Button
                  onclick={() => stop(t)}>Stop generation</Button
                >{:else if t.phase === "stopped" || t.phase === "failed"}<Button
                  disabled={chat.turns.some(
                    (x) => x.phase === "pending" || x.phase === "streaming",
                  )}
                  onclick={() => generate(chat, t)}>Retry answer</Button
                >{:else}
                {#if t.rich}<button
                    class={w.photoButton}
                    onclick={async () => {
                      preview = "earthrise";
                      await tick();
                      dialog.showModal();
                    }}
                    ><img
                      src="/earthrise.jpg"
                      alt="Earth above the lunar horizon"
                      class={w.photo}
                    />Preview Earthrise</button
                  >{/if}
                <label
                  >Compare photographs<select bind:value={t.focus}
                    ><option>All</option><option>Earth</option><option
                      >Moon</option
                    ></select
                  ></label
                ><LayoutGrid
                  label="Archive sources"
                  items={records
                    .filter((r) => t.focus === "All" || r.subject === t.focus)
                    .map((r) => ({
                      key: r.id,
                      label: r.name,
                      href: "#source-" + chat.id + "-" + t.id + "-" + r.id,
                    }))}
                  linkId={(key) => "source-" + t.id + "-" + key}
                />
                <div class={s.row}>
                  {#each ["Compare missions", "Explain Earthrise"] as follow (follow)}<Button
                      disabled={chat.turns.some(
                        (x) => x.phase === "pending" || x.phase === "streaming",
                      )}
                      onclick={() => send(follow)}>{follow}</Button
                    >{/each}
                </div>{/if}
            </article>{:else}<p>
              Ask about an Apollo photograph or compare two missions.
            </p>{/each}
        </div>
        <form
          class={s.stack}
          onsubmit={(e) => {
            e.preventDefault();
            send(chat.draft);
          }}
        >
          <label for="prompt">Message</label><textarea
            class={w.composer}
            id="prompt"
            bind:this={composer}
            bind:value={chat.draft}
          ></textarea><Button
            primary
            type="submit"
            disabled={!chat.draft.trim() ||
              chat.turns.some(
                (t) => t.phase === "pending" || t.phase === "streaming",
              )}>Send message</Button
          >
        </form>
      </section>{/if}
  </div>
  <dialog bind:this={dialog} aria-labelledby="picture">
    <h2 id="picture">Earthrise preview</h2>
    {#if preview}<img
        src="/earthrise.jpg"
        alt="Earth seen from the Moon during Apollo 8"
      />{/if}<Button onclick={() => dialog.close()}>Close preview</Button>
  </dialog></Shell
>
