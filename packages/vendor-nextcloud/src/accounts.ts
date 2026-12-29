// Accounts that exist for as long as something depends on them. Nothing but the applications' own interfaces
// is used, so it does not matter who runs them.
import type {
  PreparationComponent,
  PreparationOutcome,
  Settings,
} from "@ux-app-patterns/execution-model";
import {
  closeFirstRunWizard,
  createAccount,
  deleteAccount,
  errorOf,
  hasAccount,
  type Access,
} from "./api.ts";
import { addressIn } from "./applications.ts";
import { attempt } from "./errors.ts";
import { flatten, withoutSecrets } from "./outcomes.ts";
import { mappingOf, refuseUnknown, textOf } from "./settings.ts";

type Login = Readonly<{ user: string; password: string }>;

type Configuration = Readonly<{
  /** Who creates the accounts, in each application. */
  administrator: Login;
  accounts: readonly (Login & Readonly<{ application: string }>)[];
}>;

type Creation = Readonly<{ administrator: Access; account: Access }>;

const loginOf = (
  what: string,
  { user, password }: Readonly<Record<string, unknown>>,
): Login => ({
  user: textOf(`${what}.user`, user),
  password: textOf(`${what}.password`, password),
});

function configurationOf(options: Settings): Configuration {
  refuseUnknown("option", options, ["administrator", "accounts"]);
  const administrator = mappingOf("administrator", options.administrator);
  refuseUnknown("administrator setting", administrator, ["user", "password"]);
  const { accounts } = options;
  if (!Array.isArray(accounts) || !accounts.length)
    throw new Error("accounts must list the accounts to create");
  return {
    administrator: loginOf("administrator", administrator),
    accounts: accounts.map((value, at) => {
      const what = `accounts[${at}]`;
      const account = mappingOf(what, value);
      refuseUnknown(`${what} setting`, account, [
        "application",
        "user",
        "password",
      ]);
      return {
        application: textOf(`${what}.application`, account.application),
        ...loginOf(what, account),
      };
    }),
  };
}

const placeOf = ({ user, url }: Access) => `the account ${user} at ${url}`;

/** Refuses to start where one of the accounts exists, because it would not be the one to remove. */
async function creationsOf(
  { administrator, accounts }: Configuration,
  applications: unknown,
): Promise<readonly Creation[]> {
  const creations = accounts.map(({ application, ...login }) => {
    const url = addressIn(applications, application);
    return {
      administrator: { url, ...administrator },
      account: { url, ...login },
    };
  });
  const taken = await Promise.all(
    creations.map(({ administrator, account }) =>
      hasAccount(administrator, account.user),
    ),
  );
  const existing = creations.filter((_, at) => taken[at]);
  if (existing.length)
    throw new Error(
      `Left as it is, because it already exists: ${existing.map(({ account }) => placeOf(account)).join(", ")}`,
    );
  return creations;
}

/** Holds one account, without the wizard that would cover its first page, for the duration of `use`. */
async function withAccount<R>(
  { administrator, account }: Creation,
  use: () => Promise<PreparationOutcome<R>>,
): Promise<PreparationOutcome<R>> {
  const place = placeOf(account);
  const created = await createAccount(administrator, account);
  if (created.kind !== "done")
    return {
      kind: "not-provided",
      error: errorOf(created, `creating ${place}`, place),
    };
  let result: PreparationOutcome<R>;
  let releaseErrors: readonly Error[];
  try {
    const closed = await attempt(() => closeFirstRunWizard(account));
    result =
      closed.kind === "failed"
        ? { kind: "not-provided", error: closed.error }
        : await use();
  } finally {
    const deleted = await deleteAccount(administrator, account.user);
    releaseErrors =
      deleted.kind === "done"
        ? []
        : [errorOf(deleted, `deleting ${place}`, place)];
  }
  return flatten({ kind: "provided", result, releaseErrors });
}

/** Holds all accounts, one within the other, so each is removed whatever happens to the next. */
async function withAccounts<R>(
  [creation, ...others]: readonly Creation[],
  use: () => Promise<R>,
): Promise<PreparationOutcome<R>> {
  return creation
    ? withAccount(creation, () => withAccounts(others, use))
    : { kind: "provided", result: await use(), releaseErrors: [] };
}

export default {
  role: "preparation",
  create({ options }) {
    const configuration = configurationOf(options);
    const { administrator, accounts } = configuration;
    const secrets = [administrator, ...accounts].map(
      ({ password }) => password,
    );
    return async ({ inputs }, use) => {
      const planned = await attempt(() => {
        refuseUnknown("input", inputs, ["applications"]);
        return creationsOf(configuration, inputs.applications);
      });
      return withoutSecrets(
        secrets,
        planned.kind === "failed"
          ? { kind: "not-provided", error: planned.error }
          : await withAccounts(planned.value, () => use(undefined)),
      );
    };
  },
} satisfies PreparationComponent<undefined>;
