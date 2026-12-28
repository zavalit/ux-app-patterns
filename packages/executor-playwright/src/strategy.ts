// Built-in Playwright strategies for input modes with direct physical routes (default pointer, touch tap).
// Zero @playwright/test imports; zero knowledge of external route composition.
import {
  assertNever,
  type Id,
  type InteractionStrategy,
} from "@ux-app-patterns/execution-model";
import type {
  PlaywrightReadPlatform,
  PlaywrightRecoveryPlatform,
} from "./contract.ts";

const defaultStrategy: InteractionStrategy<
  PlaywrightReadPlatform,
  PlaywrightRecoveryPlatform
> = {
  async derive(platform, { locators }, intent) {
    switch (intent.kind) {
      case "reach":
        return { steps: [{ kind: "pointAt", target: locators }] };
      case "activate": {
        if (!platform.isHovered)
          throw new Error("Playwright platform does not support hover checks");
        const hovered = await platform.isHovered(locators);
        return {
          steps: hovered
            ? [{ kind: "activate", target: locators }]
            : [
                { kind: "pointAt", target: locators },
                { kind: "activate", target: locators },
              ],
        };
      }
      case "mutate": {
        if (!platform.isHovered)
          throw new Error("Playwright platform does not support hover checks");
        const hovered = await platform.isHovered(locators);
        return {
          steps: [
            ...(hovered ? [] : [{ kind: "pointAt", target: locators }]),
            { kind: "activate", target: locators },
            {
              kind: "mutate",
              target: locators,
              params: { value: intent.value },
            },
          ],
        };
      }
      default:
        return assertNever(intent, "Unexpected interaction intent");
    }
  },
};

const touchStrategy: InteractionStrategy<
  PlaywrightReadPlatform,
  PlaywrightRecoveryPlatform
> = {
  async derive(_platform, { locators }, intent) {
    switch (intent.kind) {
      case "reach":
        throw new Error(
          "Unsupported: touch adjacency needs a declared gesture; tapping can activate a different command",
        );
      case "activate":
        return { steps: [{ kind: "tap", target: locators }] };
      case "mutate":
        return {
          steps: [
            { kind: "tap", target: locators },
            {
              kind: "mutate",
              target: locators,
              params: { value: intent.value },
            },
          ],
        };
      default:
        return assertNever(intent, "Unexpected interaction intent");
    }
  },
};

/** Returns the built-in strategy for `inputMode`, or undefined when the mode requires external routes. */
export function defaultPlaywrightStrategy(
  inputMode: Id,
):
  | InteractionStrategy<PlaywrightReadPlatform, PlaywrightRecoveryPlatform>
  | undefined {
  switch (inputMode) {
    case "default":
      return defaultStrategy;
    case "touch":
      return touchStrategy;
    case "keyboard":
      return undefined;
    default:
      throw new Error(
        `Unsupported Playwright inputMode ${inputMode}; supported: default, keyboard, touch`,
      );
  }
}
