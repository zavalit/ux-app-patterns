import type { Meta, StoryObj } from "@storybook/svelte-vite";
import Icon from "./Icon.svelte";
const meta = {
  component: Icon,
  title: "Foundations/Icon",
} satisfies Meta<typeof Icon>;
export default meta;
export const Folder: StoryObj<typeof meta> = { args: { name: "folder" } };
export const Search: StoryObj<typeof meta> = { args: { name: "search" } };
