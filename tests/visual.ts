import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
export function verifyInitialView(title: string) {
  for (const [device, width, height] of [
    ["desktop", 1366, 900],
    ["tablet", 800, 1000],
    ["mobile", 375, 812],
  ] as const)
    test("built initial view at " + device, async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      const response = await page.goto("/");
      const html = await response!.text();
      expect(html).toContain("<h1");
      expect(html.match(/<astro-island\b/g)).toHaveLength(1);
      expect(html).not.toContain("model.yamlld");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      if (device === "desktop") {
        const result = await new AxeBuilder({ page }).analyze();
        expect(
          result.violations.map((v) => ({
            id: v.id,
            targets: v.nodes.map((n) => n.target),
          })),
        ).toEqual([]);
      }
      await expect(page).toHaveScreenshot(
        info.project.name + "-" + device + ".png",
        { fullPage: true, animations: "disabled" },
      );
      expect(errors).toEqual([]);
    });
}
