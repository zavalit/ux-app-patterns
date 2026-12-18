import { node, messageFor } from "../../../tests/model";
import { test, expect } from "@playwright/test";
for (const variant of ["row-first", "cell-first", "cell-only"])
  test("edit and select a nested task using " + variant, async ({ page }) => {
    await page.goto(variant === "row-first" ? "/" : "/" + variant + "/");
    const tree = page.getByRole("treegrid", { name: "Project tasks" });
    const first = tree.getByRole("row").nth(1);
    const target =
      variant === "row-first" ? first : first.getByRole("gridcell").first();
    await target.press("ArrowDown");
    if (variant === "row-first") await page.keyboard.press("Enter");
    await page.keyboard.press("F2");
    const input = page.getByRole("textbox", { name: "Edit task name" });
    await input.fill("Proof captions");
    await input.press("Enter");
    const row = tree.getByRole("row", { name: /Proof captions/ });
    await expect(row).toBeVisible();
    await page.keyboard.press("Space");
    await expect(row).toHaveAttribute("aria-selected", "true");
    const bulk = node("project-planner", "observability", "locator-cmd-bulk");
    expect(bulk.role).toBe("button");
    expect(messageFor("project-planner", bulk)).toBe("Complete selected");
    const selected = node(
      "project-planner",
      "observability",
      "feature-selected",
    );
    expect([
      selected.accessibleFeatureName,
      selected.accessibleFeatureValue,
    ]).toEqual(["selected", "true"]);
    await page.getByRole("button", { name: "Complete selected" }).click();
    await expect(row).toContainText("Done");
    await expect(page.getByRole("feed")).toContainText("1 tasks completed");
    await page.getByRole("button", { name: "Load older activity" }).click();
    await expect(page.getByRole("feed").getByRole("article")).toHaveCount(6);
  });
