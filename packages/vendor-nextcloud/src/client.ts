// Where the entries of the model are in one application. Who acts there, and what is entered, is up to the journey.
import type { ClientComponent } from "@ux-app-patterns/execution-model";
import { addressIn } from "./applications.ts";
import { refuseUnknown, textOf, textsOf } from "./settings.ts";

/** The address of `path` in the application at `url`, which may itself have a path. */
function addressOf(url: string, entry: string, path: string): string {
  const { href } = new URL(path, url);
  if (!href.startsWith(url))
    throw new Error(
      `entries.${entry} must be a path within the application, without a leading slash`,
    );
  return href;
}

export default {
  role: "client",
  create({ options, inputs }) {
    refuseUnknown("option", options, ["application", "entries"]);
    refuseUnknown("input", inputs, ["applications"]);
    const url = addressIn(
      inputs.applications,
      textOf("application", options.application),
    );
    const addresses = new Map(
      Object.entries(textsOf("entries", options.entries)).map(
        ([entry, path]) => [entry, addressOf(url, entry, path)],
      ),
    );
    return {
      urlOf(entry) {
        const address = addresses.get(entry);
        if (address === undefined)
          throw new Error(`entries has no path for ${entry}`);
        return address;
      },
    };
  },
} satisfies ClientComponent;
