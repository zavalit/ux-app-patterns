<script lang="ts">
  import styles from "./Splitter.module.css";
  let {
    label,
    controls,
    value = $bindable(),
    container,
  }: {
    label: string;
    controls: string;
    value: number;
    container: () => HTMLElement;
  } = $props();
  let last = 28;
  function resize(v: number) {
    value = Math.max(0, Math.min(60, Math.round(v)));
  }
  function key(e: KeyboardEvent) {
    if (e.key === "ArrowLeft") resize(value - 2);
    else if (e.key === "ArrowRight") resize(value + 2);
    else if (e.key === "Home") resize(0);
    else if (e.key === "End") resize(60);
    else if (e.key === "Enter") {
      if (value) {
        last = value;
        resize(0);
      } else resize(last);
    } else return;
    e.preventDefault();
  }
  function move(e: PointerEvent) {
    if (
      !e.currentTarget ||
      !(e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)
    )
      return;
    const r = container().getBoundingClientRect();
    resize(((e.clientX - r.left) * 100) / r.width);
  }
</script>

<div
  class={styles.grip}
  role="separator"
  aria-label={label}
  aria-controls={controls}
  aria-orientation="vertical"
  aria-valuenow={value}
  aria-valuemin={0}
  aria-valuemax={60}
  tabindex="0"
  onkeydown={key}
  onpointerdown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
  onpointermove={move}
  onpointerup={(e) => e.currentTarget.releasePointerCapture(e.pointerId)}
></div>
