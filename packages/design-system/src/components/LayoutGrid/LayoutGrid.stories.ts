import LayoutGrid from "./LayoutGrid.svelte";
export default {
  component: LayoutGrid,
  title: "Navigation/LayoutGrid",
  args: {
    label: "Sources",
    items: [
      { key: "gallery", label: "Gallery", href: "#gallery" },
      { key: "list", label: "List", href: "#list" },
    ],
  },
};
export const Resources = {};
