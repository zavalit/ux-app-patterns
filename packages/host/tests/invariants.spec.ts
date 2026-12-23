// What realization has to refuse, or must not claim.
import { expect, test } from "@playwright/test";
import { setTimeout as wait } from "node:timers/promises";
import type { Session } from "@ux-app-patterns/execution-model";
import type { PlaywrightInputMode } from "@ux-app-patterns/executor-playwright";
import {
  find,
  Refused,
  Unrealized,
  type Choice,
  type Model,
  type Node,
  type Observed,
} from "@ux-app-patterns/model-ujg";
import type { Script } from "../fixtures/script.ts";
import { tilesClient } from "../fixtures/tiles.ts";
import {
  board,
  fileManager,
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
      yield { kind: "resolve", entry: unresolved[0]!.id, choice: elsewhere };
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
  const search = (mayLookMeanwhile: boolean) => {
    const lingering = (session: Session): Session => {
      let entered = Promise.resolve();
      return {
        ...session,
        read: async (work) => {
          if (!mayLookMeanwhile) await entered;
          return session.read(work);
        },
        interact: (target, intent, record) => {
          if (intent.kind === "mutate") {
            entered = session
              .interact(target, intent, record)
              .then(() => wait(600));
            return entered;
          }
          return session.interact(target, intent, record);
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

const boardWith = (...nodes: readonly object[]): Model => ({
  nodes: new Map(
    [...board.nodes.values(), ...(nodes as Node[])].map((node) => [
      node.id,
      node,
    ]),
  ),
});

test("indistinguishable CustomLocator members are refused fail-closed without synthetic locators", async () => {
  const failure = await failureOf(
    lead(
      board,
      `${tiles}board`,
      tilesClient("indistinguishable"),
      async function* () {
        return "";
      },
    ),
  );
  expect(failure).toBeInstanceOf(Refused);
  expect(String(failure)).toContain("no unique portable locator");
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

const takeFromTile = (
  relationship: string,
  change: string,
  model: Model = board,
) =>
  lead(model, `${tiles}board`, tilesClient(change), async function* (now) {
    yield inTiles.take(now, relationship);
    return "";
  });

test("a State is established although the one before it is still shown", async () => {
  const [opened] = await takeFromTile("open", "beside");
  expect(opened).toMatchObject({
    outcome: "entered",
    destination: { vertex: `${tiles}opened` },
  });
});

test("a destination that was shown before the interaction is not reached by it", async () => {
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
        interact: async () => {
          gestures++;
        },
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
        interact: async () => {
          gestures++;
        },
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
        interact: async (target, intent, record) => {
          if (intent.kind === "activate" && ++activations > 1) {
            await record({ performed: { kind: "pointAt" } });
            await record({ performed: { kind: "activate" } });
            return;
          }
          return session.interact(target, intent, record);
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

test("tree navigation replaces only the browsed member and its descendants", async () => {
  let session: Session;
  const region = () =>
    session.read((view) =>
      find({ model: fileManager, view }, files + "locator-folder"),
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
      expect(await region()).toHaveLength(1);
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
      expect(reached.member?.name).not.toBe(folder.member?.name);
      expect(reached.id).not.toBe(folder.id);
      expect(reached.slot).toBe(folder.slot);
      expect(await region()).toHaveLength(1);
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
        return "";
      },
      (session) => ({
        ...session,
        interact: async (target, intent, record) => {
          count++;
          if (delay !== undefined)
            navigation = wait(delay).then(() =>
              session.interact(target, intent, record),
            );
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
        interact: async () => {
          gestures++;
        },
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
      interact: async () => {},
    })),
  );
  expect(failure).toBeInstanceOf(Unrealized);
  expect(String(failure)).toContain("selection-addition was not verified");
});

test("the same CustomLocator target can be activated by either inputMode, but a missing tab stop is refused", async () => {
  const script: Script = async function* (now) {
    yield inTiles.take(now, "open");
    return "opened";
  };
  const run = (change: string, mode: PlaywrightInputMode) =>
    lead(board, `${tiles}board`, tilesClient(change), script, undefined, mode);
  for (const [change, mode] of [
    ["keyboard", "keyboard"],
    ["keyboard-defect", "default"],
  ] as const) {
    const steps = await run(change, mode);
    expect(steps.at(-1)?.destination).toMatchObject({
      vertex: `${tiles}opened`,
    });
  }
  const failure = await failureOf(run("keyboard-defect", "keyboard"));
  expect(failure).toBeInstanceOf(Unrealized);
  expect(String(failure)).toContain(
    "not reachable by the generated keyboard route",
  );
  const performed = (failure as Unrealized).performed;
  expect(performed.length).toBeGreaterThan(0);
  expect(performed.every(({ kind }) => kind === "focusMove")).toBe(true);
});

test("touch reaches a touch-only CustomLocator target in a portrait phone; mouse is not a substitute", async () => {
  const script: Script = async function* (now) {
    yield inTiles.take(now, "open");
    return "opened";
  };
  const run = (change: string, mode: PlaywrightInputMode) =>
    lead(board, `${tiles}board`, tilesClient(change), script, undefined, mode);
  const steps = await run("touch-only", "touch");
  expect(steps.at(-1)?.destination).toMatchObject({ vertex: `${tiles}opened` });
  expect(steps.at(-1)?.interaction?.performed.map(({ kind }) => kind)).toEqual([
    "tap",
  ]);
  expect(await failureOf(run("touch-only", "default"))).toBeInstanceOf(
    Unrealized,
  );
  const failure = await failureOf(run("mouse-only", "touch"));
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
      return Promise.all(
        ["locator-tree", "locator-used", "locator-current-folder-item"].map(
          (id) => find(reading, files + id),
        ),
      );
    });
  const script: Script = async function* (now) {
    expect(stayAt(now, files + "folder-navigation-collapsed")).toBeTruthy();
    expect((await panel())?.map((items) => items?.length)).toEqual([0, 0, 1]);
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
    expect((await panel())?.map((items) => items?.length)).toEqual([1, 1, 1]);
    expect(browsing(now)).toEqual(original);
    now = yield inFiles.take(now, "collapse-navigation");
    expect((await panel())?.map((items) => items?.length)).toEqual([0, 0, 1]);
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
    "touch",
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
        interact: async () => {
          gestures++;
        },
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
