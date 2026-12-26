// Several canonical materialisers act as one: they are asked in the declared order, and the first route wins.
import type { PlaywrightCanonicalMaterialiser } from "./contract.ts";

export function canonicalOf(
  materialisers: readonly PlaywrightCanonicalMaterialiser[],
): Required<PlaywrightCanonicalMaterialiser> {
  const [positioned, ...others] = materialisers.filter((it) => it.startAfter);
  if (!positioned?.startAfter || others.length)
    throw new Error(
      "Exactly one canonical materialiser has to know where the user is expected to be",
    );
  return {
    startAfter: positioned.startAfter,
    derive(request) {
      const reasons: string[] = [];
      for (const materialiser of materialisers) {
        const result = materialiser.derive(request);
        if (result.kind === "steps") return result;
        reasons.push(result.reason);
      }
      return { kind: "unknown", reason: reasons.join("; ") };
    },
  };
}
