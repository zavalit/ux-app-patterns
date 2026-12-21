// The file manager's own components: where its Journeys are, and two experiences to lead through it. What the folders
// and files are called, and what they hold, is read from the application.
import {
  positionsOf,
  type Candidate,
  type Client,
  type ModelExtension,
  type Offer,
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

function ensure(held: boolean, otherwise: string): void {
  if (!held) throw new Error(otherwise);
}

/** The current stay at the vertex `name`. */
function stayAt({ frame }: Situation, name: string) {
  const found = positionsOf(frame).find(
    ({ journey }) => journey.at.vertex === named(name),
  );
  if (!found) throw new Error(`${name} is not current`);
  return found.journey.at;
}

/** What the row, folder or option is called to a person. */
const nameOf = ({ member }: Pick<Candidate, "member">) =>
  member.objects[0]?.name;

const filesOf = async (situation: Situation) =>
  (await situation.members(contents)).filter(
    ({ state }) => state === named("file"),
  );

/** Whether the open folder shows a file called `name`. That does not say which file it is. */
const shows = async (situation: Situation, name: string) =>
  (await filesOf(situation)).some((file) => nameOf(file) === name);

async function currentFolder(situation: Situation): Promise<string> {
  const [found] = await situation.members(folders);
  const name = found && nameOf(found);
  if (!name) throw new Error("The current folder is not named");
  return name;
}

/** Goes to the folder that the Go to folder chooser calls `path`. */
async function* goTo(
  start: Situation,
  path: string,
): AsyncGenerator<Selection | Candidate, Situation, Situation> {
  let now = yield select(start, "invoke-folder-chooser");
  const options = await now.members(named("folder-options"));
  const [option, ...more] = options.filter((item) => nameOf(item) === path);
  if (!option || more.length)
    throw new Error(`The chooser does not offer one folder "${path}"`);
  now = yield option;
  return yield select(now, "choose-folder");
}

/** Goes from a file to the one beside it, looks at its details and comes back to it. */
async function* inspectNeighbor(
  start: Situation,
): ReturnType<Resolver["resolve"]> {
  const [first] = await filesOf(start);
  if (!first) throw new Error("The open folder shows no file");
  let now = yield first;

  const crossings = now.offers.filter(
    ({ relationship }) => relationship.id === named("folder-contents-adjacent"),
  );
  let crossing: Offer | undefined;
  for (const offered of crossings)
    if ((await now.neighbor(offered))?.state === named("file"))
      crossing ??= offered;
  if (!crossing) throw new Error("No file is beside the first one");
  now = yield crossing;
  const reached = stayAt(now, "file");

  now = yield select(now, "invoke-details");
  now = yield select(now, "close-details");
  ensure(
    stayAt(now, "file").id === reached.id,
    "Another stay than the one that opened Details was resumed",
  );
  return {
    reason: "Details of a neighboring file were closed at the same stay",
  };
}

/** Moves the first file of the open folder, visits the destination that the dialog had chosen, and comes back. */
async function* moveAndRevisit(
  start: Situation,
): ReturnType<Resolver["resolve"]> {
  const original = await currentFolder(start);
  const [file] = await filesOf(start);
  const name = file && nameOf(file);
  if (!name) throw new Error("The open folder shows no named file");

  let now = yield select(start, "search", { value: name });
  now = yield select(now, "search-completed", {
    assuming: [named("current-search-completed")],
  });
  ensure(await shows(now, name), `Searching "${name}" does not show it`);

  now = yield select(now, "select-file");
  now = yield select(now, "move-selected");
  now = yield select(now, "cancel-move");
  ensure(await shows(now, name), `"${name}" is gone after a cancelled move`);

  now = yield select(now, "move-selected");
  const [chosen] = await now.objects(
    stayAt(now, "destination").id,
    named("binding-chosen-destination"),
  );
  const destination = chosen?.name;
  if (!destination) throw new Error("The dialog names no destination");
  now = yield select(now, "commit-move", {
    assuming: [named("destination-available")],
  });
  ensure(!(await shows(now, name)), `"${name}" is still here after its move`);

  now = yield* goTo(now, destination);
  ensure(await shows(now, name), `"${destination}" shows no "${name}"`);

  const open = offer(now, "open-folder");
  const [through, ...more] = (await now.affordances(open)).filter(
    ({ role, name }) => role === "treeitem" && name === original,
  );
  if (!through || more.length)
    throw new Error(`The tree does not offer one folder "${original}"`);
  now = yield { ...open, through };
  ensure(
    (await currentFolder(now)) === original,
    "Another folder than the original one opened",
  );
  ensure(!(await shows(now, name)), `"${name}" is back in its former folder`);
  return {
    reason: `"${destination}", chosen in the dialog, shows a file called "${name}", and "${original}" no longer does`,
  };
}

export const fileManagerExtension = (): ModelExtension => ({
  resolvers: {
    "inspect-neighbor": { resolve: inspectNeighbor },
    "move-and-revisit": { resolve: moveAndRevisit },
  },
});
