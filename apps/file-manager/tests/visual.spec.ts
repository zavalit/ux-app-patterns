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
    await page.getByRole("searchbox", { name: "Search files" }).fill("Report");
    await expect(
      page.getByRole("status", { name: "Search progress" }),
    ).toHaveAttribute("aria-busy", "true");
    await inspect("search-loading");
    await page.clock.runFor(200);
    await expect(
      page.getByRole("status", { name: "Search results" }),
    ).toHaveText("1 matching files in Documents/Research");
    await inspect("search-results");
    await page.getByRole("button", { name: "Actions for Report.pdf" }).click();
    await page.getByRole("menuitem", { name: "Move", exact: true }).click();
    await inspect("nested-menu");
    await page.getByRole("menuitem", { name: "Choose destination…" }).click();
    const modal = page.getByRole("dialog");
    await expect(modal).toBeInViewport({ ratio: 1 });
    await inspect("move-dialog");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Actions for Report.pdf" }).click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("alertdialog")).toBeInViewport({ ratio: 1 });
    await inspect("delete-dialog");
    await page.keyboard.press("Escape");
    await page.getByRole("link", { name: "Drive overview" }).click();
    await inspect("overview");
  });
}
