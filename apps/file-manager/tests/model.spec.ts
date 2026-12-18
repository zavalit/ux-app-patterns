import { test, expect } from "@playwright/test";
import { node, messageFor } from "../../../tests/model";

test("nested UJG collections, invocation and accessible relations correspond to actual controls", async ({
  page,
}) => {
  const folder = node("file-manager", "graph", "folder");
  expect(folder.type).toBe("CompositeState");
  expect(folder.subjourneys).toEqual([
    expect.objectContaining({
      id: node("file-manager", "graph", "contents").id,
    }),
  ]);
  expect(node("file-manager", "graph", "folder-files").memberState).toBe(
    node("file-manager", "graph", "file").id,
  );
  expect(node("file-manager", "graph", "invoke-create").type).toBe(
    "InvokingTransition",
  );
  expect(node("file-manager", "graph", "invoke-create").toEntry).toBe(
    node("file-manager", "graph", "entry-create-folder").id,
  );
  expect(node("file-manager", "graph", "commit-move").to).toBe(
    node("file-manager", "graph", "move-committed").id,
  );
  expect(node("file-manager", "graph", "move-cancel-return").fromExit).toBe(
    node("file-manager", "graph", "move-cancelled").id,
  );
  await page.goto("/");
  const docs = page.getByRole("region", { name: "Documents files" });
  await docs.getByRole("checkbox", { name: "Notes.txt", exact: true }).check();
  await expect(
    docs.getByRole("checkbox", { name: "Report.pdf", exact: true }),
  ).not.toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Select all on this page" }),
  ).toBeChecked({ indeterminate: true });
  expect(
    node("file-manager", "observability", "feature-mixed-selection-checked")
      .accessibleFeatureValue,
  ).toBe("mixed");
  const trigger = docs.getByRole("button", { name: "Actions for Report.pdf" });
  await trigger.click();
  const menu = page.getByRole("menu", { name: "Actions for Report.pdf" });
  await expect(trigger).toHaveAttribute(
    "aria-controls",
    (await menu.getAttribute("id"))!,
  );
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  const relation = node(
    "file-manager",
    "observability",
    "relation-report-actions-controls",
  );
  expect(relation.accessibleRelationType).toBe("controls");
  expect(relation.targetLocator).toBe(
    node("file-manager", "observability", "locator-report-menu").id,
  );
  await page.keyboard.press("Escape");
  const create = page.getByRole("button", { name: "New folder" });
  await create.click();
  const form = page.getByRole("dialog");
  expect(
    node("file-manager", "observability", "locator-folder-name").role,
  ).toBe("dialog");
  await form.getByRole("textbox", { name: "Name", exact: true }).fill("Review");
  const commit = node(
    "file-manager",
    "observability",
    "locator-cmd-commit-create",
  );
  expect(messageFor("file-manager", commit)).toBe("Create");
  await form.getByRole("button", { name: "Create", exact: true }).click();
  await expect(create).toBeFocused();
  await expect(
    page.getByRole("treeitem", { name: "Review", exact: true }),
  ).toBeVisible();
  await page.getByRole("treeitem", { name: "Review", exact: true }).click();
  const created = page.getByRole("region", { name: "Documents/Review files" });
  await expect(created).toBeVisible();
  expect(node("file-manager", "observability", "locator-folder").role).toBe(
    "region",
  );
  expect(
    node("file-manager", "observability", "locator-folder").contextLocators,
  ).toEqual([node("file-manager", "observability", "locator-main").id]);
});
