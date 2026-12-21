// Runs the configured experiences against the real file manager, and shows what they refuse to conclude.
import { expect, test } from "@playwright/test";
import {
  difference,
  loadModel,
  positionsOf,
  type Candidate,
  type Registry,
  type Resolver,
  type Session,
} from "@ux-app-patterns/model-ujg";
import { fileManagerExtension } from "../fixtures/file-manager.ts";
import { registry } from "../fixtures/registry.ts";
import {
  failureOf,
  offered,
  run,
  stayAt,
  taken,
  withResolver,
  withSessions,
} from "./support.ts";

const suite = "../../../mesh.yaml";
const contents = "urn:ux-app-patterns:file-manager:folder-contents";
const nameOf = ({ member }: Pick<Candidate, "member">) =>
  member.objects[0]?.name;
const isFile = ({ state }: Candidate) => state.endsWith(":file");

const lead = (resolve: Resolver["resolve"], models = registry.models) =>
  run(
    suite,
    "neighboring-file",
    withResolver(
      { ...registry, models },
      "file-manager-extension",
      "inspect-neighbor",
      resolve,
    ),
  );

test("A: a Scenario establishes a file at which its condition is observed @demo", async () => {
  const result = await run(suite, "unselected-file", registry);
  expect(failureOf(result)).toBeUndefined();
  expect(taken(result)).toEqual(["establish"]);

  const [step] = result.steps;
  const { entered, left } = difference(step!.before, step!.after);
  expect(left).toEqual([]);
  expect(entered.map(({ vertex }) => vertex)).toEqual([
    "urn:ux-app-patterns:file-manager:file",
  ]);
  expect(entered[0]!.member!.position.of).toBeGreaterThan(1);
  expect(step!.conditions).toEqual([
    {
      id: "urn:ux-app-patterns:file-manager:unselected-file",
      standing: "observed",
    },
  ]);
});

test("B: moves to a neighboring file and resumes it after Details @demo", async () => {
  test.setTimeout(60_000);
  const result = await run(suite, "neighboring-file", registry);
  expect(failureOf(result)).toBeUndefined();
  expect(taken(result)).toEqual([
    "establish",
    "folder-contents-adjacent",
    "invoke-details",
    "close-details",
  ]);
  const [, crossed, invoked, closed] = result.steps;
  const { entered, left } = difference(crossed!.before, crossed!.after);
  const [from, to] = [left[0]!.member!.position, entered[0]!.member!.position];
  expect(Math.abs(from.index - to.index)).toBe(1);
  expect(to.of).toBe(from.of);
  expect(closed!.after.root).toEqual(invoked!.before.root);
});

test("D: moves a file and visits the destination the dialog had chosen @demo", async () => {
  test.setTimeout(180_000);
  const result = await run(suite, "move-file", registry);
  expect(failureOf(result)).toBeUndefined();
  const names = taken(result);
  expect(names).toEqual([
    "search",
    "search-completed",
    "select-file",
    "move-selected",
    "cancel-move",
    "move-selected",
    "commit-move",
    "invoke-folder-chooser",
    "establish",
    "choose-folder",
    "open-folder",
  ]);
  const { steps } = result;
  const invoked = steps[names.indexOf("move-selected")]!;
  const cancelled = steps[names.indexOf("cancel-move")]!;
  expect(cancelled.after.root).toEqual(invoked.before.root);

  const committed = steps[names.indexOf("commit-move")]!;
  const { entered, left } = difference(committed.before, committed.after);
  const folder = (stays: typeof entered) =>
    stays.find(({ vertex }) => vertex.endsWith(":folder"));
  expect(folder(entered)?.member).toEqual(folder(left)?.member);
  expect(folder(entered)?.id).not.toBe(folder(left)?.id);
});

test("D: files of the same name in two folders are members of two scopes", async () => {
  const result = await lead(async function* (start) {
    const names = (await start.members(contents)).filter(isFile).map(nameOf);
    const [row] = (await start.members(contents)).filter(
      (item) => !isFile(item),
    );
    let now = yield row!;
    now = yield offered(now, "open-child-folder");
    const twin = (await now.members(contents)).find(
      (item) => isFile(item) && names.includes(nameOf(item)),
    )!;
    expect(twin).toBeDefined();
    now = yield twin;
    const inner = stayAt(now, "file");
    const innerFolder = stayAt(now, "folder");

    const open = offered(now, "open-folder");
    const through = (await now.affordances(open)).find(
      ({ role, name }) =>
        role === "treeitem" &&
        name === stayAt(start, "folder").member!.objects[0]!.name,
    )!;
    now = yield { ...open, through };
    now = yield (await now.members(contents)).find(
      (item) => nameOf(item) === nameOf(twin),
    )!;
    expect(stayAt(now, "file").member!.objects).toEqual(inner.member!.objects);
    expect(stayAt(now, "file").id).not.toBe(inner.id);
    expect(stayAt(now, "folder").id).not.toBe(innerFolder.id);
    expect(
      positionsOf(now.frame).some(({ journey }) => journey.at.id === inner.id),
    ).toBe(false);
    return { reason: "Two stays at files of one name" };
  });
  expect(failureOf(result)).toBeUndefined();
});

test("adjacency follows the presented order across kinds of rows, and ends with it", async () => {
  // The model that names file rows before folder rows, while the folder rows are presented first.
  const declaredBackwards: Registry["models"] = {
    "model-ujg": () => (source) => {
      const { nodes } = loadModel(source);
      const rows = nodes.get(contents);
      if (rows?.type !== "StateCollection") throw new Error("No rows");
      const memberState = [...rows.memberState].reverse();
      return {
        nodes: new Map([...nodes, [contents, { ...rows, memberState }]]),
      };
    },
  };
  const result = await lead(async function* (start) {
    const rows = await start.members(contents);
    const [first] = rows;
    expect(first!.state).toMatch(/:folder-row$/);
    expect(new Set(rows.map(({ state }) => state)).size).toBe(2);
    let now = yield first!;
    const visited = [first!.state];
    const crossing = () => offered(now, "folder-contents-adjacent", "forward");
    expect(
      await now.neighbor(offered(now, "folder-contents-adjacent", "backward")),
    ).toBeUndefined();
    for (let next = await now.neighbor(crossing()); next;) {
      visited.push(next.state);
      now = yield crossing();
      next = await now.neighbor(crossing());
    }
    expect(visited).toEqual(rows.map(({ state }) => state));
    yield crossing();
    return { reason: "unreachable" };
  }, declaredBackwards);
  expect(failureOf(result)?.name).toBe("Refused");
  expect(failureOf(result)?.message).toContain("Nothing is forward");
});

test("an entry that waits for a member blocks nothing else, and is offered no relationship", async () => {
  const result = await lead(async function* (start) {
    const names = start.offers.map(({ relationship }) => relationship.id);
    expect(names.some((id) => id.endsWith(":select-file"))).toBe(false);
    const now = yield offered(start, "invoke-create");
    stayAt(now, "folder-name");
    yield offered(now, "cancel-create");
    return { reason: "The dialog opened and closed" };
  });
  expect(failureOf(result)).toBeUndefined();
});

test("a member takes only relationships once it is established", async () => {
  const result = await lead(async function* (start) {
    const [one, other] = await start.members(contents);
    yield one!;
    yield other!;
    return { reason: "unreachable" };
  });
  expect(taken(result)).toEqual(["establish"]);
  expect(failureOf(result)?.name).toBe("Refused");
});

/** A session that never finds what `isHidden` says. */
const blindTo =
  (isHidden: (id: string) => boolean) =>
  (session: Session): Session => ({
    ...session,
    read: (look) =>
      session.read((view) =>
        look({
          ...view,
          find: async (queries, ...rest) =>
            queries.some(({ id }) => isHidden(id))
              ? []
              : view.find(queries, ...rest),
        }),
      ),
  });

test("does not infer Pending from the results that follow it", async () => {
  const result = await run(
    suite,
    "move-file",
    withSessions(
      registry,
      blindTo((id) => /:locator-(searching|contents-busy)$/.test(id)),
    ),
  );
  expect(taken(result)).toEqual([]);
  expect(failureOf(result)?.name).toBe("Unestablished");
  expect(failureOf(result)?.message).toContain("search was not recognized");
});

test("does not take a dialog for closed while it is shown", async () => {
  const result = await run(
    suite,
    "neighboring-file",
    withSessions(registry, (session) => ({
      ...session,
      interact: (modality, act) =>
        session.interact(modality, (hand) =>
          act({
            ...hand,
            async activate(target) {
              const { name } = target ? await hand.describe(target) : {};
              if (name !== "Close") await hand.activate(target);
            },
          }),
        ),
    })),
  );
  expect(taken(result).at(-1)).toBe("invoke-details");
  expect(failureOf(result)?.message).toContain("close-details was not");
});

test("stops after an interaction that did not finish, without trying again", async () => {
  let attempts = 0;
  const result = await run(
    suite,
    "move-file",
    withSessions(registry, (session) => ({
      ...session,
      interact: (modality, act) =>
        session.interact(modality, (hand) =>
          act({
            ...hand,
            async pointAt() {
              attempts += 1;
              throw new Error("The pointer was lost");
            },
          }),
        ),
    })),
  );
  expect(attempts).toBe(1);
  expect(failureOf(result)?.name).toBe("Unestablished");
});

test("refuses a condition that is neither observed nor assumed", async () => {
  const resolver = fileManagerExtension().resolvers["move-and-revisit"]!;
  const result = await run(
    suite,
    "move-file",
    withResolver(
      registry,
      "file-manager-extension",
      "move-and-revisit",
      async function* (start) {
        const path = resolver.resolve(start);
        let next = await path.next();
        while (!next.done)
          next = await path.next(yield { ...next.value, assuming: [] });
        return next.value;
      },
    ),
  );
  expect(taken(result)).toEqual(["search"]);
  expect(failureOf(result)?.name).toBe("Refused");
  expect(failureOf(result)?.message).toContain("current-search-completed");
});
