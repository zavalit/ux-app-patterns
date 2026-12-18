import type { Meta, StoryObj } from "@storybook/svelte-vite";
import App from "./App.svelte";
const meta = {
  component: App,
  title: "Applications/File Manager",
} satisfies Meta<typeof App>;
export default meta;
export const Documents: StoryObj<typeof meta> = {};

export const DeclaredTree: StoryObj<typeof meta> = { args: { declared: true } };
export const NavigationTree: StoryObj<typeof meta> = {
  args: { navigationTree: true },
};
export const ActiveDescendant: StoryObj<typeof meta> = {
  args: { activeDescendant: true },
};
