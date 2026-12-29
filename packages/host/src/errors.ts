export const errorMessage = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

export const asError = (cause: unknown): Error =>
  cause instanceof Error ? cause : new Error(String(cause), { cause });
