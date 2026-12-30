// What a preparation must never do is destroy data that it did not create, or state a password. No journey would
// tell. The live suites show everything else.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import share from "../src/federated-share.ts";
import file from "../src/file.ts";

const fileUrl = "/remote.php/dav/files/alice/created-data.test.ts";
const password = "a-test/password";
const federationAddress = "http://cloud.example";

/** As much of Nextcloud as is met by whom it refuses. It repeats what it was sent, and refuses every share. */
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
    alice: {
      url,
      user: "alice",
      password,
      federationAddress,
      federatedId: "alice@http://cloud.example",
    },
    bob: {
      url,
      user: "bob",
      password,
      federationAddress,
      federatedId: "bob@http://cloud.example",
    },
  };
}

const suiteDirectory = import.meta.dirname;

const thisFile = file.create({
  suiteDirectory,
  options: { source: "./created-data.test.ts" },
});

const shared = share.create({
  suiteDirectory,
  options: { expectedState: "pending", permissions: ["read"] },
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

test("a 403 leaves open whether a share was made, its error repeats nothing of the answer, and the file is removed", async (t) => {
  const stored = new Map<string, string>();
  const { requests, directory, artifacts, alice, bob } = await nextcloud(
    t,
    stored,
  );
  const outcome = await thisFile(
    { inputs: { owner: alice }, artifacts },
    (created) =>
      shared({ inputs: { file: created, recipient: bob }, artifacts }, nothing),
  );
  assert.ok(outcome.kind === "provided");
  assert.deepEqual(outcome.releaseErrors, []);
  assert.ok(outcome.result.kind === "not-provided");
  assert.match(
    outcome.result.error.message,
    /^It is uncertain whether sharing \S+ of alice at \S+ with bob@http:\/\/cloud\.example succeeded, and .* may be left: \S+ answers 403 \(OCS 996\)$/,
  );
  assert.equal(outcome.result.error.cause, undefined);
  assert.deepEqual(readdirSync(directory), []);
  assert.deepEqual([...stored], []);
  assert.deepEqual(requests, [
    `PUT ${fileUrl}`,
    "POST /ocs/v2.php/apps/files_sharing/api/v1/shares",
    `DELETE ${fileUrl}`,
  ]);
});
