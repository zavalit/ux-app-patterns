import {
  cssExtension,
  cssLocator,
  loadModel,
  playwrightExecutor,
  pointer,
  scenarioResolver,
  type Registry,
} from "@ux-app-patterns/model-ujg";
import { fileManagerClient, fileManagerExtension } from "./file-manager.ts";

/** The components that `use` can name in this repository. */
export const registry: Registry = {
  models: { "model-ujg": () => loadModel },
  extensions: { "file-manager-extension": fileManagerExtension },
  scenarioResolvers: { scenario: scenarioResolver },
  executors: {
    playwright: (options, client) =>
      playwrightExecutor(options, client, { [cssExtension]: cssLocator }),
  },
  clients: { "file-manager-client": fileManagerClient },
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
