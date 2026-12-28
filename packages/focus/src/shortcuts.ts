// Shortcuts that have to work at certain places (`@ux-app-patterns/focus/shortcuts`).
// The path says that a step returns, the page says where the user is, and `keys.ts` says which key does it.
import type {
  CanonicalMaterialiser,
  CanonicalMaterialiserPlugin,
  CanonicalOutcome,
  Locator,
} from "@ux-app-patterns/execution-model";
import {
  playwrightContract,
  type PlaywrightPlatform,
  type RecognizedObject,
} from "@ux-app-patterns/executor-playwright/contract";
import { leaveKeys } from "./keys.ts";
import {
  isFocusContext,
  type ExpectedStart,
  type FocusStructure,
} from "./progression.ts";
import { containersAround, describeObject } from "./tree.ts";

export type ShortcutRequest = Readonly<{
  target: RecognizedObject;
  targetLocators: readonly Locator[];
  start: ExpectedStart;
  structure: FocusStructure;
  returns?: true;
}>;

export function deriveShortcut({
  target,
  targetLocators,
  start,
  structure,
  returns,
}: ShortcutRequest): CanonicalOutcome {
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
}

export const shortcuts: CanonicalMaterialiser<PlaywrightPlatform> =
  Object.freeze({
    requiresPrepare: true as const,
    derive({ target, context }) {
      if (!isFocusContext(context))
        throw new Error("Missing focus navigation context");
      return deriveShortcut({
        target: context.target,
        targetLocators: target.locators,
        start: context.start,
        structure: context.structure,
        ...(target.returns && { returns: true as const }),
      });
    },
  });

export const shortcutsPlugin: CanonicalMaterialiserPlugin<PlaywrightPlatform> =
  {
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
