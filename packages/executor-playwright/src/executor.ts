// Black-box Web executor backed by Playwright: never injects scripts or globals into the page.
// Each executor instance binds exactly one composite inputMode (default, keyboard, or touch).
import { chromium } from "@playwright/test";
import type {
  CheckResult,
  Client,
  DeclaredCheck,
  Executor,
  ExecutorPlugin,
  Id,
  InteractionIntent,
  InteractionTarget,
} from "@ux-app-patterns/execution-model";
import { ActivationTracker } from "./activation.ts";
import { observeAttempt } from "./attempt.ts";
import {
  playwrightContract,
  type PlaywrightCanonicalMaterialiser,
  type PlaywrightFallbackMaterialiser,
  type PlaywrightObserver,
  type PlaywrightPlatform,
} from "./contract.ts";
import { defaultInputMode } from "./input-modes/default.ts";
import { keyboardInputMode } from "./input-modes/keyboard.ts";
import { touchInputMode } from "./input-modes/touch.ts";
import type {
  DriverContext,
  InputModeDriver,
  MaterialisationContext,
} from "./input-modes/types.ts";
import { Look, readOnce, type LocatorAdapters } from "./locators.ts";
import { canonicalOf } from "./materialisers.ts";
import { PlaywrightRecognition } from "./recognition.ts";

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
  canonical?: Required<PlaywrightCanonicalMaterialiser>;
  fallback?: PlaywrightFallbackMaterialiser;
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
    canonical,
    fallback,
  }: PlaywrightOptions,
  client: Client,
  adapters: LocatorAdapters = {},
): Executor => {
  const driver = driverFor(inputMode);
  if (!driver.derive && !canonical)
    throw new Error(
      `Playwright inputMode ${driver.id} has no route of its own, so it needs a canonical materialiser`,
    );
  if (fallback && !canonical)
    throw new Error(
      "Playwright fallback materialiser requires a canonical materialiser",
    );
  if ((canonical || fallback) && !driver.supportsMaterialisers)
    throw new Error(
      `Playwright inputMode ${driver.id} does not support canonical/fallback materialisers`,
    );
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
        let materialisation: MaterialisationContext | undefined;
        if (canonical) {
          recognition = new PlaywrightRecognition(page, adapters);
          materialisation = {
            canonical,
            ...(fallback ? { fallback } : {}),
            recognition,
            state: { lastEnd: { kind: "entry" } },
          };
        }
        const context: DriverContext = {
          page,
          timeoutMs,
          adapters,
          tracker,
          ...(materialisation ? { materialisation } : {}),
        };
        const platform: PlaywrightPlatform = {
          inputMode: driver.id,
          compareRecordedTarget: (stepIndex, selector) =>
            tracker.compareRecordedTarget(page, stepIndex, selector),
        };
        const hasObservers = Object.keys(observers).length > 0;
        const mat = materialisation;
        const ownDerive = driver.derive;
        const matDerive = driver.deriveWithMaterialiser;
        const derive = ownDerive
          ? (target: InteractionTarget, intent: InteractionIntent) =>
              ownDerive(context, target, intent)
          : mat && matDerive
            ? (target: InteractionTarget, intent: InteractionIntent) =>
                matDerive(context, mat, target, intent)
            : undefined;
        const recover = driver.recover;
        return await work({
          inputMode: driver.id,
          timeoutMs,
          read: (read) => readOnce(page, () => read(new Look(page, adapters))),
          ...(derive ? { derive } : {}),
          ...(mat?.fallback && recover
            ? {
                recover: (target, intent) =>
                  recover(context, mat, target, intent),
              }
            : {}),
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
                  return bound.observer.verify(check, platform);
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
    create({ inputMode, options, client, checks, canonical, fallback }) {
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
      const routes = canonical.map(
        ({ plugin, options: settings }) =>
          plugin.create(settings) as PlaywrightCanonicalMaterialiser,
      );
      return playwrightExecutor(
        {
          inputMode: driverFor(inputMode).id as PlaywrightInputMode,
          headless,
          timeoutMs,
          ...(phone ? { phone } : {}),
          observers,
          ...(routes.length && { canonical: canonicalOf(routes) }),
          ...(fallback && {
            fallback: fallback.plugin.create(
              fallback.options,
            ) as PlaywrightFallbackMaterialiser,
          }),
        },
        client,
        adapters,
      );
    },
  };
}

export const playwrightExecutorPlugin = createPlaywrightExecutorPlugin();
