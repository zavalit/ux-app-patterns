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

for (const url of ["/", "/declared-tree/", "/navigation-tree/"]) {
  test(
    "tree focus, selection, boundaries, typeahead and sibling expansion " + url,
    async ({ page }) => {
      await page.goto(url);
      const tree = page.getByRole("tree", { name: "Folders" });
      const docs = tree.getByRole("treeitem", {
        name: "Documents",
        exact: true,
      });
      // Component-local keyboard precondition; subsequent moves are actual key events.
      await docs.focus();
      await docs.press("ArrowUp");
      await expect(docs).toBeFocused();
      await docs.press("ArrowDown");
      const research = tree.getByRole("treeitem", {
        name: "Research",
        exact: true,
      });
      await expect(research).toBeFocused();
      await expect(docs).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        "Documents",
      );
      await research.press("*");
      await expect(research).toHaveAttribute("aria-expanded", "true");
      await research.press("ArrowRight");
      const drafts = tree.getByRole("treeitem", {
        name: "Drafts",
        exact: true,
      });
      await expect(drafts).toBeFocused();
      if (url === "/declared-tree/") {
        await expect(drafts).toHaveAttribute("aria-level", "3");
        await expect(drafts).toHaveAttribute("aria-posinset", "1");
        await expect(drafts).toHaveAttribute("aria-setsize", "1");
      }
      await drafts.press("ArrowLeft");
      await expect(research).toBeFocused();
      await research.press("End");
      const media = tree.getByRole("treeitem", { name: "Media", exact: true });
      await expect(media).toBeFocused();
      await media.press("ArrowDown");
      await expect(media).toBeFocused();
      await media.press("d");
      await expect(docs).toBeFocused();
      await docs.press("a");
      const archive = tree.getByRole("treeitem", {
        name: "Archive",
        exact: true,
      });
      await archive.press("Space");
      await expect(archive).toHaveAttribute("aria-current", "page");
      if (url === "/navigation-tree/") {
        await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(
          page.getByRole("button", { name: "New folder" }),
        ).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(archive).toBeFocused();
      } else await expect(archive).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(
        page
          .getByRole("navigation", { name: "Breadcrumb" })
          .getByRole("link", { name: "My drive" }),
      ).toBeFocused();
    },
  );
}

test("computed accessibility hierarchy exposes actual parent and child levels", async ({
  page,
}) => {
  await page.goto("/#Documents%2FResearch%2FDrafts");
  const session = await page.context().newCDPSession(page);
  const { nodes } = await session.send("Accessibility.getFullAXTree");
  for (const [name, level] of [
    ["Documents", 1],
    ["Research", 2],
    ["Drafts", 3],
  ] as const) {
    const item = nodes.find(
      (n) => n.role?.value === "treeitem" && n.name?.value === name,
    );
    expect(item?.properties?.find((p) => p.name === "level")?.value.value).toBe(
      level,
    );
  }
  await session.detach();
});
