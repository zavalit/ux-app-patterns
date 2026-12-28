// Black-box Web executor backed by Playwright: never injects scripts or globals into the page.
// Owns browser session lifecycle, physical step execution, and handle-free platform capabilities only.
import { chromium } from "@playwright/test";
import type {
  CheckResult,
  Client,
  DeclaredCheck,
  Executor,
  ExecutorPlugin,
  Id,
  Locator,
} from "@ux-app-patterns/execution-model";
import { ActivationTracker } from "./activation.ts";
import { observeAttempt } from "./attempt.ts";
import {
  playwrightContract,
  type PlaywrightObserver,
  type PlaywrightObserverPlatform,
  type PlaywrightPlatform,
  type PlaywrightReadPlatform,
  type PlaywrightRecoveryPlatform,
} from "./contract.ts";
import { defaultInputMode } from "./input-modes/default.ts";
import { createKeyboardProbe } from "./input-modes/keyboard-probe.ts";
import { keyboardInputMode } from "./input-modes/keyboard.ts";
import { touchInputMode } from "./input-modes/touch.ts";
import type { DriverContext, InputModeDriver } from "./input-modes/types.ts";
import {
  Look,
  readOnce,
  withUniqueElement,
  type LocatorAdapters,
} from "./locators.ts";
import { PlaywrightRecognition } from "./recognition.ts";
import { defaultPlaywrightStrategy } from "./strategy.ts";

export type PlaywrightInputMode = "default" | "keyboard" | "touch";

export type BoundPlaywrightObserver = Readonly<{
  checkKind: string;
  observer: PlaywrightObserver;
}>;

export type PlaywrightOptions = Readonly<{
  inputMode?: PlaywrightInputMode;
  headless?: boolean;
  timeoutMs?: number;
  phone?: "portrait" | "landscape";
  observers?: Readonly<Record<string, BoundPlaywrightObserver>>;
}>;

const drivers: Readonly<Record<PlaywrightInputMode, InputModeDriver>> = {
  default: defaultInputMode,
  keyboard: keyboardInputMode,
  touch: touchInputMode,
};

export const supportedPlaywrightInputModes: readonly PlaywrightInputMode[] = [
  "default",
  "keyboard",
  "touch",
];

function driverFor(inputMode: Id): InputModeDriver {
  if (!Object.hasOwn(drivers, inputMode))
    throw new Error(
      `Unsupported Playwright inputMode ${inputMode}; supported: ${supportedPlaywrightInputModes.join(", ")}`,
    );
  return drivers[inputMode as PlaywrightInputMode];
}

export const playwrightExecutor = (
  {
    inputMode = "default",
    headless = true,
    timeoutMs = 5000,
    phone,
    observers = {},
  }: PlaywrightOptions,
  client: Client,
  adapters: LocatorAdapters = {},
): Executor<PlaywrightReadPlatform, PlaywrightRecoveryPlatform> => {
  const driver = driverFor(inputMode);
  const boundChecks = Object.fromEntries(
    Object.entries(observers).map(([id, entry]) => [id, entry.checkKind]),
  );
  return {
    inputMode: driver.id,
    boundChecks,
    async withSession(entry, work, sessionOptions) {
      const browser = await chromium.launch({ headless });
      const tracker = new ActivationTracker(sessionOptions?.trackTargets);
      let recognition: PlaywrightRecognition | undefined;
      try {
        const page = await browser.newPage(
          phone
            ? {
                hasTouch: true,
                isMobile: true,
                viewport:
                  phone === "portrait"
                    ? { width: 390, height: 844 }
                    : { width: 844, height: 390 },
                deviceScaleFactor: 2,
              }
            : {},
        );
        await page.goto(client.urlOf(entry));
        const context: DriverContext = {
          page,
          timeoutMs,
          adapters,
          tracker,
        };
        const getRecognition = () =>
          (recognition ??= new PlaywrightRecognition(page, adapters));
        const observerPlatform: PlaywrightObserverPlatform = Object.freeze({
          inputMode: driver.id,
          compareRecordedTarget: (stepIndex: number, selector: string) =>
            tracker.compareRecordedTarget(page, stepIndex, selector),
        });
        const observation: PlaywrightReadPlatform = Object.freeze({
          inputMode: driver.id,
          ...(driver.id === "default"
            ? {
                isHovered: (locators: readonly Locator[]) =>
                  withUniqueElement(page, adapters, locators, ({ handle }) =>
                    handle.evaluate((node) => node.matches(":hover")),
                  ),
              }
            : {}),
          ...(driver.id === "keyboard"
            ? {
                recognizeTarget: (locators: readonly Locator[]) =>
                  getRecognition().recognizeTarget(locators),
              }
            : {}),
        });
        const recovery: PlaywrightRecoveryPlatform | undefined =
          driver.id === "keyboard"
            ? Object.freeze({
                inputMode: driver.id,
                recognizeObservedTarget: (locators: readonly Locator[]) =>
                  getRecognition().recognizeObservedTarget(locators),
                keyboardProbe: createKeyboardProbe(
                  page,
                  () => getRecognition().focusedKey(),
                  timeoutMs,
                ),
              })
            : undefined;
        const hasObservers = Object.keys(observers).length > 0;
        return await work({
          inputMode: driver.id,
          timeoutMs,
          observation,
          ...(recovery ? { recovery } : {}),
          read: (read) => readOnce(page, () => read(new Look(page, adapters))),
          perform: async (steps, options) => {
            driver.validateSteps(steps);
            return observeAttempt(page, steps, (step, attempt) =>
              driver.performStep(context, step, options?.stepIndex, attempt),
            );
          },
          ...(hasObservers
            ? {
                verifyCheck: (check: DeclaredCheck): Promise<CheckResult> => {
                  const bound = observers[check.binding];
                  if (!bound)
                    throw new Error(
                      `No Playwright observer bound for check ${check.binding}`,
                    );
                  if (bound.checkKind !== check.kind)
                    throw new Error(
                      `Playwright observer for ${check.binding} expects ${bound.checkKind}, got ${check.kind}`,
                    );
                  return bound.observer.verify(check, observerPlatform);
                },
              }
            : {}),
        });
      } finally {
        await recognition?.dispose();
        await tracker.dispose();
        await browser.close();
      }
    },
  };
};

export function createPlaywrightExecutorPlugin(
  adapters: LocatorAdapters = {},
): ExecutorPlugin<PlaywrightPlatform> {
  return {
    kind: "executor",
    platformContract: playwrightContract,
    supportedInputModes: supportedPlaywrightInputModes,
    create({ inputMode, options, client, checks }) {
      const headless = options.headless !== false;
      const phone = options.phone;
      if (phone !== undefined && phone !== "portrait" && phone !== "landscape")
        throw new Error("phone must be portrait or landscape");
      const timeoutMs =
        typeof options.timeoutMs === "number" ? options.timeoutMs : 5000;
      const observers = Object.fromEntries(
        checks.map(({ id, observer, options: observerOptions }) => [
          id,
          {
            checkKind: observer.checkKind,
            observer: observer.create(observerOptions) as PlaywrightObserver,
          },
        ]),
      );
      return playwrightExecutor(
        {
          inputMode: driverFor(inputMode).id as PlaywrightInputMode,
          headless,
          timeoutMs,
          ...(phone ? { phone } : {}),
          observers,
        },
        client,
        adapters,
      );
    },
    defaultStrategy: (inputMode) =>
      defaultPlaywrightStrategy(driverFor(inputMode).id),
  };
}

export const playwrightExecutorPlugin = createPlaywrightExecutorPlugin();
