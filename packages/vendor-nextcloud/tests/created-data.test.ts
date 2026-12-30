// What a preparation must never do is change data that it did not create, or state a password. No journey would
// tell. The live suite shows everything else.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import verifier from "../src/artefact-effect.ts";
import file from "../src/file.ts";

const fileUrl = "/remote.php/dav/files/alice/created-data.test.ts";
const password = "a-test/password";

/** As much of Nextcloud as is met by whom it refuses. It repeats what it was sent, and tells nobody about shares. */
async function nextcloud(t: TestContext, stored: Map<string, string>) {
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
        .verify(
          {
            id: "0-produced-1",
            step: 0,
            relationship: "urn:relationship:share",
            effect: "urn:effect:offer",
            relation: "produced",
            artifact: { id: provided.artifact, name: "created-data.test.ts" },
          },
          artifacts,
        )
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
