// Reads what a suite states and what a preparation provides. Both arrive unchecked.

export type Mapping = Readonly<Record<string, unknown>>;

export function mappingOf(what: string, value: unknown): Mapping {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error(`${what} must be a mapping`);
  return value as Mapping;
}

export function textOf(what: string, value: unknown): string {
  if (typeof value !== "string" || !value)
    throw new Error(`${what} must be a non-empty text`);
  return value;
}

export const textsOf = (
  what: string,
  value: unknown,
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(mappingOf(what, value)).map(([name, text]) => [
      name,
      textOf(`${what}.${name}`, text),
    ]),
  );

/** Refuses whatever a component does not know, so that nothing misspelled is ignored. */
export function refuseUnknown(
  what: string,
  given: Mapping,
  known: readonly string[],
): void {
  const unknown = Object.keys(given).filter((name) => !known.includes(name));
  if (unknown.length) throw new Error(`Unknown ${what} ${unknown.join(", ")}`);
}
