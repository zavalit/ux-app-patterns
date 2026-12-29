// A file that is shared with an account of another application, for as long as something depends on it. Who shares it is
// whoever owns it. What the recipient does with the share meanwhile does not matter.
import type {
  ArtifactDirectory,
  Inputs,
  PreparationComponent,
} from "@ux-app-patterns/execution-model";
import { accessOf, where, type Access } from "./access.ts";
import { ownedFileOf, type OwnedFile } from "./file.ts";
import { change, errorsOf, hold } from "./held.ts";
import { publish } from "./publish.ts";
import { refuseUnknown } from "./settings.ts";
import {
  createShare,
  deleteShare,
  federationAddress,
  receivedShares,
} from "./shares.ts";

/** Everything that is known before the share exists. */
type Plan = Readonly<{
  file: OwnedFile;
  recipient: Access;
  /** The addresses that both applications share under. They need not be the ones they are reached by here. */
  origin: string;
  destination: string;
}>;

/** The share as the recipient's application has it. */
type Arrival = Readonly<{ id: string; state: "pending" | "accepted" }>;

async function planOf(inputs: Inputs): Promise<Plan> {
  refuseUnknown("input", inputs, ["file", "recipient"]);
  const file = ownedFileOf("The input file", inputs.file);
  const recipient = accessOf("The input recipient", inputs.recipient);
  const [origin, destination] = await Promise.all([
    federationAddress(file.owner),
    federationAddress(recipient),
  ]);
  return { file, recipient, origin, destination };
}

const leftover = "the share, or a trace of it at the recipient,";

function share({ file, recipient, destination }: Plan): Promise<string> {
  const recipientId = `${recipient.user}@${destination}`;
  return change(
    `sharing ${file.name} of ${where(file.owner)} with ${recipientId}`,
    leftover,
    () => createShare(file.owner, file.name, recipientId),
  );
}

/** Ids are unique only within one application, so a share is recognized by its origin as well. */
async function arrivalOf(
  { recipient, origin }: Plan,
  id: string,
): Promise<Arrival | undefined> {
  // In this order, so that a share that is accepted meanwhile is not missed.
  for (const state of ["pending", "accepted"] as const) {
    const shares = await receivedShares(recipient, state);
    const share = shares.find(
      ({ remote, remoteId }) => remote === origin && remoteId === id,
    );
    if (share) return { id: share.id, state };
  }
  return undefined;
}

const schema = {
  $id: "vendor-nextcloud/federated-share/v1",
  $schema: "http://json-schema.org/draft-07/schema#",
  type: "object",
  properties: {
    contract: { const: "vendor-nextcloud/federated-share/v1" },
    path: {
      type: "string",
      minLength: 1,
      description: "Which of the sharer's files it is.",
    },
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
      enum: ["pending", "accepted"],
      description:
        "What the recipient's application said once the share was made.",
    },
  },
  required: ["contract", "path", "origin", "destination", "share", "state"],
  additionalProperties: false,
};

/** Publishes the share as both applications have it. Throws if the recipient's does not. */
async function publishArrival(
  plan: Plan,
  id: string,
  artifacts: ArtifactDirectory,
): Promise<void> {
  const { file, origin, destination, recipient } = plan;
  const arrival = await arrivalOf(plan, id);
  if (!arrival)
    throw new Error(
      `The share of ${file.name} did not reach ${where(recipient)}`,
    );
  await publish(artifacts, "federated-share.json", schema, {
    path: file.name,
    origin,
    destination,
    share: { atOrigin: id, atRecipient: arrival.id },
    state: arrival.state,
  });
}

/** Withdraws the share where it was made, and confirms that the recipient no longer has it. */
async function withdraw(plan: Plan, id: string): Promise<readonly Error[]> {
  const { owner } = plan.file;
  const name = `the share ${id} of ${where(owner)}`;
  return [
    ...(await errorsOf(() =>
      change(`deleting ${name}`, leftover, () => deleteShare(owner, id)),
    )),
    ...(await errorsOf(async () => {
      if (await arrivalOf(plan, id))
        throw new Error(`${where(plan.recipient)} still has ${name}`);
    })),
  ];
}

export default {
  role: "preparation",
  create({ options }) {
    refuseUnknown("option", options, []);
    return ({ inputs, artifacts }, use) =>
      hold(
        {
          async make() {
            const plan = await planOf(inputs);
            return { plan, id: await share(plan) };
          },
          complete: ({ plan, id }) => publishArrival(plan, id, artifacts),
          remove: ({ plan, id }) => withdraw(plan, id),
        },
        () => use(undefined),
      );
  },
} satisfies PreparationComponent<undefined>;
