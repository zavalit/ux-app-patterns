// A document that one account has shared with an account of another application, where it waits to be accepted.
// Nothing but the applications' own interfaces is used, so it does not matter who runs them.
import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  assertNever,
  type ArtifactDirectory,
  type PreparationComponent,
  type PreparationOutcome,
  type Settings,
} from "@ux-app-patterns/execution-model";
import {
  createDocument,
  createShare,
  deleteDocument,
  deleteShare,
  federationAddress,
  hasDocument,
  receivedShares,
  type Access,
  type ReceivedShare,
  type StoredDocument,
  type Write,
} from "./api.ts";
import { addressIn } from "./applications.ts";
import { attempt, withReleaseErrors } from "./errors.ts";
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
  /** Whom to share with, in the sharer's eyes. */
  recipientId: string;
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
    recipientId: `${recipient.user}@${destination}`,
  };
}

/** Why a change was not made. An uncertain one names what may be left, because nothing here can remove it. */
function errorOf(
  write: Exclude<Write<unknown>, { kind: "done" }>,
  action: string,
  leftover: string,
): Error {
  switch (write.kind) {
    case "refused":
      return new Error(`${action} was refused: ${write.reason}`);
    case "uncertain":
      return new Error(
        `It is uncertain whether ${action} succeeded: ${write.reason}. ${leftover} may be left`,
      );
    default:
      return assertNever(write, "Unexpected write");
  }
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

/** Asks until `answer` returns something, at most for half a minute. */
async function until<T>(
  what: string,
  answer: () => Promise<T | undefined>,
): Promise<T> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const answered = await answer();
    if (answered !== undefined) return answered;
    if (Date.now() > deadline) throw new Error(`${what} within 30 seconds`);
    await delay(500);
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
    until(`${recipient.user} at ${recipient.url} still has ${share}`, () =>
      Promise.all([
        receivedShares(recipient, "pending"),
        receivedShares(recipient, "accepted"),
      ]).then((shares) =>
        shares.flat().some(isShare(plan, id)) ? undefined : true,
      ),
    ),
  );
  return [
    ...(deleted.kind === "done"
      ? []
      : [errorOf(deleted, `deleting ${share}`, `The ${share}`)]),
    ...(gone.kind === "failed" ? [gone.error] : []),
  ];
}

/** Holds the share for the duration of `use`, whatever the recipient does with it meanwhile. */
async function withShare<R>(
  plan: Plan,
  document: StoredDocument,
  use: (id: string) => Promise<R>,
): Promise<PreparationOutcome<R>> {
  const { sharer, recipientId, name } = plan;
  const created = await createShare(sharer, document, recipientId);
  if (created.kind !== "done")
    return {
      kind: "not-provided",
      error: errorOf(
        created,
        `sharing ${name} of ${sharer.user} at ${sharer.url} with ${recipientId}`,
        "The share",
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
        "The application that the share comes from, as the recipient's knows it.",
    },
    share: {
      type: "object",
      properties: {
        atOrigin: { type: "string", minLength: 1 },
        atRecipient: { type: "string", minLength: 1 },
      },
      required: ["atOrigin", "atRecipient"],
      additionalProperties: false,
      description: "The id of the share in each application.",
    },
    state: {
      const: "pending",
      description: "What the recipient's application said before the journeys.",
    },
  },
  required: ["contract", "document", "origin", "share", "state"],
  additionalProperties: false,
};

/** Waits until the recipient has exactly this share to decide on, and publishes which one it is. */
async function awaitArrival(
  plan: Plan,
  id: string,
  artifacts: ArtifactDirectory,
): Promise<void> {
  const { name, origin, recipient } = plan;
  const { id: atRecipient } = await until(
    `The share of ${name} did not reach ${recipient.user} at ${recipient.url}`,
    async () => {
      const pending = await receivedShares(recipient, "pending");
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
    share: { atOrigin: id, atRecipient },
    state: "pending",
  });
}

/** One outcome for something held within something else. The inner one is released first. */
function flatten<R>(
  outer: PreparationOutcome<PreparationOutcome<R>>,
): PreparationOutcome<R> {
  if (outer.kind === "not-provided") return outer;
  const { result: inner, releaseErrors } = outer;
  return inner.kind === "not-provided"
    ? {
        kind: "not-provided",
        error: withReleaseErrors(inner.error, releaseErrors),
      }
    : { ...inner, releaseErrors: [...inner.releaseErrors, ...releaseErrors] };
}

export default {
  role: "preparation",
  create({ options, suiteDirectory }) {
    const configuration = configurationOf(options, suiteDirectory);
    return async ({ inputs, artifacts }, use) => {
      const planned = await attempt(() => {
        refuseUnknown("input", inputs, ["applications"]);
        return planOf(configuration, inputs.applications);
      });
      if (planned.kind === "failed")
        return { kind: "not-provided", error: planned.error };
      const plan = planned.value;
      return flatten(
        await withDocument(plan, async (document) =>
          flatten(
            await withShare(plan, document, async (id) => {
              const arrived = await attempt(() =>
                awaitArrival(plan, id, artifacts),
              );
              return arrived.kind === "failed"
                ? { kind: "not-provided", error: arrived.error }
                : {
                    kind: "provided",
                    result: await use(undefined),
                    releaseErrors: [],
                  };
            }),
          ),
        ),
      );
    };
  },
} satisfies PreparationComponent<undefined>;
