<script lang="ts">
  import type { FileItem } from "../fixtures";
  let { kind }: { kind: FileItem["kind"] } = $props();
  const marks = {
    PDF: { color: "#c8372d", path: "M6 11.5h8v5H6z" },
    Text: { color: "#595e6c", path: "M6 10.5h8M6 13.5h8M6 16.5h5" },
    Image: { color: "#1f7fd1", path: "m5.5 17 3-4 2 2.5 1.5-2 2.5 3.5z" },
  } as const;
  const mark = $derived(marks[kind]);
</script>

<svg
  aria-hidden="true"
  width="20"
  height="22"
  viewBox="0 0 20 22"
  fill="none"
  stroke={mark.color}
  stroke-width="1.5"
  stroke-linecap="round"
  stroke-linejoin="round"
>
  <path
    d="M3 4a2.5 2.5 0 0 1 2.5-2.5h6L17 7v11a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 3 18Z"
    fill="#fff"
  />
  <path d="M11.5 1.5V7H17" />
  <path d={mark.path} fill={kind === "Text" ? "none" : mark.color} />
</svg>
