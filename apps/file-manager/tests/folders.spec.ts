import { test, expect } from "@playwright/test";
for (const url of ["/", "/declared-tree/"])
  test(
    "folder expansion, navigation and breadcrumb " + url,
    async ({ page }) => {
      await page.goto(url);
      const tree = page.getByRole("tree", { name: "Folders" }),
        docs = tree.getByRole("treeitem", { name: "Documents", exact: true });
      await docs.press("ArrowLeft");
      await expect(docs).toHaveAttribute("aria-expanded", "false");
      await docs.press("ArrowRight");
      await docs.press("ArrowRight");
      const child = tree.getByRole("treeitem", { name: "Research" });
      await expect(child).toBeFocused();
      if (url !== "/") await expect(child).toHaveAttribute("aria-level", "2");
      await page.keyboard.press("Enter");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        "Research",
      );
      await page
        .getByRole("navigation", { name: "Breadcrumb" })
        .getByRole("link", { name: "Documents" })
        .click();
      await expect(docs).toHaveAttribute("aria-current", "page");
    },
  );
