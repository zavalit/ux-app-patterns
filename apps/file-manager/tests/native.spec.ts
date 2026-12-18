import { test, expect } from "@playwright/test";

test("native modal containment, cancel, delete and undo update storage", async ({
  page,
}) => {
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "New folder" });
  await trigger.click();
  await expect(
    page.getByRole("textbox", { name: "Name", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  const meter = page.getByRole("meter", { name: "Storage" });
  const before = await meter.getAttribute("value");
  const actions = page.getByRole("button", { name: "Actions for Notes.txt" });
  await actions.click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  const alert = page.getByRole("alertdialog");
  const cancel = alert.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    alert.getByRole("button", { name: "Delete", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(actions).toBeFocused();
  await actions.click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await alert.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Files", exact: true }),
  ).toBeFocused();
  await expect(meter).toHaveAttribute("value", String(Number(before) - 2));
  await page.getByRole("button", { name: "Undo delete" }).click();
  await expect(meter).toHaveAttribute("value", before!);
});
