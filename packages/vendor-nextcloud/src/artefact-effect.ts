// Verifies a document that is shared from one application with an account of another, as the recipient has it. Only
// reads, because whoever verifies an Effect must not bring it about.
//
// Only the recipient's application knows whether a share was accepted. An administrator cannot see it either.
import {
  finite,
  type ArtifactDirectory,
  type ArtifactOccurrence,
  type ArtifactVerdict,
  type ArtifactVerifierComponent,
} from "@ux-app-patterns/execution-model";
import { accessOf, readerOf, type Reader } from "./access.ts";
import { publish } from "./publish.ts";
import { refuseUnknown, textOf } from "./settings.ts";
import {
  readDocument,
  receivedShares,
  type DocumentRead,
  type ReceivedShare,
} from "./shares.ts";

/** What the recipient has of the document at one moment. */
type Observation = Readonly<{
  /** What the document is called. */
  name: string;
  /** The shares of that name, which can be none. */
  shares: readonly ReceivedShare[];
  /** What comes of the recipient reading the document. Only tried where it is accepted. */
  document?: DocumentRead;
}>;

/** In this order, so that a share that is accepted meanwhile is not missed. It may then be found twice. */
async function sharesNamed(
  recipient: Reader,
  name: string,
): Promise<readonly ReceivedShare[]> {
  const pending = await receivedShares(recipient, "pending");
  const accepted = await receivedShares(recipient, "accepted");
  return [
    ...pending.filter(({ id }) => !accepted.some((share) => share.id === id)),
    ...accepted,
  ].filter((share) => share.name === name);
}

async function observe(
  recipient: Reader,
  { relation, artifact }: ArtifactOccurrence,
): Promise<Observation> {
  const { name } = artifact;
  if (name === undefined)
    throw new Error(
      `${artifact.id} has no name in the model, so nobody can tell which document it is`,
    );
  const shares = await sharesNamed(recipient, name);
  const [share, ...others] = shares;
  return relation === "consumed" &&
    share?.state === "accepted" &&
    !others.length
    ? {
        name,
        shares,
        document: await readDocument(recipient, share),
      }
    : { name, shares };
}

/** Consuming a share is accepting it: the model has no other word for that. `recipient` is only named in messages. */
function verdictOn(
  { name, shares, document }: Observation,
  relation: ArtifactOccurrence["relation"],
  recipient: string,
): ArtifactVerdict {
  const failed = (message: string) => ({ kind: "failed", message }) as const;
  const [share] = shares;
  if (!share) return failed(`No share of ${name} has reached ${recipient}`);
  if (shares.length > 1)
    return failed(
      `${recipient} has ${shares.length} shares of ${name}, and nothing tells which one it is`,
    );
  if (relation === "produced") return { kind: "verified" };
  if (share.state !== "accepted")
    return failed(
      `The share of ${name} is still ${share.state} for ${recipient}`,
    );
  if (document?.kind === "answered" && document.status === 200)
    return { kind: "verified" };
  const reason =
    document?.kind === "answered"
      ? `it answers ${document.status}`
      : (document?.message ?? "it was not tried");
  return failed(`${recipient} cannot read the shared ${name}: ${reason}`);
}

const text = { type: "string", minLength: 1 };

const schema = {
  $id: "vendor-nextcloud/federated-share/v2",
  $schema: "http://json-schema.org/draft-07/schema#",
  type: "object",
  properties: {
    contract: { const: "vendor-nextcloud/federated-share/v2" },
    occurrence: {
      type: "object",
      properties: {
        id: {
          ...text,
          description: "The same as in the outcome of the run.",
        },
        step: { type: "integer", minimum: 0 },
        relationship: text,
        effect: text,
        relation: { enum: ["produced", "consumed"] },
        artifact: text,
      },
      required: [
        "id",
        "step",
        "relationship",
        "effect",
        "relation",
        "artifact",
      ],
      additionalProperties: false,
      description: "What of the model was verified, and where in the run.",
    },
    recipient: {
      type: "object",
      properties: {
        application: { type: "string", format: "uri" },
        user: text,
      },
      required: ["application", "user"],
      additionalProperties: false,
      description: "The account that was asked what it has received.",
    },
    name: {
      ...text,
      description:
        "What the document is called. The shares were found by it, so one that existed before looks the same.",
    },
    shares: {
      type: "array",
      items: {
        type: "object",
        properties: {
          atRecipient: text,
          atOrigin: text,
          origin: {
            type: "string",
            format: "uri",
            description:
              "The application that the share comes from, by the address that it shares under.",
          },
          owner: {
            ...text,
            description: "The account there that the document belongs to.",
          },
          state: { enum: ["pending", "accepted"] },
        },
        required: ["atRecipient", "atOrigin", "origin", "owner", "state"],
        additionalProperties: false,
        description:
          "Has an id in each application, which means nothing in the other one.",
      },
      description: "All shares of that name. Exactly one can be verified.",
    },
    documentStatus: {
      type: "integer",
      description:
        "The HTTP status with which the recipient's application answered a request for the document. It is requested where a consumed Artifact has a single share and that is accepted. If the status is missing there, the answer was missing or broke off, and the outcome of the run says why.",
    },
  },
  required: ["contract", "occurrence", "recipient", "name", "shares"],
  additionalProperties: false,
};

const publishObservation = (
  evidence: ArtifactDirectory,
  { id, step, relationship, effect, relation, artifact }: ArtifactOccurrence,
  recipient: Reader,
  { name, shares, document }: Observation,
): Promise<void> =>
  publish(evidence, `federated-share.${id}.json`, schema, {
    occurrence: {
      id,
      step,
      relationship,
      effect,
      relation,
      artifact: artifact.id,
    },
    recipient: { application: recipient.url, user: recipient.user },
    name,
    shares: shares.map(
      ({ id: atRecipient, remoteId, remote, owner, state }) => ({
        atRecipient,
        atOrigin: remoteId,
        origin: remote,
        owner,
        state,
      }),
    ),
    ...(document?.kind === "answered" && { documentStatus: document.status }),
  });

export default {
  role: "artifact-verifier",
  create({ options }) {
    refuseUnknown("option", options, ["artefact"]);
    const artifact = textOf("artefact", options.artefact);
    return finite(async ({ inputs }) => {
      refuseUnknown("input", inputs, ["recipient"]);
      const recipient = readerOf(
        accessOf("The input recipient", inputs.recipient),
      );
      return {
        artifact,
        async verify(occurrence, evidence) {
          const observation = await observe(recipient, occurrence);
          await publishObservation(
            evidence,
            occurrence,
            recipient,
            observation,
          );
          return verdictOn(observation, occurrence.relation, recipient.name);
        },
      };
    });
  },
} satisfies ArtifactVerifierComponent;
