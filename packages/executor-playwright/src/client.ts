// A client that is configuration only: the address the Web executor opens, and what is entered there.
import type {
  ClientPlugin,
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

const known = ["url", "path", "transitionValues"];

/** Opens `url`, or `path` relative to it. `transitionValues` say what is entered when a transition is taken. */
export const urlClientPlugin: ClientPlugin = {
  kind: "client",
  create(options) {
    const unknown = Object.keys(options).filter(
      (name) => !known.includes(name),
    );
    if (unknown.length)
      throw new Error(`url client: unknown options ${unknown.join(", ")}`);
    const url = textOption(options, "url");
    if (url === undefined) throw new Error("url client: url is required");
    const address = new URL(textOption(options, "path") ?? "", url).href;
    return {
      urlOf: () => address,
      ...(options.transitionValues !== undefined && {
        transitionValues: transitionValuesOf(options.transitionValues),
      }),
    };
  },
};
