// A client that is configuration only: the address the Web executor opens, and the proxy that answers for it, if any.
import type {
  ClientComponent,
  ClientProxy,
} from "@ux-app-patterns/execution-model";

function textOption(
  options: Readonly<Record<string, unknown>>,
  name: string,
): string | undefined {
  const value = options[name];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value)
    throw new Error(`url client: ${name} must be a non-empty string`);
  return value;
}

const isMapping = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function refuseUnknown(
  what: string,
  given: Readonly<Record<string, unknown>>,
  known: readonly string[],
): void {
  const unknown = Object.keys(given).filter((name) => !known.includes(name));
  if (unknown.length)
    throw new Error(`url client: unknown ${what} ${unknown.join(", ")}`);
}

/** Refuses what would be ignored otherwise, because the address could then lead to another application. */
function proxyOf(proxy: unknown): ClientProxy {
  if (!isMapping(proxy))
    throw new Error(
      "url client: the proxy of the application must be a mapping",
    );
  refuseUnknown("properties of the proxy", proxy, ["server", "publicKey"]);
  const { server, publicKey } = proxy;
  if (
    typeof server !== "string" ||
    !/^http:\/\/[^/?#@\s]+$/.test(server) ||
    !URL.canParse(server)
  )
    throw new Error(
      "url client: the server of the proxy must have the form http://host:port",
    );
  if (publicKey === undefined) return { server };
  if (typeof publicKey !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(publicKey))
    throw new Error(
      "url client: the publicKey of the proxy must be a SHA-256 digest as base64",
    );
  return { server, publicKey };
}

type Application = Readonly<{ url: string; proxy?: ClientProxy }>;

/** Whatever a preparation provides as the application arrives unchecked. */
function applicationOf(application: unknown): Application {
  if (
    !isMapping(application) ||
    typeof application.url !== "string" ||
    !URL.canParse(application.url)
  )
    throw new Error(
      "url client: the input application must be a mapping with a valid url",
    );
  const { url, proxy } = application;
  return { url, ...(proxy !== undefined && { proxy: proxyOf(proxy) }) };
}

function configuredApplication(url: string | undefined): Application {
  if (url === undefined)
    throw new Error("url client: url is required, or the input application");
  return { url };
}

/**
 * Opens an address, or `path` relative to it. The option `url` states the address, or the input
 * `application` provides it, together with the `proxy` that answers there, if it has one.
 */
export default {
  role: "client",
  create({ options, inputs }) {
    refuseUnknown("options", options, ["url", "path"]);
    refuseUnknown("inputs", inputs, ["application"]);
    const provided = Object.hasOwn(inputs, "application");
    if (provided && options.url !== undefined)
      throw new Error(
        "url client: takes the option url or the input application, not both",
      );
    const { url, proxy } = provided
      ? applicationOf(inputs.application)
      : configuredApplication(textOption(options, "url"));
    const address = new URL(textOption(options, "path") ?? "", url).href;
    return { urlOf: () => address, ...(proxy && { proxy }) };
  },
} satisfies ClientComponent;
