// Maps the component names of a mesh.yaml to the workspace packages; the CLI loads it with `--plugins`.
// It holds nothing about an application: what a suite tests is declared in its mesh.yaml and its model.
import {
  createPlaywrightExecutorPlugin,
  urlClientPlugin,
  type LocatorAdapters,
} from "@ux-app-patterns/executor-playwright";
import focusInvocationsResolverPlugin from "@ux-app-patterns/focus/invocations";
import materialisationFallbackPlugin from "@ux-app-patterns/focus/materialisation-fallback";
import navigationTreeMaterialiserPlugin from "@ux-app-patterns/focus/navigation-tree";
import focusRestoreObserverPlugin from "@ux-app-patterns/focus/observer";
import focusRestoreCheckPlugin from "@ux-app-patterns/focus/restore";
import shortcutsPlugin from "@ux-app-patterns/focus/shortcuts";
import {
  createUjgModelPlugin,
  scenarioResolverPlugin,
} from "@ux-app-patterns/model-ujg";
import type { Registry } from "@ux-app-patterns/host";

export const adapters: LocatorAdapters = {
  "urn:ux-app-patterns:locator:css": (page, selector) =>
    page.locator(String(selector)),
};

export const registry: Registry = {
  "@ux-app-patterns/model-ujg": createUjgModelPlugin(),
  "@ux-app-patterns/model-ujg/scenario": scenarioResolverPlugin,
  "@ux-app-patterns/executor-playwright":
    createPlaywrightExecutorPlugin(adapters),
  "@ux-app-patterns/executor-playwright/url": urlClientPlugin,
  "@ux-app-patterns/focus/invocations": focusInvocationsResolverPlugin,
  "@ux-app-patterns/focus/restore": focusRestoreCheckPlugin,
  "@ux-app-patterns/focus/observer": focusRestoreObserverPlugin,
  "@ux-app-patterns/focus/navigation-tree": navigationTreeMaterialiserPlugin,
  "@ux-app-patterns/focus/shortcuts": shortcutsPlugin,
  "@ux-app-patterns/focus/materialisation-fallback":
    materialisationFallbackPlugin,
};
