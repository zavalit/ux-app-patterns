// What realization has to refuse, or must not claim.
import { expect, test } from "@playwright/test";
import { setTimeout as wait } from "node:timers/promises";
import { tilesClient } from "../fixtures/tiles.ts";
import type { Script } from "../fixtures/script.ts";
import { keyboard, pointer, tap, type Session } from "../src/executor.ts";
import type { Offer } from "../src/frame.ts";
import type { Model, Node } from "../src/model.ts";
import { find, type Choice, type Observed } from "../src/observe.ts";
import { Refused, Unrealized } from "../src/realize.ts";
import {
  board,
  files,
  fileManager,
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
    expect(String(failure)).toMatch(
      /opened is not recognized|temporary destination was not observed/,
    );
  }
});

// A generated action is only taken when the command object is actually available and unambiguous.
test("a hidden Details command is refused without a gesture", async () => {
  let gestures = 0;
  const failure = await failureOf(
    leadFiles(
      async function* (now) {
        now = yield inFiles.establish(now, "folder-contents", (members) =>
          members.find(({ state }) => state === files + "file"),
        );
        yield inFiles.take(now, "invoke-details");
        return "";
      },
      (session) => ({
        ...session,
        hand: (modality) => ({
          ...session.hand(modality),
          pointAt: async () => {
            gestures++;
          },
          activate: async () => {
            gestures++;
          },
        }),
      }),
    ),
  );
  expect(failure).toBeInstanceOf(Refused);
  expect(String(failure)).toContain("No available Command affordance");
  expect(gestures).toBe(0);
});

test("an ambiguous generated command is refused before interaction", async () => {
  const id = files + "binding-open-folder-row";
  const model: Model = {
    nodes: new Map(fileManager.nodes).set(id, {
      ...fileManager.nodes.get(id),
      locators: [files + "locator-row-link"],
    } as Node),
  };
  let gestures = 0;
  const failure = await failureOf(
    lead(
      model,
      files + "drive",
      { urlOf: () => "http://localhost:4520/" },
      async function* (now) {
        now = yield inFiles.establish(now, "folder-contents", (members) =>
          members.find(({ state }) => state === files + "folder-row"),
        );
        yield inFiles.take(now, "open-child-folder");
        return "";
      },
      (session) => ({
        ...session,
        hand: (modality) => ({
          ...session.hand(modality),
          pointAt: async () => {
            gestures++;
          },
          activate: async () => {
            gestures++;
          },
        }),
      }),
    ),
  );
  expect(failure).toBeInstanceOf(Refused);
  expect(String(failure)).toContain("and not one was selected");
  expect(gestures).toBe(0);
});

test("a generated folder choice fails if its invocation remains open", async () => {
  let activations = 0;
  const failure = await failureOf(
    leadFiles(
      async function* (now) {
        now = yield inFiles.take(now, "invoke-folder-chooser", {
          choice: { collection: files + "folder-options", pick: first },
        });
        yield inFiles.take(now, "choose-folder");
        return "";
      },
      (session) => ({
        ...session,
        hand: (modality) => {
          const hand = session.hand(modality);
          return {
            ...hand,
            activate: async (ref) => {
              if (++activations === 1) await hand.activate(ref);
            },
          };
        },
      }),
    ),
  );
  expect(failure).toBeInstanceOf(Unrealized);
  expect((failure as Unrealized).performed).toHaveLength(2);
  expect(String(failure)).toContain("is still shown");
});

test("a child folder row reaches the collection member recognized by the destination locator", async () => {
  let selected: string | undefined;
  let origin: string | undefined;
  const steps = await leadFiles(async function* (now) {
    origin = (await now.members(files + "folders"))[0]!.name;
    const original = stayAt(now, files + "folder")!;
    now = yield inFiles.establish(now, "folder-contents", (members) => {
      const row = members.find(({ state }) => state === files + "folder-row");
      selected = row?.name;
      return row;
    });
    now = yield inFiles.take(now, "open-child-folder", {
      choice: {
        collection: files + "folders",
        pick: (members) =>
          members.find(({ name }) => name === origin + "/" + selected),
      },
    });
    now = yield inFiles.take(now, "open-parent-folder", {
      choice: {
        collection: files + "folders",
        pick: (members) => members.find(({ name }) => name === origin),
      },
    });
    const returned = stayAt(now, files + "folder")!;
    expect(returned.id).not.toBe(original.id);
    expect(returned.member?.ref).not.toBe(original.member?.ref);
    expect((await now.members(files + "folders"))[0]!.name).toBe(origin);
    return "";
  });
  expect(selected).toBeTruthy();
  expect(steps.at(-2)).toMatchObject({
    destination: { vertex: files + "folder", name: origin + "/" + selected },
    interaction: {
      performed: [
        { kind: "pointAt", role: "link", name: selected },
        { kind: "activate", role: "link", name: selected },
      ],
    },
  });
});

// The folder's concrete object is the current breadcrumb item. The separately modeled
// region remains the same DOM element even when another folder is opened.
test("tree navigation replaces only the browsed member and its descendants", async () => {
  let session: Session;
  const region = () =>
    session.read((view) =>
      find({ model: fileManager, view }, files + "locator-folder", new Map()),
    );
  const steps = await leadFiles(
    async function* (now) {
      now = yield inFiles.establish(now, "folder-contents", (members) =>
        members.find(({ state }) => state === files + "file"),
      );
      const controls = stayAt(now, files + "result-controls")!;
      expect(await now.evaluate(files + "selection-present", controls.id)).toBe(
        "fails",
      );
      now = yield inFiles.take(now, "select-file");
      expect(await now.evaluate(files + "selection-present", controls.id)).toBe(
        "holds",
      );
      const original = now;
      const originalRegion = await region();
      expect(originalRegion).toHaveLength(1);
      const folder = stayAt(now, files + "folder")!;
      const origin = (await now.members(files + "folders"))[0]!.name;
      let requested: string | undefined;
      now = yield inFiles.take(now, "open-folder", {
        through: (objects) => {
          const picked = objects.find(({ name }) => name !== origin);
          requested = picked?.name;
          return picked;
        },
        choice: {
          collection: files + "folders",
          pick: (members) => members.find(({ name }) => name === requested),
        },
      });
      const reached = stayAt(now, files + "folder")!;
      expect(requested).toBeTruthy();
      expect((await now.members(files + "folders"))[0]!.name).toBe(requested);
      expect(reached.member?.ref).not.toBe(folder.member?.ref);
      expect(reached.id).not.toBe(folder.id);
      expect(reached.slot).toBe(folder.slot);
      expect(await region()).toEqual(originalRegion);
      for (const vertex of ["browser", "folder-navigation"])
        expect(stayAt(now, files + vertex)).toEqual(
          stayAt(original, files + vertex),
        );
      expect(
        now.frame.items.some(
          ({ id }) => id === stayAt(original, files + "folder-controls")!.id,
        ),
      ).toBe(false);
      expect(
        await now.evaluate(
          files + "selection-present",
          stayAt(now, files + "result-controls")!.id,
        ),
      ).toBe("fails");
      const current = now;
      now = yield inFiles.take(now, "open-folder", {
        through: (objects) => objects.find(({ name }) => name === requested),
        choice: {
          collection: files + "folders",
          pick: (members) => members.find(({ name }) => name === requested),
        },
      });
      expect(now.frame).toEqual(current.frame);
      return "";
    },
    (opened) => {
      session = opened;
      return opened;
    },
  );
  expect(steps.at(-2)?.outcome).toBe("entered");
  expect(steps.at(-1)?.outcome).toBe("retained");
});

// A command and the destination it intends are chosen explicitly from modeled objects.
test("a folder command cannot succeed at the previous folder; delayed navigation is awaited", async () => {
  for (const delay of [undefined, 180]) {
    let count = 0;
    let requested: string | undefined;
    let navigation: Promise<void> | undefined;
    const run = leadFiles(
      async function* (now) {
        const current = (await now.members(files + "folders"))[0]!.name;
        now = yield inFiles.take(now, "open-folder", {
          through: (objects) => {
            const picked = objects.find(({ name }) => name !== current);
            requested = picked?.name;
            return picked;
          },
          choice: {
            collection: files + "folders",
            pick: (members) => members.find(({ name }) => name === requested),
          },
        });
        return ""; // The resolver does not verify the destination on behalf of the core.
      },
      (session) => ({
        ...session,
        hand: (modality) => {
          const hand = session.hand(modality);
          return {
            ...hand,
            activate: async (ref) => {
              count++;
              if (delay !== undefined)
                navigation = wait(delay).then(() => hand.activate(ref));
            },
          };
        },
      }),
    );
    if (delay === undefined) {
      const failure = await failureOf(run);
      expect(failure).toBeInstanceOf(Unrealized);
      expect(String(failure)).toContain("qualifies");
    } else {
      const [step] = await run;
      await navigation;
      expect(step?.outcome).toBe("entered");
      expect(step?.destination).toMatchObject({ vertex: files + "folder" });
    }
    expect(count).toBe(1);
  }
});

test("a command selection alone is not a collection destination choice", async () => {
  let gestures = 0;
  const failure = await failureOf(
    leadFiles(
      async function* (now) {
        yield inFiles.take(now, "open-folder", {
          through: (objects) => objects[0],
        });
        return "";
      },
      (session) => ({
        ...session,
        hand: (modality) => ({
          ...session.hand(modality),
          pointAt: async () => {
            gestures++;
          },
          activate: async () => {
            gestures++;
          },
        }),
      }),
    ),
  );
  expect(failure).toBeInstanceOf(Refused);
  expect(String(failure)).toContain(
    "Choose the intended collection destination",
  );
  expect(gestures).toBe(0);
});

test("a declared selection effect is verified before accepting the next Frame", async () => {
  const script: Script = async function* (now) {
    now = yield inFiles.establish(now, "folder-contents", (members) =>
      members.find(({ state }) => state === files + "file"),
    );
    now = yield inFiles.take(now, "select-file");
    yield inFiles.take(now, "deselect-file");
    return "";
  };
  const [, selected, deselected] = await leadFiles(script);
  expect(selected?.effect).toEqual({
    id: files + "selection-addition",
    standing: "verified",
  });
  expect(deselected?.effect).toEqual({
    id: files + "selection-removal",
    standing: "verified",
  });
  const failure = await failureOf(
    leadFiles(script, (session) => ({
      ...session,
      hand: (modality) => ({
        ...session.hand(modality),
        activate: async () => {},
      }),
    })),
  );
  expect(failure).toBeInstanceOf(Unrealized);
  expect(String(failure)).toContain("selection-addition was not verified");
});

test("the same CustomLocator target can be activated by either modality, but a missing tab stop is refused", async () => {
  const script: Script = async function* (now) {
    now = yield inTiles.establish(now, "tiles", first);
    yield inTiles.take(now, "open");
    return "opened";
  };
  const run = (change: string, mode: string) =>
    lead(board, `${tiles}board`, tilesClient(change), script, undefined, mode);
  for (const [change, mode] of [
    ["keyboard", keyboard],
    ["keyboard-defect", pointer],
  ] as const) {
    const steps = await run(change, mode);
    expect(steps.at(-1)?.destination).toMatchObject({
      vertex: `${tiles}opened`,
    });
  }
  const failure = await failureOf(run("keyboard-defect", keyboard));
  expect(failure).toBeInstanceOf(Unrealized);
  expect(String(failure)).toContain(
    "not reachable by the generated keyboard route",
  );
  const performed = (failure as Unrealized).performed;
  expect(performed.length).toBeGreaterThan(0);
  expect(performed.every(({ kind }) => kind === "focusMove")).toBe(true);
});

test("tap reaches a touch-only CustomLocator target in a portrait phone; mouse is not a substitute", async () => {
  const script: Script = async function* (now) {
    now = yield inTiles.establish(now, "tiles", first);
    yield inTiles.take(now, "open");
    return "opened";
  };
  const run = (change: string, mode: string) =>
    lead(board, `${tiles}board`, tilesClient(change), script, undefined, mode);
  const steps = await run("touch-only", tap);
  expect(steps.at(-1)?.destination).toMatchObject({ vertex: `${tiles}opened` });
  expect(steps.at(-1)?.interaction?.performed.map(({ kind }) => kind)).toEqual([
    "tap",
  ]);
  expect(await failureOf(run("touch-only", pointer))).toBeInstanceOf(
    Unrealized,
  );
  const failure = await failureOf(run("mouse-only", tap));
  expect(failure).toBeInstanceOf(Unrealized);
  expect((failure as Unrealized).performed.map(({ kind }) => kind)).toEqual([
    "tap",
  ]);
});

test("portrait navigation opens and closes without replacing the browsed experience", async () => {
  let session: Session;
  const panel = () =>
    session.read(async (view) => {
      const reading = { model: fileManager, view };
      const scope = new Map();
      return Promise.all(
        ["locator-tree", "locator-used", "locator-current-folder-item"].map(
          (id) => find(reading, files + id, scope),
        ),
      );
    });
  const script: Script = async function* (now) {
    expect(stayAt(now, files + "folder-navigation-collapsed")).toBeTruthy();
    expect((await panel())?.map((refs) => refs?.length)).toEqual([0, 0, 1]);
    expect(
      now.permitted.some(
        ({ relationship }) => relationship.id === files + "open-folder",
      ),
    ).toBe(false);
    now = yield inFiles.establish(now, "folder-contents", (members) =>
      members.find(({ state }) => state === files + "file"),
    );
    now = yield inFiles.take(now, "select-file");
    const browsing = (situation: typeof now) =>
      situation.frame.items.filter(
        ({ journey }) => journey !== files + "navigation",
      );
    const original = browsing(now);
    now = yield inFiles.take(now, "expand-navigation");
    expect(stayAt(now, files + "folder-navigation")).toBeTruthy();
    expect((await panel())?.map((refs) => refs?.length)).toEqual([1, 1, 1]);
    expect(browsing(now)).toEqual(original);
    now = yield inFiles.take(now, "collapse-navigation");
    expect((await panel())?.map((refs) => refs?.length)).toEqual([0, 0, 1]);
    expect(browsing(now)).toEqual(original);
    expect(
      await now.evaluate(
        files + "selected-file",
        stayAt(now, files + "file")!.id,
      ),
    ).toBe("holds");
    now = yield inFiles.take(now, "expand-navigation");
    now = yield inFiles.take(now, "leave-browser", {
      through: (objects) => objects.find(({ role }) => role === "button"),
    });
    now = yield inFiles.take(now, "reenter-browser");
    expect(stayAt(now, files + "folder-navigation")).toBeTruthy();
    return "expanded entry was recognized again";
  };
  await lead(
    fileManager,
    files + "drive",
    {
      urlOf: () => "http://localhost:4520/",
    },
    script,
    (opened) => (session = opened),
    tap,
  );
});

test("desktop has no collapse affordance and does not perform an interaction", async () => {
  let gestures = 0;
  const failure = await failureOf(
    leadFiles(
      async function* (now) {
        expect(stayAt(now, files + "folder-navigation")).toBeTruthy();
        yield inFiles.take(now, "collapse-navigation");
        return "";
      },
      (session) => ({
        ...session,
        hand: (modality) => ({
          ...session.hand(modality),
          activate: async () => {
            gestures++;
          },
          pointAt: async () => {
            gestures++;
          },
        }),
      }),
    ),
  );
  expect(failure).toBeInstanceOf(Refused);
  expect(String(failure)).toContain("No available Command affordance");
  expect(gestures).toBe(0);
});

test("an open child entry requires unique recognition, not entry order", async () => {
  const bindingId = files + "binding-navigation-collapsed";
  const binding = fileManager.nodes.get(bindingId)!;
  // Make both entries match the visible desktop panel, or neither match.
  for (const ambiguous of [true, false]) {
    const nodes = new Map(fileManager.nodes);
    nodes.set(bindingId, {
      ...binding,
      locators: [files + "locator-navigation-panel"],
      expectedMatchCount: ambiguous ? 1 : 0,
    } as Node);
    if (!ambiguous) {
      const expanded = nodes.get(files + "binding-navigation")!;
      nodes.set(expanded.id, { ...expanded, expectedMatchCount: 0 } as Node);
    }
    const failure = await failureOf(
      lead(
        { nodes },
        files + "drive",
        {
          urlOf: () => "http://localhost:4520/",
        },
        async function* () {
          throw new Error("Unrecognized entry reached the resolver");
        },
      ),
    );
    expect(failure).toBeInstanceOf(Refused);
    expect(String(failure)).toContain(
      ambiguous ? "2 recognized entries" : "0 recognized entries",
    );
  }
});
