import { node, messageFor } from "../../../tests/model";
import { test, expect } from "@playwright/test";
test("select and reorder a track without replacing the active player until playback", async ({
  page,
}) => {
  await page.goto("/");
  const list = page.getByRole("listbox", { name: "Playlist" });
  await list.press("ArrowDown");
  await expect(
    page.getByRole("option", { name: "The Blue Marble" }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("region", { name: "Player" }).getByRole("heading"),
  ).toHaveText("Earthrise");
  const reorder = node("media-library", "observability", "locator-cmd-reorder");
  expect(reorder.role).toBe("button");
  expect(messageFor("media-library", reorder)).toBe("Move up");
  await page.getByRole("button", { name: "Move up" }).click();
  await expect(list.getByRole("option").first()).toHaveText("The Blue Marble");
  await page.getByRole("button", { name: "Play selected" }).click();
  await expect(page.getByRole("button", { name: "Pause audio" })).toBeVisible();
  await page.getByRole("button", { name: "Pause audio" }).click();
  const seek = page.getByRole("slider", { name: "Seek position" });
  await seek.press("End");
  await expect(seek).toHaveAttribute("aria-valuetext", "8 seconds");
  await page.getByRole("radio", { name: "4 stars" }).check();
  await expect(page.getByRole("radio", { name: "4 stars" })).toBeChecked();
});
test("carousel tabs and preview restore focus", async ({ page }) => {
  await page.goto("/tabs/");
  await page.getByRole("tab", { name: "Earthrise" }).press("ArrowRight");
  await expect(
    page.getByRole("tab", { name: "The Blue Marble" }),
  ).toBeFocused();
  await expect(page.getByRole("tabpanel")).toHaveAccessibleName(
    "The Blue Marble",
  );
  await page.getByRole("button", { name: "View photograph" }).click();
  await expect(page.getByRole("dialog")).toHaveAccessibleName(
    "The Blue Marble",
  );
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "View photograph" }),
  ).toBeFocused();
});
