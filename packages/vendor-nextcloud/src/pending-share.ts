// A document that one account has shared with an account of another application, where it waits to be accepted.
// Nothing but the applications' own interfaces is used, so it does not matter who runs them.
import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type {
  ArtifactDirectory,
  PreparationComponent,
  PreparationOutcome,
  Settings,
} from "@ux-app-patterns/execution-model";
import {
  createDocument,
  createShare,
  deleteDocument,
  deleteShare,
  errorOf,
  federationAddress,
  hasDocument,
  receivedShares,
  type Access,
  type ReceivedShare,
  type StoredDocument,
} from "./api.ts";
import { addressIn } from "./applications.ts";
import { attempt } from "./errors.ts";
import { flatten, withoutSecrets } from "./outcomes.ts";
import { publish } from "./publish.ts";
import { mappingOf, refuseUnknown, textOf } from "./settings.ts";

type Party = Readonly<{ application: string; user: string; password: string }>;

type Configuration = Readonly<{
  document: string;
  sharer: Party;
  recipient: Party;
}>;

/** Everything that is known before anything is created. */
type Plan = Readonly<{
  name: string;
  content: Uint8Array<ArrayBuffer>;
  sharer: Access;
  recipient: Access;
  /** Where the share will come from, in the recipient's eyes. */
  origin: string;
  /** Where it will go to, in the sharer's eyes. */
  destination: string;
}>;

function partyOf(what: string, value: unknown): Party {
  const party = mappingOf(what, value);
  refuseUnknown(`${what} setting`, party, ["application", "user", "password"]);
  return {
    application: textOf(`${what}.application`, party.application),
    user: textOf(`${what}.user`, party.user),
    password: textOf(`${what}.password`, party.password),
  };
}

function configurationOf(
  options: Settings,
  suiteDirectory: string,
): Configuration {
  refuseUnknown("option", options, ["document", "sharer", "recipient"]);
  return {
    document: resolve(suiteDirectory, textOf("document", options.document)),
    sharer: partyOf("sharer", options.sharer),
    recipient: partyOf("recipient", options.recipient),
  };
}

const accessOf = (
  { application, user, password }: Party,
  applications: unknown,
): Access => ({ url: addressIn(applications, application), user, password });

/** Refuses to start where the recipient's own data could be confused with the fixture. */
async function planOf(
  { document, ...parties }: Configuration,
  applications: unknown,
): Promise<Plan> {
  const name = basename(document);
  const sharer = accessOf(parties.sharer, applications);
  const recipient = accessOf(parties.recipient, applications);
  const [content, pending, taken, origin, destination] = await Promise.all([
    readFile(document),
    receivedShares(recipient, "pending"),
    hasDocument(recipient, name),
    federationAddress(sharer),
    federationAddress(recipient),
  ]);
  if (pending.length)
    throw new Error(
      `${recipient.user} at ${recipient.url} already has ${pending.length} pending shares, which are left as they are`,
    );
  if (taken)
    throw new Error(
      `${recipient.user} at ${recipient.url} already has ${name}, which is left as it is`,
    );
  return {
    name,
    content: new Uint8Array(content),
    sharer,
    recipient,
    origin,
    destination,
  };
}

/** Holds the sharer's document for the duration of `use`. */
async function withDocument<R>(
  { sharer, name, content }: Plan,
  use: (document: StoredDocument) => Promise<R>,
): Promise<PreparationOutcome<R>> {
  const place = `${name} of ${sharer.user} at ${sharer.url}`;
  const created = await createDocument(sharer, name, content);
  if (created.kind !== "done")
    return {
      kind: "not-provided",
      error: errorOf(created, `creating ${place}`, place),
    };
  let result;
  let releaseErrors: readonly Error[];
  try {
    result = await use(created.value);
  } finally {
    const deleted = await deleteDocument(sharer, created.value);
    releaseErrors =
      deleted.kind === "done"
        ? []
        : [errorOf(deleted, `deleting ${place}`, place)];
  }
  return { kind: "provided", result, releaseErrors };
}

/** Asks until `answer` returns something, at most for half a minute, in which `signal` ends the last request. */
async function until<T>(
  what: string,
  answer: (signal: AbortSignal) => Promise<T | undefined>,
): Promise<T> {
  const signal = AbortSignal.timeout(30_000);
  try {
    for (;;) {
      const answered = await answer(signal);
      if (answered !== undefined) return answered;
      await delay(500, undefined, { signal });
    }
  } catch (cause) {
    throw signal.aborted
      ? new Error(`${what} within 30 seconds`, { cause })
      : cause;
  }
}

/** Ids are unique only within one application, so a share is recognized by its origin as well. */
const isShare =
  ({ origin }: Plan, id: string) =>
  ({ remote, remoteId }: ReceivedShare): boolean =>
    remote === origin && remoteId === id;

/** Withdraws the share where it was created, and confirms that the recipient no longer has it. */
async function withdraw(plan: Plan, id: string): Promise<readonly Error[]> {
  const { sharer, recipient } = plan;
  const share = `share ${id} of ${sharer.user} at ${sharer.url}`;
  const deleted = await deleteShare(sharer, id);
  const gone = await attempt(() =>
    until(
      `${recipient.user} at ${recipient.url} did not lose ${share}`,
      (signal) =>
        Promise.all([
          receivedShares(recipient, "pending", signal),
          receivedShares(recipient, "accepted", signal),
        ]).then((shares) =>
          shares.flat().some(isShare(plan, id)) ? undefined : true,
        ),
    ),
  );
  return [
    ...(deleted.kind === "done"
      ? []
      : [errorOf(deleted, `deleting ${share}`, `the ${share}`)]),
    ...(gone.kind === "failed" ? [gone.error] : []),
  ];
}

/** Holds the share for the duration of `use`, whatever the recipient does with it meanwhile. */
async function withShare<R>(
  plan: Plan,
  document: StoredDocument,
  use: (id: string) => Promise<R>,
): Promise<PreparationOutcome<R>> {
  const { sharer, recipient, destination, name } = plan;
  const recipientId = `${recipient.user}@${destination}`;
  const created = await createShare(sharer, document, recipientId);
  if (created.kind !== "done")
    return {
      kind: "not-provided",
      error: errorOf(
        created,
        `sharing ${name} of ${sharer.user} at ${sharer.url} with ${recipientId}`,
        "the share or a trace of it at the recipient",
      ),
    };
  let result;
  let releaseErrors: readonly Error[];
  try {
    result = await use(created.value);
  } finally {
    releaseErrors = await withdraw(plan, created.value);
  }
  return { kind: "provided", result, releaseErrors };
}

const pendingShareSchema = {
  $id: "vendor-nextcloud/pending-share/v1",
  $schema: "http://json-schema.org/draft-07/schema#",
  type: "object",
  properties: {
    contract: { const: "vendor-nextcloud/pending-share/v1" },
    document: { type: "string", minLength: 1 },
    origin: {
      type: "string",
      format: "uri",
      description:
        "The application that the share comes from, by the address that it shares under.",
    },
    destination: {
      type: "string",
      format: "uri",
      description:
        "The application that the share goes to, by the address that it shares under.",
    },
    share: {
      type: "object",
      properties: {
        atOrigin: { type: "string", minLength: 1 },
        atRecipient: { type: "string", minLength: 1 },
      },
      required: ["atOrigin", "atRecipient"],
      additionalProperties: false,
      description:
        "The id of the share in each application, which means nothing in the other one.",
    },
    state: {
      const: "pending",
      description: "What the recipient's application said before the journeys.",
    },
  },
  required: ["contract", "document", "origin", "destination", "share", "state"],
  additionalProperties: false,
};

/** Waits until the recipient has exactly this share to decide on, and publishes which one it is. */
async function awaitArrival(
  plan: Plan,
  id: string,
  artifacts: ArtifactDirectory,
): Promise<void> {
  const { name, origin, destination, recipient } = plan;
  const { id: atRecipient } = await until(
    `The share of ${name} did not reach ${recipient.user} at ${recipient.url}`,
    async (signal) => {
      const pending = await receivedShares(recipient, "pending", signal);
      const share = pending.find(isShare(plan, id));
      if (share && pending.length > 1)
        throw new Error(
          `${recipient.user} at ${recipient.url} received another share meanwhile, so the journey could take the wrong one`,
        );
      return share;
    },
  );
  await publish(artifacts, "pending-share.json", pendingShareSchema, {
    document: name,
    origin,
    destination,
    share: { atOrigin: id, atRecipient },
    state: "pending",
  });
}

/** The document, the share of it that has arrived, and within both `use`. */
const withPendingShare = async <R>(
  plan: Plan,
  artifacts: ArtifactDirectory,
  use: () => Promise<R>,
): Promise<PreparationOutcome<R>> =>
  flatten(
    await withDocument(plan, async (document) =>
      flatten(
        await withShare(
          plan,
          document,
          async (id): Promise<PreparationOutcome<R>> => {
            const arrived = await attempt(() =>
              awaitArrival(plan, id, artifacts),
            );
            return arrived.kind === "failed"
              ? { kind: "not-provided", error: arrived.error }
              : { kind: "provided", result: await use(), releaseErrors: [] };
          },
        ),
      ),
    ),
  );

export default {
  role: "preparation",
  create({ options, suiteDirectory }) {
    const configuration = configurationOf(options, suiteDirectory);
    const { sharer, recipient } = configuration;
    return async ({ inputs, artifacts }, use) => {
      const planned = await attempt(() => {
        refuseUnknown("input", inputs, ["applications"]);
        return planOf(configuration, inputs.applications);
      });
      return withoutSecrets(
        [sharer.password, recipient.password],
        planned.kind === "failed"
          ? { kind: "not-provided", error: planned.error }
          : await withPendingShare(planned.value, artifacts, () =>
              use(undefined),
            ),
      );
    };
  },
} satisfies PreparationComponent<undefined>;
