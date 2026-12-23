import type { Session } from "./executor.ts";
import type { View } from "./observation.ts";

export class Missing extends Error {}

/** Recognition can be retried, input cannot. Shared by discovery and replay. */
export async function awaitRead<T>(
  session: Session,
  read: (view: View) => Promise<T>,
): Promise<T> {
  const end = Date.now() + session.timeoutMs;
  let reason = "interface kept changing";
  do {
    try {
      const result = await session.read(async (view) => ({
        value: await read(view),
      }));
      if (result) return result.value;
    } catch (error) {
      if (!(error instanceof Missing)) throw error;
      reason = error.message;
    }
  } while (Date.now() < end);
  throw new Missing(reason);
}

/** Require a new observation, not an already-present source; start watching before input. */
export async function during<T>(
  session: Session,
  act: () => Promise<void>,
  read: (view: View) => Promise<T>,
): Promise<T> {
  const look = async () => {
    try {
      return await session.read(async (view) => ({ value: await read(view) }));
    } catch (error) {
      if (!(error instanceof Missing)) throw error;
      return { missing: true } as const;
    }
  };
  const initial = await look();
  let absent = Boolean(initial && "missing" in initial);
  let deadline = Infinity;
  let failed = false;
  const watch = async () => {
    while (!failed && Date.now() < deadline) {
      const result = await look();
      if (result && "missing" in result) absent = true;
      if (result && "value" in result && absent) return result.value;
    }
    throw new Missing("The temporary destination was not observed");
  };
  const [observed, performed] = await Promise.allSettled([
    watch(),
    act()
      .catch((error) => {
        failed = true;
        throw error;
      })
      .finally(() => {
        deadline = Date.now() + session.timeoutMs;
      }),
  ]);
  if (performed.status === "rejected") throw performed.reason;
  if (observed.status === "rejected") throw observed.reason;
  return observed.value;
}
