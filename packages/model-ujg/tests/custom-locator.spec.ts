// Recognition and interaction where the accessible objects do not suffice, and members that no name tells apart.
// It says nothing about the accessibility of the page.
import { expect, test } from "@playwright/test";
import {
  cssExtension,
  cssLocator,
  playwrightExecutor,
  type LocatorAdapters,
  type Registry,
  type Resolver,
} from "@ux-app-patterns/model-ujg";
import { registry } from "../fixtures/registry.ts";
import { failureOf, offered, run, stayAt, taken } from "./support.ts";

const urn = (name: string) => `urn:ux-app-patterns:custom-locator:${name}`;

/** Runs `resolve` on the fixture page. */
function lead(
  resolve: Resolver["resolve"],
  adapters: LocatorAdapters = { [cssExtension]: cssLocator },
) {
  const components: Registry = {
    ...registry,
    extensions: {
      "custom-locator-extension": () => ({ resolvers: { lead: { resolve } } }),
    },
    executors: {
      playwright: (options, client) =>
        playwrightExecutor(options, client, adapters),
    },
    clients: {
      "custom-locator-client": () => ({
        urlOf: () =>
          new URL("../fixtures/custom-locator/page.html", import.meta.url),
      }),
    },
  };
  return run(
    "../fixtures/custom-locator/mesh.yaml",
    "custom-locator",
    components,
  );
}

test("C: recognizes and switches an object that only a CustomLocator finds @demo", async () => {
  const result = await lead(async function* (start) {
    stayAt(start, "dark");
    const now = yield offered(start, "switch-on");
    stayAt(now, "lit");
    return { reason: "The lamp was switched on" };
  });
  expect(failureOf(result)).toBeUndefined();
  expect(taken(result)).toEqual(["switch-on"]);
});

test("fails for a CustomLocator that no adapter interprets", async () => {
  const result = await lead(async function* () {
    return { reason: "unreachable" };
  }, {});
  expect(failureOf(result)?.message).toContain("not one adapter interprets");
});

test("moves between members that have neither name nor role", async () => {
  const result = await lead(async function* (start) {
    const slots = await start.members(urn("slots"));
    expect(slots.map(({ member }) => member.objects)).toEqual(
      slots.map(() => [{ binding: urn("binding-slot") }]),
    );
    let now = yield slots[0]!;
    now = yield offered(now, "slots-adjacent", "forward");
    expect(stayAt(now, "slot").member!.position.index).toBe(1);
    now = yield offered(now, "slots-adjacent", "backward");
    expect(stayAt(now, "slot").member!.position.index).toBe(0);
    return { reason: "Went to the next slot and back" };
  });
  expect(failureOf(result)).toBeUndefined();
});

test("tells members of one name apart by their declared instance key", async () => {
  const result = await lead(async function* (start) {
    const seats = await start.members(urn("seats"));
    expect(seats.map(({ member }) => member.objects[0]!.key)).toEqual([
      "1",
      "2",
      "3",
    ]);
    const now = yield seats[1]!;
    expect(stayAt(now, "seat").member!.objects[0]!.key).toBe("2");
    return { reason: "The second seat was established" };
  });
  expect(failureOf(result)).toBeUndefined();
});
