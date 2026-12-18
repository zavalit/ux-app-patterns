import { node, messageFor } from "../../../tests/model";
import { test, expect } from "@playwright/test";
test("save and cancel retain the surrounding document and notification contexts", async ({
  page,
}) => {
  await page.goto("/#inventory");
  const alert = page.getByRole("complementary", { name: "Notifications" });
  await expect(
    page.getByRole("heading", { name: "Seed inventory" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit document" }).click();
  await page.getByLabel("Document text").fill("New inventory");
  await page.getByRole("button", { name: "Cancel edit" }).click();
  await expect(page.getByRole("article", { name: "Preview" })).toContainText(
    "Pea",
  );
  await page.getByRole("button", { name: "Edit document" }).click();
  await page.getByLabel("Document text").fill("Confirmed");
  const save = node("workspace", "observability", "locator-cmd-save");
  expect(save.role).toBe("button");
  expect(messageFor("workspace", save)).toBe("Save changes");
  expect(node("workspace", "graph", "save").effect).toBe(
    node("workspace", "effect", "revision").id,
  );
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("article", { name: "Preview" })).toHaveText(
    "Confirmed",
  );
  await page.getByRole("tab", { name: "Details" }).press("ArrowRight");
  await expect(page.getByRole("tabpanel")).toHaveText("Saved revisions: 1");
  await expect(alert).toContainText("Seed review");
  const splitter = page.getByRole("separator", { name: "Documents" });
  await splitter.press("Enter");
  await expect(
    page.getByRole("complementary", { name: "Documents" }),
  ).toBeHidden();
  await splitter.press("Enter");
  await expect(splitter).toHaveAttribute("aria-valuenow", "28");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const about = page.getByRole("button", { name: "About preview settings" });
  await about.click();
  await expect(
    page.getByRole("dialog", { name: "Preview settings", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(about).toBeFocused();
  await page.getByRole("button", { name: "Close settings" }).click();
  await expect(
    page.getByRole("button", { name: "Settings", exact: true }),
  ).toBeFocused();
});
