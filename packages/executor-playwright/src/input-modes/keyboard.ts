// Isolated `keyboard` input mode: it presses the keys and types the text that a step names, and checks the focus.
// It does not know what a key means, nor how steps were derived or recovered.
import type { ElementHandle, Page } from "@playwright/test";
import {
  assertNever,
  type Locator,
  type PerformedAction,
  type PhysicalStep,
} from "@ux-app-patterns/execution-model";
import type { AttemptChannel } from "../attempt.ts";
import type { PlaywrightKeyboardStep } from "../contract.ts";
import {
  acquireUniqueElement,
  describeLocator,
  withUniqueElement,
} from "../locators.ts";
import { editText, type DriverContext, type InputModeDriver } from "./types.ts";

async function isFocused(
  element: ElementHandle<HTMLElement>,
): Promise<boolean> {
  return element.evaluate((node) => node === document.activeElement);
}

async function requireFocus(
  element: ElementHandle<HTMLElement>,
): Promise<void> {
  if (!(await isFocused(element)))
    throw new Error("The object does not have keyboard focus");
}

async function requireChosen(
  element: ElementHandle<HTMLElement>,
  option: string,
): Promise<void> {
  const chosen = await element.evaluate((node) =>
    node instanceof HTMLSelectElement
      ? node.selectedOptions[0]?.label
      : undefined,
  );
  if (chosen !== option)
    throw new Error(
      `The option "${option}" was not chosen, but "${chosen}". On macOS, the open list of a select does not take keys`,
    );
}

async function activeHandle(
  page: Page,
): Promise<ElementHandle<Element> | null> {
  const handle = await page.evaluateHandle(
    () => document.activeElement ?? document.body,
  );
  const element = handle.asElement();
  if (!element) {
    await handle.dispose();
    return null;
  }
  return element;
}

const describeFocused = ({ page, descriptionTimeoutMs }: DriverContext) =>
  describeLocator(page.locator(":focus"), descriptionTimeoutMs);

async function trackFocusedOrTarget(
  context: DriverContext,
  stepIndex: number | undefined,
  locators?: readonly Locator[],
) {
  if (!context.tracker.tracks(stepIndex)) return;
  if (locators) {
    const retained = await acquireUniqueElement(context.page, locators);
    await context.tracker.recordElement(stepIndex, retained.handle);
    return;
  }
  const focused = (await activeHandle(
    context.page,
  )) as ElementHandle<HTMLElement> | null;
  if (focused) await context.tracker.recordElement(stepIndex, focused);
  else
    context.tracker.recordUnknown(
      stepIndex,
      "no focused element was present on activation",
    );
}

/** Reads one saved step. What it does not know is refused: ignoring it could skip a check of the focus. */
export function keyboardStepOf({
  kind,
  target,
  params = {},
}: PhysicalStep): PlaywrightKeyboardStep {
  const nothingElse = (rest: Readonly<Record<string, unknown>>) => {
    const [unknown] = Object.keys(rest);
    if (unknown !== undefined)
      throw new Error(`Unknown setting ${unknown} in a ${kind} step`);
  };
  const at = target && { target };
  switch (kind) {
    case "press": {
      const { key, focus, chooses, ...rest } = params;
      nothingElse(rest);
      if (typeof key !== "string" || !key) throw new Error("Missing key");
      if (chooses !== undefined) {
        if (typeof chooses !== "string")
          throw new Error("chooses has to name an option");
        if (!target) throw new Error("Missing target that has the option");
        if (focus !== "at")
          throw new Error("The select has to have the focus to choose in it");
        return { kind, target, params: { key, focus, chooses } };
      }
      if (focus === undefined) return { kind, ...at, params: { key } };
      if (focus !== "moves" && focus !== "at")
        throw new Error(`Unknown focus ${String(focus)} in a press step`);
      if (focus === "at" && !target)
        throw new Error("Missing target that has to have the focus");
      return { kind, ...at, params: { key, focus } };
    }
    case "type": {
      const { text, ...rest } = params;
      nothingElse(rest);
      if (typeof text !== "string") throw new Error("Missing text");
      return { kind, ...at, params: { text } };
    }
    default:
      throw new Error(`Unsupported step ${kind} for keyboard inputMode`);
  }
}

async function performKeyboardStep(
  context: DriverContext,
  step: PlaywrightKeyboardStep,
  stepIndex: number | undefined,
  attempt: AttemptChannel,
): Promise<PerformedAction> {
  const { page } = context;
  const { kind, target } = step;
  const atTarget = async (
    work: (handle?: ElementHandle<HTMLElement>) => Promise<void>,
  ) =>
    target
      ? withUniqueElement(page, target, ({ handle }) => work(handle))
      : work();
  switch (step.kind) {
    case "press": {
      const { key, focus, chooses } = step.params;
      const press = () => page.keyboard.press(key);
      if (focus === "moves") {
        await atTarget(async (handle) => {
          const before = handle && (await isFocused(handle));
          await attempt.send("move", press);
          if (handle) await requireFocus(handle);
          if (before) throw new Error("Focus did not move");
        });
        return {
          kind,
          detail: key,
          ...(await describeFocused(context)),
        };
      }
      await trackFocusedOrTarget(context, stepIndex, target);
      const at = await describeFocused(context);
      await atTarget(async (handle) => {
        if (handle && focus === "at") await requireFocus(handle);
        await attempt.send("press", press);
        if (handle && chooses !== undefined)
          await requireChosen(handle, chooses);
      });
      return {
        kind,
        detail: key,
        ...at,
        ...(chooses !== undefined && { value: chooses }),
      };
    }
    case "type": {
      const { text } = step.params;
      const at = await describeFocused(context);
      await atTarget(async (handle) => {
        const element =
          handle ??
          ((await activeHandle(page)) as ElementHandle<HTMLElement> | null);
        if (!element)
          throw new Error("The object does not have keyboard focus");
        try {
          await attempt.send("mutate", () => editText(page, element, text));
        } finally {
          if (!handle) await element.dispose().catch(() => {});
        }
      });
      return { kind, value: text, ...at };
    }
    default:
      return assertNever(step, "Unexpected keyboard step");
  }
}

export const keyboardInputMode: InputModeDriver = {
  id: "keyboard",

  validateSteps(steps) {
    steps.forEach(keyboardStepOf);
  },

  performStep(context, rawStep, stepIndex, attempt) {
    return performKeyboardStep(
      context,
      keyboardStepOf(rawStep),
      stepIndex,
      attempt,
    );
  },
};
