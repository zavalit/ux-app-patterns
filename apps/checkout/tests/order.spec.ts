import { node, messageFor } from "../../../tests/model";
import { test, expect } from "@playwright/test";
test("retained address, dependent choices and retry to a legitimate receipt", async ({
  page,
}) => {
  await page.goto("/?fixture=retry#confirmation");
  await expect(
    page.getByRole("heading", { name: "Photographic prints" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add Earthrise to cart" }).click();
  await page.getByRole("link", { name: "Cart (1)" }).click();
  await page
    .getByRole("spinbutton", { name: "Quantity for Earthrise" })
    .fill("2");
  await page.getByRole("spinbutton").press("Tab");
  await expect(page.getByText("Total €36")).toBeVisible();
  await page.getByRole("button", { name: "Checkout" }).click();
  await page.getByLabel("Full name").fill("Nora");
  await page.getByLabel("Street address").fill("4 Canal Road");
  await page
    .getByRole("combobox", { name: "Region", exact: true })
    .selectOption("Berlin");
  await page.getByRole("button", { name: "Continue to delivery" }).click();
  await page.getByRole("radio", { name: /Express/ }).check();
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await page.getByRole("radio", { name: "Invoice" }).check();
  await page.getByRole("button", { name: "Review order" }).click();
  await page.getByRole("link", { name: "Edit address" }).click();
  await page.getByLabel("Country").selectOption("Canada");
  await expect(
    page.getByRole("combobox", { name: "Region", exact: true }),
  ).toHaveValue("");
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(page.getByText(/Berlin, Germany/)).toBeVisible();
  const submit = node("checkout", "observability", "locator-cmd-place");
  expect(submit.role).toBe("button");
  expect(messageFor("checkout", submit)).toBe("Place order");
  expect(node("checkout", "graph", "place").condition).toBe(
    node("checkout", "condition", "valid-order").id,
  );
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page.getByRole("status")).toHaveText("Placing order…");
  await expect(page.getByRole("alert")).toContainText("Try again");
  await page.getByRole("button", { name: "Retry order" }).click();
  await expect(
    page.getByRole("heading", { name: "Order confirmed" }),
  ).toBeVisible();
  await expect(page.getByText("Order total €42")).toBeVisible();
});
test("price thumbs have dependent bounds and stable keyboard order", async ({
  page,
}) => {
  await page.goto("/");
  const low = page.getByRole("slider", { name: "Minimum price" });
  await low.press("PageUp");
  await low.press("PageUp");
  await low.press("PageUp");
  await low.press("PageUp");
  await expect(
    page.getByRole("button", { name: "Add Earthrise to cart" }),
  ).toHaveCount(0);
  await low.press("Tab");
  const high = page.getByRole("slider", { name: "Maximum price" });
  await expect(high).toBeFocused();
  await high.press("Home");
  await expect(high).toHaveAttribute("aria-valuenow", "20");
  await expect(low).toHaveAttribute("aria-valuemax", "20");
});
