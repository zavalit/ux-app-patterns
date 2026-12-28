// Components that do nothing, for a suite whose runs never reach them.
import { contract } from "@ux-app-patterns/execution-model";
import type { Registry } from "@ux-app-patterns/host";

const modelContract = contract("test-model/v1");
const platformContract = contract("test-platform/v1");
const unused = () => Promise.reject(new Error("unused"));

export const registry: Registry = {
  "test/model": {
    kind: "model",
    modelContract,
    create: () => ({
      modelContract,
      prepare: ({ select }) => [
        { entry: select, execute: unused, materialise: unused },
      ],
    }),
  },
  "test/resolver": { kind: "resolver", modelContract, create: () => ({}) },
  "test/executor": {
    kind: "executor",
    platformContract,
    supportedInputModes: ["default"],
    create: ({ inputMode }) => ({ inputMode, withSession: unused }),
    defaultStrategy: () => ({ derive: unused }),
  },
  "test/client": {
    kind: "client",
    create: () => ({ urlOf: () => "http://localhost/" }),
  },
};
