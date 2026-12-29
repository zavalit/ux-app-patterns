// Where the application of an account is opened, and what the account enters to sign in.
import type { ClientComponent } from "@ux-app-patterns/execution-model";
import { accessOf } from "./access.ts";
import { mappingOf, refuseUnknown, textOf, textsOf } from "./settings.ts";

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
    refuseUnknown("option", options, ["entries", "signIn"]);
    refuseUnknown("input", inputs, ["account"]);
    const { url, user, password } = accessOf(
      "The input account",
      inputs.account,
    );
    const addresses = new Map(
      Object.entries(textsOf("entries", options.entries)).map(
        ([entry, path]) => [entry, addressOf(url, entry, path)],
      ),
    );
    // The transitions of the model that enter the name and the password of the account.
    const signIn = mappingOf("signIn", options.signIn);
    refuseUnknown("signIn setting", signIn, ["user", "password"]);
    return {
      urlOf(entry) {
        const address = addresses.get(entry);
        if (address === undefined)
          throw new Error(`entries has no path for ${entry}`);
        return address;
      },
      transitionValues: {
        [textOf("signIn.user", signIn.user)]: user,
        [textOf("signIn.password", signIn.password)]: password,
      },
    };
  },
} satisfies ClientComponent;
