/** Refuses whatever a suite gives a component that the component does not know. */
export function refuseUnknown(
  what: string,
  given: Readonly<Record<string, unknown>>,
  known: readonly string[] = [],
): void {
  const unknown = Object.keys(given).filter((name) => !known.includes(name));
  if (unknown.length) throw new Error(`Unknown ${what} ${unknown.join(", ")}`);
}
