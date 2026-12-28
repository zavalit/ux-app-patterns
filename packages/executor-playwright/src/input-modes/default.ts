// Composite `default` input mode: pointer navigation/activation + keyboard text entry.
import type { ElementHandle, Page } from "@playwright/test";
import {
  assertNever,
  type Locator,
  type PhysicalStep,
} from "@ux-app-patterns/execution-model";
import { describeLocator, withUniqueElement } from "../locators.ts";
import { mutateControl, trackIfNeeded, type InputModeDriver } from "./types.ts";

type DefaultStep =
  | Readonly<{ kind: "pointAt"; target: readonly Locator[] }>
  | Readonly<{ kind: "activate"; target: readonly Locator[] }>
  | Readonly<{
      kind: "mutate";
      target: readonly Locator[];
      params: Readonly<{ value: string }>;
    }>;

function defaultStepOf(step: PhysicalStep): DefaultStep {
  if (!step.target)
    throw new Error(`default inputMode step ${step.kind} requires a target`);
  switch (step.kind) {
    case "pointAt":
      return { kind: "pointAt", target: step.target };
    case "activate":
      return { kind: "activate", target: step.target };
    case "mutate": {
      const value = step.params?.value;
      if (typeof value !== "string") throw new Error("Missing mutation value");
      return { kind: "mutate", target: step.target, params: { value } };
    }
    default:
      throw new Error(`Unsupported step ${step.kind} for default inputMode`);
  }
}

const isHovered = (element: ElementHandle<HTMLElement>) =>
  element.evaluate((node) => node.matches(":hover"));

async function pointAt(
  element: ElementHandle<HTMLElement>,
  timeout: number,
): Promise<boolean> {
  if (await isHovered(element)) return false;
  await element.hover({ timeout });
  if (!(await isHovered(element)))
    throw new Error("The pointer did not reach its object");
  return true;
}

async function activatePointed(
  page: Page,
  element: ElementHandle<HTMLElement>,
): Promise<void> {
  if (!(await isHovered(element)))
    throw new Error("The pointer is not at the object to activate");
  await page.mouse.down();
  await page.mouse.up();
}

export const defaultInputMode: InputModeDriver = {
  id: "default",

  async derive({ page, adapters }, { locators }, intent) {
    switch (intent.kind) {
      case "reach":
        return [{ kind: "pointAt", target: locators }];
      case "activate": {
        const hovered = await withUniqueElement(
          page,
          adapters,
          locators,
          ({ handle }) => isHovered(handle),
        );
        return hovered
          ? [{ kind: "activate", target: locators }]
          : [
              { kind: "pointAt", target: locators },
              { kind: "activate", target: locators },
            ];
      }
      case "mutate": {
        const hovered = await withUniqueElement(
          page,
          adapters,
          locators,
          ({ handle }) => isHovered(handle),
        );
        return [
          ...(hovered ? [] : [{ kind: "pointAt", target: locators }]),
          { kind: "activate", target: locators },
          { kind: "mutate", target: locators, params: { value: intent.value } },
        ];
      }
      default:
        return assertNever(intent, "Unexpected interaction intent");
    }
  },

  validateSteps(steps) {
    steps.forEach(defaultStepOf);
  },

  async performStep(context, rawStep, stepIndex, attempt) {
    const step = defaultStepOf(rawStep);
    const { page, timeoutMs, adapters } = context;
    return withUniqueElement(
      page,
      adapters,
      step.target,
      async ({ handle, locator }) => {
        const at = await describeLocator(locator);
        switch (step.kind) {
          case "pointAt": {
            let moved = false;
            await attempt.send("move", async () => {
              moved = await pointAt(handle, timeoutMs);
            });
            if (!moved) throw new Error("Pointer did not move");
            return { kind: "pointAt", ...at };
          }
          case "activate":
            await trackIfNeeded(context, stepIndex, step.target);
            await attempt.send("activate", () => activatePointed(page, handle));
            return { kind: "activate", ...at };
          case "mutate":
            await attempt.send("mutate", () =>
              mutateControl(page, handle, step.params.value, timeoutMs),
            );
            return { kind: "mutate", value: step.params.value, ...at };
          default:
            return assertNever(step, "Unexpected default step");
        }
      },
    );
  },
};
