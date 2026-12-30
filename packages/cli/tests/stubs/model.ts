// A model without a file: every run completes without a step, except at the Touchpoint `lost`. The entry is called like
// the Touchpoint.
import {
  contract,
  type Id,
  type ModelComponent,
  type PreparedJourney,
} from "@ux-app-patterns/execution-model";

const journeyAt = (entry: Id): PreparedJourney => ({
  entry,
  artifacts: [],
  bind: () => ({
    execute: async () =>
      entry === "lost"
        ? { kind: "failed", steps: [], error: new Error("no way through") }
        : { kind: "completed", steps: [], summary: "ok" },
    materialise: () => Promise.reject(new Error("unused")),
  }),
});

export default {
  role: "model",
  modelContract: contract("test-model/v1"),
  create: () => ({
    prepare: ({ select }) => [
      select.kind === "journey"
        ? [journeyAt(select.journey)]
        : select.touchpoints.map((touchpoint) => ({
            ...journeyAt(touchpoint),
            touchpoint,
          })),
    ],
  }),
} satisfies ModelComponent;
