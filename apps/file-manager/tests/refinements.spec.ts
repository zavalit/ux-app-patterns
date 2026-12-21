import { test, expect } from "@playwright/test";
import { node, messageFor, modelNodes } from "../../../tests/model";

for (const operation of ["Move", "Delete"]) {
  test(`${operation} confirms hidden selections across pages, filters and search`, async ({
    page,
  }) => {
    await page.goto("/#Media");
    const count = page
      .getByRole("status")
      .filter({ hasText: /selected in this folder/ });
    await page
      .getByRole("checkbox", { name: "Credits.txt", exact: true })
      .check();
    await page.getByRole("button", { name: "Next page" }).click();
    await page
      .getByRole("checkbox", { name: "Transcript.txt", exact: true })
      .check();
    await expect(count).toHaveText(
      "2 selected in this folder · 1 hidden by page or filter",
    );
    await page
      .getByRole("combobox", { name: "Type", exact: true })
      .selectOption("PDF");
    await expect(count).toHaveText(
      "2 selected in this folder · 2 hidden by page or filter",
    );
    await page.getByRole("searchbox").fill("Summary");
    await expect(page.getByRole("listitem")).toHaveCount(1);
    const trigger = page.getByRole("button", {
      name: `${operation} selected`,
      exact: true,
    });
    await trigger.click();
    const dialog = page.getByRole(
      operation === "Delete" ? "alertdialog" : "dialog",
    );
    for (const name of ["Credits.txt", "Transcript.txt"]) {
      await expect(
        dialog.getByRole("listitem").filter({ hasText: name }),
      ).toHaveText(name + " (hidden by page or filter)");
    }
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(count).toHaveText(
      "2 selected in this folder · 2 hidden by page or filter",
    );
    await trigger.click();
    if (operation === "Move")
      await dialog
        .getByRole("combobox", { name: "Destination" })
        .selectOption("Archive");
    await dialog.getByRole("button", { name: operation, exact: true }).click();
    await expect(count).toHaveText("0 selected in this folder");
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    await page.getByRole("button", { name: "Clear search" }).click();
    await page
      .getByRole("combobox", { name: "Type", exact: true })
      .selectOption("All");
    await expect(page.getByRole("listitem")).toHaveCount(4);
    if (operation === "Delete") {
      await page.getByRole("button", { name: "Undo delete" }).click();
      await expect(count).toHaveText("0 selected in this folder");
      await expect(
        page.getByRole("button", { name: "Next page" }),
      ).toBeEnabled();
    } else {
      await page
        .getByRole("treeitem", { name: "Archive", exact: true })
        .click();
      await expect(page.getByRole("listitem")).toHaveCount(2);
    }
  });
}

test("clear selection also clears partial recall and search preserves selection", async ({
  page,
}) => {
  await page.goto("/");
  const all = page.getByRole("checkbox", {
    name: "Select all files on this page",
  });
  const notes = page.getByRole("checkbox", { name: "Notes.txt", exact: true });
  await notes.check();
  await all.press("Space");
  await all.press("Space");
  await expect(all).toHaveAccessibleDescription(
    "Select all will restore 1 previously selected file on this page.",
  );
  await expect(page.getByText("Select all will restore")).toBeVisible();
  await all.press("Space");
  await page.getByRole("searchbox").fill("Report");
  await expect(
    page.getByRole("checkbox", { name: "Notes.txt", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("status").filter({ hasText: /selected in this folder/ }),
  ).toHaveText("1 selected in this folder · 1 hidden by page or filter");
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(notes).toBeChecked();
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(all).not.toHaveAttribute("aria-describedby");
  await all.press("Space");
  await expect(
    page.getByRole("checkbox", { name: "Report.pdf", exact: true }),
  ).toBeChecked();
  await expect(notes).toBeChecked();
});

test("name errors explain rejection, clear on correction, and reject Enter without mutation", async ({
  page,
}) => {
  await page.goto("/");
  for (const operation of ["Rename", "New folder"]) {
    if (operation === "Rename") {
      await page
        .getByRole("button", { name: "Actions for Report.pdf" })
        .click();
      await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
    } else await page.getByRole("button", { name: "New folder" }).click();
    const dialog = page.getByRole("dialog");
    const input = dialog.getByRole("textbox", { name: "Name", exact: true });
    const submit = dialog.getByRole("button", {
      name: operation === "Rename" ? "Rename" : "Create",
      exact: true,
    });
    for (const [invalid, error] of [
      [" ", "Enter a name."],
      ["bad/name", "without slashes"],
      ["bad\\name", "without slashes"],
      ["..", "not valid"],
      ["Notes.txt", "already exists"],
      ["Research", "already exists"],
    ]) {
      await input.fill(invalid);
      await expect(input).toHaveAttribute("aria-invalid", "true");
      await expect(input).toHaveAccessibleDescription(new RegExp(error));
      await expect(submit).toBeDisabled();
      await input.press("Enter");
      await expect(dialog).toBeVisible();
    }
    await input.fill("Valid name");
    await expect(input).toHaveAttribute("aria-invalid", "false");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect(submit).toBeEnabled();
    await page.keyboard.press("Escape");
  }
  await expect(page.getByRole("listitem")).toHaveCount(3);
  await expect(
    page.getByRole("button", { name: "Actions for Report.pdf" }),
  ).toBeVisible();
  await expect(
    page.getByRole("treeitem", { name: "Valid name", exact: true }),
  ).toHaveCount(0);
});

test("bulk destination conflicts are atomic and disappear when corrected", async ({
  page,
}) => {
  await page.goto("/");
  // Give Research a file named Report.pdf through the application, so moving there conflicts.
  await page
    .getByRole("region", { name: "Documents contents" })
    .getByRole("link", { name: "Research", exact: true })
    .click();
  await page.getByRole("button", { name: "Actions for Analysis.pdf" }).click();
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("Report.pdf");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Rename", exact: true })
    .click();
  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Documents" })
    .click();
  await page.getByRole("button", { name: "Actions for Notes.txt" }).click();
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("Unique.txt");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Rename", exact: true })
    .click();
  await page
    .getByRole("checkbox", { name: "Select all files on this page" })
    .check();
  await page.getByRole("button", { name: "Move selected" }).click();
  const dialog = page.getByRole("dialog");
  const destination = dialog.getByRole("combobox", { name: "Destination" });
  await destination.selectOption("Documents/Research");
  await expect(destination).toHaveAccessibleDescription(/already exists/);
  await destination.press("Enter");
  await expect(dialog).toBeVisible();
  // On some platforms Enter opens the native option list instead; close it without leaving the dialog.
  if (
    await destination.evaluate((el) => {
      try {
        return el.matches(":open");
      } catch {
        return false;
      }
    })
  )
    await destination.press("Escape");
  await expect(dialog).toBeVisible();
  await destination.selectOption("Archive");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listitem")).toHaveCount(3);
  await expect(
    page.getByRole("listitem", { name: "Unique.txt", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Select all files on this page" }),
  ).toBeChecked();
});

for (const url of ["/", "/active-descendant/"]) {
  test(
    "narrow nested menu returns by keyboard and Back " + url,
    async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 680 });
      await page.goto(url);
      const trigger = page.getByRole("button", {
        name: "Actions for Report.pdf",
      });
      await trigger.press("ArrowDown");
      await page.keyboard.press("m");
      await page.keyboard.press("ArrowRight");
      const sub = page.getByRole("menu", { name: "Move", exact: true });
      const option = sub.getByRole("menuitem", { name: "Choose destination…" });
      await expect(option).toBeInViewport({ ratio: 1 });
      await expect(
        page.getByRole("menuitem", { name: "Rename", exact: true }),
      ).toBeHidden();
      if (url === "/active-descendant/") {
        await expect(sub).toBeFocused();
        await expect(sub).toHaveAttribute(
          "aria-activedescendant",
          (await option.getAttribute("id"))!,
        );
      } else await expect(option).toBeFocused();
      await page.keyboard.press("ArrowLeft");
      const parent = page.getByRole("menu", { name: "Actions for Report.pdf" });
      const move = parent.getByRole("menuitem", { name: "Move", exact: true });
      if (url === "/active-descendant/") {
        await expect(parent).toBeFocused();
        await expect(parent).toHaveAttribute(
          "aria-activedescendant",
          (await move.getAttribute("id"))!,
        );
      } else await expect(move).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("End");
      const back = sub.getByRole("menuitem", { name: "Back" });
      await expect(back).toBeInViewport({ ratio: 1 });
      if (url === "/active-descendant/")
        await expect(sub).toHaveAttribute(
          "aria-activedescendant",
          (await back.getAttribute("id"))!,
        );
      else await expect(back).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(move).toBeVisible();
      await move.click();
      await page.keyboard.press("End");
      await page.setViewportSize({ width: 1366, height: 900 });
      await expect(back).toHaveCount(0);
      const archive = sub.getByRole("menuitem", {
        name: "Move to Archive",
        exact: true,
      });
      if (url === "/active-descendant/")
        await expect(sub).toHaveAttribute(
          "aria-activedescendant",
          (await archive.getAttribute("id"))!,
        );
      else await expect(archive).toBeFocused();
      await page.setViewportSize({ width: 375, height: 680 });
      await back.click();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      const disclosure = page.getByRole("button", { name: "Folders" });
      await expect(disclosure).toHaveAttribute("aria-expanded", "false");
      await disclosure.press("Enter");
      await expect(page.getByRole("tree")).toBeVisible();
      await disclosure.press("Enter");
      await expect(page.getByRole("tree")).toBeHidden();
    },
  );
}

test("creation reveals a collapsed parent without leaving it", async ({
  page,
}) => {
  await page.goto("/#Media");
  const trigger = page.getByRole("button", { name: "New folder" });
  for (const name of ["Proofs", "Exports"]) {
    await trigger.click();
    await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(trigger).toBeFocused();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Media");
    await expect(
      page.getByRole("treeitem", { name, exact: true }),
    ).toBeVisible();
    await page
      .getByRole("treeitem", { name: "Media", exact: true })
      .press("ArrowLeft");
  }
});

// Checkpoint 1 boundary: asserts the previous model (see the note in model.spec.ts).
test("UJG addressing and contextual move never require checkbox selection", async ({
  page,
}) => {
  const file = node("file-manager", "graph", "file");
  const folder = node("file-manager", "graph", "folder");
  expect(folder.subjourneys).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: node("file-manager", "graph", "contents").id,
      }),
      expect.objectContaining({
        id: node("file-manager", "graph", "file-members").id,
      }),
    ]),
  );
  expect(
    modelNodes("file-manager", "graph").some((n) =>
      /:address-(file|result)$/.test(n.id),
    ),
  ).toBe(false);
  for (const key of ["select-file", "deselect-file"]) {
    const selection = node("file-manager", "graph", key);
    expect(selection.from).toBe(file.id);
    expect(selection.to).toBe(file.id);
  }
  expect(node("file-manager", "graph", "deselect-file").condition).toBe(
    node("file-manager", "observability", "selected-file").id,
  );
  expect(
    node("file-manager", "observability", "selected-file").collection,
  ).toBe(node("file-manager", "graph", "folder-files").id);
  for (const key of [
    "offer-move",
    "offer-delete",
    "offer-rename",
    "invoke-details",
  ]) {
    expect(node("file-manager", "graph", key).condition).toBeUndefined();
  }
  await page.goto("/");
  const listing = node("file-manager", "observability", "locator-listing");
  expect(listing.role).toBe("region");
  expect(listing.contextLocators).toEqual([
    node("file-manager", "observability", "locator-main").id,
  ]);
  await expect(page.getByRole("main").getByRole("region")).toHaveCount(1);
  expect(
    node("file-manager", "observability", "locator-selected-file")
      .contextLocators,
  ).toEqual([node("file-manager", "observability", "locator-file").id]);
  expect(
    node("file-manager", "observability", "feature-selected-file")
      .accessibleFeatureValue,
  ).toBe("true");
  const sort = node("file-manager", "observability", "locator-cmd-sort");
  expect(sort.role).toBe("combobox");
  await expect(
    page.getByRole("combobox", {
      name: messageFor("file-manager", sort) as string,
    }),
  ).toHaveValue("true");
  const notes = page.getByRole("checkbox", { name: "Notes.txt", exact: true });
  await notes.check();
  const handle = await notes.elementHandle();
  const report = page.getByRole("checkbox", {
    name: "Report.pdf",
    exact: true,
  });
  await page.getByRole("button", { name: "Actions for Report.pdf" }).click();
  await page.getByRole("menuitem", { name: "Move", exact: true }).click();
  await page.getByRole("menuitem", { name: "Choose destination…" }).click();
  await expect(report).not.toBeChecked();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Move", exact: true })
    .click();
  await expect(report).toHaveCount(0);
  await expect(notes).toBeChecked();
  expect(await notes.evaluate((el, original) => el === original, handle)).toBe(
    true,
  );
});
