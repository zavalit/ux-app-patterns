import { test, expect } from "@playwright/test";
test("mixed selection, contextual rename, deletion, empty destination and undo", async ({
  page,
}) => {
  await page.goto("/");
  const notes = page.getByRole("checkbox", { name: "Notes.txt" }),
    all = page.getByRole("checkbox", { name: "Select all files on this page" });
  await notes.check();
  expect(await all.evaluate((e: HTMLInputElement) => e.indeterminate)).toBe(
    true,
  );
  await all.check();
  await expect(
    page.getByRole("checkbox", { name: "Report.pdf" }),
  ).toBeChecked();
  const menu = page.getByRole("button", { name: "Actions for Notes.txt" });
  await menu.click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Draft.txt");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Rename" })
    .click();
  const draft = page.getByRole("button", { name: "Actions for Draft.txt" });
  await expect(draft).toBeFocused();
  await draft.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  const sub = page.getByRole("menu", { name: "Move", exact: true });
  await expect(
    sub.getByRole("menuitem", { name: "Choose destination…" }),
  ).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(
    page.getByRole("menuitem", { name: "Move", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.getByRole("treeitem", { name: "Archive" }).click();
  await draft.click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const alert = page.getByRole("alertdialog");
  await expect(alert.getByRole("button", { name: "Cancel" })).toBeFocused();
  await alert.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("This folder is empty")).toBeVisible();
  await page.getByRole("button", { name: "Undo delete" }).click();
  await expect(draft).toBeVisible();
});
test("search, pagination, folder creation and safe keyboard skip", async ({
  page,
}) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to content" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await page.getByRole("treeitem", { name: "Media" }).click();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText("Page 2")).toBeVisible();
  const search = page.getByRole("searchbox");
  await search.fill("zzzz");
  await expect(page.getByText(/^Nothing in this folder matches/)).toBeVisible();
  await search.fill("");
  await expect(page.getByText("Page 1")).toBeVisible();
  await page.getByRole("button", { name: "New folder" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Proofs");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("treeitem", { name: "Media" }).press("ArrowRight");
  await expect(page.getByRole("treeitem", { name: "Proofs" })).toBeVisible();
  const meter = page.getByRole("meter", { name: "Storage" });
  await expect(meter).toBeVisible();
  expect(
    await meter.evaluate(
      (m: HTMLMeterElement) => m.value > m.min && m.value < m.max,
    ),
  ).toBe(true);
});
test("last-row submenu stays visible and operable on a narrow screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 680 });
  await page.goto("/#Media");
  const last = page
    .getByRole("list", { name: "Contents", exact: true })
    .getByRole("listitem")
    .last()
    .getByRole("button");
  await last.click();
  await page.getByRole("menuitem", { name: "Move", exact: true }).click();
  const option = page.getByRole("menuitem", { name: "Choose destination…" });
  await expect(option).toBeInViewport({ ratio: 1 });
  expect(
    await option.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(
        document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
      );
    }),
  ).toBe(true);
  await expect(page).toHaveScreenshot("last-file-submenu.png");
  await option.click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("keyboard path from skip link through contextual move and destination visit", async ({
  page,
}) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to content" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  for (const control of [
    page.getByRole("treeitem", { name: "Documents", exact: true }),
    page
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("link", { name: "My drive" }),
    page.getByRole("button", { name: "New folder" }),
    page.getByRole("searchbox", { name: "Search this folder" }),
    page.getByRole("combobox", { name: "Type", exact: true }),
    page.getByRole("combobox", { name: "Sort by name" }),
    page.getByRole("checkbox", { name: "Select all files on this page" }),
    page
      .getByRole("region", { name: "Documents contents" })
      .getByRole("link", { name: "Research", exact: true }),
    page.getByRole("checkbox", { name: "Notes.txt", exact: true }),
  ]) {
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
  }
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Actions for Notes.txt" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("checkbox", { name: "Report.pdf", exact: true }),
  ).not.toBeChecked();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Actions for Report.pdf" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("menuitem", { name: "Details", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(
    page.getByRole("menuitem", { name: "Choose destination…" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("combobox", { name: "Destination" }),
  ).toBeFocused();
  await expect(page.getByRole("combobox", { name: "Destination" })).toHaveValue(
    "Archive",
  );
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Move", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(
    page.getByRole("checkbox", { name: "Notes.txt", exact: true }),
  ).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("treeitem", { name: "Documents", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("a");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("treeitem", { name: "Archive", exact: true }),
  ).toBeFocused();
  await expect(
    page
      .getByRole("region", { name: "Archive contents" })
      .getByRole("listitem", { name: "Report.pdf" }),
  ).toBeVisible();
});
