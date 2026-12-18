import { node, messageFor } from "../../../tests/model";
import { test, expect } from "@playwright/test";
for (const route of ["folders", "overview"] as const) {
  test("move and revisit via " + route, async ({ page }) => {
    await page.goto("/");
    const doc = page.getByRole("region", { name: "Documents files" });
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
    await report.getByRole("checkbox").check();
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
    await expect(doc.getByRole("heading", { name: "Files" })).toBeFocused();
    await page
      .getByRole("tree", { name: "Folders" })
      .getByRole("treeitem", { name: "Archive" })
      .click();
    await expect(
      page
        .getByRole("region", { name: "Archive files" })
        .getByRole("listitem", { name: "Report.pdf" }),
    ).toBeVisible();
    if (route === "overview") {
      await page.getByRole("link", { name: "Drive overview" }).click();
      await expect(page.getByRole("tree", { name: "Folders" })).toHaveCount(0);
      await page.getByRole("link", { name: "Browse files" }).click();
    } else
      await page
        .getByRole("tree", { name: "Folders" })
        .getByRole("treeitem", { name: "Documents", exact: true })
        .click();
    await expect(doc.getByRole("listitem")).toHaveCount(1);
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
