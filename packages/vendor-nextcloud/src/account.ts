// An account that exists for as long as something depends on it. Its login is provided, so whatever acts as the
// account or shares with it refers to it, and states neither the application nor the password again.
import type {
  PreparationComponent,
  Settings,
} from "@ux-app-patterns/execution-model";
import {
  loginOf,
  requestAs,
  where,
  type Access,
  type Account,
  type Login,
} from "./access.ts";
import { addressIn } from "./applications.ts";
import { change, errorsOf, hold } from "./held.ts";
import { statusOf } from "./http.ts";
import { mappingOf, refuseUnknown, textOf } from "./settings.ts";
import { federationAt } from "./shares.ts";

type Configuration = Login &
  Readonly<{
    application: string;
    /** Who creates the account, and removes it. */
    administrator: Login;
    /** `untouched`: as Nextcloud leaves it for a new account. It covers the first page that the account opens. */
    firstRunWizard: "closed" | "untouched";
  }>;

function configurationOf(options: Settings): Configuration {
  refuseUnknown("option", options, [
    "application",
    "administrator",
    "user",
    "password",
    "firstRunWizard",
  ]);
  const administrator = mappingOf("administrator", options.administrator);
  refuseUnknown("administrator setting", administrator, ["user", "password"]);
  const { firstRunWizard = "untouched" } = options;
  if (firstRunWizard !== "closed" && firstRunWizard !== "untouched")
    throw new Error("firstRunWizard must be closed or untouched");
  return {
    application: textOf("application", options.application),
    administrator: loginOf("administrator.", administrator),
    ...loginOf("", options),
    firstRunWizard,
  };
}

const accountsPath = "ocs/v2.php/cloud/users?format=json";

const pathOf = ({ user }: Access) =>
  accountsPath.replace("?", `/${encodeURIComponent(user)}?`);

async function requireSuccess(request: Promise<Response>): Promise<void> {
  const response = await request;
  if (!response.ok) throw new Error(`it answers ${await statusOf(response)}`);
}

/** Refuses an account that exists, because it would not be the one to remove. */
async function create(administrator: Access, account: Access): Promise<void> {
  const found = await requestAs(administrator, pathOf(account));
  if (found.ok)
    throw new Error(
      `Left as it is, because it already exists: the account ${where(account)}`,
    );
  if (found.status !== 404)
    throw new Error(
      `${where(administrator)} cannot look for the account ${account.user}: it answers ${await statusOf(found)}`,
    );
  await change(`creating the account ${where(account)}`, "the account", () =>
    requireSuccess(
      requestAs(administrator, accountsPath, {
        method: "POST",
        body: new URLSearchParams({
          userid: account.user,
          password: account.password,
        }),
      }),
    ),
  );
}

/** By its name, which is all that identifies an account, and with everything that belongs to it. */
const remove = (administrator: Access, account: Access) =>
  change(`deleting the account ${where(account)}`, "the account", () =>
    requireSuccess(
      requestAs(administrator, pathOf(account), { method: "DELETE" }),
    ),
  );

/** The account does it itself, as if it had closed the wizard on the page. */
async function closeFirstRunWizard(account: Access): Promise<void> {
  const { ok, status } = await requestAs(
    account,
    "index.php/apps/firstrunwizard/wizard",
    { method: "DELETE" },
  );
  if (!ok)
    throw new Error(
      `The first-run wizard of ${where(account)} cannot be closed: it answers ${status}`,
    );
}

export default {
  role: "preparation",
  create({ options }) {
    const { application, administrator, user, password, firstRunWizard } =
      configurationOf(options);
    return ({ inputs }, use) =>
      hold(
        {
          async make() {
            refuseUnknown("input", inputs, ["applications"]);
            const url = addressIn(inputs.applications, application);
            const account = {
              url,
              user,
              password,
              ...(await federationAt(url, user)),
            };
            await create({ url, ...administrator }, account);
            return account;
          },
          async complete(account) {
            if (firstRunWizard === "closed") await closeFirstRunWizard(account);
          },
          remove: (account) =>
            errorsOf(() =>
              remove({ url: account.url, ...administrator }, account),
            ),
        },
        use,
      );
  },
} satisfies PreparationComponent<Account>;
