import { node, messageFor } from "../../../tests/model";
import { test, expect } from "@playwright/test";
test("background completion preserves the selected chat, draft and focus", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/");
  await page.clock.pauseAt(new Date(Date.now() + 10000));
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Compare the photographs");
  await page.getByRole("button", { name: "Send message" }).click();
  await page.clock.runFor(350);
  await expect(page.getByRole("article", { name: "Answer 1" })).toContainText(
    "streaming",
  );
  await page.getByRole("button", { name: "Research notes" }).click();
  await prompt.fill("Unsent notes");
  await page.clock.runFor(900);
  await expect(prompt).toBeFocused();
  await expect(prompt).toHaveValue("Unsent notes");
  await expect(page.getByRole("log")).toContainText("Ask about");
  await page.getByRole("button", { name: /Apollo archive · Unread/ }).click();
  const answer = page.getByRole("article", { name: "Answer 1" });
  await expect(answer).toContainText("complete");
  await answer.getByLabel("Compare photographs").selectOption("Moon");
  await expect(answer.getByRole("link")).toHaveCount(1);
  await answer.getByRole("link", { name: "Lunar surface" }).click();
  await expect(
    page.getByRole("heading", { name: "Archive record" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Return to answer" }).click();
  await expect(
    answer.getByRole("link", { name: "Lunar surface" }),
  ).toBeFocused();
  await answer.getByRole("button", { name: /Preview Earthrise/ }).click();
  await page.keyboard.press("Escape");
  await expect(
    answer.getByRole("button", { name: /Preview Earthrise/ }),
  ).toBeFocused();
  const branch = node("ai-chat", "observability", "locator-cmd-explain");
  expect(branch.role).toBe("button");
  expect(messageFor("ai-chat", branch)).toBe("Explain Earthrise");
  expect(branch.contextLocators).toEqual([
    node("ai-chat", "observability", "locator-answer").id,
  ]);
  await answer.getByRole("button", { name: "Explain Earthrise" }).click();
  await page.clock.runFor(1100);
  await expect(page.getByRole("article", { name: "Answer 2" })).toContainText(
    "Earthrise frames",
  );
  await answer.getByRole("button", { name: "Compare missions" }).click();
  await page.clock.runFor(1100);
  await expect(page.getByRole("article", { name: "Answer 3" })).toContainText(
    "Apollo 8 orbited",
  );
  await page.getByRole("button", { name: "Research notes" }).click();
  await expect(prompt).toHaveValue("Unsent notes");
});
test("failure, retry and stop are distinct response outcomes", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/?fixture=retry");
  await page.clock.pauseAt(new Date(Date.now() + 10000));
  await page.getByRole("textbox", { name: "Message" }).fill("Find Earthrise");
  await page.getByRole("button", { name: "Send message" }).click();
  await page.clock.runFor(400);
  await expect(page.getByRole("article")).toContainText("failed");
  await page.getByRole("button", { name: "Retry answer" }).click();
  await page.getByRole("button", { name: "Stop generation" }).click();
  await page.clock.runFor(1500);
  await expect(page.getByRole("article")).toContainText("stopped");
});
