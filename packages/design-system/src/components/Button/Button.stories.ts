import type { Meta, StoryObj } from "@storybook/svelte-vite";
import Button from "./Button.svelte";
const meta = {
  component: Button,
  title: "Actions/Button",
  args: { label: "Save changes", primary: true },
} satisfies Meta<typeof Button>;
export default meta;
export const Command: StoryObj<typeof meta> = {};
export const Disabled: StoryObj<typeof meta> = { args: { disabled: true } };
