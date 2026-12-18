import Combobox from "./Combobox.svelte";
export default {
  component: Combobox,
  title: "Selection/Combobox",
  args: {
    label: "Collection",
    options: ["Apollo 8", "Apollo 11", "Apollo 17"],
    value: "",
  },
};
export const Manual = {};
export const Inline = { args: { mode: "inline" } };
export const Automatic = { args: { mode: "automatic" } };
export const SelectOnly = { args: { mode: "select" } };
export const Unfiltered = { args: { mode: "none" } };
