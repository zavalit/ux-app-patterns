// Compile/model-side focus-restore check provider (`@ux-app-patterns/focus/restore`).
// Depends strictly on @ux-app-patterns/model-ujg and @ux-app-patterns/execution-model; zero Playwright.
import type { CheckProviderPlugin } from "@ux-app-patterns/execution-model";
import {
  ujgModelContract,
  type CheckProvider,
  type Model,
  type Step,
  type UjgCheckProposal,
} from "@ux-app-patterns/model-ujg";
import { focusRestoreCheckKind } from "./kind.ts";

const local = (id: string) => id.slice(id.lastIndexOf(":") + 1);

/** Pure check provider declaring a focus-restore check after every invocation return whose resumed source stays. */
export const focusRestoreCheckProvider: CheckProvider = Object.freeze({
  checks(steps: readonly Step[]): readonly UjgCheckProposal[] {
    const proposals: UjgCheckProposal[] = [];
    const matchedTargets = new Set<number>();

    for (const step of steps) {
      const returned = step.invocationReturn;
      if (!returned) continue;

      const invoking = steps[returned.invokingStepIndex];
      if (
        !invoking ||
        invoking.took !== returned.invocation ||
        matchedTargets.has(returned.invokingStepIndex)
      ) {
        throw new Error(
          `Invocation return ${step.took} at step ${step.stepIndex} has no matching invoking step for ${returned.invocation}`,
        );
      }
      matchedTargets.add(returned.invokingStepIndex);

      // A resumed source gone after the return leaves nothing to restore focus to.
      if (returned.sourceCurrent === false) continue;

      proposals.push({
        kind: focusRestoreCheckKind,
        atStep: step.stepIndex,
        targetStep: returned.invokingStepIndex,
        label: `Focus returns after ${local(step.took)} to ${local(invoking.took)}`,
      });
    }

    return proposals;
  },
});

export const focusRestoreCheckPlugin: CheckProviderPlugin<Model> = {
  kind: "check-provider",
  modelContract: ujgModelContract,
  checkKind: focusRestoreCheckKind,
  create(options) {
    const unknown = Object.keys(options);
    if (unknown.length)
      throw new Error(
        `Check provider focus/restore: unknown options ${unknown.join(", ")}`,
      );
    return focusRestoreCheckProvider;
  },
};

export default focusRestoreCheckPlugin;
