// Where one of the provided applications is opened, and what is entered into it.
import type { ClientComponent } from "@ux-app-patterns/execution-model";
import { addressIn } from "./applications.ts";
import { refuseUnknown, textOf, textsOf } from "./settings.ts";

/**
 * The places that Nextcloud has an address for. Who is not signed in gets there by the login page. With
 * `index.php` in front, the Files app would not recognize the place and show all files.
 */
const places: Readonly<Record<string, string>> = {
  "pending-shares": "apps/files/pendingshares",
};

function pathOf(entry: string, place: string): string {
  const path = places[place];
  if (path === undefined)
    throw new Error(
      `entries.${entry} names the unknown place ${place}; known: ${Object.keys(places).join(", ")}`,
    );
  return path;
}

export default {
  role: "client",
  create({ options, inputs }) {
    refuseUnknown("option", options, [
      "application",
      "entries",
      "transitionValues",
    ]);
    refuseUnknown("input", inputs, ["applications"]);
    const url = addressIn(
      inputs.applications,
      textOf("application", options.application),
    );
    const addresses = new Map(
      Object.entries(textsOf("entries", options.entries)).map(
        ([entry, place]) => [entry, new URL(pathOf(entry, place), url).href],
      ),
    );
    return {
      urlOf(entry) {
        const address = addresses.get(entry);
        if (address === undefined)
          throw new Error(`entries names no place for ${entry}`);
        return address;
      },
      transitionValues: textsOf(
        "transitionValues",
        options.transitionValues ?? {},
      ),
    };
  },
} satisfies ClientComponent;
