// An executor without a platform: its only artifact is the directory it was given.
import {
  contract,
  type ExecutorComponent,
} from "@ux-app-patterns/execution-model";

export default {
  role: "executor",
  platformContract: contract("test-platform/v1"),
  supportedInputModes: ["default"],
  create: ({ inputMode }) => ({
    inputMode,
    withSession: async (_entry, work, options) => ({
      kind: "completed",
      result: await work({
        inputMode,
        timeoutMs: 10,
        read: async () => undefined,
        perform: async () => ({ kind: "succeeded", performed: [] }),
      }),
      artifacts: options?.artifacts
        ? [{ contract: "test/directory", path: options.artifacts.path }]
        : [],
    }),
  }),
  defaultStrategy: () => ({ derive: async () => ({ steps: [] }) }),
} satisfies ExecutorComponent;
