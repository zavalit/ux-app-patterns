// A preparation that holds nothing: it only notes in the file `log` when its value is available.
import { appendFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { PreparationComponent } from "@ux-app-patterns/execution-model";

export default {
  role: "preparation",
  create: ({ options: { name, log, provides, fails, removes } }) => {
    const note = (event: string) =>
      appendFileSync(String(log), `${String(name)} ${event}\n`);
    return async ({ inputs, artifacts }, use) => {
      note(`given ${JSON.stringify(inputs)}`);
      if (removes) rmSync(join(artifacts.path, String(removes)));
      if (fails === "providing")
        return { kind: "not-provided", error: new Error("no capacity") };
      if (fails === "unexpectedly") throw new Error("lost connection");
      const result = await use(provides);
      note("released");
      return {
        kind: "provided",
        result,
        releaseErrors: fails === "releasing" ? [new Error("still there")] : [],
      };
    };
  },
} satisfies PreparationComponent;
