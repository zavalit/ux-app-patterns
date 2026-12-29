// Starts Nextcloud applications from a Compose file, and removes them again. Everything about Docker and
// about how the applications reach each other stays in here.
//
// The Compose file has to publish port 80 of each service, and to report it healthy once it is set up. It gets
// NEXTCLOUD_HOST, the name under which all of them are reached, and NEXTCLOUD_ADMIN_PASSWORD.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";
import type {
  ArtifactDirectory,
  PreparationComponent,
  Settings,
} from "@ux-app-patterns/execution-model";
import { verifyApplications, type Applications } from "./applications.ts";
import { attempt, withReleaseErrors } from "./errors.ts";
import { refuseUnknown, textOf, textsOf } from "./settings.ts";

type Deployment = Readonly<{
  configuration: string;
  services: readonly string[];
  /** Variables of the Compose file. Nothing here knows what they mean. */
  environment: Readonly<Record<string, string>>;
  /** Reaches the published ports both from this machine and from inside the containers. */
  host: string;
}>;

/** One start of a deployment, which owns everything that carries its project name. */
type Stack = Readonly<{
  project: string;
  compose(...args: readonly string[]): Promise<string>;
}>;

function deploymentOf(options: Settings, suiteDirectory: string): Deployment {
  refuseUnknown("option", options, [
    "configuration",
    "services",
    "environment",
    "host",
  ]);
  const configuration = resolve(
    suiteDirectory,
    textOf("configuration", options.configuration),
  );
  if (!statSync(configuration, { throwIfNoEntry: false })?.isFile())
    throw new Error(`There is no Compose file ${configuration}`);
  const { services } = options;
  if (!Array.isArray(services) || !services.length)
    throw new Error("services must list the services to provide");
  return {
    configuration,
    services: services.map((name, at) => textOf(`services[${at}]`, name)),
    environment: textsOf("environment", options.environment ?? {}),
    host: textOf("host", options.host ?? "host.docker.internal"),
  };
}

/** What Docker states as the reason. It indents its progress, which says nothing about the failure. */
function failureOf(command: string, cause: unknown): Error {
  const { stderr } = cause as { stderr?: unknown };
  const stated =
    typeof stderr === "string"
      ? stderr.split("\n").filter((line) => /^\S/.test(line))
      : [];
  const reason = stated.slice(-5).join("\n") || String(cause);
  return new Error(`docker compose ${command} failed: ${reason}`, { cause });
}

function stackOf({ configuration, environment, host }: Deployment): Stack {
  const project = `mesh-nextcloud-${randomBytes(4).toString("hex")}`;
  const env = {
    ...process.env,
    NEXTCLOUD_ADMIN_PASSWORD: randomBytes(24).toString("base64url"),
    NEXTCLOUD_HOST: host,
    ...environment,
  };
  return {
    project,
    async compose(...args) {
      try {
        const { stdout } = await promisify(execFile)(
          "docker",
          ["compose", "-p", project, "-f", configuration, ...args],
          { env, maxBuffer: 64 * 1024 * 1024 },
        );
        return stdout.trim();
      } catch (cause) {
        throw failureOf(`${args[0]} (${project})`, cause);
      }
    },
  };
}

/** Docker chose the port, so the address is only known now. */
async function addressOf(
  { compose }: Stack,
  host: string,
  service: string,
): Promise<string> {
  const published = await compose("port", service, "80");
  const [, port] = /:(\d+)$/.exec(published) ?? [];
  if (port === undefined || port === "0")
    throw new Error(`The service ${service} publishes no port 80`);
  return `http://${host}:${port}/`;
}

/** The applications call each other, so every address has to work from inside each container too. */
const verifyBetween = ({ compose }: Stack, applications: Applications) =>
  Promise.all(
    Object.keys(applications).flatMap((service) =>
      Object.values(applications).map(({ url }) =>
        compose(
          ...["exec", "-T", service],
          ...["curl", "-fsS", "--max-time", "30", `${url}status.php`],
        ),
      ),
    ),
  );

async function start(
  stack: Stack,
  { services, host }: Deployment,
  artifacts: ArtifactDirectory,
): Promise<Applications> {
  await stack.compose(
    ...["up", "--detach", "--quiet-pull"],
    ...["--wait", "--wait-timeout", "600", ...services],
  );
  const applications = Object.fromEntries(
    await Promise.all(
      services.map(
        async (service) =>
          [service, { url: await addressOf(stack, host, service) }] as const,
      ),
    ),
  );
  await verifyApplications(applications, artifacts);
  await verifyBetween(stack, applications);
  return applications;
}

/** Also removes what a failed start left behind. */
async function remove({ compose }: Stack): Promise<readonly Error[]> {
  const removed = await attempt(() =>
    compose("down", "--volumes", "--remove-orphans"),
  );
  return removed.kind === "failed" ? [removed.error] : [];
}

export default {
  role: "preparation",
  create({ options, suiteDirectory }) {
    const deployment = deploymentOf(options, suiteDirectory);
    return async ({ inputs, artifacts }, use) => {
      const stack = stackOf(deployment);
      const started = await attempt(() => {
        refuseUnknown("input", inputs, []);
        return start(stack, deployment, artifacts);
      });
      if (started.kind === "failed")
        return {
          kind: "not-provided",
          error: withReleaseErrors(started.error, await remove(stack)),
        };
      let result;
      let releaseErrors: readonly Error[];
      try {
        result = await use(started.value);
      } finally {
        // By contract `use` never fails, but the applications are removed even if it does.
        releaseErrors = await remove(stack);
      }
      return { kind: "provided", result, releaseErrors };
    };
  },
} satisfies PreparationComponent<Applications>;
