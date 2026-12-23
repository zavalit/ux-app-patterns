// Isolated `keyboard` input mode: keyboard navigation, activation, and text entry.
// Zero continuation logic and zero Expectation evaluation: exposes pure derive(), recover(), and replay().
import type { ElementHandle, Page } from "@playwright/test";
import {
  assertNever,
  type Description,
  type InteractionEvent,
  type Locator,
  type PerformedAction,
  type PhysicalStep,
} from "@ux-app-patterns/execution-model";
import type { AttemptChannel } from "../attempt.ts";
import type { KeyboardMoveKind } from "../contract.ts";
import {
  acquireUniqueElement,
  isInterrupted,
  readSnapshot,
  withUniqueElement,
} from "../locators.ts";
import { createKeyboardProbe } from "./keyboard-probe.ts";
import {
  editText,
  sendAttempt,
  type DriverContext,
  type InputModeDriver,
} from "./types.ts";

export const keyboardMoveKeys: Readonly<Record<KeyboardMoveKind, string>> = {
  nextStop: "Tab",
  previousStop: "Shift+Tab",
  nextItem: "ArrowDown",
  previousItem: "ArrowUp",
};

function isKeyboardMoveKind(value: unknown): value is KeyboardMoveKind {
  return typeof value === "string" && Object.hasOwn(keyboardMoveKeys, value);
}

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

async function activateFocused(
  page: Page,
  element?: ElementHandle<HTMLElement>,
  attempt?: AttemptChannel,
): Promise<void> {
  if (element) await requireFocus(element);
  const space = element
    ? await element.evaluate((node) =>
        node.matches(
          'input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"]',
        ),
      )
    : await page.evaluate(() =>
        Boolean(
          document.activeElement?.matches(
            'input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"]',
          ),
        ),
      );
  await sendAttempt(attempt, "activate", () =>
    page.keyboard.press(space ? "Space" : "Enter"),
  );
}

async function chooseMoveKind(
  target: ElementHandle<HTMLElement>,
): Promise<KeyboardMoveKind> {
  return target.evaluate((aim) => {
    const at = document.activeElement;
    const owner = aim.closest('[role="tree"], [role="menu"]');
    if (
      at &&
      owner &&
      at.closest('[role="tree"], [role="menu"]') === owner &&
      at.matches(
        '[role="treeitem"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]',
      ) &&
      aim.matches(
        '[role="treeitem"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]',
      )
    ) {
      return at.compareDocumentPosition(aim) & Node.DOCUMENT_POSITION_FOLLOWING
        ? "nextItem"
        : "previousItem";
    }
    return at &&
      at !== document.body &&
      at.compareDocumentPosition(aim) & Node.DOCUMENT_POSITION_PRECEDING
      ? "previousStop"
      : "nextStop";
  });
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

async function describeFocused(page: Page): Promise<Description> {
  try {
    const snapshot = await page
      .locator(":focus")
      .ariaSnapshot({ timeout: 500 });
    return readSnapshot(snapshot);
  } catch (error) {
    if (!isInterrupted(error)) throw error;
    return {};
  }
}

async function trackFocusedOrTarget(
  context: DriverContext,
  stepIndex: number | undefined,
  locators?: readonly Locator[],
) {
  if (!context.tracker.tracks(stepIndex)) return;
  if (locators) {
    const retained = await acquireUniqueElement(
      context.page,
      context.adapters,
      locators,
    );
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

/** Default live focus walker used when no canonical materialiser plugin is configured. */
async function moveFocusTo(
  page: Page,
  target: ElementHandle<HTMLElement>,
  targetLocators: readonly Locator[],
  timeoutMs: number,
  record: (event: InteractionEvent) => void | Promise<void>,
): Promise<number> {
  const visited: ElementHandle<Element>[] = [];
  const deadline = Date.now() + timeoutMs;
  let moves = 0;
  try {
    while (!(await isFocused(target))) {
      const current = await activeHandle(page);
      if (current) {
        const seen = visited.length
          ? await page.evaluate(
              ({ cur, prev }) => prev.some((item) => item === cur),
              { cur: current, prev: visited },
            )
          : false;
        if (seen) {
          await current.dispose();
          throw new Error(
            "The target is not reachable by the generated keyboard route",
          );
        }
        visited.push(current);
      }
      if (visited.length >= 80 || Date.now() >= deadline)
        throw new Error(
          "The target is not reachable by the generated keyboard route",
        );

      const moveKind = await chooseMoveKind(target);
      const key = keyboardMoveKeys[moveKind];
      await page.keyboard.press(key);
      moves++;
      const arrived = await isFocused(target);
      await record({
        performed: {
          kind: "focusMove",
          detail: key,
          ...(await describeFocused(page)),
        },
        step: {
          kind: "MoveStep",
          params: { moveKind },
          ...(arrived ? { target: targetLocators } : {}),
        },
      });
    }
    return moves;
  } finally {
    await Promise.all(
      visited.map((handle) => handle.dispose().catch(() => {})),
    );
  }
}

async function replayKeyboardStep(
  context: DriverContext,
  step: PhysicalStep,
  stepIndex: number | undefined,
  attempt: AttemptChannel,
  record?: (performed: PerformedAction) => void | Promise<void>,
): Promise<void> {
  const { page, adapters } = context;
  switch (step.kind) {
    case "MoveStep": {
      const moveKind = step.params?.moveKind;
      if (!isKeyboardMoveKind(moveKind))
        throw new Error(`Unsupported keyboard moveKind: ${String(moveKind)}`);
      const key = keyboardMoveKeys[moveKind];
      if (!step.target) {
        await sendAttempt(attempt, "move", () => page.keyboard.press(key));
        if (record)
          await record({
            kind: "focusMove",
            detail: key,
            ...(await describeFocused(page)),
          });
        return;
      }
      await withUniqueElement(
        page,
        adapters,
        step.target,
        async ({ handle }) => {
          const wasFocused = await isFocused(handle);
          await sendAttempt(attempt, "move", () => page.keyboard.press(key));
          await requireFocus(handle);
          if (wasFocused) throw new Error("Focus did not move");
        },
      );
      if (record)
        await record({
          kind: "focusMove",
          detail: key,
          ...(await describeFocused(page)),
        });
      return;
    }
    case "ActivationStep": {
      await trackFocusedOrTarget(context, stepIndex, step.target);
      const description = record ? await describeFocused(page) : undefined;
      if (!step.target) {
        await activateFocused(page, undefined, attempt);
        if (record) await record({ kind: "activate", ...description });
        return;
      }
      await withUniqueElement(
        page,
        adapters,
        step.target,
        async ({ handle }) => {
          await activateFocused(page, handle, attempt);
        },
      );
      if (record) await record({ kind: "activate", ...description });
      return;
    }
    case "MutationStep": {
      const value = step.params?.value;
      if (typeof value !== "string") throw new Error("Missing mutation value");
      const description = record ? await describeFocused(page) : undefined;
      if (!step.target) {
        const focused = (await activeHandle(
          page,
        )) as ElementHandle<HTMLElement> | null;
        if (!focused)
          throw new Error("The object does not have keyboard focus");
        try {
          await sendAttempt(attempt, "mutate", () =>
            editText(page, focused, value),
          );
        } finally {
          await focused.dispose().catch(() => {});
        }
        if (record) await record({ kind: "mutate", value, ...description });
        return;
      }
      await withUniqueElement(
        page,
        adapters,
        step.target,
        async ({ handle }) => {
          await sendAttempt(attempt, "mutate", () =>
            editText(page, handle, value),
          );
        },
      );
      if (record) await record({ kind: "mutate", value, ...description });
      return;
    }
    default:
      throw new Error(`Unsupported step ${step.kind} for keyboard inputMode`);
  }
}

export const keyboardInputMode: InputModeDriver = {
  id: "keyboard",
  supportsMaterialisers: true,

  async derive(_context, materialisation, target, intent) {
    const { canonical, recognition, state } = materialisation;
    const recognized = await recognition.recognizeTarget(target.locators);
    const start = canonical.startAfter(state.lastEnd, recognized.structure);
    const derived = canonical.derive({
      inputMode: "keyboard",
      target: recognized.target,
      targetLocators: target.locators,
      intent,
      start,
      structure: recognized.structure,
    });
    if (derived.kind === "unknown")
      throw new Error(`Canonical interaction is unknown: ${derived.reason}`);
    state.lastEnd = {
      kind: "interaction",
      target: recognized.target,
      before: recognized.structure,
    };
    recognition.recordOpenedFrom(recognized.target, recognized.structure);
    return derived.steps;
  },

  async recover(context, materialisation, target, intent) {
    const { fallback, recognition } = materialisation;
    if (!fallback)
      return { kind: "none", reason: "no fallback materialiser is configured" };
    const observed = await recognition.recognizeTarget(target.locators);
    return fallback.recover({
      inputMode: "keyboard",
      target: observed.target,
      targetLocators: target.locators,
      intent,
      structure: observed.structure,
      ...(observed.observedPosition
        ? { observedPosition: observed.observedPosition }
        : {}),
      probe: createKeyboardProbe(
        context.page,
        recognition,
        keyboardMoveKeys,
        context.timeoutMs,
      ),
    });
  },

  async interact(context, target, intent, record) {
    const { page, timeoutMs, adapters } = context;
    const { role, name, locators, stepIndex } = target;
    await withUniqueElement(page, adapters, locators, async ({ handle }) => {
      const moves = await moveFocusTo(
        page,
        handle,
        locators,
        timeoutMs,
        record,
      );
      switch (intent.kind) {
        case "reach":
          if (moves === 0) throw new Error("Focus did not move");
          return;
        case "activate":
          await trackFocusedOrTarget(context, stepIndex, locators);
          await activateFocused(page, handle);
          await record({
            performed: { kind: "activate", role, name },
            step: {
              kind: "ActivationStep",
              ...(moves === 0 ? { target: locators } : {}),
            },
          });
          return;
        case "mutate":
          await editText(page, handle, intent.value);
          await record({
            performed: { kind: "mutate", role, name, value: intent.value },
            step: {
              kind: "MutationStep",
              params: { value: intent.value },
              ...(moves === 0 ? { target: locators } : {}),
            },
          });
          return;
        default:
          assertNever(intent, "Unexpected interaction intent");
      }
    });
  },

  async replay(context, steps, stepIndex, attempt, record) {
    for (const step of steps) {
      await replayKeyboardStep(context, step, stepIndex, attempt, record);
    }
  },
};
