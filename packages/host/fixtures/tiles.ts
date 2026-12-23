import type {
  Client,
  ClientPlugin,
  Plugin,
} from "@ux-app-patterns/execution-model";
import { defineUjgResolverPlugin } from "@ux-app-patterns/model-ujg";
import { intentsFor, scripted } from "./script.ts";

const { take } = intentsFor("urn:ux-app-patterns:tiles:");

/** `change` says what else the page does to its tiles. */
export const tilesClient = (change = ""): Client => ({
  urlOf: () => new URL(`./tiles/page.html#${change}`, import.meta.url).href,
});

export const tilesClientPlugin = (change = ""): ClientPlugin => ({
  kind: "client",
  create: () => tilesClient(change),
});

export const tilesPlugins: Readonly<Record<string, Plugin>> = {
  "tiles-client": tilesClientPlugin(),
  "tiles/open-and-return": defineUjgResolverPlugin(() =>
    scripted(async function* (now) {
      now = yield take(now, "mark");
      now = yield take(now, "open");
      now = yield take(now, "return");
      return `The board shows ${(await now.members("urn:ux-app-patterns:tiles:tiles")).length} tile again`;
    }),
  ),
};
