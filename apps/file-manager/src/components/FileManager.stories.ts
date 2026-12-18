import type { Meta, StoryObj } from "@storybook/svelte-vite";
import App from "./App.svelte";
const meta = {
  component: App,
  title: "Applications/File Manager",
} satisfies Meta<typeof App>;
export default meta;
export const Documents: StoryObj<typeof meta> = {};
