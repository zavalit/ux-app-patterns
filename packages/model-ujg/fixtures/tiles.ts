import type { Client, ModelExtension } from "../src/index.ts";
import { intentsFor, scripted } from "./script.ts";

const { take, establish } = intentsFor("urn:ux-app-patterns:tiles:");

/** `after` says what the page does to its tiles after a mark. */
export const tilesClient = (after = ""): Client => ({
  urlOf: () => new URL(`./tiles/page.html#${after}`, import.meta.url).href,
});

export const tilesExtension = (): ModelExtension => ({
  resolvers: {
    "open-and-return": () =>
      scripted(async function* (now) {
        now = yield establish(now, "tiles", (tiles) => tiles[0]);
        now = yield take(now, "tiles-adjacent", { direction: "forward" });
        now = yield take(now, "mark");
        now = yield take(now, "open");
        now = yield take(now, "return");
        return `The board shows ${(await now.members("urn:ux-app-patterns:tiles:tiles")).length} tiles again`;
      }),
  },
});
