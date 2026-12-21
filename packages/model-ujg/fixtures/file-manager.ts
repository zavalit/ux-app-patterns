// The file manager's own components: where its Journeys are, and one experience to lead through it. What the folders and
// files are called, and what they hold, is read from the application.
import {
  sameMember,
  type Client,
  type Member,
  type ModelExtension,
  type Offer,
  type RecognizedObject,
  type Resolver,
  type Selection,
  type Situation,
} from "@ux-app-patterns/model-ujg";

const named = (name: string) => `urn:ux-app-patterns:file-manager:${name}`;
const folders = named("folders");
const contents = named("folder-contents");

export function fileManagerClient(
  options: Readonly<Record<string, unknown>>,
): Client {
  const { baseURL } = options;
  if (typeof baseURL !== "string") throw new Error("baseURL must be a URL");
  const routes = new Map([[named("entry-drive"), "/"]]);
  return {
    urlOf(entry) {
      const route = routes.get(entry);
      if (route === undefined)
        throw new Error(`The file manager has no address for ${entry}`);
      return new URL(route, baseURL);
    },
  };
}

function offer({ offers }: Situation, name: string): Offer {
  const [found, ...more] = offers.filter(
    ({ relationship }) => relationship.id === named(name),
  );
  if (!found || more.length)
    throw new Error(
      `${name} is offered ${more.length + (found ? 1 : 0)} times`,
    );
  return found;
}

const select = (
  situation: Situation,
  name: string,
  choice: Omit<Selection, keyof Offer> = {},
): Selection => ({ ...offer(situation, name), ...choice });

/** Whether an object that opens a folder is one of those by which `folder` was recognized. */
const opens = ({ role, name }: RecognizedObject, { objects }: Member) =>
  objects.some((object) => object.role === role && object.name === name);

function ensure(held: boolean, otherwise: string): void {
  if (!held) throw new Error(otherwise);
}

async function currentFolder(situation: Situation): Promise<Member> {
  const [found] = await situation.members(folders);
  if (!found) throw new Error("No current folder is recognized");
  return found.member;
}

const holds = async (situation: Situation, file: Member) =>
  (await situation.members(contents)).some(({ member }) =>
    sameMember(member, file),
  );

/** The first file that the open folder shows. */
async function firstFile(situation: Situation) {
  const file = (await situation.members(contents)).find(
    ({ state }) => state === named("file"),
  )?.member;
  const name = file?.objects[0]?.name;
  if (!file || !name) throw new Error("The open folder shows no file");
  return { file, name };
}

/** Opens the first folder on offer that is `wanted`. */
async function openFolder(
  situation: Situation,
  wanted: (object: RecognizedObject) => boolean,
): Promise<Selection & { through: RecognizedObject }> {
  const open = offer(situation, "open-folder");
  const through = (await situation.affordances(open)).find(wanted);
  if (!through) throw new Error("No folder on offer is the one looked for");
  return { ...open, through };
}

/**
 * Opens one folder after another until one holds `file`. The model does not say which folder the dialog proposed, so
 * the destination is found by looking.
 */
async function* findFile(
  start: Situation,
  file: Member,
  original: Member,
): AsyncGenerator<Selection, Situation, Situation> {
  let now = start;
  const visited = [original];
  while (!(await holds(now, file))) {
    const next = await openFolder(
      now,
      (object) => !visited.some((folder) => opens(object, folder)),
    );
    now = yield next;
    const entered = await currentFolder(now);
    ensure(opens(next.through, entered), "Another folder opened");
    visited.push(entered);
  }
  return now;
}

/** Moves the first file of the folder that is open, finds the folder it went to, and comes back. */
async function* moveAndRevisit(
  start: Situation,
): ReturnType<Resolver["resolve"]> {
  const original = await currentFolder(start);
  const { file, name } = await firstFile(start);

  let now = yield select(start, "search", { value: name });
  now = yield select(now, "search-completed", {
    assuming: [named("current-search-completed")],
  });
  ensure(await holds(now, file), `Searching "${name}" does not show it`);

  now = yield select(now, "select-file");
  now = yield select(now, "move-selected");
  now = yield select(now, "cancel-move");
  ensure(await holds(now, file), `"${name}" is gone after a cancelled move`);

  now = yield select(now, "move-selected");
  now = yield select(now, "commit-move", {
    assuming: [named("destination-available")],
  });
  ensure(!(await holds(now, file)), `"${name}" is still here after its move`);

  now = yield* findFile(now, file, original);
  now = yield await openFolder(now, (object) => opens(object, original));
  ensure(
    sameMember(await currentFolder(now), original),
    "Another folder than the original one opened",
  );
  ensure(!(await holds(now, file)), `"${name}" is back in its former folder`);
  return {
    reason: `"${name}" was moved, found at its destination, and is absent from its original folder`,
  };
}

export const fileManagerExtension = (): ModelExtension => ({
  resolvers: { "move-and-revisit": { resolve: moveAndRevisit } },
});
