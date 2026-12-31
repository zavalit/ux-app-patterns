// Black-box Web executor backed by Playwright: never injects scripts or globals into the page.
// Owns browser session lifecycle, physical step execution, and handle-free platform capabilities only.
import { link, rm, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import playwrightPackage from "@playwright/test/package.json" with { type: "json" };
import {
  DATA_FORMAT_CONTRACT,
  FORMAT_METADATA_SUFFIX,
  type ArtifactRef,
  type CheckResult,
  type Client,
  type DataFormat,
  type DeclaredCheck,
  type Executor,
  type ExecutorComponent,
  type Id,
  type Locator,
  type Session,
  type SessionOptions,
  type SessionResult,
} from "@ux-app-patterns/execution-model";
import { ActivationTracker } from "./activation.ts";
import { observeAttempt } from "./attempt.ts";
import {
  contextOptionsOf,
  environmentOf,
  launchOptionsOf,
  type BrowserEnvironment,
} from "./browser.ts";
import {
  playwrightContract,
  playwrightTraceContract,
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
import { Look, readOnce, withUniqueElement } from "./locators.ts";
import { PlaywrightRecognition } from "./recognition.ts";
import { defaultPlaywrightStrategy } from "./strategy.ts";
import {
  defaultReadTimeouts,
  defaultTimeoutMs,
  readTimeoutsOf,
  timeoutOf,
  type ReadTimeouts,
} from "./timeouts.ts";

export type PlaywrightInputMode = "default" | "keyboard" | "touch";

export type BoundPlaywrightObserver = Readonly<{
  checkKind: string;
  observer: PlaywrightObserver;
}>;

export type PlaywrightOptions = Readonly<{
  inputMode?: PlaywrightInputMode;
  headless?: boolean;
  timeoutMs?: number;
  readTimeoutsMs?: ReadTimeouts;
  environment?: BrowserEnvironment;
  trace?: boolean;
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

const traceFormat = {
  contract: DATA_FORMAT_CONTRACT,
  version: 1,
  format: playwrightTraceContract,
  mediaType: "application/zip",
  producer: {
    name: playwrightPackage.name,
    version: playwrightPackage.version,
  },
} as const satisfies DataFormat;

/** Writes under a temporary name first: `path` appears complete, and is never replaced. */
async function publish(
  path: string,
  write: (tempPath: string) => Promise<void>,
): Promise<void> {
  const tempPath = `${path}.tmp`;
  try {
    await write(tempPath);
    await link(tempPath, path);
  } finally {
    await rm(tempPath, { force: true }).catch(() => undefined);
  }
}

const asError = (cause: unknown): Error =>
  cause instanceof Error ? cause : new Error(String(cause), { cause });

export const playwrightExecutor = (
  {
    inputMode = "default",
    headless = true,
    timeoutMs = defaultTimeoutMs,
    readTimeoutsMs = defaultReadTimeouts,
    environment = {},
    trace = false,
    observers = {},
  }: PlaywrightOptions,
  client: Client,
): Executor<PlaywrightReadPlatform, PlaywrightRecoveryPlatform> => {
  const driver = driverFor(inputMode);
  const boundChecks = Object.fromEntries(
    Object.entries(observers).map(([id, entry]) => [id, entry.checkKind]),
  );
  return {
    inputMode: driver.id,
    boundChecks,
    async withSession<T>(
      entry: Id,
      work: (
        session: Session<PlaywrightReadPlatform, PlaywrightRecoveryPlatform>,
      ) => Promise<T>,
      sessionOptions?: SessionOptions,
    ): Promise<SessionResult<T>> {
      const artifactsDir = sessionOptions?.artifacts?.path.trim();
      if (trace && !artifactsDir)
        throw new Error(
          "Playwright tracing is enabled, but no artifacts directory was provided",
        );

      const cleanups: { label: string; run: () => Promise<void> }[] = [];
      const acquire = <R>(
        label: string,
        resource: R,
        release: (resource: R) => Promise<void>,
      ): R => {
        cleanups.push({ label, run: () => release(resource) });
        return resource;
      };
      const artifacts: ArtifactRef[] = [];
      const lifecycleErrors: string[] = [];
      let outcome:
        | Readonly<{ kind: "completed"; result: T }>
        | Readonly<{ kind: "failed"; error: Error }>;

      try {
        const browser = acquire(
          "browser close",
          await chromium.launch(launchOptionsOf(headless, client.proxy)),
          (item) => item.close(),
        );
        const browserContext = acquire(
          "context close",
          await browser.newContext(contextOptionsOf(environment)),
          (item) => item.close(),
        );
        if (trace && artifactsDir) {
          await browserContext.tracing.start({
            screenshots: true,
            snapshots: true,
            sources: true,
          });
          const tracePath = `${artifactsDir.replace(/[\\/]+$/, "")}/playwright-trace.zip`;
          cleanups.push({
            label: "trace export",
            run: async () => {
              await publish(tracePath, (path) =>
                browserContext.tracing.stop({ path }),
              );
              await publish(`${tracePath}${FORMAT_METADATA_SUFFIX}`, (path) =>
                writeFile(path, JSON.stringify(traceFormat, null, 2) + "\n"),
              );
              artifacts.push({
                path: tracePath,
                contract: traceFormat.format,
                mediaType: traceFormat.mediaType,
                producer: traceFormat.producer,
              });
            },
          });
        }
        const tracker = acquire(
          "tracker dispose",
          new ActivationTracker(
            readTimeoutsMs.description,
            sessionOptions?.trackTargets,
          ),
          (item) => item.dispose(),
        );
        const page = await browserContext.newPage();
        await page.goto(client.urlOf(entry));
        const context: DriverContext = {
          page,
          timeoutMs,
          descriptionTimeoutMs: readTimeoutsMs.description,
          tracker,
        };
        let recognition: PlaywrightRecognition | undefined;
        const getRecognition = () =>
          (recognition ??= acquire(
            "recognition dispose",
            new PlaywrightRecognition(page),
            (item) => item.dispose(),
          ));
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
                  withUniqueElement(page, locators, ({ handle }) =>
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
                  readTimeoutsMs.page,
                ),
              })
            : undefined;
        const hasObservers = Object.keys(observers).length > 0;
        const result = await work({
          inputMode: driver.id,
          timeoutMs,
          observation,
          ...(recovery ? { recovery } : {}),
          read: (read) =>
            readOnce(page, () => read(new Look(page, readTimeoutsMs.match))),
          perform: async (steps, options) => {
            driver.validateSteps(steps);
            return observeAttempt(
              page,
              readTimeoutsMs.page,
              steps,
              (step, attempt) =>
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
        outcome = { kind: "completed", result };
      } catch (cause) {
        outcome = { kind: "failed", error: asError(cause) };
      } finally {
        for (const { label, run } of cleanups.reverse()) {
          try {
            await run();
          } catch (cause) {
            lifecycleErrors.push(`${label}: ${asError(cause).message}`);
          }
        }
      }
      return {
        ...outcome,
        artifacts,
        ...(lifecycleErrors.length ? { lifecycleErrors } : {}),
      };
    },
  };
};

export default {
  role: "executor",
  platformContract: playwrightContract,
  supportedInputModes: supportedPlaywrightInputModes,
  create({ inputMode, options }) {
    const headless = options.headless !== false;
    const environment = environmentOf(options);
    const trace = options.trace;
    if (trace !== undefined && typeof trace !== "boolean")
      throw new Error("trace must be a boolean");
    const settings: PlaywrightOptions = {
      inputMode: driverFor(inputMode).id as PlaywrightInputMode,
      headless,
      timeoutMs: timeoutOf(options.timeoutMs),
      readTimeoutsMs: readTimeoutsOf(options.readTimeoutsMs),
      environment,
      ...(trace ? { trace } : {}),
    };
    return ({ client, checks }) => {
      const observers = Object.fromEntries(
        checks.map(({ id, checkKind, observer }) => [
          id,
          { checkKind, observer: observer as PlaywrightObserver },
        ]),
      );
      return playwrightExecutor({ ...settings, observers }, client);
    };
  },
  defaultStrategy: (inputMode) =>
    defaultPlaywrightStrategy(driverFor(inputMode).id),
} satisfies ExecutorComponent<PlaywrightPlatform>;
