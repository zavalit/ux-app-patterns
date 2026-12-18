import test from "node:test";
import assert from "node:assert/strict";
import { freshFiles } from "../apps/file-manager/src/fixtures.ts";
import { freshChats, response } from "../apps/ai-chat/src/fixtures.ts";
import { freshAddress, total } from "../apps/checkout/src/fixtures.ts";
test("each mount receives independently mutable fixture objects", () => {
  const files = freshFiles();
  files[0].folder = "Archive";
  assert.equal(freshFiles()[0].folder, "Documents");
  const chats = freshChats();
  chats[0].turns.push({ id: 9 });
  assert.deepEqual(freshChats()[0].turns, []);
  const address = freshAddress();
  address.country = "Canada";
  assert.equal(freshAddress().country, "Germany");
});
test("checkout prices and answer branches come from deterministic domain fixtures", () => {
  assert.equal(total({ earthrise: 2, "blue-marble": 1 }), 60);
  assert.notDeepEqual(
    response("Compare missions", "Archivist", "Detailed"),
    response("Explain Earthrise", "Archivist", "Detailed"),
  );
});
