// Opens nothing: it only notes the address in the file `log`, if there is one.
import { appendFileSync } from "node:fs";
import type { ClientComponent } from "@ux-app-patterns/execution-model";

export default {
  role: "client",
  create: ({
    options: { log },
    inputs: { application = { url: "http://localhost/" } },
  }) => {
    if (
      typeof application !== "object" ||
      application === null ||
      !("url" in application) ||
      typeof application.url !== "string"
    )
      throw new Error("the application has no url");
    const { url } = application;
    return {
      urlOf: () => {
        if (typeof log === "string") appendFileSync(log, `opened ${url}\n`);
        return url;
      },
    };
  },
} satisfies ClientComponent;
