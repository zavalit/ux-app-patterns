import type { StorybookConfig } from "@storybook/svelte-vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
const config: StorybookConfig = {
  viteFinal(config) {
    config.plugins = [...(config.plugins ?? []), ...svelte()];
    return config;
  },
  framework: "@storybook/svelte-vite",
  stories: [
    "../packages/design-system/src/**/*.stories.ts",
    "../apps/*/src/**/*.stories.ts",
  ],
};
export default config;
