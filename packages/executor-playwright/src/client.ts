// A client that is configuration only: the address the Web executor opens.
import type { ClientPlugin } from "@ux-app-patterns/execution-model";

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

/** Opens `url`, or `path` relative to it. */
export const urlClientPlugin: ClientPlugin = {
  kind: "client",
  create(options) {
    const unknown = Object.keys(options).filter(
      (name) => name !== "url" && name !== "path",
    );
    if (unknown.length)
      throw new Error(`url client: unknown options ${unknown.join(", ")}`);
    const url = textOption(options, "url");
    if (url === undefined) throw new Error("url client: url is required");
    const address = new URL(textOption(options, "path") ?? "", url).href;
    return { urlOf: () => address };
  },
};
