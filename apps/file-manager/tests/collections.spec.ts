import { test, expect } from "@playwright/test";

test("nested context, search loading/results/clear, filter and sort", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/#Documents%2FResearch");
  const region = page.getByRole("region", {
    name: "Documents/Research contents",
  });
  const tree = page.getByRole("tree", { name: "Folders" });
  await expect(
    tree.getByRole("treeitem", { name: "Research", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  const search = page.getByRole("searchbox", { name: "Search this folder" });
  await search.fill("Analysis");
  await expect(
    page.getByRole("status").filter({ hasText: "Searching…" }),
  ).toBeVisible();
  await page.clock.runFor(200);
  await expect(region.getByRole("listitem")).toHaveCount(1);
  await region
    .getByRole("button", { name: "Actions for Analysis.pdf" })
    .click();
  await page.getByRole("menuitem", { name: "Details", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "12 KB · Documents/Research",
  );
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(
    region.getByRole("button", { name: "Actions for Analysis.pdf" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Clear search" }).click();
  await page.clock.runFor(200);
  await page
    .getByRole("combobox", { name: "Type", exact: true })
    .selectOption("Text");
  await expect(region.getByRole("listitem")).toHaveText(/Interviews.txt/);
  await page
    .getByRole("combobox", { name: "Type", exact: true })
    .selectOption("All");
  await page
    .getByRole("combobox", { name: "Sort by name" })
    .selectOption("false");
  // Folders precede files in either order.
  await expect(region.getByRole("listitem").first()).toHaveAccessibleName(
    "Drafts",
  );
  await expect(region.getByRole("listitem").nth(1)).toHaveAccessibleName(
    "Interviews.txt",
  );
  await search.fill("nothing");
  await page.clock.runFor(200);
  await expect(
    region.getByText(/^Nothing in this folder matches/),
  ).toBeVisible();
  await tree
    .getByRole("treeitem", { name: "Research", exact: true })
    .press("ArrowRight");
  await tree.getByRole("treeitem", { name: "Drafts", exact: true }).click();
  await expect(page.getByText("This folder is empty")).toBeVisible();
  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Research" })
    .click();
  await expect(region.getByRole("listitem")).toHaveCount(3);
});

test("mixed selection recalls partial selection and bulk move/delete can cancel or commit", async ({
  page,
}) => {
  await page.goto("/");
  const all = page.getByRole("checkbox", {
    name: "Select all files on this page",
  });
  const notes = page.getByRole("checkbox", { name: "Notes.txt", exact: true });
  await notes.press("Space");
  await expect(all).toBeChecked({ indeterminate: true });
  await all.press("Space");
  await expect(all).toBeChecked();
  await all.press("Space");
  await expect(notes).not.toBeChecked();
  await all.press("Space");
  await expect(notes).toBeChecked();
  await expect(all).toBeChecked({ indeterminate: true });
  await all.press("Space");
  const move = page.getByRole("button", { name: "Move selected" });
  await move.click();
  await page
    .getByRole("combobox", { name: "Destination" })
    .selectOption("Archive");
  await page.keyboard.press("Escape");
  await expect(move).toBeFocused();
  await expect(page.getByRole("listitem")).toHaveCount(3);
  await move.click();
  await page
    .getByRole("combobox", { name: "Destination" })
    .selectOption("Archive");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Move", exact: true })
    .click();
  // Documents keeps its Research folder, so it is not empty.
  await expect(page.getByRole("listitem")).toHaveCount(1);
  await expect(
    page.getByRole("listitem", { name: "Research", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("This folder is empty")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await page.getByRole("treeitem", { name: "Archive", exact: true }).click();
  await all.check();
  await page.getByRole("button", { name: "Delete selected" }).click();
  const alert = page.getByRole("alertdialog");
  await expect(alert).toHaveAccessibleDescription(
    /Delete 2 files from Archive/,
  );
  await expect(alert.getByRole("button", { name: "Cancel" })).toBeFocused();
  await alert.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("This folder is empty")).toBeVisible();
  await page.getByRole("button", { name: "Undo delete" }).click();
  await expect(page.getByRole("listitem")).toHaveCount(2);
});

test("invalid names and move conflicts preserve collection identity", async ({
  page,
}) => {
  await page.goto("/");
  // Give Research a file named Report.pdf through the application, so moving there conflicts.
  await page
    .getByRole("region", { name: "Documents contents" })
    .getByRole("link", { name: "Research", exact: true })
    .click();
  await page.getByRole("button", { name: "Actions for Analysis.pdf" }).click();
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("Report.pdf");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Rename", exact: true })
    .click();
  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Documents" })
    .click();
  await page.getByRole("button", { name: "Actions for Report.pdf" }).click();
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  const rename = page
    .getByRole("dialog")
    .getByRole("button", { name: "Rename", exact: true });
  for (const invalid of [" ", "bad/name", "Notes.txt"]) {
    await name.fill(invalid);
    await expect(rename).toBeDisabled();
  }
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Actions for Report.pdf" }).click();
  await page.getByRole("menuitem", { name: "Move", exact: true }).click();
  await page.getByRole("menuitem", { name: "Choose destination…" }).click();
  await page
    .getByRole("combobox", { name: "Destination" })
    .selectOption("Documents/Research");
  await expect(page.getByRole("alert")).toHaveText(/already exists/);
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Move", exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "New folder" }).click();
  await name.fill("Research");
  await expect(
    page.getByRole("button", { name: "Create", exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listitem")).toHaveCount(3);
});

test("quick moves clamp the final page and prevent duplicate names in Archive", async ({
  page,
}) => {
  await page.goto("/#Media");
  await page.getByRole("button", { name: "Next page" }).click();
  for (const name of ["Summary.pdf", "Transcript.txt"]) {
    await page.getByRole("button", { name: "Actions for " + name }).click();
    await page.getByRole("menuitem", { name: "Move", exact: true }).click();
    await page
      .getByRole("menuitem", { name: "Move to Archive", exact: true })
      .click();
  }
  await expect(page.getByRole("listitem")).toHaveCount(4);
  await expect(page.getByText("This folder is empty")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Actions for Storyboard.pdf" })
    .click();
  await page.getByRole("menuitem", { name: "Move", exact: true }).click();
  await page
    .getByRole("menuitem", { name: "Move to Archive", exact: true })
    .click();
  await page.getByRole("treeitem", { name: "Documents", exact: true }).click();
  // A Documents file renamed to an Archive name cannot be quick-moved there.
  await page.getByRole("button", { name: "Actions for Report.pdf" }).click();
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("Storyboard.pdf");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Rename", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Actions for Storyboard.pdf" })
    .click();
  await page.getByRole("menuitem", { name: "Move", exact: true }).click();
  await expect(
    page.getByRole("menuitem", { name: "Move to Archive", exact: true }),
  ).toHaveAttribute("aria-disabled", "true");
});

test("undo waits for a conflicting name to be resolved after repeated mutations", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Actions for Notes.txt" }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  async function rename(from: string, to: string) {
    await page.getByRole("button", { name: "Actions for " + from }).click();
    await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
    await page.getByRole("textbox", { name: "Name", exact: true }).fill(to);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Rename", exact: true })
      .click();
  }
  await rename("Report.pdf", "Notes.txt");
  await expect(
    page.getByRole("button", { name: "Undo delete" }),
  ).toBeDisabled();
  await expect(
    page.getByRole("status").filter({ hasText: "Cannot restore" }),
  ).toBeVisible();
  await rename("Notes.txt", "Report.pdf");
  await expect(
    page.getByRole("status").filter({ hasText: "Cannot restore" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Undo delete" }).click();
  await expect(
    page.getByRole("listitem", { name: "Notes.txt", exact: true }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("listitem", { name: "Report.pdf", exact: true }),
  ).toHaveCount(1);
});
