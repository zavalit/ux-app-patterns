import { test, expect } from "@playwright/test";
test("keyboard menu restores focus and preserves the other file control when a sibling changes", async ({
  page,
}) => {
  await page.goto(
    "/iframe.html?id=applications-file-manager--documents&viewMode=story",
  );
  const menu = page.getByRole("button", { name: "Actions for Report.pdf" });
  // Local widget precondition. All activation and navigation below use the keyboard.
  await menu.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Details" })).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.getByRole("menuitem", { name: "Delete" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  const other = page.getByRole("checkbox", { name: "Notes.txt" });
  await other.focus();
  await page.keyboard.press("Space");
  await expect(other).toBeChecked();
  await expect(other).toBeFocused();
  const before = await other.elementHandle();
  await page.keyboard.press("Space");
  expect(
    await other.evaluate((node, original) => node === original, before),
  ).toBe(true);
  await menu.click();
  await page.getByRole("menuitem", { name: /^Move/ }).click();
  await page.getByRole("menuitem", { name: "Choose destination…" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(menu).toBeFocused();
});

test("removing a sibling from search results preserves the focused file", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto(
    "/iframe.html?id=applications-file-manager--documents&viewMode=story",
  );
  await page.clock.pauseAt(new Date(Date.now() + 10000));
  await page.getByRole("searchbox", { name: "Search files" }).fill("Notes");
  const notes = page.getByRole("checkbox", { name: "Notes.txt" });
  await notes.focus();
  const before = await notes.elementHandle();
  await page.clock.runFor(250);
  await expect(page.getByRole("checkbox", { name: "Report.pdf" })).toHaveCount(
    0,
  );
  await expect(notes).toBeFocused();
  expect(
    await notes.evaluate((node, original) => node === original, before),
  ).toBe(true);
});
