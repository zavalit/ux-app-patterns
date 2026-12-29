import {
  contract,
  type ResolverComponent,
} from "@ux-app-patterns/execution-model";

export default {
  role: "resolver",
  modelContract: contract("test-model/v1"),
  create: () => ({}),
} satisfies ResolverComponent;
