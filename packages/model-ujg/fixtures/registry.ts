import {
  playwrightExecutor,
  pointer,
  type Client,
  type LocatorAdapters,
  type Registry,
} from "../src/index.ts";
import { fileManagerClient, fileManagerExtension } from "./file-manager.ts";
import { tilesClient, tilesExtension } from "./tiles.ts";

export const adapters: LocatorAdapters = {
  "urn:ux-app-patterns:locator:css": (page, selector) =>
    page.locator(String(selector)),
};

/** The components that a configuration in this repository can name. */
export const registry: Registry = {
  extensions: {
    "file-manager-extension": fileManagerExtension,
    "tiles-extension": tilesExtension,
  },
  executors: {
    playwright: ({ headless }, client: Client) =>
      playwrightExecutor({ headless: headless !== false }, client, adapters),
  },
  clients: {
    "file-manager-client": fileManagerClient,
    "tiles-client": () => tilesClient(),
  },
  modalitySelectors: {
    pointer: () => ({
      select(available) {
        if (!available.includes(pointer))
          throw new Error("The executor offers no pointer");
        return pointer;
      },
    }),
  },
};
