import { test, expect } from "@playwright/test";
test("keyboard menu restores focus and preserves the other file control when a sibling changes", async ({
  page,
}) => {
  await page.goto("/");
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
  await page.goto("/");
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

for (const url of ["/", "/active-descendant/"]) {
  test(
    "context menu boundaries, typeahead, disabled command, submenu and Tab " +
      url,
    async ({ page }) => {
      await page.goto(url + "#Archive");
      // Populate Archive by ordinary UI before exercising its disabled destination command.
      await page
        .getByRole("treeitem", { name: "Documents", exact: true })
        .click();
      const trigger = page.getByRole("button", {
        name: "Actions for Notes.txt",
      });
      await trigger.click();
      await page.getByRole("menuitem", { name: "Move", exact: true }).click();
      await page
        .getByRole("menuitem", { name: "Move to Archive", exact: true })
        .click();
      await page
        .getByRole("treeitem", { name: "Archive", exact: true })
        .click();
      await trigger.press("ArrowUp");
      const menu = page.getByRole("menu", {
        name: "Actions for Notes.txt",
        exact: true,
      });
      async function active(name: string) {
        const item = menu.getByRole("menuitem", { name, exact: true });
        if (url === "/active-descendant/") {
          await expect(menu).toBeFocused();
          await expect(menu).toHaveAttribute(
            "aria-activedescendant",
            (await item.getAttribute("id"))!,
          );
        } else await expect(item).toBeFocused();
      }
      await active("Delete");
      await page.keyboard.press("ArrowDown");
      await active("Details");
      await page.keyboard.press("ArrowUp");
      await active("Delete");
      await page.keyboard.press("Home");
      await active("Details");
      await page.keyboard.press("m");
      await active("Move");
      await page.keyboard.press("ArrowRight");
      const submenu = page.getByRole("menu", { name: "Move", exact: true });
      await page.keyboard.press("End");
      await expect(
        submenu.getByRole("menuitem", { name: "Move to Archive" }),
      ).toHaveAttribute("aria-disabled", "true");
      if (url === "/active-descendant/") {
        await expect(submenu).toBeFocused();
        await expect(submenu).toHaveAttribute(
          "aria-activedescendant",
          (await submenu
            .getByRole("menuitem", { name: "Move to Archive" })
            .getAttribute("id"))!,
        );
      }
      await page.keyboard.press("Enter");
      await expect(submenu).toBeVisible();
      await page.keyboard.press("Escape");
      await active("Move");
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      await trigger.press("ArrowDown");
      await page.keyboard.press("Shift+Tab");
      await expect(menu).toBeHidden();
      await expect(
        page.getByRole("checkbox", { name: "Notes.txt", exact: true }),
      ).toBeFocused();
      await trigger.click();
      await page.getByRole("heading", { name: "Files", exact: true }).click();
      await expect(menu).toBeHidden();
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
    },
  );
}

test("navigation menu uses real links, wrapping, typeahead and keyboard activation", async ({
  page,
}) => {
  await page.goto("/");
  const trigger = page.getByRole("button", {
    name: "Go to folder",
    exact: true,
  });
  await trigger.press("ArrowDown");
  const menu = page.getByRole("menu", { name: "Go to folder" });
  const docs = menu.getByRole("menuitem", { name: "Documents", exact: true });
  await expect(docs).toBeFocused();
  await expect(docs).toHaveAttribute("href", "#Documents");
  await page.keyboard.press("ArrowUp");
  await expect(
    menu.getByRole("menuitem", {
      name: "Documents/Research/Drafts",
      exact: true,
    }),
  ).toBeFocused();
  await page.keyboard.press("Home");
  await page.keyboard.press("m");
  await expect(
    menu.getByRole("menuitem", { name: "Media", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Media");
  await expect(menu).toBeHidden();
  await trigger.press("Space");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});
