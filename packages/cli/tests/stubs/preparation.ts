// A preparation that holds nothing: it only notes in the file `log` when its value is available.
import { appendFileSync } from "node:fs";
import type { PreparationComponent } from "@ux-app-patterns/execution-model";

export default {
  role: "preparation",
  create: ({ name, log, provides, fails }) => {
    const note = (event: string) =>
      appendFileSync(String(log), `${String(name)} ${event}\n`);
    return async ({ inputs }, use) => {
      note(`given ${JSON.stringify(inputs)}`);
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
