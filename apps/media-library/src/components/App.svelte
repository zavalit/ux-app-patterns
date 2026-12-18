<script lang="ts">
  import { onMount, tick } from "svelte";
  import Shell from "@ux-app-patterns/design-system/shell";
  import Button from "@ux-app-patterns/design-system/button";
  import s from "@ux-app-patterns/design-system/layout.module.css";
  import w from "./Media.module.css";
  import AlbumPicker from "./AlbumPicker.svelte";
  import Rating from "./Rating.svelte";
  import { tracks, freshPlaylist } from "../fixtures";
  let {
    variant = "basic",
  }: { variant?: "basic" | "tabs" | "grouped" | "multi" | "vertical" | "albums" | "rating-slider" | "rating-group" } =
    $props();
  let slide = $state(0),
    rotating = $state(true),
    hover = $state(false),
    playlist = $state(freshPlaylist()),
    selected = $state([tracks[0].id]),
    active = $state(0),
    playing = $state(false),
    track = $state(tracks[0].id),
    duration = $state(0),
    position = $state(0),
    volume = $state(60),
    ratings = $state<Record<string, number>>({}),
    preview = $state(0),
    error = $state("");
  let pointerRotation: boolean | undefined;
  let audio: HTMLAudioElement = $state() as HTMLAudioElement,
    dialog: HTMLDialogElement,
    pickers: HTMLButtonElement[] = [];
  let current = $derived(tracks.find((t) => t.id === track)!),
    featured = $derived(tracks[slide]);
  $effect(() => {
    if (!rotating || hover) return;
    const t = setInterval(() => (slide = (slide + 1) % tracks.length), 5000);
    return () => clearInterval(t);
  });
  $effect(() => {
    if (audio) audio.volume = volume / 100;
  });
  onMount(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches)
      rotating = false;
  });
  function show(i: number) {
    slide = (i + tracks.length) % tracks.length;
  }
  function choose(i: number, toggle = false) {
    active = i;
    const id = playlist[i];
    selected =
      toggle && variant === "multi"
        ? selected.includes(id)
          ? selected.filter((v) => v !== id)
          : [...selected, id]
        : [id];
  }
  function listKey(e: KeyboardEvent) {
    if(e.altKey&&(e.key==='ArrowUp'||e.key==='ArrowDown')){e.preventDefault();reorder(e.key==='ArrowUp'?-1:1);return}
    const n =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? playlist.length - 1
          : e.key === "ArrowDown"
            ? Math.min(playlist.length - 1, active + 1)
            : e.key === "ArrowUp"
              ? Math.max(0, active - 1)
              : -1;
    if (n >= 0) {
      active = n;
      if (variant !== "multi") choose(n);
    } else if (e.key === " ") choose(active, true);
    else if (e.key === "Enter") {
      track = playlist[active];
      position = 0;
    } else return;
    e.preventDefault();
  }
  function canMove(delta:number){return playlist.some((id,i)=>selected.includes(id)&&playlist[i+delta]!==undefined&&!selected.includes(playlist[i+delta]))}
  function reorder(delta:number){const focused=playlist[active],indices=playlist.map((_,i)=>i);if(delta>0)indices.reverse();for(const i of indices){const to=i+delta;if(selected.includes(playlist[i])&&playlist[to]!==undefined&&!selected.includes(playlist[to]))[playlist[i],playlist[to]]=[playlist[to],playlist[i]]}active=playlist.indexOf(focused)}
  async function play() {
    error = "";
    try {
      await audio.play();
    } catch {
      error = "Playback could not start.";
    }
  }
  function activate() {
    if (selected.length === 1) {
      track = selected[0];
      position = 0;
      tick().then(play);
    }
  }
  function pickerKey(e: KeyboardEvent) {
    if (variant !== "tabs") return;
    const n =
      e.key === "ArrowRight"
        ? slide + 1
        : e.key === "ArrowLeft"
          ? slide - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? tracks.length - 1
              : null;
    if (n !== null) {
      e.preventDefault();
      show(n);
      pickers[slide].focus();
    }
  }
</script>

<Shell name="Media Library" title="Lunar collection">{#snippet footer()}Apollo photographs courtesy of NASA. Audio studies created for this collection.{/snippet}
  <section
    class={s.panel}
    aria-label="Featured photographs"
    aria-roledescription="carousel"
    onfocusin={() => (rotating = false)}
    onpointerenter={() => (hover = true)}
    onpointerleave={() => (hover = false)}
  >
    <div class={s.row}>
      <h2>Featured photographs</h2>
      <Button onpointerdown={()=>pointerRotation=rotating} onclick={()=>{rotating=!(pointerRotation??rotating);pointerRotation=undefined}}
        >{rotating ? "Pause rotation" : "Start rotation"}</Button
      >
    </div>
    <div
      class={w.hero}
      role={variant === "tabs" ? "tabpanel" : "group"}
      id="featured-slide"
      aria-label={featured.title}
    >
      <img src={"/" + featured.id + ".jpg"} alt={featured.alt} />
      <div class={s.stack}>
        <p class={s.meta}>{featured.mission}</p>
        <h2>{featured.title}</h2>
        <Button
          onclick={() => {
            preview = slide;
            dialog.showModal();
          }}>View photograph</Button
        >
      </div>
    </div>
    <div class={s.row}>
      <Button onclick={() => show(slide - 1)}>Previous slide</Button><Button
        onclick={() => show(slide + 1)}>Next slide</Button
      >
    </div>
    {#if variant === "tabs" || variant === "grouped"}<div
        role={variant === "tabs" ? "tablist" : "group"}
        aria-label="Choose photograph"
        class={s.row}
      >
        {#each tracks as t, i (t.id)}<button
            bind:this={pickers[i]}
            role={variant === "tabs" ? "tab" : undefined}
            aria-selected={variant === "tabs" ? slide === i : undefined}
            aria-disabled={variant === "grouped" && slide === i
              ? true
              : undefined}
            aria-controls="featured-slide"
            tabindex={variant === "tabs" && slide !== i ? -1 : 0}
            onclick={() => show(i)}
            onkeydown={pickerKey}>{t.title}</button
          >{/each}
      </div>{/if}
  </section>
  <div class={s.columns}>
    <section class={s.side}>
      <h2>Playlist</h2>{#if variant==="albums"}<AlbumPicker choose={id=>{choose(playlist.indexOf(id));show(tracks.findIndex(t=>t.id===id))}}/>{/if}
      <div
        class={w.list}
        role="listbox"
        aria-label="Playlist"
        tabindex="0"
        aria-multiselectable={variant === "multi" || undefined}
        aria-activedescendant={"track-" + playlist[active]}
        onkeydown={listKey}
      >
        {#each playlist as id, i (id)}<div
            class={w.option}
            role="option"
            id={"track-" + id}
            aria-selected={selected.includes(id)}
            data-active={active === i}
            onclick={(e) => {
              choose(i, true);
              e.currentTarget.parentElement?.focus();
            }}
          >
            {tracks.find((t) => t.id === id)?.title}
          </div>{/each}
      </div>
      <div class={s.row}>
        <Button
          disabled={!canMove(-1)}
          onclick={() => reorder(-1)}>Move up</Button
        ><Button
          disabled={!canMove(1)}
          onclick={() => reorder(1)}>Move down</Button
        >
      </div>
      <Button primary disabled={selected.length !== 1} onclick={activate}
        >Play selected</Button
      >
    </section>
    <section class={s.panel} aria-label="Player">
      <h2>{current.title}</h2>
      <p>{current.mission} · Original audio study</p>
      <audio
        bind:this={audio}
        src={"/" + track + ".wav"}
        onloadedmetadata={() => (duration = audio.duration)}
        ontimeupdate={() => (position = audio.currentTime)}
        onplay={() => (playing = true)}
        onpause={() => (playing = false)}
        onended={() => (playing = false)}
      ></audio>
      <Button onclick={() => (playing ? audio.pause() : play())}
        >{playing ? "Pause audio" : "Play audio"}</Button
      ><label
        >Seek position<input
          type="range"
          min="0"
          max={duration || 8}
          step="0.1"
          value={position}
          aria-valuetext={Math.floor(position) + " seconds"}
          oninput={(e) => {
            if (duration) audio.currentTime = e.currentTarget.valueAsNumber;
          }}
        /></label
      ><label
        >Volume<input
          class={variant === "vertical" ? w.vertical : undefined}
          aria-orientation={variant === "vertical" ? "vertical" : "horizontal"}
          type="range"
          min="0"
          max="100"
          bind:value={volume}
          aria-valuetext={volume + " percent"}
        /></label
      >
      <Rating title={current.title} bind:value={ratings[track]} {variant}/>
      {#if error}<p role="alert">{error}</p>{/if}
    </section>
  </div>
  <dialog bind:this={dialog} aria-labelledby="gallery-preview">
    <h2 id="gallery-preview">{tracks[preview].title}</h2>
    <img src={"/" + tracks[preview].id + ".jpg"} alt={tracks[preview].alt} />
    <p>{tracks[preview].mission} · NASA</p>
    <Button onclick={() => dialog.close()}>Close preview</Button>
  </dialog></Shell
>
