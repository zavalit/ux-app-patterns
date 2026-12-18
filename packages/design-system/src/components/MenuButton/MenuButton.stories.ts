import type { Meta, StoryObj } from "@storybook/svelte-vite";
import MenuButton from "./MenuButton.svelte";
const meta = {
  component: MenuButton,
  title: "Actions/MenuButton",
  args: {
    label: "File actions",
    items: [
      { label: "Details", run: () => {} },
      { label: "Rename", run: () => {} },
      { label: "Delete", run: () => {}, disabled: true },
    ],
  },
} satisfies Meta<typeof MenuButton>;
export default meta;
export const Commands: StoryObj<typeof meta> = {};
export const ActiveDescendant: StoryObj<typeof meta> = {
  args: { activeDescendant: true },
};
