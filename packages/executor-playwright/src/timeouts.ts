// How long the executor waits, as data. All of it in milliseconds.

/** How long a recognition is awaited, with as many reads as it takes, unless the option `timeoutMs` states it. */
export const defaultTimeoutMs = 5000;

/** Each limits a single read. */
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

function millisecondsOf(option: string, value: unknown): number {
  // To Playwright, 0 means no limit at all.
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0)
    throw new Error(`${option} must be a whole number of milliseconds above 0`);
  return value;
}

export const timeoutOf = (stated: unknown = defaultTimeoutMs): number =>
  millisecondsOf("timeoutMs", stated);

export function readTimeoutsOf(stated: unknown = {}): ReadTimeouts {
  if (typeof stated !== "object" || stated === null || Array.isArray(stated))
    throw new Error("readTimeoutsMs must be a mapping");
  for (const [name, value] of Object.entries(stated)) {
    if (!Object.hasOwn(defaultReadTimeouts, name))
      throw new Error(`Unknown readTimeoutsMs ${name}`);
    millisecondsOf(`readTimeoutsMs.${name}`, value);
  }
  return { ...defaultReadTimeouts, ...stated };
}
