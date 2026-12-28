<script module lang="ts">
  /** One stroke, one grid of 16. Icons accompany words and are never the only label. */
  const paths = {
    chevron: "m6.25 4.5 3.5 3.5-3.5 3.5",
    down: "m4.5 6.25 3.5 3.5 3.5-3.5",
    search:
      "M7.25 12a4.75 4.75 0 1 0 0-9.5 4.75 4.75 0 0 0 0 9.5Zm3.5-1.25 3 3",
    folder:
      "M2 4.75c0-.83.67-1.5 1.5-1.5h2.38c.4 0 .78.16 1.06.44l.87.87c.28.28.66.44 1.06.44h3.63c.83 0 1.5.67 1.5 1.5v4.75c0 .83-.67 1.5-1.5 1.5h-9c-.83 0-1.5-.67-1.5-1.5Z",
    more: "M3.5 8h.01M8 8h.01M12.5 8h.01",
    plus: "M8 3.5v9M3.5 8h9",
  } as const;
  export type IconName = keyof typeof paths;
</script>

<script lang="ts">
  let { name }: { name: IconName } = $props();
</script>

<svg
  aria-hidden="true"
  width="16"
  height="16"
  viewBox="0 0 16 16"
  fill="none"
  stroke="currentColor"
  stroke-width={name === "more" ? 2 : 1.5}
  stroke-linecap="round"
  stroke-linejoin="round"
  style:flex-shrink="0"
>
  <path d={paths[name]} />
</svg>
