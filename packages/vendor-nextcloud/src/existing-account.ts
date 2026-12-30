// An account that exists already. Whoever created it also removes it, so nothing is changed or left behind here.
import {
  finite,
  type PreparationComponent,
} from "@ux-app-patterns/execution-model";
import {
  loginOf,
  requestAs,
  where,
  type Access,
  type Account,
} from "./access.ts";
import { addressIn } from "./applications.ts";
import { jsonOf, statusOf } from "./http.ts";
import { mappingOf, refuseUnknown, textOf } from "./settings.ts";
import { federationAt } from "./shares.ts";

/** Throws unless the login works, and its name is that of the account: Nextcloud also takes an email address. */
async function verify(account: Access): Promise<void> {
  const response = await requestAs(
    account,
    "ocs/v2.php/cloud/user?format=json",
  );
  if (!response.ok)
    throw new Error(
      `${where(account)} cannot sign in: it answers ${await statusOf(response)}`,
    );
  const { ocs } = mappingOf("The OCS answer", await jsonOf(response));
  const { id } = mappingOf("The account", mappingOf("ocs", ocs).data);
  if (id !== account.user)
    throw new Error(`${where(account)} can sign in, but is not called so`);
}

export default {
  role: "preparation",
  create({ options }) {
    refuseUnknown("option", options, ["application", "user", "password"]);
    const application = textOf("application", options.application);
    const login = loginOf("", options);
    return finite(async ({ inputs }) => {
      refuseUnknown("input", inputs, ["applications"]);
      const account = {
        url: addressIn(inputs.applications, application),
        ...login,
      };
      await verify(account);
      return { ...account, ...(await federationAt(account.url, account.user)) };
    });
  },
} satisfies PreparationComponent<Account>;
