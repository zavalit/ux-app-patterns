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

/**
 * Types into a text control. In a select, typing the name of an option chooses it, so it stops as soon as that is
 * chosen: the rest is not needed, and a character without a key, such as a dash, would leave the select.
 */
export async function editText(
  page: Page,
  element: ElementHandle<HTMLElement>,
  value: string,
): Promise<void> {
  const requireFocus = async () => {
    if (!(await element.evaluate((node) => node === document.activeElement)))
      throw new Error("The object does not have keyboard focus");
  };
  const control = await element.evaluate((node) => {
    if (node instanceof HTMLSelectElement && !node.multiple) return "select";
    const isText =
      node instanceof HTMLTextAreaElement ||
      (node instanceof HTMLInputElement &&
        ["text", "search", "email", "url", "tel", "password"].includes(
          node.type,
        ));
    return isText ? "text" : undefined;
  });
  const established = () =>
    element.evaluate(
      (node, wanted) =>
        (node instanceof HTMLSelectElement
          ? node.selectedOptions[0]?.label
          : (node as HTMLInputElement | HTMLTextAreaElement).value) === wanted,
      value,
    );
  await requireFocus();
  switch (control) {
    case "text":
      await page.keyboard.press("ControlOrMeta+A");
      if (value) await page.keyboard.type(value);
      else await page.keyboard.press("Backspace");
      break;
    case "select":
      for (const character of value) {
        if (await established()) break;
        await page.keyboard.type(character);
        await requireFocus();
      }
      break;
    default:
      throw new Error(
        "Unsupported: text mutation requires a text control or a single-choice select",
      );
  }
  await requireFocus();
  if (!(await established()))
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
