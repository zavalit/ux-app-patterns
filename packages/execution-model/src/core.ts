export type Id = string;

export function assertNever(value: never, context = "Unexpected value"): never {
  throw new Error(`${context}: ${JSON.stringify(value)}`);
}

/** Named compatibility contract verified by `id` equality during host preflight. */
export type Contract<T> = Readonly<{
  id: string;
  readonly __type?: T;
}>;

export function contract<T>(id: string): Contract<T> {
  if (typeof id !== "string" || !id.trim())
    throw new Error("Contract id must be a nonempty string");
  return Object.freeze({ id });
}
