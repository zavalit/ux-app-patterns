import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import svelte from "@astrojs/svelte";
import { compileManifest } from "@ux-app-patterns/inspector/manifest";
import { defineConfig } from "astro/config";

function ujgInspector({ model }) {
  return {
    name: "ujg-inspector",
    hooks: {
      "astro:config:setup": ({
        command,
        config,
        injectScript,
        addWatchFile,
      }) => {
        if (command !== "dev") return;
        const { entries, files } = compileManifest(
          resolve(fileURLToPath(config.root), model),
        );
        for (const file of files) addWatchFile(file);
        injectScript(
          "page",
          `import { boot } from "@ux-app-patterns/inspector/overlay"; boot(${JSON.stringify(entries)});`,
        );
      },
    },
  };
}

export default defineConfig({
  integrations: [svelte(), ujgInspector({ model: "./model/model.yamlld" })],
  output: "static",
  devToolbar: { enabled: false },
});
