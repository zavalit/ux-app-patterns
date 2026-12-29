import type { ClientComponent } from "@ux-app-patterns/execution-model";

export default {
  role: "client",
  create: () => ({ urlOf: () => "http://localhost/" }),
} satisfies ClientComponent;
