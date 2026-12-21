import { verifyInitialView } from "../../../tests/visual";
verifyInitialView("Documents");

import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

for (const width of [1366, 800, 375]) {
  test("rendered intermediate states at " + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.clock.install();
    await page.goto("/#Documents%2FResearch");
    async function inspect(name: string) {
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.screenshot({
        path: info.outputPath(name + ".png"),
        fullPage: !(
          (await page.getByRole("dialog").count()) ||
          (await page.getByRole("alertdialog").count())
        ),
      });
      if (width === 1366)
        expect(
          (await new AxeBuilder({ page }).analyze()).violations.map(
            (v) => v.id,
          ),
        ).toEqual([]);
    }
    await page
      .getByRole("searchbox", { name: "Search this folder" })
      .fill("Analysis");
    await expect(
      page.getByRole("status", { name: "Search progress" }),
    ).toHaveAttribute("aria-busy", "true");
    await inspect("search-loading");
    await page.clock.runFor(200);
    await expect(
      page.getByRole("status", { name: "Search results" }),
    ).toHaveText("1 match in Documents/Research");
    await inspect("search-results");
    await page
      .getByRole("button", { name: "Actions for Analysis.pdf" })
      .click();
    await page.getByRole("menuitem", { name: "Move", exact: true }).click();
    await inspect("nested-menu");
    await page.getByRole("menuitem", { name: "Choose destination…" }).click();
    const modal = page.getByRole("dialog");
    await expect(modal).toBeInViewport({ ratio: 1 });
    await inspect("move-dialog");
    await page.keyboard.press("Escape");
    await page
      .getByRole("button", { name: "Actions for Analysis.pdf" })
      .click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("alertdialog")).toBeInViewport({ ratio: 1 });
    await inspect("delete-dialog");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Clear search" }).click();
    await page.clock.runFor(200);
    // Name a Research file like one in Documents, so the bulk move below shows a destination conflict.
    await page
      .getByRole("button", { name: "Actions for Interviews.txt" })
      .click();
    await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
    await page
      .getByRole("textbox", { name: "Name", exact: true })
      .fill("Notes.txt");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Rename", exact: true })
      .click();
    await page
      .getByRole("checkbox", { name: "Notes.txt", exact: true })
      .check();
    await page.getByRole("searchbox").fill("Analysis");
    await page.clock.runFor(200);
    await inspect("filtered-selection");
    await page.getByRole("button", { name: "Move selected" }).click();
    await inspect("bulk-move");
    await page
      .getByRole("combobox", { name: "Destination" })
      .selectOption("Documents");
    await inspect("destination-conflict");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Delete selected" }).click();
    await inspect("bulk-delete");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "New folder" }).click();
    await page
      .getByRole("textbox", { name: "Name", exact: true })
      .fill("bad/name");
    await inspect("invalid-name");
    await page
      .getByRole("textbox", { name: "Name", exact: true })
      .fill("Sources");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(
      page.getByRole("treeitem", { name: "Sources", exact: true }),
    ).toBeVisible();
    await inspect("folder-created");
    await page.getByRole("link", { name: "Drive overview" }).click();
    await inspect("overview");
  });
}
