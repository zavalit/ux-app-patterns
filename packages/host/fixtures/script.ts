// Lets a resolver be written as one passage: each `yield` gives an intent and receives the situation it led to.
import type {
  Intent,
  Resolver,
  Situation,
  Take,
} from "@ux-app-patterns/model-ujg";

export type Script = (
  start: Situation,
) => AsyncGenerator<Intent, string, Situation>;

export function scripted(script: Script): Resolver {
  let passage: ReturnType<Script> | undefined;
  return {
    async select(situation) {
      const next = passage
        ? await passage.next(situation)
        : await (passage = script(situation)).next();
      return next.done
        ? { kind: "complete", completed: next.value }
        : next.value;
    },
  };
}

/** Intents that name declared entities under `prefix`. */
export const intentsFor = (prefix: string) => ({
  take(
    { permitted }: Situation,
    name: string,
    choice: Omit<Partial<Take>, "kind" | "relationship" | "source"> = {},
  ): Take {
    const found = permitted.find(
      ({ relationship, direction }) =>
        relationship.id === prefix + name && direction === choice.direction,
    );
    if (!found) throw new Error(`${name} is not permitted now`);
    return { kind: "take", ...found, ...choice };
  },
  /** Establishes the member that `pick` returns where an entry of the collection waits. */
  establish(
    { unresolved }: Situation,
    collection: string,
    pick: NonNullable<NonNullable<Take["choice"]>["pick"]>,
  ): Intent {
    const entry = unresolved.find(
      (item) => item.collection === prefix + collection,
    );
    if (!entry) throw new Error(`No entry of ${collection} waits for a member`);
    return {
      kind: "resolve",
      entry: entry.id,
      choice: { collection: prefix + collection, pick },
    };
  },
});
