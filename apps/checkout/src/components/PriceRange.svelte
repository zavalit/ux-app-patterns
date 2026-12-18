<script lang="ts">
  import styles from "./Shop.module.css";
  let { low = $bindable(0), high = $bindable(40) } = $props();
  let rail: HTMLDivElement;
  function change(min: boolean, n: number) {
    n = Math.round(n);
    if (min) low = Math.max(0, Math.min(n, high));
    else high = Math.max(low, Math.min(40, n));
  }
  function key(e: KeyboardEvent, min: boolean) {
    const n = min ? low : high;
    const step: Record<string, number> = {
      ArrowUp: 1,
      ArrowRight: 1,
      ArrowDown: -1,
      ArrowLeft: -1,
      PageUp: 5,
      PageDown: -5,
    };
    if (e.key === "Home") change(min, min ? 0 : low);
    else if (e.key === "End") change(min, min ? high : 40);
    else if (e.key in step) change(min, n + step[e.key]);
    else return;
    e.preventDefault();
  }
  function move(e: PointerEvent, min: boolean) {
    const target = e.currentTarget as HTMLElement;
    if (!target.hasPointerCapture(e.pointerId)) return;
    const rect = rail.getBoundingClientRect();
    change(min, (40 * (e.clientX - rect.left)) / rect.width);
  }
</script>

<fieldset>
  <legend>Price range</legend>
  <p>€{low} – €{high}</p>
  <div bind:this={rail} class={styles.rail}>
    {#each [true, false] as min (min)}<div
        class={styles.thumb}
        style:left={(min ? low : high) * 2.5 + "%"}
        role="slider"
        aria-label={min ? "Minimum price" : "Maximum price"}
        aria-valuemin={min ? 0 : low}
        aria-valuemax={min ? high : 40}
        aria-valuenow={min ? low : high}
        aria-valuetext={"€" + (min ? low : high)}
        tabindex="0"
        onkeydown={(e) => key(e, min)}
        onpointerdown={(e) => {
          e.currentTarget.focus();
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onpointermove={(e) => move(e, min)}
      ></div>{/each}
  </div>
</fieldset>
