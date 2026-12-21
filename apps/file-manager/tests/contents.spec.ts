import { test, expect, type Page } from "@playwright/test";

// The listing shows the current folder's own contents: immediate child folders and its files.
const contents = (page: Page, folder: string) =>
  page.getByRole("region", { name: folder + " contents" });
const rows = (page: Page, folder: string) =>
  contents(page, folder).getByRole("listitem");
/** The accessible names of the listed rows, in order. */
const names = (page: Page, folder: string) => () =>
  rows(page, folder).evaluateAll((items) =>
    items.map((item) => item.getAttribute("aria-label")),
  );

test("a folder lists its immediate child folders and its own files only", async ({
  page,
}) => {
  await page.goto("/#Documents");
  await expect
    .poll(names(page, "Documents"))
    .toEqual(["Research", "Notes.txt", "Report.pdf"]);
  await expect(
    contents(page, "Documents").getByRole("listitem", { name: "Research" }),
  ).toContainText("Folder");
  // Research's Drafts folder and Research's own files are not Documents contents.
  await expect(
    contents(page, "Documents").getByRole("listitem", { name: "Drafts" }),
  ).toHaveCount(0);
  await expect(rows(page, "Documents")).toHaveCount(3);
});

for (const url of [
  "/",
  "/declared-tree/",
  "/navigation-tree/",
  "/active-descendant/",
])
  test(
    "a folder row opens the same folder as the tree " + url,
    async ({ page }) => {
      await page.goto(url + "#Documents");
      const row = contents(page, "Documents").getByRole("listitem", {
        name: "Research",
        exact: true,
      });
      // Folder rows navigate; they offer no selection or file actions.
      await expect(row.getByRole("checkbox")).toHaveCount(0);
      await expect(row.getByRole("button")).toHaveCount(0);
      const link = row.getByRole("link", { name: "Research", exact: true });
      await link.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        "Research",
      );
      await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
      await expect(
        page.getByRole("treeitem", { name: "Research", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect
        .poll(names(page, "Documents/Research"))
        .toEqual(["Drafts", "Analysis.pdf", "Interviews.txt"]);
    },
  );

test("search covers folders; type filters keep matching files only", async ({
  page,
}) => {
  await page.goto("/#Documents");
  const region = contents(page, "Documents");
  await region
    .getByRole("searchbox", { name: "Search this folder" })
    .fill("res");
  await expect.poll(names(page, "Documents")).toEqual(["Research"]);
  await expect(
    region.getByRole("status", { name: "Search results" }),
  ).toHaveText("1 match in Documents");
  await region.getByRole("button", { name: "Clear search" }).click();
  await region
    .getByRole("combobox", { name: "Type", exact: true })
    .selectOption("Text");
  await expect.poll(names(page, "Documents")).toEqual(["Notes.txt"]);
  await region
    .getByRole("combobox", { name: "Type", exact: true })
    .selectOption("All");
  await region
    .getByRole("combobox", { name: "Sort by name" })
    .selectOption("false");
  // Folders precede files in either order.
  await expect
    .poll(names(page, "Documents"))
    .toEqual(["Research", "Report.pdf", "Notes.txt"]);
});

test("select all selects the visible files and never a folder row", async ({
  page,
}) => {
  await page.goto("/#Documents");
  const region = contents(page, "Documents");
  await region
    .getByRole("checkbox", { name: "Select all files on this page" })
    .check();
  await expect(
    region.getByRole("status").filter({ hasText: /selected/ }),
  ).toHaveText("2 selected in this folder");
  await expect(
    region.getByRole("checkbox", { name: "Notes.txt" }),
  ).toBeChecked();
  await expect(
    region.getByRole("checkbox", { name: "Report.pdf" }),
  ).toBeChecked();
});

test("pagination counts folder and file rows together", async ({ page }) => {
  await page.goto("/#Documents");
  const region = contents(page, "Documents");
  // Two more child folders make five rows: one full page and one more.
  for (const name of ["Alpha", "Beta"]) {
    await region.getByRole("button", { name: "New folder" }).click();
    await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Create", exact: true })
      .click();
  }
  await expect
    .poll(names(page, "Documents"))
    .toEqual(["Alpha", "Beta", "Research", "Notes.txt"]);
  await expect(region.getByText("Page 1", { exact: true })).toBeVisible();
  await region.getByRole("button", { name: "Next page" }).click();
  await expect.poll(names(page, "Documents")).toEqual(["Report.pdf"]);
});

test("empty folder, empty result, pending search and populated result are distinct", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/#Documents");
  const region = contents(page, "Documents");
  const search = region.getByRole("searchbox", { name: "Search this folder" });
  // Pending: the established rows stay, marked busy; nothing claims emptiness.
  await search.fill("zzz");
  await expect(
    region.getByRole("status", { name: "Search progress" }),
  ).toBeVisible();
  await expect(region.getByRole("list", { name: "Contents" })).toHaveAttribute(
    "aria-busy",
    "true",
  );
  await expect(
    region.getByText(/matches the search|This folder is empty/),
  ).toHaveCount(0);
  // Established empty result.
  await page.clock.runFor(250);
  await expect(region.getByRole("list", { name: "Contents" })).toHaveCount(0);
  await expect(
    region.getByText("Nothing in this folder matches the search."),
  ).toBeVisible();
  await expect(region.getByText("This folder is empty")).toHaveCount(0);
  // Populated result.
  await search.fill("Notes");
  await page.clock.runFor(250);
  await expect.poll(names(page, "Documents")).toEqual(["Notes.txt"]);
  await expect(
    region.getByRole("list", { name: "Contents" }),
  ).not.toHaveAttribute("aria-busy", "true");
  // A genuinely empty folder says so, even with a query.
  await page.goto("/#" + encodeURIComponent("Documents/Research/Drafts"));
  const drafts = contents(page, "Documents/Research/Drafts");
  await expect(drafts.getByText("This folder is empty")).toBeVisible();
  await drafts.getByRole("searchbox").fill("x");
  await page.clock.runFor(250);
  await expect(drafts.getByText("This folder is empty")).toBeVisible();
  await expect(drafts.getByText(/matches the search/)).toHaveCount(0);
});

test("file row metadata reads as separate words", async ({ page }) => {
  await page.goto("/#Documents");
  await expect(
    contents(page, "Documents").getByRole("listitem", { name: "Report.pdf" }),
  ).toMatchAriaSnapshot(`
    - listitem "Report.pdf":
      - checkbox "Report.pdf"
      - text: Report.pdf PDF 24 KB
      - button "Actions for Report.pdf"
  `);
});

test("paging while a search is pending still shows the new result from its first page", async ({
  page,
}) => {
  // Paused time keeps the search pending until the test advances it.
  await page.clock.install({ time: new Date("2026-01-01T09:00:00") });
  await page.goto("/#Media");
  await page.clock.pauseAt(new Date("2026-01-01T09:00:10"));
  const region = contents(page, "Media");
  await expect(region.getByText("Page 1", { exact: true })).toBeVisible();
  await region
    .getByRole("searchbox", { name: "Search this folder" })
    .fill("Summary");
  // The previous result is still shown and can be paged before the search completes.
  await region.getByRole("button", { name: "Next page" }).click();
  await expect(region.getByText("Page 2", { exact: true })).toBeVisible();
  await page.clock.runFor(250);
  await expect(
    region.getByRole("status", { name: "Search results" }),
  ).toHaveText("1 match in Media");
  await expect.poll(names(page, "Media")).toEqual(["Summary.pdf"]);
  await expect(region.getByRole("button", { name: "Next page" })).toHaveCount(
    0,
  );
});
