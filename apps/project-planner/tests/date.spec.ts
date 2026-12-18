import { test, expect } from "@playwright/test";
test("keyboard date picker changes month and commits a task date", async ({
  page,
}) => {
  await page.goto("/");
  const date = page.getByRole("combobox", { name: "Due date" });
  await date.press("ArrowDown");
  const calendar = page.getByRole("dialog", { name: "Choose due date" });
  await expect(calendar).toBeVisible();
  await page.keyboard.press("PageDown");
  await expect(
    calendar.getByRole("button", { name: "21 January 2027" }),
  ).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(date).toBeFocused();
  await expect(date).toHaveValue("2027-01-22");
  await page.getByRole("button", { name: "Save due date" }).click();
  await expect(page.getByRole("treegrid")).toContainText("2027-01-22");
});
