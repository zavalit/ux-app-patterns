import type { Client } from "@ux-app-patterns/execution-model";
import type { ModelExtension } from "../src/index.ts";
import { intentsFor, scripted } from "./script.ts";

const { take, establish } = intentsFor("urn:ux-app-patterns:tiles:");

/** `change` says what else the page does to its tiles. */
export const tilesClient = (change = ""): Client => ({
  urlOf: () => new URL(`./tiles/page.html#${change}`, import.meta.url).href,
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
