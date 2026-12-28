export {
  compositeContainers,
  compositeWidgetRoles,
  playwrightContract,
  type ElementSelectorRelation,
  type KeyboardProbe,
  type MoveProbeResult,
  type PlaywrightKeyboardStep,
  type PlaywrightObserver,
  type PlaywrightObserverPlatform,
  type PlaywrightPlatform,
  type ProbeLeg,
  type RecognizedObject,
  type RecognizedOption,
  type RecognizedStop,
  type RecognizedStructure,
  type RecognizedSurface,
  type RecognizedTargetPage,
  type RecognizedWidget,
} from "./contract.ts";
export {
  createPlaywrightExecutorPlugin,
  playwrightExecutor,
  playwrightExecutorPlugin,
  supportedPlaywrightInputModes,
  type BoundPlaywrightObserver,
  type PlaywrightInputMode,
  type PlaywrightOptions,
} from "./executor.ts";
export { defaultPlaywrightStrategy } from "./strategy.ts";
export { urlClientPlugin } from "./client.ts";
export type { LocatorAdapter, LocatorAdapters } from "./locators.ts";
