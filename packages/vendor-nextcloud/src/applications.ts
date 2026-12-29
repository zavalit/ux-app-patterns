// Running applications by their logical names: what the providers give, and what depends on them takes.
import type { ArtifactDirectory } from "@ux-app-patterns/execution-model";
import { reasonOf } from "./errors.ts";
import { publish } from "./publish.ts";
import { mappingOf, textOf } from "./settings.ts";

/** Where each application is reached, by name. */
export type Applications = Readonly<Record<string, Readonly<{ url: string }>>>;

/** An address that relative paths can be added to. */
export function baseAddress(what: string, value: unknown): string {
  const text = textOf(what, value);
  const url = URL.canParse(text) ? new URL(text) : undefined;
  if (!url || !/^https?:$/.test(url.protocol))
    throw new Error(`${what} must be an http or https address`);
  if (url.username || url.password || url.search || url.hash)
    throw new Error(
      `${what} must be an address without credentials, query or fragment`,
    );
  return url.href.replace(/\/*$/, "/");
}

/** The address of the application `name`, from the input `applications`. */
export function addressIn(applications: unknown, name: string): string {
  const provided = mappingOf("The input applications", applications);
  if (!Object.hasOwn(provided, name))
    throw new Error(
      `No application ${name} is provided, only ${Object.keys(provided).join(", ")}`,
    );
  const what = `The application ${name}`;
  return baseAddress(`${what}.url`, mappingOf(what, provided[name]).url);
}

/** The version of the Nextcloud at `url`. Throws unless it can be used at exactly this address. */
async function versionAt(url: string): Promise<string> {
  const failed = (reason: string) =>
    new Error(`No usable Nextcloud at ${url}: ${reason}`);
  const response = await fetch(new URL("status.php", url), {
    // A redirect means that the application is known by another address.
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  }).catch((cause: unknown) => {
    throw failed(reasonOf(cause));
  });
  // Also 400, which is how it answers under a domain that it does not trust.
  if (!response.ok) throw failed(`status.php answers ${response.status}`);
  const status = mappingOf(
    `The status of ${url}`,
    await response.json().catch((cause: unknown) => {
      throw failed(reasonOf(cause));
    }),
  );
  if (status.installed !== true) throw failed("it is not installed");
  if (status.maintenance !== false) throw failed("it is in maintenance mode");
  if (status.needsDbUpgrade !== false) throw failed("it needs an upgrade");
  return textOf(`The version of ${url}`, status.versionstring);
}

const instancesSchema = {
  $id: "vendor-nextcloud/instances/v1",
  $schema: "http://json-schema.org/draft-07/schema#",
  type: "object",
  properties: {
    contract: { const: "vendor-nextcloud/instances/v1" },
    instances: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        properties: {
          name: {
            type: "string",
            minLength: 1,
            description: "How the suite refers to it.",
          },
          address: { type: "string", format: "uri" },
          version: {
            type: "string",
            minLength: 1,
            description: "The version it reported when it was provided.",
          },
        },
        required: ["name", "address", "version"],
        additionalProperties: false,
      },
    },
  },
  required: ["contract", "instances"],
  additionalProperties: false,
};

/** Verifies that each application can be used at its address, and publishes which one it is. */
export async function verifyApplications(
  applications: Applications,
  artifacts: ArtifactDirectory,
): Promise<void> {
  const instances = await Promise.all(
    Object.entries(applications).map(async ([name, { url }]) => ({
      name,
      address: url,
      version: await versionAt(url),
    })),
  );
  await publish(artifacts, "instances.json", instancesSchema, { instances });
}
