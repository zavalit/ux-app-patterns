// Composite `touch` input mode: touch tap activation + keyboard text entry.
import { assertNever } from "@ux-app-patterns/execution-model";
import { acquireUniqueElement, withUniqueElement } from "../locators.ts";
import {
  mutateControl,
  sendAttempt,
  type DriverContext,
  type InputModeDriver,
} from "./types.ts";

async function trackIfNeeded(
  context: DriverContext,
  stepIndex: number | undefined,
  locators: readonly import("@ux-app-patterns/execution-model").Locator[],
) {
  if (!context.tracker.tracks(stepIndex)) return;
  const retained = await acquireUniqueElement(
    context.page,
    context.adapters,
    locators,
  );
  await context.tracker.recordElement(stepIndex, retained.handle);
}

export const touchInputMode: InputModeDriver = {
  id: "touch",

  async interact(context, target, intent, record) {
    const { page, timeoutMs, adapters } = context;
    const { role, name, locators, stepIndex } = target;
    switch (intent.kind) {
      case "reach":
        throw new Error(
          "Unsupported: touch adjacency needs a declared gesture; tapping can activate a different command",
        );
      case "activate":
        await withUniqueElement(
          page,
          adapters,
          locators,
          async ({ handle }) => {
            await trackIfNeeded(context, stepIndex, locators);
            await handle.tap({ timeout: timeoutMs });
            await record({
              performed: { kind: "tap", role, name },
              step: { kind: "tap", target: locators },
            });
          },
        );
        return;
      case "mutate":
        await withUniqueElement(
          page,
          adapters,
          locators,
          async ({ handle }) => {
            await handle.tap({ timeout: timeoutMs });
            await record({
              performed: { kind: "tap", role, name },
              step: { kind: "tap", target: locators },
            });
            await mutateControl(page, handle, intent.value, timeoutMs);
            await record({
              performed: { kind: "mutate", role, name, value: intent.value },
              step: {
                kind: "mutate",
                target: locators,
                params: { value: intent.value },
              },
            });
          },
        );
        return;
      default:
        assertNever(intent, "Unexpected interaction intent");
    }
  },

  async replay(context, steps, stepIndex, attempt, record) {
    const { page, timeoutMs, adapters } = context;
    for (const step of steps) {
      if (!step.target)
        throw new Error(`touch inputMode step ${step.kind} requires a target`);
      await withUniqueElement(
        page,
        adapters,
        step.target,
        async ({ handle }) => {
          switch (step.kind) {
            case "tap":
              await trackIfNeeded(context, stepIndex, step.target!);
              await sendAttempt(attempt, "activate", () =>
                handle.tap({ timeout: timeoutMs }),
              );
              if (record) await record({ kind: "tap" });
              return;
            case "mutate": {
              const value = step.params?.value;
              if (typeof value !== "string")
                throw new Error("Missing mutation value");
              await sendAttempt(attempt, "mutate", () =>
                mutateControl(page, handle, value, timeoutMs),
              );
              if (record) await record({ kind: "mutate", value });
              return;
            }
            default:
              throw new Error(
                `Unsupported step ${step.kind} for touch inputMode`,
              );
          }
        },
      );
    }
  },
};
