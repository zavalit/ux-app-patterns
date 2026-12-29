// What a fixture must never do is destroy data that it did not create, and no journey would tell. The live suites
// show everything else.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import fixture from "../src/pending-share.ts";

const document = "pending-share.test.ts";
const documentUrl = `/remote.php/dav/files/alice/${document}`;
const password = "a-test-password";

/** As much of Nextcloud as a fixture meets that is refused. It serves both accounts, and refuses every share. */
async function nextcloud(t: TestContext, stored: Map<string, string>) {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    const { method, headers } = request;
    const { pathname } = new URL(String(request.url), "http://localhost");
    const url = `http://${headers.host}`;
    const etag = stored.get(pathname);
    const answer = (status: number, body = "", more = {}) =>
      request
        .resume()
        .on("end", () => response.writeHead(status, more).end(body));
    if (method !== "GET" && method !== "HEAD")
      requests.push(`${method} ${pathname}`);
    if (pathname === "/ocm-provider/")
      return answer(
        200,
        JSON.stringify({ enabled: true, endPoint: `${url}/ocm` }),
      );
    if (pathname.endsWith("/remote_shares/pending"))
      return answer(200, JSON.stringify({ ocs: { data: [] } }));
    if (method === "HEAD") return answer(etag === undefined ? 404 : 200);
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
    return answer(
      403,
      JSON.stringify({ ocs: { meta: { message: `Not with ${password}` } } }),
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/`, requests };
}

async function prepare(t: TestContext, stored: Map<string, string>) {
  const { url, requests } = await nextcloud(t, stored);
  const path = mkdtempSync(join(tmpdir(), "pending-share-"));
  t.after(() => rmSync(path, { recursive: true }));
  const party = (user: string) => ({ application: "one", user, password });
  const outcome = await fixture.create({
    suiteDirectory: import.meta.dirname,
    options: {
      document: `./${document}`,
      sharer: party("alice"),
      recipient: party("bob"),
    },
  })({ inputs: { applications: { one: { url } } }, artifacts: { path } }, () =>
    Promise.reject(new Error("Nothing may depend on it")),
  );
  assert.deepEqual(readdirSync(path), []);
  assert.equal(outcome.kind, "not-provided");
  return {
    requests,
    message: outcome.kind === "not-provided" ? outcome.error.message : "",
  };
}

test("a document that the sharer already has is refused and kept", async (t) => {
  const stored = new Map([[documentUrl, '"theirs"']]);
  const { requests, message } = await prepare(t, stored);
  assert.match(
    message,
    /^creating pending-share\.test\.ts .* was refused: it answers 412$/,
  );
  assert.deepEqual([...stored], [[documentUrl, '"theirs"']]);
  assert.deepEqual(requests, [`PUT ${documentUrl}`]);
});

test("a 403 leaves open whether the share was made, its reason states no password, and the document is removed again", async (t) => {
  const stored = new Map<string, string>();
  const { requests, message } = await prepare(t, stored);
  assert.match(
    message,
    /^It is uncertain whether sharing pending-share\.test\.ts .* succeeded, and the share .* may be left: it answers 403, Not with \*\*\*$/,
  );
  assert.deepEqual([...stored], []);
  assert.deepEqual(requests, [
    `PUT ${documentUrl}`,
    "POST /ocs/v2.php/apps/files_sharing/api/v1/shares",
    `DELETE ${documentUrl}`,
  ]);
});
