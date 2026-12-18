import DatePicker from "./DatePicker.svelte";
export default {
  component: DatePicker,
  title: "Selection/DatePicker",
  args: { label: "Delivery date" },
};
export const Dialog = {};
export const Combobox = { args: { combobox: true, value: "2026-12-21" } };
