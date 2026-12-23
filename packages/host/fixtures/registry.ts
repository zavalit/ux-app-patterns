import {
  createPlaywrightExecutorPlugin,
  type LocatorAdapters,
} from "@ux-app-patterns/executor-playwright";
import focusInvocationsResolverPlugin from "@ux-app-patterns/focus/invocations";
import materialisationFallbackPlugin from "@ux-app-patterns/focus/materialisation-fallback";
import navigationTreeMaterialiserPlugin from "@ux-app-patterns/focus/navigation-tree";
import focusRestoreObserverPlugin from "@ux-app-patterns/focus/observer";
import focusRestoreCheckPlugin from "@ux-app-patterns/focus/restore";
import {
  createUjgModelPlugin,
  scenarioResolverPlugin,
} from "@ux-app-patterns/model-ujg";
import type { Registry } from "../src/index.ts";
import { fileEffects, fileManagerPlugins } from "./file-manager.ts";
import { tilesPlugins } from "./tiles.ts";

export const adapters: LocatorAdapters = {
  "urn:ux-app-patterns:locator:css": (page, selector) =>
    page.locator(String(selector)),
};

/** Direct in-place plugin registry for the workspace demonstrations and tests. */
export const registry: Registry = {
  "@ux-app-patterns/model-ujg": createUjgModelPlugin(fileEffects),
  "@ux-app-patterns/model-ujg/scenario": scenarioResolverPlugin,
  "@ux-app-patterns/executor-playwright":
    createPlaywrightExecutorPlugin(adapters),
  "@ux-app-patterns/focus/invocations": focusInvocationsResolverPlugin,
  "@ux-app-patterns/focus/restore": focusRestoreCheckPlugin,
  "@ux-app-patterns/focus/observer": focusRestoreObserverPlugin,
  "@ux-app-patterns/focus/navigation-tree": navigationTreeMaterialiserPlugin,
  "@ux-app-patterns/focus/materialisation-fallback":
    materialisationFallbackPlugin,
  ...fileManagerPlugins,
  ...tilesPlugins,
};
