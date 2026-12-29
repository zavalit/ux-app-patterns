// Starts Nextcloud applications from a Compose file, and removes them again. Everything about Docker and
// about how the applications reach each other stays in here.
//
// The Compose file has to publish port 80 of each service, and to report it healthy once it is installed. It gets
// NEXTCLOUD_HOST, the name under which all of them are reached, and the variables that the suite states.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { promisify } from "node:util";
import type {
  ArtifactDirectory,
  PreparationComponent,
  PreparationOutcome,
  Settings,
} from "@ux-app-patterns/execution-model";
import { verifyApplications, type Applications } from "./applications.ts";
import { attempt, withReleaseErrors } from "./errors.ts";
import { codeOf } from "./http.ts";
import { localFileOf, refuseUnknown, textOf, textsOf } from "./settings.ts";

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
  const { services } = options;
  if (!Array.isArray(services) || !services.length)
    throw new Error("services must list the services to provide");
  return {
    configuration: localFileOf(
      "configuration",
      options.configuration,
      suiteDirectory,
    ),
    services: services.map((name, at) => textOf(`services[${at}]`, name)),
    environment: textsOf("environment", options.environment ?? {}),
    host: textOf("host", options.host ?? "host.docker.internal"),
  };
}

/**
 * Which command failed and how it ended. What Docker wrote is left out, because errors are printed and published,
 * and it may repeat a variable of the Compose file.
 */
function failureOf(command: string, cause: unknown): Error {
  const { code, signal } = Object(cause) as Partial<{
    code: unknown;
    signal: unknown;
  }>;
  const end =
    typeof code === "number"
      ? `exit code ${code}`
      : typeof signal === "string"
        ? signal
        : codeOf(cause);
  return new Error(`${command} failed: ${end}`);
}

function stackOf({ configuration, environment, host }: Deployment): Stack {
  const project = `mesh-nextcloud-${randomBytes(4).toString("hex")}`;
  const env = {
    ...process.env,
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
        throw failureOf(
          `docker compose -p ${project} ${args.join(" ")}`,
          cause,
        );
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

/**
 * The applications call each other, so every address has to work from inside each container too. Only 200 will
 * do: a redirect leads to another address, and 400 means that the application does not trust this one.
 */
const verifyBetween = ({ compose }: Stack, applications: Applications) =>
  Promise.all(
    Object.keys(applications).flatMap((service) =>
      Object.values(applications).map(async ({ url }) => {
        const status = await compose(
          ...["exec", "-T", service],
          ...["curl", "-sS", "--max-time", "30"],
          ...["-o", "/dev/null", "-w", "%{http_code}", `${url}status.php`],
        );
        if (status !== "200")
          throw new Error(
            `${service} cannot use ${url}: status.php answers ${status}`,
          );
      }),
    ),
  );

async function start(
  stack: Stack,
  { services, host }: Deployment,
  artifacts: ArtifactDirectory,
): Promise<Applications> {
  // On its own, so that a failed download is not reported as a failed start. Images that are here are kept.
  await stack.compose(
    ...["pull", "--quiet", "--policy", "missing"],
    ...["--include-deps", ...services],
  );
  await stack.compose(
    ...["up", "--detach"],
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

/** Holds the applications for the duration of `use`. */
async function withStack<R>(
  stack: Stack,
  acquire: () => Promise<Applications>,
  use: (applications: Applications) => Promise<R>,
): Promise<PreparationOutcome<R>> {
  const started = await attempt(acquire);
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
}

export default {
  role: "preparation",
  create({ options, suiteDirectory }) {
    const deployment = deploymentOf(options, suiteDirectory);
    return async ({ inputs, artifacts }, use) => {
      const stack = stackOf(deployment);
      return withStack(
        stack,
        () => {
          refuseUnknown("input", inputs, []);
          return start(stack, deployment, artifacts);
        },
        use,
      );
    };
  },
} satisfies PreparationComponent<Applications>;
