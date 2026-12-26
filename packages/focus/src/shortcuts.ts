// Shortcuts that have to work at certain places (`@ux-app-patterns/focus/shortcuts`).
// The path says that a step returns, the page says where the user is, and `keys.ts` says which key does it.
import type { MaterialiserPlugin } from "@ux-app-patterns/execution-model";
import {
  playwrightContract,
  type PlaywrightCanonicalMaterialiser,
  type PlaywrightPlatform,
} from "@ux-app-patterns/executor-playwright/contract";
import { leaveKeys } from "./keys.ts";
import { containersAround, describeObject } from "./tree.ts";

export const shortcuts: PlaywrightCanonicalMaterialiser = {
  derive({ target, targetLocators, start, structure, returns }) {
    const inside =
      start.kind === "object"
        ? containersAround(structure, start.object.key)[0]
        : undefined;
    const key = inside && leaveKeys[inside.container.role];
    if (!returns || !key)
      return {
        kind: "unknown",
        reason: `no shortcut leads to ${describeObject(target)}`,
      };
    return {
      kind: "steps",
      steps: [{ kind: "press", target: targetLocators, params: { key } }],
    };
  },
};

export const shortcutsPlugin: MaterialiserPlugin<PlaywrightPlatform> = {
  kind: "materialiser",
  role: "canonical",
  platformContract: playwrightContract,
  requiredInputModes: ["keyboard"],
  create(options) {
    const unknown = Object.keys(options);
    if (unknown.length)
      throw new Error(
        `Materialiser focus/shortcuts: unknown options ${unknown.join(", ")}`,
      );
    return shortcuts;
  },
};

export default shortcutsPlugin;
