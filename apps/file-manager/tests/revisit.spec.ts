import { node, messageFor } from "../../../tests/model";
import { test, expect } from "@playwright/test";
for (const route of ["folders", "overview"] as const) {
  test("move and revisit via " + route, async ({ page }) => {
    await page.goto("/");
    const doc = page.getByRole("region", { name: "Documents contents" });
    const tree = page.getByRole("tree", { name: "Folders" });
    const originalTree = await tree.elementHandle();
    const meter = page.getByRole("meter", { name: "Storage" });
    const originalMeter = await meter.elementHandle();
    const storage = await meter.getAttribute("value");
    const folderCollection = node("file-manager", "graph", "folders");
    expect(folderCollection.memberState).toBe(
      node("file-manager", "graph", "folder").id,
    );
    expect(node("file-manager", "graph", "open-folder").from).toBe(
      folderCollection.memberState,
    );
    expect(node("file-manager", "graph", "open-folder").to).toBe(
      folderCollection.memberState,
    );
    expect(node("file-manager", "graph", "leave-browser").from).toBe(
      node("file-manager", "graph", "browser").id,
    );
    expect(node("file-manager", "graph", "reenter-browser").toEntry).toBe(
      node("file-manager", "graph", "entry-browse").id,
    );
    const moveModel = node(
      "file-manager",
      "observability",
      "locator-cmd-commit-move",
    );
    expect(moveModel.role).toBe("button");
    expect(messageFor("file-manager", moveModel)).toBe("Move");
    expect(moveModel.contextLocators).toEqual([
      node("file-manager", "observability", "locator-destination").id,
    ]);
    const origin = node(
      "file-manager",
      "observability",
      "locator-report-in-documents",
    );
    expect(origin.contextLocators).toEqual([
      node("file-manager", "observability", "locator-documents").id,
    ]);
    expect(messageFor("file-manager", origin)).toBe("Report.pdf");
    expect(node("file-manager", "graph", "commit-move").effect).toBe(
      node("file-manager", "effect", "membership-change").id,
    );
    const report = doc.getByRole("listitem", { name: "Report.pdf" });
    await doc.getByRole("checkbox", { name: "Notes.txt" }).check();
    await expect(report.getByRole("checkbox")).not.toBeChecked();
    await report.getByRole("button").click();
    await page.getByRole("menuitem", { name: /^Move/, exact: true }).click();
    await page.getByRole("menuitem", { name: "Choose destination…" }).click();
    await page
      .getByRole("combobox", { name: "Destination" })
      .selectOption("Archive");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Move", exact: true })
      .click();
    await expect(report).toHaveCount(0);
    await expect(
      doc.getByRole("checkbox", { name: "Notes.txt" }),
    ).toBeChecked();
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    await page
      .getByRole("tree", { name: "Folders" })
      .getByRole("treeitem", { name: "Archive" })
      .click();
    await expect(
      page
        .getByRole("region", { name: "Archive contents" })
        .getByRole("listitem", { name: "Report.pdf" }),
    ).toBeVisible();
    expect(
      await meter.evaluate((el, original) => el === original, originalMeter),
    ).toBe(true);
    await expect(meter).toHaveAttribute("value", storage!);
    if (route === "overview") {
      await page.getByRole("link", { name: "Drive overview" }).click();
      await expect(page.getByRole("tree", { name: "Folders" })).toHaveCount(0);
      await page.getByRole("link", { name: "Browse files" }).click();
      expect(
        await tree.evaluate((el, original) => el === original, originalTree),
      ).toBe(false);
    } else
      await page
        .getByRole("tree", { name: "Folders" })
        .getByRole("treeitem", { name: "Documents", exact: true })
        .click();
    if (route === "folders")
      expect(
        await tree.evaluate((el, original) => el === original, originalTree),
      ).toBe(true);
    await expect(doc.getByRole("listitem")).toHaveCount(2);
    await expect(
      doc.getByRole("listitem", { name: "Notes.txt" }),
    ).toBeVisible();
  });
}
test("active descendant menu exposes the focused command", async ({ page }) => {
  await page.goto("/active-descendant/");
  const trigger = page.getByRole("button", { name: "Actions for Notes.txt" });
  await trigger.press("ArrowUp");
  const menu = page.getByRole("menu");
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute(
    "aria-activedescendant",
    (await page.getByRole("menuitem", { name: "Delete" }).getAttribute("id"))!,
  );
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("single-file move cancellation, Back/Forward and obsolete searches preserve data", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/");
  await page.getByRole("button", { name: "Actions for Report.pdf" }).click();
  await page.getByRole("menuitem", { name: "Move", exact: true }).click();
  await page.getByRole("menuitem", { name: "Choose destination…" }).click();
  await page
    .getByRole("combobox", { name: "Destination" })
    .selectOption("Archive");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Actions for Report.pdf" }),
  ).toBeFocused();
  await page
    .getByRole("searchbox", { name: "Search this folder" })
    .fill("Report");
  await page.getByRole("treeitem", { name: "Archive", exact: true }).click();
  await page.clock.runFor(250);
  await expect(page.getByText("This folder is empty")).toBeVisible();
  await expect(
    page.getByRole("searchbox", { name: "Search this folder" }),
  ).toHaveValue("");
  await page.goBack();
  await expect(page.getByRole("listitem")).toHaveCount(3);
  await page.goForward();
  await expect(page.getByText("This folder is empty")).toBeVisible();
});
