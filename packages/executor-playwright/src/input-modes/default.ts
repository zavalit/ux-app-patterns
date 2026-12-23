// Composite `default` input mode: pointer navigation/activation + keyboard text entry.
import type { ElementHandle, Page } from "@playwright/test";
import { assertNever } from "@ux-app-patterns/execution-model";
import { acquireUniqueElement, withUniqueElement } from "../locators.ts";
import {
  editText,
  sendAttempt,
  type DriverContext,
  type InputModeDriver,
} from "./types.ts";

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

async function mutateControl(
  page: Page,
  element: ElementHandle<HTMLElement>,
  value: string,
  timeout: number,
): Promise<void> {
  const isSelect = await element.evaluate(
    (node) => node instanceof HTMLSelectElement,
  );
  if (isSelect) {
    await element.selectOption({ label: value }, { timeout });
    return;
  }
  await editText(page, element, value);
}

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

export const defaultInputMode: InputModeDriver = {
  id: "default",

  async interact(context, target, intent, record) {
    const { page, timeoutMs, adapters } = context;
    const { role, name, locators, stepIndex } = target;
    await withUniqueElement(page, adapters, locators, async ({ handle }) => {
      switch (intent.kind) {
        case "reach": {
          if (!(await pointAt(handle, timeoutMs)))
            throw new Error("Pointer did not move");
          await record({
            performed: { kind: "pointAt", role, name },
            step: { kind: "pointAt", target: locators },
          });
          return;
        }
        case "activate": {
          if (await pointAt(handle, timeoutMs)) {
            await record({
              performed: { kind: "pointAt", role, name },
              step: { kind: "pointAt", target: locators },
            });
          }
          await trackIfNeeded(context, stepIndex, locators);
          await activatePointed(page, handle);
          await record({
            performed: { kind: "activate", role, name },
            step: { kind: "activate", target: locators },
          });
          return;
        }
        case "mutate": {
          if (await pointAt(handle, timeoutMs)) {
            await record({
              performed: { kind: "pointAt", role, name },
              step: { kind: "pointAt", target: locators },
            });
          }
          await activatePointed(page, handle);
          await record({
            performed: { kind: "activate", role, name },
            step: { kind: "activate", target: locators },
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
          return;
        }
        default:
          assertNever(intent, "Unexpected interaction intent");
      }
    });
  },

  async replay(context, steps, stepIndex, attempt, record) {
    const { page, timeoutMs, adapters } = context;
    for (const step of steps) {
      if (!step.target)
        throw new Error(
          `default inputMode step ${step.kind} requires a target`,
        );
      await withUniqueElement(
        page,
        adapters,
        step.target,
        async ({ handle }) => {
          switch (step.kind) {
            case "pointAt": {
              let moved = false;
              await sendAttempt(attempt, "move", async () => {
                moved = await pointAt(handle, timeoutMs);
              });
              if (!moved) throw new Error("Pointer did not move");
              if (record) await record({ kind: "pointAt" });
              return;
            }
            case "activate":
              await trackIfNeeded(context, stepIndex, step.target!);
              await sendAttempt(attempt, "activate", () =>
                activatePointed(page, handle),
              );
              if (record) await record({ kind: "activate" });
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
                `Unsupported step ${step.kind} for default inputMode`,
              );
          }
        },
      );
    }
  },
};
