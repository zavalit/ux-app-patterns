// What realization has to refuse, or must not claim.
import { expect, test } from "@playwright/test";
import { setTimeout as wait } from "node:timers/promises";
import { tilesClient } from "../fixtures/tiles.ts";
import type { Script } from "../fixtures/script.ts";
import type { Session } from "../src/executor.ts";
import type { Model, Node } from "../src/model.ts";
import type { Observed } from "../src/observe.ts";
import { Refused, Unrealized } from "../src/realize.ts";
import {
  board,
  files,
  inFiles,
  inTiles,
  lead,
  leadFiles,
  stayAt,
  tiles,
} from "./support.ts";

const failureOf = (experience: Promise<unknown>) =>
  experience.then(
    () => undefined,
    (error: unknown) => error,
  );
const first = (members: readonly Observed[]) => members[0];

test("a member is established only in its own collection occurrence", async () => {
  const elsewhere = { collection: `${files}folder-options`, pick: first };
  const entry = await failureOf(
    leadFiles(async function* ({ unresolved }) {
      yield { entry: unresolved[0]!.id, choice: elsewhere };
      return "";
    }),
  );
  const relationship = await failureOf(
    leadFiles(async function* (now) {
      yield inFiles.take(now, "filter", { value: "PDF", choice: elsewhere });
      return "";
    }),
  );
  expect(entry).toBeInstanceOf(Refused);
  expect(relationship).toBeInstanceOf(Refused);
});

test("a relationship is taken only from a source that offers it", async () => {
  const failure = await failureOf(
    leadFiles(async function* (now) {
      const sort = inFiles.take(now, "sort", { value: "Z–A" });
      yield { ...sort, source: stayAt(now, `${files}folder-controls`)!.id };
      return "";
    }),
  );
  expect(failure).toBeInstanceOf(Refused);
});

test("a Condition that cannot be observed has to be assumed openly", async () => {
  const failure = await failureOf(
    leadFiles(async function* (now) {
      now = yield inFiles.take(now, "search", { value: "Report" });
      yield inFiles.take(now, "search-completed");
      return "";
    }),
  );
  expect(failure).toBeInstanceOf(Refused);
  expect(String(failure)).toContain("was not assumed");
});

test("a commit that the application refuses is an interaction without a destination", async () => {
  const failure = await failureOf(
    leadFiles(async function* (now) {
      now = yield inFiles.take(now, "invoke-create");
      yield inFiles.take(now, "commit-create", {
        assuming: [`${files}folder-name-available`],
      });
      return "";
    }),
  );
  expect(failure).toBeInstanceOf(Unrealized);
  expect((failure as Unrealized).performed).toHaveLength(2);
  expect(String(failure)).toContain("as it was before");
});

test("a pending State that nobody saw is not inferred from the results", async () => {
  /** Looks away from the moment something is entered until long after the search. */
  const inattentive = (session: Session): Session => {
    let entered = Promise.resolve();
    return {
      ...session,
      read: async (work) => {
        await entered;
        return session.read(work);
      },
      hand: (modality) => {
        const hand = session.hand(modality);
        return {
          ...hand,
          enter: (ref, value) =>
            (entered = hand.enter(ref, value).then(() => wait(600))),
        };
      },
    };
  };
  const failure = await failureOf(
    leadFiles(async function* (now) {
      yield inFiles.take(now, "search", { value: "Report" });
      return "";
    }, inattentive),
  );
  expect(failure).toBeInstanceOf(Unrealized);
});

/** Marks the first of three tiles that look the same, and says at which place it is afterwards. */
async function placeAfterMark(change: string, model: Model = board) {
  let place: number | undefined;
  const script: Script = async function* (now) {
    now = yield inTiles.establish(now, "tiles", first);
    now = yield inTiles.take(now, "mark");
    const members = await now.members(`${tiles}tiles`);
    place = members.findIndex(({ isCurrent }) => isCurrent);
    return "";
  };
  await lead(model, `${tiles}board`, tilesClient(change), script);
  return place;
}

test("a member is followed when indistinguishable ones are reordered", async () => {
  expect(await placeAfterMark("")).toBe(0);
  expect(await placeAfterMark("reorder")).toBe(2);
});

test("a member that was rendered anew is lost, unless the model declares an instance key", async () => {
  expect(await failureOf(placeAfterMark("replace"))).toBeInstanceOf(Unrealized);

  const keyed = [
    {
      ...board.nodes.get(`${tiles}binding-tile`),
      surfaceInstanceResolver: "urn:resolver",
    },
    {
      id: "urn:resolver",
      type: "SurfaceInstanceResolver",
      instanceKeyFeature: "urn:key",
    },
    {
      id: "urn:key",
      type: "AccessibleFeature",
      accessibleFeatureName: "keyshortcuts",
      accessibleFeatureValue: "",
    },
  ] as Node[];
  const nodes = new Map([
    ...board.nodes,
    ...keyed.map((node) => [node.id, node] as const),
  ]);
  expect(await placeAfterMark("replace", { nodes })).toBe(0);
});

test("a click that changes nothing is not a realized relationship", async () => {
  expect(await failureOf(placeAfterMark("broken"))).toBeInstanceOf(Unrealized);
});
