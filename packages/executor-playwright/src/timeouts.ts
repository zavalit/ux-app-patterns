// How long the executor may take to read a page, as data.

/** Each limits a single read, in milliseconds. How long a recognition is awaited, with as many reads as it takes, is `timeoutMs`. */
export type ReadTimeouts = Readonly<{
  /** All objects of one frame, before and after input is sent. Beyond it, a failed attempt counts as uncertain. */
  page: number;
  /** One object that a locator found. Beyond it, the page is read again. */
  match: number;
  /** Role and name of one object, for what is reported. Beyond it, they are left out. */
  description: number;
}>;

/** As far as the option `readTimeoutsMs` does not state others. */
export const defaultReadTimeouts: ReadTimeouts = {
  page: 2000,
  match: 1000,
  description: 500,
};

export function readTimeoutsOf(stated: unknown = {}): ReadTimeouts {
  if (typeof stated !== "object" || stated === null || Array.isArray(stated))
    throw new Error("readTimeoutsMs must be a mapping");
  for (const [name, value] of Object.entries(stated)) {
    if (!Object.hasOwn(defaultReadTimeouts, name))
      throw new Error(`Unknown readTimeoutsMs ${name}`);
    // To Playwright, 0 means no limit at all.
    if (!Number.isInteger(value) || value <= 0)
      throw new Error(
        `readTimeoutsMs.${name} must be a whole number of milliseconds above 0`,
      );
  }
  return { ...defaultReadTimeouts, ...stated };
}
