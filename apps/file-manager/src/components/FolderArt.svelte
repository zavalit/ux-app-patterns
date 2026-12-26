<script lang="ts">
  const id = $props.id();
</script>

<svg aria-hidden="true" width="72" height="56" viewBox="0 0 72 56">
  <defs>
    <linearGradient id={id + "-back"} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2f86d6" />
      <stop offset="1" stop-color="#1f6fbd" />
    </linearGradient>
    <linearGradient id={id + "-front"} x1="0" y1="0" x2="0.25" y2="1">
      <stop offset="0" stop-color="#9ed6fb" />
      <stop offset="0.45" stop-color="#5fb2f0" />
      <stop offset="1" stop-color="#3b94e4" />
    </linearGradient>
  </defs>
  <path
    d="M3 9a6 6 0 0 1 6-6h14.5a6 6 0 0 1 4.2 1.8l2.6 2.6A6 6 0 0 0 34.5 9H63a6 6 0 0 1 6 6v30a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6Z"
    fill="url(#{id}-back)"
  />
  <path d="M9 12h54v10H9z" fill="#fff" opacity="0.85" />
  <path
    d="M1.5 21a5 5 0 0 1 5-5h59a5 5 0 0 1 5 5.4L68.6 48a6 6 0 0 1-6 5.6H9.4a6 6 0 0 1-6-5.6Z"
    fill="url(#{id}-front)"
  />
  <path
    d="M2.5 21a4 4 0 0 1 4-4h59a4 4 0 0 1 4 4"
    fill="none"
    stroke="#fff"
    stroke-opacity="0.7"
  />
</svg>
