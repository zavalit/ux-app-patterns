// Composite `touch` input mode: touch tap activation + keyboard text entry.
import {
  assertNever,
  type Locator,
  type PhysicalStep,
} from "@ux-app-patterns/execution-model";
import { describeLocator, withUniqueElement } from "../locators.ts";
import { mutateControl, trackIfNeeded, type InputModeDriver } from "./types.ts";

type TouchStep =
  | Readonly<{ kind: "tap"; target: readonly Locator[] }>
  | Readonly<{
      kind: "mutate";
      target: readonly Locator[];
      params: Readonly<{ value: string }>;
    }>;

function touchStepOf(step: PhysicalStep): TouchStep {
  if (!step.target)
    throw new Error(`touch inputMode step ${step.kind} requires a target`);
  switch (step.kind) {
    case "tap":
      return { kind: "tap", target: step.target };
    case "mutate": {
      const value = step.params?.value;
      if (typeof value !== "string") throw new Error("Missing mutation value");
      return { kind: "mutate", target: step.target, params: { value } };
    }
    default:
      throw new Error(`Unsupported step ${step.kind} for touch inputMode`);
  }
}

export const touchInputMode: InputModeDriver = {
  id: "touch",

  async derive(_context, { locators }, intent) {
    switch (intent.kind) {
      case "reach":
        throw new Error(
          "Unsupported: touch adjacency needs a declared gesture; tapping can activate a different command",
        );
      case "activate":
        return [{ kind: "tap", target: locators }];
      case "mutate":
        return [
          { kind: "tap", target: locators },
          { kind: "mutate", target: locators, params: { value: intent.value } },
        ];
      default:
        return assertNever(intent, "Unexpected interaction intent");
    }
  },

  validateSteps(steps) {
    steps.forEach(touchStepOf);
  },

  async performStep(context, rawStep, stepIndex, attempt) {
    const step = touchStepOf(rawStep);
    const { page, timeoutMs, adapters } = context;
    return withUniqueElement(
      page,
      adapters,
      step.target,
      async ({ handle, locator }) => {
        const at = await describeLocator(locator);
        switch (step.kind) {
          case "tap":
            await trackIfNeeded(context, stepIndex, step.target);
            await attempt.send("activate", () =>
              handle.tap({ timeout: timeoutMs }),
            );
            return { kind: "tap", ...at };
          case "mutate":
            await attempt.send("mutate", () =>
              mutateControl(page, handle, step.params.value, timeoutMs),
            );
            return { kind: "mutate", value: step.params.value, ...at };
          default:
            return assertNever(step, "Unexpected touch step");
        }
      },
    );
  },
};
