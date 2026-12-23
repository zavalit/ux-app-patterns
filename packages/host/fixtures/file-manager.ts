// The file manager's own components: its address, and its experiences that express intent through the declared
// relationships. Names of files and folders are read from the application.
import type {
  Client,
  ClientPlugin,
  Plugin,
} from "@ux-app-patterns/execution-model";
import {
  defineUjgResolverPlugin,
  staysOf,
  type EffectVerifier,
  type Observed,
  type Situation,
} from "@ux-app-patterns/model-ujg";
import { intentsFor, scripted, type Script } from "./script.ts";

const prefix = "urn:ux-app-patterns:file-manager:";
const { take, establish } = intentsFor(prefix);
const rows = `${prefix}folder-contents`;

export const fileManagerClient = (
  options: Readonly<Record<string, unknown>>,
): Client => ({ urlOf: () => String(options.baseURL) });

export const fileManagerClientPlugin: ClientPlugin = {
  kind: "client",
  create: fileManagerClient,
};

const isFile = ({ state }: Observed) => state === `${prefix}file`;
const firstFile = (members: readonly Observed[]) => members.find(isFile);

const namesOf = async (now: Situation) =>
  (await now.members(rows)).map(({ name }) => name);

function stayAt({ frame }: Situation, state: string) {
  const found = staysOf(frame).find(({ vertex }) => vertex === prefix + state);
  if (!found) throw new Error(`${state} is not current`);
  return found.id;
}

/** What `binding` recognizes at the current `state` is called. */
async function nameAt(now: Situation, state: string, binding: string) {
  const objects = await now.describe(stayAt(now, state));
  const name = objects.find((item) => item.binding === prefix + binding)?.name;
  if (!name) throw new Error(`${binding} names nothing`);
  return name;
}

/** From a folder row to the file beside it, select it, then cancel its Move dialog. */
const cancelNeighborMove: Script = async function* (now) {
  now = yield establish(now, "folder-contents", (members) =>
    members.find((item, at) => !isFile(item) && isFile(members[at + 1]!)),
  );
  now = yield take(now, "folder-contents-adjacent", { direction: "forward" });
  now = yield take(now, "select-file");
  const file = stayAt(now, "file");
  const controls = stayAt(now, "result-controls");
  now = yield take(now, "move-selected");
  now = yield take(now, "cancel-move");
  if (
    stayAt(now, "file") !== file ||
    stayAt(now, "result-controls") !== controls
  )
    throw new Error("Another occurrence was resumed");
  return "The selected file and result controls survived cancellation";
};

/** Sorts while it stays at one file, then filters and goes on at another one. */
const rearrange: Script = async function* (now) {
  now = yield establish(now, "folder-contents", firstFile);
  const file = stayAt(now, "file");
  now = yield take(now, "sort", { value: "Z–A" });
  if (stayAt(now, "file") !== file)
    throw new Error("The same member became another occurrence");
  now = yield take(now, "filter", {
    value: "PDF",
    choice: { collection: rows, pick: firstFile },
  });
  if (stayAt(now, "file") === file)
    throw new Error("Another member kept the occurrence");
  return "Sorting retained the occurrence, and filtering led to another one";
};

/** Search for a recognized member and select that same result. */
const searchAndSelect: Script = async function* (now) {
  now = yield establish(now, "folder-contents", firstFile);
  const name = await nameAt(now, "file", "binding-file");
  now = yield take(now, "search", { value: name });
  now = yield take(now, "search-completed", {
    choice: {
      collection: rows,
      pick: (members) =>
        members.find((item) => isFile(item) && item.name === name),
    },
    assuming: [`${prefix}current-search-completed`],
  });
  now = yield take(now, "select-file");
  if (
    (await nameAt(now, "file", "binding-file")) !== name ||
    (await now.evaluate(`${prefix}selected-file`, stayAt(now, "file"))) !==
      "holds"
  )
    throw new Error("The searched file was not selected");
  return `Selected the search result ${name}`;
};

/** Finds a file by search, moves it, and looks at both folders afterwards. */
const moveAndRevisit: Script = async function* (now) {
  now = yield establish(now, "folder-contents", firstFile);
  const name = await nameAt(now, "file", "binding-file");
  const origin = await nameAt(now, "folder", "binding-current-folder");

  now = yield take(now, "search", { value: name });
  now = yield take(now, "search-completed", {
    choice: {
      collection: rows,
      pick: (members) =>
        members.find((item) => isFile(item) && item.name === name),
    },
    assuming: [`${prefix}current-search-completed`],
  });
  now = yield take(now, "select-file");
  now = yield take(now, "move-selected");
  const target = await nameAt(now, "destination", "binding-chosen-destination");
  now = yield take(now, "commit-move", {
    assuming: [`${prefix}destination-available`],
    choice: {
      collection: prefix + "folders",
      pick: (members) => members.find(({ name }) => name === origin),
    },
  });
  if ((await namesOf(now)).includes(name))
    throw new Error(`${origin} still shows ${name}`);

  now = yield take(now, "invoke-folder-chooser", {
    choice: {
      collection: `${prefix}folder-options`,
      pick: (options) => options.find((option) => option.name === target),
    },
  });
  now = yield take(now, "choose-folder", {
    choice: {
      collection: prefix + "folders",
      pick: (members) => members.find((item) => item.name === target),
    },
  });
  if ((await nameAt(now, "folder", "binding-current-folder")) !== target)
    throw new Error("The requested destination folder was not opened");
  if (!(await namesOf(now)).includes(name))
    throw new Error(`${target} does not show ${name}`);

  // The intent is to return using the folder tree. Revealing it is a modeled
  // relationship, only offered when the navigation State is collapsed.
  const expand = now.permitted.some(
    ({ relationship }) => relationship.id === prefix + "expand-navigation",
  );
  if (expand) now = yield take(now, "expand-navigation");
  now = yield take(now, "open-folder", {
    through: (folders) => folders.find((folder) => folder.name === origin),
    choice: {
      collection: prefix + "folders",
      pick: (members) => members.find((item) => item.name === origin),
    },
  });
  if ((await nameAt(now, "folder", "binding-current-folder")) !== origin)
    throw new Error("The original folder was not reopened");
  if (expand) now = yield take(now, "collapse-navigation");
  if ((await namesOf(now)).includes(name))
    throw new Error(`${origin} shows ${name} again`);
  return `${target} shows a file called ${name}, and ${origin} no longer does`;
};

const verifySelection =
  (condition: string): EffectVerifier =>
  ({ evaluate }) =>
    evaluate(prefix + condition);

export const fileEffects = {
  [prefix + "selection-addition"]: verifySelection("selected-file"),
  [prefix + "selection-removal"]: verifySelection("unselected-file"),
};

export const fileManagerPlugins: Readonly<Record<string, Plugin>> = {
  "file-manager-client": fileManagerClientPlugin,
  "file-manager/cancel-neighbor-move": defineUjgResolverPlugin(() =>
    scripted(cancelNeighborMove),
  ),
  "file-manager/rearrange": defineUjgResolverPlugin(() => scripted(rearrange)),
  "file-manager/move-and-revisit": defineUjgResolverPlugin(() =>
    scripted(moveAndRevisit),
  ),
  "file-manager/search-and-select": defineUjgResolverPlugin(() =>
    scripted(searchAndSelect),
  ),
};
