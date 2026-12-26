import type { ElementHandle, Page } from "@playwright/test";
import type {
  Id,
  InteractionEvent,
  InteractionIntent,
  InteractionTarget,
  PerformedAction,
  PhysicalStep,
  RecoveryResult,
} from "@ux-app-patterns/execution-model";
import type { ActivationTracker } from "../activation.ts";
import type { AttemptChannel, AttemptCommand } from "../attempt.ts";
import type {
  CanonicalEnd,
  PlaywrightCanonicalMaterialiser,
  PlaywrightFallbackMaterialiser,
} from "../contract.ts";
import type { LocatorAdapters } from "../locators.ts";
import type { PlaywrightRecognition } from "../recognition.ts";

export type CanonicalState = {
  lastEnd: CanonicalEnd;
};

export type MaterialisationContext = Readonly<{
  canonical: Required<PlaywrightCanonicalMaterialiser>;
  fallback?: PlaywrightFallbackMaterialiser;
  recognition: PlaywrightRecognition;
  state: CanonicalState;
}>;

export type DriverContext = Readonly<{
  page: Page;
  timeoutMs: number;
  adapters: LocatorAdapters;
  tracker: ActivationTracker;
  materialisation?: MaterialisationContext;
}>;

/** Sends one physical action through the active AttemptChannel when observing an attempt. */
export async function sendAttempt(
  attempt: AttemptChannel | undefined,
  command: AttemptCommand,
  dispatch: () => Promise<void>,
): Promise<void> {
  if (attempt) await attempt.send(command, dispatch);
  else await dispatch();
}

export interface InputModeDriver {
  readonly id: Id;
  readonly supportsMaterialisers?: true;
  /** Finds and takes a route by itself. Without it, a canonical materialiser has to say the route. */
  interact?(
    context: DriverContext,
    target: InteractionTarget,
    intent: InteractionIntent,
    record: (event: InteractionEvent) => void | Promise<void>,
  ): Promise<void>;
  derive?(
    context: DriverContext,
    materialisation: MaterialisationContext,
    target: InteractionTarget,
    intent: InteractionIntent,
  ): Promise<readonly PhysicalStep[]>;
  recover?(
    context: DriverContext,
    materialisation: MaterialisationContext,
    target: InteractionTarget,
    intent: InteractionIntent,
  ): Promise<RecoveryResult>;
  replay(
    context: DriverContext,
    steps: readonly PhysicalStep[],
    stepIndex: number,
    attempt: AttemptChannel,
    record?: (performed: PerformedAction) => void | Promise<void>,
  ): Promise<void>;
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
