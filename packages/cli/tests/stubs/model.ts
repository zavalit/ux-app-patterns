// A model without a file: every run completes without a step.
import {
  contract,
  type ModelComponent,
} from "@ux-app-patterns/execution-model";

export default {
  role: "model",
  modelContract: contract("test-model/v1"),
  create: () => ({
    prepare: ({ select }) => [
      {
        entry: select,
        bind: () => ({
          execute: async () => ({
            kind: "completed",
            steps: [],
            summary: "ok",
          }),
          materialise: () => Promise.reject(new Error("unused")),
        }),
      },
    ],
  }),
} satisfies ModelComponent;
