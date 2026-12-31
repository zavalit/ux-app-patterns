// An executor without a platform: it only publishes a trace into the directory it was given.
import {
  contract,
  type ExecutorComponent,
} from "@ux-app-patterns/execution-model";
import { writeStubTrace } from "./trace.ts";

export default {
  role: "executor",
  platformContract: contract("test-platform/v1"),
  supportedInputModes: ["default"],
  create: ({ inputMode, options: { refuses } }) => {
    if (refuses) throw new Error(String(refuses));
    return ({ client }) => ({
      inputMode,
      withSession: async (entry, work, options) => {
        client.urlOf(entry);
        return {
          kind: "completed",
          result: await work({
            inputMode,
            timeoutMs: 10,
            read: async () => undefined,
            perform: async () => ({ kind: "succeeded", performed: [] }),
          }),
          artifacts: options?.artifacts
            ? [
                {
                  contract: "playwright/trace",
                  path: writeStubTrace(options.artifacts.path),
                },
              ]
            : [],
        };
      },
    });
  },
  defaultStrategy: () => ({ derive: async () => ({ steps: [] }) }),
} satisfies ExecutorComponent;
