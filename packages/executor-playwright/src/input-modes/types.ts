import type { ElementHandle, Page } from "@playwright/test";
import type {
  Id,
  Locator,
  PerformedAction,
  PhysicalStep,
} from "@ux-app-patterns/execution-model";
import type { ActivationTracker } from "../activation.ts";
import type { AttemptChannel } from "../attempt.ts";
import { acquireUniqueElement, type LocatorAdapters } from "../locators.ts";

export type DriverContext = Readonly<{
  page: Page;
  timeoutMs: number;
  adapters: LocatorAdapters;
  tracker: ActivationTracker;
}>;

export async function trackIfNeeded(
  context: DriverContext,
  stepIndex: number | undefined,
  locators: readonly Locator[],
): Promise<void> {
  if (!context.tracker.tracks(stepIndex)) return;
  const retained = await acquireUniqueElement(
    context.page,
    context.adapters,
    locators,
  );
  await context.tracker.recordElement(stepIndex, retained.handle);
}

export interface InputModeDriver {
  readonly id: Id;
  /** Rejects unknown or malformed steps upfront before any observation or input begins. */
  validateSteps(steps: readonly PhysicalStep[]): void;
  /** Performs one validated physical step and returns what was done. */
  performStep(
    context: DriverContext,
    step: PhysicalStep,
    stepIndex: number | undefined,
    attempt: AttemptChannel,
  ): Promise<PerformedAction>;
}

/** Shared keyboard text-entry helper for composite input modes (default, touch, keyboard). */
export async function editText(
  page: Page,
  element: ElementHandle<HTMLElement>,
  value: string,
): Promise<void> {
  const isFocused = await element.evaluate(
    (node) => node === document.activeElement,
  );
  if (!isFocused) throw new Error("The object does not have keyboard focus");
  const isTextControl = await element.evaluate(
    (node) =>
      node instanceof HTMLTextAreaElement ||
      (node instanceof HTMLInputElement &&
        ["text", "search", "email", "url", "tel", "password"].includes(
          node.type,
        )),
  );
  if (!isTextControl)
    throw new Error("Unsupported: text mutation requires a text control");
  await page.keyboard.press("ControlOrMeta+A");
  if (value) await page.keyboard.type(value);
  else await page.keyboard.press("Backspace");
  const stillFocused = await element.evaluate(
    (node) => node === document.activeElement,
  );
  if (!stillFocused) throw new Error("The object does not have keyboard focus");
  const actual = await element.evaluate(
    (node) => (node as HTMLInputElement | HTMLTextAreaElement).value,
  );
  if (actual !== value)
    throw new Error("The text mutation did not establish the requested value");
}

/** Mutation by pointer or touch, once the control is activated: a select offers its options, the rest takes text. */
export async function mutateControl(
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
