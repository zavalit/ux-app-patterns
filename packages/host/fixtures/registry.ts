import {
  keyboard,
  pointer,
  tap,
  type Client,
} from "@ux-app-patterns/execution-model";
import {
  playwrightExecutor,
  type LocatorAdapters,
} from "@ux-app-patterns/executor-playwright";
import type { Registry } from "../src/index.ts";
import { fileManagerClient, fileManagerExtension } from "./file-manager.ts";
import { tilesClient, tilesExtension } from "./tiles.ts";

export const adapters: LocatorAdapters = {
  "urn:ux-app-patterns:locator:css": (page, selector) =>
    page.locator(String(selector)),
};

/** The components that a configuration in this repository can name. */
const requireModality = (modality: string) => () => ({
  select(available: readonly string[]) {
    if (!available.includes(modality))
      throw new Error(`The executor offers no ${modality}`);
    return modality;
  },
});

export const registry: Registry = {
  extensions: {
    "file-manager-extension": fileManagerExtension,
    "tiles-extension": tilesExtension,
  },
  executors: {
    playwright: ({ headless, phone }, client: Client) => {
      if (phone !== undefined && phone !== "portrait" && phone !== "landscape")
        throw new Error("phone must be portrait or landscape");
      return playwrightExecutor(
        { headless: headless !== false, ...(phone ? { phone } : {}) },
        client,
        adapters,
      );
    },
  },
  clients: {
    "file-manager-client": fileManagerClient,
    "tiles-client": () => tilesClient(),
  },
  modalitySelectors: {
    pointer: requireModality(pointer),
    keyboard: requireModality(keyboard),
    tap: requireModality(tap),
  },
};
