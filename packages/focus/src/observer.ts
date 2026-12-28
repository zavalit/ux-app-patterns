// Runtime Playwright observer (`@ux-app-patterns/focus/observer`).
// Depends strictly on @ux-app-patterns/execution-model and @ux-app-patterns/executor-playwright; zero model-ujg.
// Expresses focus-restoration semantics over PlaywrightObserverPlatform's read-only selector comparison seam.
import {
  assertNever,
  type CheckResult,
  type DeclaredCheck,
  type ObserverPlugin,
} from "@ux-app-patterns/execution-model";
import {
  playwrightContract,
  type PlaywrightObserver,
  type PlaywrightObserverPlatform,
  type PlaywrightPlatform,
} from "@ux-app-patterns/executor-playwright/contract";
import { focusRestoreCheckKind } from "./kind.ts";

export const focusRestoreObserver: PlaywrightObserver = Object.freeze({
  async verify(
    check: DeclaredCheck,
    platform: PlaywrightObserverPlatform,
  ): Promise<CheckResult> {
    if (check.kind !== focusRestoreCheckKind) {
      return {
        checkId: check.id,
        kind: check.kind,
        status: "failed",
        message: `Unsupported check kind ${check.kind}`,
      };
    }
    if (check.targetStep === undefined) {
      return {
        checkId: check.id,
        kind: check.kind,
        status: "failed",
        message: "Focus-restore check requires an explicit targetStep",
      };
    }
    const relation = await platform.compareRecordedTarget(
      check.targetStep,
      ":focus",
    );
    const label = check.label ?? check.id;
    switch (relation.kind) {
      case "same":
      case "contains":
        return { checkId: check.id, kind: check.kind, status: "passed" };
      case "none":
        return {
          checkId: check.id,
          kind: check.kind,
          status: "failed",
          message: `Focus did not return (${label}); no element is focused`,
        };
      case "other": {
        const described = [
          relation.matched.role,
          relation.matched.name
            ? JSON.stringify(relation.matched.name)
            : undefined,
        ]
          .filter(Boolean)
          .join(" ");
        return {
          checkId: check.id,
          kind: check.kind,
          status: "failed",
          message: `Focus did not return (${label}); focus is at ${described || "an unnamed element"}`,
        };
      }
      case "disconnected":
        return {
          checkId: check.id,
          kind: check.kind,
          status: "failed",
          message: `Cannot verify focus return (${label}): the invoked control is no longer connected to the document`,
        };
      case "unknown":
        return {
          checkId: check.id,
          kind: check.kind,
          status: "failed",
          message: `Cannot verify focus return (${label}): ${relation.reason}`,
        };
      default:
        return assertNever(relation, "Unexpected selector relation");
    }
  },
});

export const focusRestoreObserverPlugin: ObserverPlugin<PlaywrightPlatform> = {
  kind: "observer",
  platformContract: playwrightContract,
  checkKind: focusRestoreCheckKind,
  requiredInputModes: ["keyboard"],
  create(options) {
    const unknown = Object.keys(options);
    if (unknown.length)
      throw new Error(
        `Observer focus/observer: unknown options ${unknown.join(", ")}`,
      );
    return focusRestoreObserver;
  },
};

export default focusRestoreObserverPlugin;
