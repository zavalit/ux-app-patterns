import { node, messageFor } from "../../../tests/model";
import { test, expect } from "@playwright/test";
test("requester and reviewer keep independent selections over shared requests", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByLabel("Request title", { exact: true })
    .fill("Mounting board");
  await page.getByRole("button", { name: "Create draft" }).click();
  await page.getByRole("button", { name: "Submit request" }).click();
  await expect(page.getByRole("status")).toContainText("pending");
  const actor = page.getByRole("combobox", { name: "Demo actor" });
  await actor.selectOption("Reviewer");
  await page.getByRole("button", { name: "Mounting board" }).click();
  const approve = node(
    "request-approval",
    "observability",
    "locator-cmd-approve",
  );
  expect(approve.role).toBe("button");
  expect(messageFor("request-approval", approve)).toBe("Approve");
  expect(
    node("request-approval", "surface", "persona-reviewer").touchpoints,
  ).toEqual([node("request-approval", "surface", "desk-reviewer").id]);
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(
    page.getByRole("table").getByRole("button", { name: "Mounting board" }),
  ).toHaveCount(0);
  await actor.selectOption("Requester");
  await expect(
    page.getByRole("region", { name: "Selected request" }),
  ).toContainText("Approved");
  await expect(
    page.getByRole("button", { name: "Approve", exact: true }),
  ).toHaveCount(0);
  const tab = page.getByRole("tab", { name: "All", exact: true });
  await tab.press("ArrowRight");
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "Pending" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await actor.selectOption("Signed out");
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Submit request" }),
  ).toHaveCount(0);
});
