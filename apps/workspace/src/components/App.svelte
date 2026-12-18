<script lang="ts">
  import { onMount, tick } from "svelte";
  import Shell from "@ux-app-patterns/design-system/shell";
  import Button from "@ux-app-patterns/design-system/button";
  import Tabs from "@ux-app-patterns/design-system/tabs";
  import Splitter from "@ux-app-patterns/design-system/splitter";
  import FormattingToolbar from "./FormattingToolbar.svelte";
  import EditorMenu from "./EditorMenu.svelte";
  import s from "@ux-app-patterns/design-system/layout.module.css";
  import w from "./App.module.css";
  import { freshDocuments } from "../fixtures";
  let docs = $state(freshDocuments()),
    id = $state("field"),
    home = $state(false),
    draft = $state<string | null>(null),
    tab = $state("Details"),
    pane = $state(28),
    status = $state(""),
    compact = $state(false),
    hint = $state(false),
    color = $state([46,92,69]);
  let {switchVariant="button"}:{switchVariant?:string}=$props();
  let current = $derived(docs.find((d) => d.id === id));
  let region: HTMLElement,
    settings: HTMLDialogElement,
    about: HTMLDialogElement,
    docHeading: HTMLHeadingElement;

  function route() {
    const hash = location.hash.slice(1);
    if (hash === "content") return;
    home = hash === "library";
    if(!home)id = docs.some((d) => d.id === hash) ? hash : (docs[0]?.id ?? "");
    draft = null;
    tab = "Details";
  }
  onMount(() => {
    route();
    window.addEventListener("hashchange", route);
    return () => window.removeEventListener("hashchange", route);
  });
  function save() {
    if (current && draft !== null) {
      current.text = draft;
      current.revisions++;
      draft = null;
      status = "Changes saved";
    }
  }
  async function remove() {
    if (!current) return;
    docs = docs.filter((d) => d.id !== id);
    id = docs[0]?.id ?? "";
    history.replaceState(null, "", "#" + id);
    draft = null;
    status = "Document deleted";
    await tick();
    docHeading?.focus();
  }
</script>

<Shell name="Document Workspace" title={home ? "Library" : "Writing desk"}
  >{#snippet nav()}<a href="#library">Library</a><a href={"#" + id}
      >Writing desk</a
    >{/snippet}{#snippet actions()}<Button onclick={() => settings.showModal()}
      >Settings</Button
    >{/snippet}
  {#if home}<div class={s.panel}>
      <h2>Documents</h2>
      {#each docs as d (d.id)}<a href={"#" + d.id}>{d.name}</a>{/each}
    </div>{:else}
    <div bind:this={region} class={w.editor} style:--pane={pane + "%"}>
      <aside
        id="document-list"
        class={s.side}
        aria-label="Documents"
        hidden={pane === 0}
        style:display={pane === 0 ? "none" : undefined}
      >
        <h2>Documents</h2>
        {#each docs as d (d.id)}<a
            href={"#" + d.id}
            aria-current={id === d.id ? "page" : undefined}>{d.name}</a
          >{/each}
      </aside>
      <Splitter
        label="Documents"
        controls="document-list"
        bind:value={pane}
        container={() => region}
      />
      <section class={s.panel}>
        <h2 bind:this={docHeading} tabindex="-1">
          {current?.name ?? "No documents"}
        </h2>
        {#if current}<div class={s.row}>
            <EditorMenu
              file={[
                { label: "Edit", run: () => (draft = current?.text ?? "") },
                { label: "Delete", run: remove },
              ]}
              format={[
                {
                  label: "Bold",
                  role: "menuitemcheckbox",
                  checked: current.bold,
                  run: () => {
                    if (current) current.bold = !current.bold;
                  },
                },
                {
                  label: "Alignment",
                  children: (["left", "center", "right"] as const).map((a) => ({
                    label: "Align " + a,
                    role: "menuitemradio",
                    checked: current?.align === a,
                    run: () => {
                      if (current) current.align = a;
                    },
                  })),
                },
              ]}
            /><Button
              onclick={() => (draft = current?.text ?? "")}
              disabled={draft !== null}>Edit document</Button
            >
          </div>
          <FormattingToolbar doc={current}/>
          {#if draft !== null}<label
              >Document text<textarea bind:value={draft}></textarea></label
            >
            <div class={s.row}>
              <Button primary onclick={save}>Save changes</Button><Button
                onclick={() => {
                  draft = null;
                  status = "Edits discarded";
                }}>Cancel edit</Button
              >
            </div>{:else}<article
              aria-label="Preview"
              class={s.preview}
              style:font-size={current.size+"px"} style:border-inline-start={'4px solid rgb('+color.join(' ')+')'} style:color={current.ink==='Forest'?'var(--action-primary)':'var(--text-main)'}
              style:min-height={compact ? "4rem" : undefined}
              style:font-weight={current.bold ? "bold" : "normal"}
              style:text-align={current.align}
            >
              {current.text}
            </article>{/if}
          <Tabs
            label="Inspector"
            tabs={["Details", "History"]}
            bind:active={tab}
            >{#snippet panel(t: string)}<p>
                {t === "Details"
                  ? current.name + " · " + current.text.length + " characters"
                  : "Saved revisions: " + current.revisions}
              </p>{/snippet}</Tabs
          >{/if}
      </section>
    </div>{/if}
  <aside aria-label="Notifications" class={s.panel}>
    <h2>Notifications</h2>
    <p>Seed review is scheduled for Friday.</p>
  </aside>
  <p role="status">{status}</p>
  <dialog bind:this={settings} aria-labelledby="prefs">
    <div class={s.stack}>
      <h2 id="prefs">Settings</h2>
      {#if switchVariant==='checkbox'}<label><input type="checkbox" role="switch" bind:checked={compact}/>Compact preview</label>{:else}<button role="switch" aria-checked={compact} onclick={()=>compact=!compact}>Compact preview</button>{/if}
      <fieldset><legend>Preview accent</legend>{#each ['Red','Green','Blue'] as channel,i (channel)}<label>{channel}<input type="range" min="0" max="255" bind:value={color[i]}/></label>{/each}</fieldset>
      <div
        class={w.hint}
        onpointerenter={() => (hint = true)}
        onpointerleave={() => (hint = false)}
      >
        <button
          aria-label="About preview settings"
          aria-describedby={hint ? "tool-help" : undefined}
          onfocus={() => (hint = true)}
          onblur={() => (hint = false)}
          onkeydown={(e) => {
            if (e.key === "Escape" && hint) {
              e.preventDefault();
              e.stopPropagation();
              hint = false;
            }
          }}
          onclick={() => about.showModal()}>ⓘ</button
        >{#if hint}<span role="tooltip" id="tool-help"
            >Show details about preview settings</span
          >{/if}
      </div>
      <Button onclick={() => settings.close()}>Close settings</Button>
    </div>
  </dialog>
  <dialog bind:this={about} aria-labelledby="about-title">
    <h2 id="about-title">Preview settings</h2>
    <p>Formatting changes appear in the document preview.</p>
    <Button onclick={() => about.close()}>Return to settings</Button>
  </dialog></Shell
>
