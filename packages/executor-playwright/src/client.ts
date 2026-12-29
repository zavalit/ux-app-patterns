// A client that is configuration only: the address the Web executor opens, and what is entered there.
import type {
  ClientComponent,
  TransitionValue,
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

function transitionValue(transition: string, given: unknown): TransitionValue {
  if (typeof given === "string") return given;
  if (isMapping(given)) {
    const { resource, ...rest } = given;
    if (typeof resource === "string" && resource && !Object.keys(rest).length)
      return { resource };
  }
  throw new Error(
    `url client: the value of ${transition} must be a text or name one resource`,
  );
}

function transitionValuesOf(
  given: unknown,
): Readonly<Record<string, TransitionValue>> {
  if (!isMapping(given))
    throw new Error("url client: transitionValues must be a mapping");
  return Object.fromEntries(
    Object.entries(given).map(([id, value]) => [
      id,
      transitionValue(id, value),
    ]),
  );
}

function refuseUnknown(
  what: string,
  given: Readonly<Record<string, unknown>>,
  known: readonly string[],
): void {
  const unknown = Object.keys(given).filter((name) => !known.includes(name));
  if (unknown.length)
    throw new Error(`url client: unknown ${what} ${unknown.join(", ")}`);
}

/** Whatever a preparation provides as the application arrives unchecked. */
function applicationUrl(application: unknown): string {
  if (
    !isMapping(application) ||
    typeof application.url !== "string" ||
    !URL.canParse(application.url)
  )
    throw new Error(
      "url client: the input application must be a mapping with a valid url",
    );
  return application.url;
}

/**
 * Opens an address, or `path` relative to it. The option `url` states the address, or the input
 * `application` provides it. `transitionValues` say what is entered when a transition is taken.
 */
export default {
  role: "client",
  create({ options, inputs }) {
    refuseUnknown("options", options, ["url", "path", "transitionValues"]);
    refuseUnknown("inputs", inputs, ["application"]);
    const provided = Object.hasOwn(inputs, "application");
    if (provided && options.url !== undefined)
      throw new Error(
        "url client: takes the option url or the input application, not both",
      );
    const url = provided
      ? applicationUrl(inputs.application)
      : textOption(options, "url");
    if (url === undefined)
      throw new Error("url client: url is required, or the input application");
    const address = new URL(textOption(options, "path") ?? "", url).href;
    return {
      urlOf: () => address,
      ...(options.transitionValues !== undefined && {
        transitionValues: transitionValuesOf(options.transitionValues),
      }),
    };
  },
} satisfies ClientComponent;
