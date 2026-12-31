// An observer for the stub executor. No journey declares a check, so it never verifies one.
import {
  contract,
  type ObserverComponent,
} from "@ux-app-patterns/execution-model";

export default {
  role: "observer",
  platformContract: contract("test-platform/v1"),
  checkKind: "test-check",
  create: ({ refuses }) => {
    if (refuses) throw new Error(String(refuses));
    return {};
  },
} satisfies ObserverComponent;
