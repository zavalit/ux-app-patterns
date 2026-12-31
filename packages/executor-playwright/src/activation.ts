// Out-of-band element handle tracker for behavioral check targets. Never writes to `window` or leaks handles.
import type { ElementHandle, Page } from "@playwright/test";
import {
  assertNever,
  type TargetTracking,
} from "@ux-app-patterns/execution-model";
import type { ElementSelectorRelation } from "./contract.ts";
import { isInterrupted, readSnapshot } from "./locators.ts";

type StoredTarget =
  | Readonly<{ kind: "element"; handle: ElementHandle<HTMLElement> }>
  | Readonly<{ kind: "unknown"; reason: string }>;

export class ActivationTracker {
  private readonly descriptionTimeoutMs: number;
  private readonly tracking: TargetTracking;
  private readonly trackedSteps: ReadonlySet<number>;
  private readonly targets = new Map<number, StoredTarget>();

  constructor(
    descriptionTimeoutMs: number,
    tracking: TargetTracking = { kind: "none" },
  ) {
    this.descriptionTimeoutMs = descriptionTimeoutMs;
    this.tracking = tracking;
    this.trackedSteps =
      tracking.kind === "steps" ? new Set(tracking.steps) : new Set();
  }

  tracks(stepIndex: number | undefined): stepIndex is number {
    if (stepIndex === undefined) return false;
    switch (this.tracking.kind) {
      case "none":
        return false;
      case "all":
        return true;
      case "steps":
        return this.trackedSteps.has(stepIndex);
      default:
        return assertNever(this.tracking, "Unexpected TargetTracking kind");
    }
  }

  async recordElement(
    stepIndex: number,
    handle: ElementHandle<HTMLElement>,
  ): Promise<void> {
    if (!this.tracks(stepIndex)) {
      await handle.dispose().catch(() => {});
      return;
    }
    const previous = this.targets.get(stepIndex);
    if (previous?.kind === "element")
      await previous.handle.dispose().catch(() => {});
    this.targets.set(stepIndex, { kind: "element", handle });
  }

  recordUnknown(stepIndex: number, reason: string): void {
    if (!this.tracks(stepIndex)) return;
    this.targets.set(stepIndex, { kind: "unknown", reason });
  }

  async compareRecordedTarget(
    page: Page,
    stepIndex: number,
    selector: string,
  ): Promise<ElementSelectorRelation> {
    const recorded = this.targets.get(stepIndex);
    if (!recorded) {
      return {
        kind: "unknown",
        reason: `no activated element was recorded for step ${stepIndex}`,
      };
    }
    if (recorded.kind === "unknown") {
      return { kind: "unknown", reason: recorded.reason };
    }
    let relation: "same" | "contains" | "other" | "none" | "disconnected";
    try {
      relation = await recorded.handle.evaluate((element, sel) => {
        if (!element.isConnected) return "disconnected" as const;
        const matched = document.querySelector(sel);
        if (!matched) return "none" as const;
        if (element === matched) return "same" as const;
        if (element.contains(matched)) return "contains" as const;
        return "other" as const;
      }, selector);
    } catch (error) {
      if (isInterrupted(error)) return { kind: "disconnected" };
      return {
        kind: "unknown",
        reason: `failed to inspect recorded target: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    switch (relation) {
      case "same":
      case "contains":
      case "none":
      case "disconnected":
        return { kind: relation };
      case "other": {
        try {
          const snapshot = await page
            .locator(selector)
            .first()
            .ariaSnapshot({ timeout: this.descriptionTimeoutMs });
          return { kind: "other", matched: readSnapshot(snapshot) };
        } catch (error) {
          return {
            kind: "unknown",
            reason: `failed to describe ${selector}: ${error instanceof Error ? error.message : String(error)}`,
          };
        }
      }
      default:
        return assertNever(relation, "Unexpected selector relation");
    }
  }

  async dispose(): Promise<void> {
    for (const recorded of this.targets.values()) {
      if (recorded.kind === "element")
        await recorded.handle.dispose().catch(() => {});
    }
    this.targets.clear();
  }
}
