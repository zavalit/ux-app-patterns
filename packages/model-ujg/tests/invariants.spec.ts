// What realization has to refuse, or must not claim.
import { expect, test } from "@playwright/test";
import { setTimeout as wait } from "node:timers/promises";
import { tilesClient } from "../fixtures/tiles.ts";
import type { Script } from "../fixtures/script.ts";
import type { Session } from "../src/executor.ts";
import type { Offer } from "../src/frame.ts";
import type { Model, Node } from "../src/model.ts";
import type { Choice, Observed } from "../src/observe.ts";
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
  expect(String(failure)).toContain("is still shown");
});

test("a pending State is seen while the interaction still goes on, and never inferred from the results", async () => {
  /** Completes an entry only when the search is long over. */
  const search = (mayLookMeanwhile: boolean) => {
    const lingering = (session: Session): Session => {
      let entered = Promise.resolve();
      return {
        ...session,
        read: async (work) => {
          if (!mayLookMeanwhile) await entered;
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
    return leadFiles(async function* (now) {
      yield inFiles.take(now, "search", { value: "Report" });
      return "";
    }, lingering);
  };
  const [searched] = await search(true);
  expect(searched!.destination).toMatchObject({
    vertex: `${files}pending-contents`,
  });
  expect(await failureOf(search(false))).toBeInstanceOf(Unrealized);
});

/** Takes `relationship` from the first of three tiles that look the same, and says at which place it led to. */
async function placeAfter(
  relationship: string,
  direction: Offer["direction"],
  change: string,
  model: Model = board,
) {
  let place: number | undefined;
  const script: Script = async function* (now) {
    now = yield inTiles.establish(now, "tiles", first);
    now = yield inTiles.take(now, relationship, direction && { direction });
    const members = await now.members(`${tiles}tiles`);
    place = members.findIndex(({ isCurrent }) => isCurrent);
    return "";
  };
  await lead(model, `${tiles}board`, tilesClient(change), script);
  return place;
}
const placeAfterMark = (change: string, model?: Model) =>
  placeAfter("mark", undefined, change, model);

const boardWith = (...nodes: readonly object[]): Model => ({
  nodes: new Map(
    [...board.nodes.values(), ...(nodes as Node[])].map((node) => [
      node.id,
      node,
    ]),
  ),
});

/** The board, with a key declared for its tiles. */
const keyed = boardWith(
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
);

test("a member is followed when indistinguishable ones are reordered", async () => {
  expect(await placeAfterMark("")).toBe(0);
  expect(await placeAfterMark("reorder")).toBe(2);
});

test("a neighbor stays the destination when pointing at it changes the order", async () => {
  expect(await placeAfter("tiles-adjacent", "forward", "")).toBe(1);
  expect(await placeAfter("tiles-adjacent", "forward", "evade")).toBe(2);
});

test("a member that was rendered anew is lost, unless the model declares an instance key", async () => {
  expect(await failureOf(placeAfterMark("replace"))).toBeInstanceOf(Unrealized);
  expect(await placeAfterMark("replace", keyed)).toBe(0);
});

test("members that share an instance key are not established", async () => {
  const failure = await failureOf(placeAfterMark("same-key", keyed));
  expect(failure).toBeInstanceOf(Refused);
  expect(String(failure)).toContain("have the same key");
});

test("a collection is entered again at the member that is established, without anyone choosing it", async () => {
  const [entered, sorted] = await leadFiles(async function* (now) {
    now = yield inFiles.establish(now, "folder-contents", (members) =>
      members.at(-1),
    );
    yield inFiles.take(now, "sort", { value: "Z–A" });
    return "";
  });
  expect(sorted!.outcome).toBe("retained");
  expect(sorted!.destination).toEqual(entered!.destination);
});

test("an empty collection does not qualify for a Condition of its members", async () => {
  /** Searches for what no file is called, and enters the results with `choice`. */
  const enterEmpty = (choice?: Choice) =>
    leadFiles(async function* (now) {
      now = yield inFiles.take(now, "search", { value: "No such file" });
      yield inFiles.take(now, "search-completed", {
        assuming: [assumed],
        ...(choice && { choice }),
      });
      return "";
    });
  const assumed = `${files}current-search-completed`;
  const [, completed] = await enterEmpty();
  expect(completed!.conditions).toEqual([{ id: assumed, standing: "assumed" }]);
  expect(completed!.entered.at(-1)!.vertex).toBe(`${files}empty-contents`);

  const qualified = enterEmpty({
    collection: `${files}folder-contents`,
    conditions: [`${files}unselected-file`],
  });
  const failure = await failureOf(qualified);
  expect(failure).toBeInstanceOf(Unrealized);
  expect(String(failure)).toContain("qualifies");
});

/** Takes `relationship` from the first tile. */
const takeFromTile = (
  relationship: string,
  change: string,
  model: Model = board,
) =>
  lead(model, `${tiles}board`, tilesClient(change), async function* (now) {
    now = yield inTiles.establish(now, "tiles", first);
    yield inTiles.take(now, relationship);
    return "";
  });

test("a State is established although the one before it is still shown", async () => {
  const [, opened] = await takeFromTile("open", "beside");
  expect(opened).toMatchObject({
    outcome: "entered",
    destination: { vertex: `${tiles}opened` },
  });
});

test("a destination that was shown before the interaction is not reached by it", async () => {
  /** A tile invokes what is opened, instead of leading to it. */
  const invoking = [
    {
      ...board.nodes.get(`${tiles}tile`),
      toEntryTransitions: [`${tiles}invoke`],
    },
    {
      id: `${tiles}invoke`,
      type: "InvokingTransition",
      toEntry: "urn:entry",
      command: `${tiles}cmd-open`,
    },
    {
      id: "urn:invoked",
      type: "Journey",
      defaultEntry: "urn:entry",
      entries: ["urn:entry"],
    },
    { id: "urn:entry", type: "JourneyEntry", state: `${tiles}opened` },
  ];
  /** The application may take away what is opened, so that it may be there only briefly. */
  const taken = {
    id: "urn:taken",
    type: "ApplicationTransition",
    from: `${tiles}opened`,
    to: `${tiles}opened`,
  };
  for (const model of [boardWith(...invoking), boardWith(...invoking, taken)]) {
    const failure = await failureOf(takeFromTile("invoke", "closing", model));
    expect(failure).toBeInstanceOf(Unrealized);
    expect((failure as Unrealized).performed).toHaveLength(2);
    expect(String(failure)).toContain("opened is not recognized");
  }
});
