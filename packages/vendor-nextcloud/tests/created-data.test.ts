// What a preparation must never do is change data that it did not create, state a password, or lose what it has
// observed. No journey would tell. The live suite shows everything else.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import verifier from "../src/artefact-effect.ts";
import file from "../src/file.ts";

const fileUrl = "/remote.php/dav/files/alice/created-data.test.ts";
const password = "a-test/password";

/**
 * As much of Nextcloud as is met by whom it refuses. It repeats what it was sent, and tells nobody about shares.
 * With an `accepted` share it tells everybody about that one, but breaks off when the document is read.
 */
async function nextcloud(
  t: TestContext,
  stored: Map<string, string>,
  accepted?: Readonly<Record<string, unknown>>,
) {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    const { method, headers } = request;
    const { pathname } = new URL(String(request.url), "http://localhost");
    const etag = stored.get(pathname);
    const answer = (status: number, body = "", more = {}) =>
      request
        .resume()
        .on("end", () => response.writeHead(status, more).end(body));
    if (method !== "GET") requests.push(`${method} ${pathname}`);
    if (method === "PUT") {
      if (headers["if-none-match"] === "*" && etag !== undefined)
        return answer(412);
      stored.set(pathname, '"created"');
      return answer(201, "", { ETag: '"created"' });
    }
    if (method === "DELETE") {
      if (etag === undefined || headers["if-match"] !== etag)
        return answer(412);
      stored.delete(pathname);
      return answer(204);
    }
    if (accepted && pathname.startsWith("/remote.php/")) {
      response.writeHead(200, { "Content-Length": 100 }).write(password);
      return setTimeout(() => response.destroy(), 20);
    }
    if (accepted) {
      const data = pathname.endsWith("/pending") ? [] : [accepted];
      return answer(200, JSON.stringify({ ocs: { data } }));
    }
    const message = `Not with ${headers.authorization}, ${password}`;
    return answer(
      403,
      JSON.stringify({ ocs: { meta: { statuscode: 996, message } } }),
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const directory = mkdtempSync(join(tmpdir(), "created-data-"));
  t.after(() => {
    server.close();
    server.closeAllConnections();
    rmSync(directory, { recursive: true });
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  return {
    requests,
    directory,
    artifacts: { path: directory },
    alice: { url, user: "alice", password },
    bob: { url, user: "bob", password },
  };
}

const suiteDirectory = import.meta.dirname;

const thisFile = file.create({
  suiteDirectory,
  options: { source: "./created-data.test.ts" },
});

const verified = verifier.create({
  suiteDirectory,
  options: { artefact: "urn:artifact:share" },
});

const occurrenceOf = (relation: "produced" | "consumed", artifact: string) => ({
  id: `0-${relation}-1`,
  step: 0,
  relationship: "urn:relationship:share",
  effect: "urn:effect:offer",
  relation,
  artifact: { id: artifact, name: "created-data.test.ts" },
});

const nothing = () =>
  Promise.reject(new Error("Nothing may depend on what was not provided"));

test("a file that the account already has is refused and kept", async (t) => {
  const stored = new Map([[fileUrl, '"theirs"']]);
  const { requests, artifacts, alice } = await nextcloud(t, stored);
  const outcome = await thisFile(
    { inputs: { owner: alice }, artifacts },
    nothing,
  );
  assert.ok(outcome.kind === "not-provided");
  assert.match(outcome.error.message, /^Left as it is, because it already/);
  assert.deepEqual([...stored], [[fileUrl, '"theirs"']]);
  assert.deepEqual(requests, [`PUT ${fileUrl}`]);
});

test("whoever is refused verifies nothing, changes and publishes nothing, and repeats nothing of the answer", async (t) => {
  const { requests, directory, artifacts, bob } = await nextcloud(t, new Map());
  const outcome = await verified(
    { inputs: { recipient: bob }, artifacts },
    (provided) => {
      assert.deepEqual(Object.keys(provided), ["artifact", "verify"]);
      return provided
        .verify(occurrenceOf("produced", provided.artifact), artifacts)
        .catch((error: unknown) => error);
    },
  );
  assert.ok(outcome.kind === "provided");
  const { result: error } = outcome;
  assert.ok(error instanceof Error);
  assert.match(error.message, /^\S+ answers 403 \(OCS 996\)$/);
  assert.equal(error.cause, undefined);
  assert.deepEqual(readdirSync(directory), []);
  assert.deepEqual(requests, []);
});

test("the share that was observed is published, although the document breaks off", async (t) => {
  const { directory, artifacts, bob } = await nextcloud(t, new Map(), {
    id: 7,
    remote: "https://origin.test/",
    remote_id: 1,
    owner: "alice",
    name: "/created-data.test.ts",
    mountpoint: "/created-data.test.ts",
    share_token: password,
  });
  const outcome = await verified(
    { inputs: { recipient: bob }, artifacts },
    ({ artifact, verify }) =>
      verify(occurrenceOf("consumed", artifact), artifacts),
  );
  assert.ok(outcome.kind === "provided");
  const { result: verdict } = outcome;
  assert.ok(verdict.kind === "failed");
  assert.match(
    verdict.message,
    /cannot read the shared \S+: \S+ answered 200 and broke off: \w+$/,
  );
  const published = readFileSync(
    join(directory, "federated-share.0-consumed-1.json"),
    "utf8",
  );
  const { shares, documentStatus } = JSON.parse(published);
  assert.deepEqual(shares, [
    {
      atRecipient: "7",
      atOrigin: "1",
      origin: "https://origin.test",
      owner: "alice",
      state: "accepted",
    },
  ]);
  assert.equal(documentStatus, undefined);
  assert.ok(!published.includes(password));
});
