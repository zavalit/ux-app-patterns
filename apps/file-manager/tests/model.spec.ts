import { test, expect } from "@playwright/test";
import { node, messageFor, modelNodes } from "../../../tests/model";

// Checkpoint 1 boundary. The application now lists mixed folder and file rows; the UJG model is
// unchanged until checkpoint 2. The model assertions below describe the previous model and do not
// establish that it corresponds to the application:
// - `folder-files` has the single member State `file`: no folder rows and no empty State.
// - Contextual commands (`offer-move`, …) are entry transitions of `listing`, not of the file row.
// - `commit-move` reaches the invocation exit `move-committed`, not an outgoing re-entry.
// - Search, clear search, filter and pagination are self-transitions of `listing`.
// - Localized names ("Documents files", "Files", "Search files", "Select all on this page") differ
//   from the rendered names, which the browser steps here use directly.
test("nested UJG collections, invocation and accessible relations correspond to actual controls", async ({
  page,
}) => {
  const folder = node("file-manager", "graph", "folder");
  expect(folder.type).toBe("CompositeState");
  expect(folder.subjourneys).toEqual([
    expect.objectContaining({
      id: node("file-manager", "graph", "contents").id,
    }),
    expect.objectContaining({
      id: node("file-manager", "graph", "file-members").id,
    }),
  ]);
  expect(node("file-manager", "graph", "folder-files").memberState).toBe(
    node("file-manager", "graph", "file").id,
  );
  expect(node("file-manager", "graph", "invoke-create").type).toBe(
    "InvokingTransition",
  );
  expect(node("file-manager", "graph", "invoke-create").toEntry).toBe(
    node("file-manager", "graph", "entry-create-folder").id,
  );
  expect(node("file-manager", "graph", "commit-move").to).toBe(
    node("file-manager", "graph", "move-committed").id,
  );
  expect(node("file-manager", "graph", "offer-move").type).toBe(
    "InvokingTransition",
  );
  expect(node("file-manager", "graph", "offer-move").toEntry).toBe(
    node("file-manager", "graph", "entry-move").id,
  );
  expect(node("file-manager", "graph", "cancel-move").to).toBe(
    node("file-manager", "graph", "move-cancelled").id,
  );
  const listing = node("file-manager", "graph", "listing");
  expect(listing.toEntryTransitions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: node("file-manager", "graph", "offer-move").id,
      }),
    ]),
  );
  await page.goto("/");
  const docs = page.getByRole("region", { name: "Documents contents" });
  await docs.getByRole("checkbox", { name: "Notes.txt", exact: true }).check();
  await expect(
    docs.getByRole("checkbox", { name: "Report.pdf", exact: true }),
  ).not.toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Select all files on this page" }),
  ).toBeChecked({ indeterminate: true });
  expect(
    node("file-manager", "observability", "feature-mixed-selection-checked")
      .accessibleFeatureValue,
  ).toBe("mixed");
  const trigger = docs.getByRole("button", { name: "Actions for Report.pdf" });
  await trigger.click();
  const menu = page.getByRole("menu", { name: "Actions for Report.pdf" });
  await expect(trigger).toHaveAttribute(
    "aria-controls",
    (await menu.getAttribute("id"))!,
  );
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  const relation = node(
    "file-manager",
    "observability",
    "relation-report-actions-controls",
  );
  expect(relation.accessibleRelationType).toBe("controls");
  expect(relation.targetLocator).toBe(
    node("file-manager", "observability", "locator-report-menu").id,
  );
  // Addressing the row by opening its menu takes no checkbox or folder step.
  // Its sibling contents commands remain available throughout popup traversal.
  for (const name of ["Move selected", "Delete selected", "Clear selection"])
    await expect(docs.getByRole("button", { name, exact: true })).toBeEnabled();
  await expect(
    docs.getByRole("checkbox", { name: "Report.pdf", exact: true }),
  ).not.toBeChecked();
  await expect(
    docs.getByRole("checkbox", { name: "Notes.txt", exact: true }),
  ).toBeChecked();
  expect(
    modelNodes("file-manager", "graph").some((n) =>
      /:(address-file|address-result|results|searching)$/.test(n.id),
    ),
  ).toBe(false);
  await page.keyboard.press("Escape");
  await docs
    .getByRole("checkbox", { name: "Notes.txt", exact: true })
    .uncheck();
  await expect(
    docs.getByRole("button", { name: "Move selected", exact: true }),
  ).toBeDisabled();
  await docs.getByRole("checkbox", { name: "Notes.txt", exact: true }).check();
  await expect(
    docs.getByRole("button", { name: "Move selected", exact: true }),
  ).toBeEnabled();
  const create = page.getByRole("button", { name: "New folder" });
  await create.click();
  const form = page.getByRole("dialog");
  expect(
    node("file-manager", "observability", "locator-folder-name").role,
  ).toBe("dialog");
  await form.getByRole("textbox", { name: "Name", exact: true }).fill("Review");
  const commit = node(
    "file-manager",
    "observability",
    "locator-cmd-commit-create",
  );
  expect(messageFor("file-manager", commit)).toBe("Create");
  await form.getByRole("button", { name: "Create", exact: true }).click();
  await expect(create).toBeFocused();
  await expect(
    page.getByRole("treeitem", { name: "Review", exact: true }),
  ).toBeVisible();
  await page.getByRole("treeitem", { name: "Review", exact: true }).click();
  const created = page.getByRole("region", {
    name: "Documents/Review contents",
  });
  await expect(created).toBeVisible();
  expect(node("file-manager", "observability", "locator-folder").role).toBe(
    "region",
  );
  expect(
    node("file-manager", "observability", "locator-folder").contextLocators,
  ).toEqual([node("file-manager", "observability", "locator-main").id]);
});

for (const view of ["listing", "filtered", "search"] as const) {
  for (const operation of ["Move", "Delete"] as const) {
    test(`UJG bulk ${operation} follows individual selection in ${view} without leaving the contents context`, async ({
      page,
    }) => {
      const listing = node("file-manager", "graph", "listing");
      const file = node("file-manager", "graph", "file");
      const key = operation === "Move" ? "move" : "delete";
      const bulk = node("file-manager", "graph", key + "-selected");
      expect(bulk.type).toBe("InvokingTransition");
      expect(bulk.toEntry).toBe(
        node("file-manager", "graph", "entry-" + key).id,
      );
      expect(listing.toEntryTransitions).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: bulk.id })]),
      );
      expect(node("file-manager", "graph", "contents").states).toEqual([
        listing,
      ]);
      expect(node("file-manager", "graph", "file-members").states).toEqual([
        file,
      ]);
      expect(node("file-manager", "graph", "select-file").from).toBe(file.id);
      expect(node("file-manager", "graph", "select-file").to).toBe(file.id);
      expect(node("file-manager", "graph", "select-file").condition).toBe(
        node("file-manager", "observability", "unselected-file").id,
      );
      expect(node("file-manager", "graph", "select-file").effect).toBe(
        node("file-manager", "effect", "selection-addition").id,
      );
      expect(node("file-manager", "graph", "deselect-file").effect).toBe(
        node("file-manager", "effect", "selection-removal").id,
      );
      expect(bulk.condition).toBe(
        node("file-manager", "observability", "selection-present").id,
      );
      // Availability is observed at the folder, not inferred from a current row.
      expect(
        node("file-manager", "observability", "selection-present").collection,
      ).toBe(node("file-manager", "graph", "folders").id);
      expect(
        node(
          "file-manager",
          "observability",
          "feature-selection-present-enabled",
        ).accessibleFeatureValue,
      ).toBe("false");
      const locator = node(
        "file-manager",
        "observability",
        "locator-cmd-" + key + "-selected",
      );
      const selection = node(
        "file-manager",
        "observability",
        "locator-selection-present",
      );
      const clearName = messageFor("file-manager", selection) as string;
      await page.goto("/");
      const region = page.getByRole("region", { name: "Documents contents" });
      const original = await region.elementHandle();
      const trigger = region.getByRole("button", {
        name: messageFor("file-manager", locator) as string,
        exact: true,
      });
      await expect(trigger).toBeDisabled();
      await expect(
        region.getByRole("button", { name: clearName, exact: true }),
      ).toBeDisabled();
      // Two real checkbox commands, not a master-checkbox shortcut.
      for (const name of ["Notes.txt", "Report.pdf"]) {
        const row = region.getByRole("listitem", { name, exact: true });
        await expect(row.getByRole("checkbox")).not.toBeChecked();
        await row.getByRole("checkbox").check();
        await expect(row.getByRole("checkbox")).toBeChecked();
        await expect(trigger).toBeEnabled();
      }
      const query = view === "search" ? "Notes" : "";
      const filter = view === "filtered" ? "Text" : "All";
      if (query) await region.getByRole("searchbox").fill(query);
      if (filter !== "All")
        await region
          .getByRole("combobox", { name: "Type", exact: true })
          .selectOption(filter);
      await expect(region.getByRole("listitem")).toHaveCount(
        view === "listing" ? 3 : 1,
      );
      await expect(
        region.getByRole("button", { name: clearName, exact: true }),
      ).toBeEnabled();
      await expect(trigger).toBeEnabled();
      await trigger.click();
      const dialog = page.getByRole(
        operation === "Move" ? "dialog" : "alertdialog",
      );
      await expect(dialog.getByRole("listitem")).toHaveCount(2);
      for (const name of ["Report.pdf", "Notes.txt"])
        await expect(
          dialog.getByRole("listitem").filter({ hasText: name }),
        ).toBeVisible();
      if (view !== "listing")
        await expect(
          dialog.getByText(/Report.pdf.*hidden by page or filter/),
        ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      await expect(region.getByRole("searchbox")).toHaveValue(query);
      await expect(
        region.getByRole("combobox", { name: "Type", exact: true }),
      ).toHaveValue(filter);
      await expect(
        region
          .getByRole("status")
          .filter({ hasText: /selected in this folder/ }),
      ).toHaveText(new RegExp("^2 selected in this folder"));
      await expect(trigger).toBeEnabled();
      await trigger.click();
      if (operation === "Move")
        await dialog
          .getByRole("combobox", { name: "Destination" })
          .selectOption("Archive");
      const commit = node(
        "file-manager",
        "observability",
        "locator-cmd-commit-" + key,
      );
      expect(node("file-manager", "graph", "commit-" + key).effect).toBe(
        node(
          "file-manager",
          "effect",
          key === "move" ? "membership-change" : "deletion",
        ).id,
      );
      await dialog
        .getByRole("button", {
          name: messageFor("file-manager", commit) as string,
          exact: true,
        })
        .click();
      // Only the Research folder row remains in the unfiltered listing.
      await expect(region.getByRole("listitem")).toHaveCount(
        view === "listing" ? 1 : 0,
      );
      await expect(region.getByRole("searchbox")).toHaveValue(query);
      await expect(
        region.getByRole("combobox", { name: "Type", exact: true }),
      ).toHaveValue(filter);
      await expect(
        region
          .getByRole("status")
          .filter({ hasText: /selected in this folder/ }),
      ).toHaveText("0 selected in this folder");
      await expect(trigger).toBeDisabled();
      expect(
        await region.evaluate((el, before) => el === before, original),
      ).toBe(true);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        "Documents",
      );
      if (operation === "Move") {
        await page
          .getByRole("treeitem", { name: "Archive", exact: true })
          .click();
        await expect(page.getByRole("listitem")).toHaveCount(2);
      } else {
        await page.getByRole("button", { name: "Undo delete" }).click();
        await expect(region.getByRole("listitem")).toHaveCount(
          view === "listing" ? 3 : 1,
        );
        await expect(
          region.getByRole("checkbox", { name: "Notes.txt", exact: true }),
        ).not.toBeChecked();
      }
    });
  }

  test(`UJG clear-selection changes only selection in ${view}`, async ({
    page,
  }) => {
    const listing = node("file-manager", "graph", "listing");
    const clear = node("file-manager", "graph", "clear-selection");
    expect(clear.type).toBe("Transition");
    expect(clear.effect).toBe(
      node("file-manager", "effect", "selection-clear").id,
    );
    expect(clear.from).toBe(listing.id);
    expect(clear.to).toBe(listing.id);
    expect(clear.condition).toBe(
      node("file-manager", "observability", "selection-present").id,
    );
    expect(node("file-manager", "graph", "contents").transitions).toEqual(
      expect.arrayContaining([clear]),
    );
    // Query, filter and page changes all apply to this same contents context.
    for (const key of [
      "search",
      "filter",
      "next-page",
      "previous-page",
      "clear-search",
    ]) {
      expect(node("file-manager", "graph", key).from).toBe(listing.id);
      expect(node("file-manager", "graph", key).to).toBe(listing.id);
    }
    for (const key of ["surface-searching", "surface-results"])
      expect(node("file-manager", "surface", key).graphNode).toBe(listing.id);
    await page.goto("/#Media");
    const region = page.getByRole("region", { name: "Media contents" });
    const original = await region.elementHandle();
    await region
      .getByRole("checkbox", { name: "Shot list.txt", exact: true })
      .check();
    await region.getByRole("button", { name: "Next page" }).click();
    await region
      .getByRole("checkbox", { name: "Transcript.txt", exact: true })
      .check();
    const query = view === "search" ? "Summary" : "";
    const filter = view === "filtered" ? "PDF" : "All";
    if (query) await region.getByRole("searchbox").fill(query);
    if (filter !== "All")
      await region
        .getByRole("combobox", { name: "Type", exact: true })
        .selectOption(filter);
    await expect(region.getByRole("listitem")).toHaveCount(
      view === "search" ? 1 : 2,
    );
    const rows = await region.getByRole("listitem").allTextContents();
    const locator = node(
      "file-manager",
      "observability",
      "locator-cmd-clear-selection",
    );
    const control = region.getByRole("button", {
      name: messageFor("file-manager", locator) as string,
      exact: true,
    });
    await expect(control).toBeEnabled();
    await control.click();
    await expect(
      region.getByRole("status").filter({ hasText: /selected in this folder/ }),
    ).toHaveText("0 selected in this folder");
    await expect(control).toBeDisabled();
    await expect(
      region.getByRole("button", { name: "Move selected" }),
    ).toBeDisabled();
    await expect(
      region.getByRole("button", { name: "Delete selected" }),
    ).toBeDisabled();
    await expect(region.getByRole("searchbox")).toHaveValue(query);
    await expect(
      region.getByRole("combobox", { name: "Type", exact: true }),
    ).toHaveValue(filter);
    expect(await region.getByRole("listitem").allTextContents()).toEqual(rows);
    expect(await region.evaluate((el, before) => el === before, original)).toBe(
      true,
    );
    if (view === "listing")
      await expect(region.getByText("Page 2", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Media");
  });
}

for (const operation of [
  "Details",
  "Rename",
  "Move",
  "Delete",
  "Archive",
] as const) {
  test(`UJG contextual ${operation} addresses an unchecked row and retains search, filter and unrelated selection`, async ({
    page,
  }) => {
    const listing = node("file-manager", "graph", "listing");
    const key = {
      Details: "invoke-details",
      Rename: "offer-rename",
      Move: "offer-move",
      Delete: "offer-delete",
      Archive: "quick-archive",
    }[operation];
    const action = node("file-manager", "graph", key);
    if (operation === "Archive") {
      expect(action.from).toBe(listing.id);
      expect(action.to).toBe(listing.id);
    } else {
      expect(action.type).toBe("InvokingTransition");
      expect(action.condition).toBeUndefined();
      expect(listing.toEntryTransitions).toEqual(
        expect.arrayContaining([action]),
      );
    }
    const locatorKey = operation === "Details" ? "details" : key;
    const commandLocator = node(
      "file-manager",
      "observability",
      "locator-cmd-" + locatorKey,
    );
    await page.goto("/");
    const region = page.getByRole("region", { name: "Documents contents" });
    const original = await region.elementHandle();
    await region
      .getByRole("checkbox", { name: "Notes.txt", exact: true })
      .check();
    await region
      .getByRole("combobox", { name: "Type", exact: true })
      .selectOption("PDF");
    await region.getByRole("searchbox").fill("Report");
    await expect(region.getByRole("listitem")).toHaveCount(1);
    const report = region.getByRole("listitem", {
      name: "Report.pdf",
      exact: true,
    });
    await expect(report.getByRole("checkbox")).not.toBeChecked();
    await report.getByRole("button").click();
    if (operation === "Move" || operation === "Archive")
      await page.getByRole("menuitem", { name: "Move", exact: true }).click();
    await page
      .getByRole("menuitem", {
        name: messageFor("file-manager", commandLocator) as string,
        exact: true,
      })
      .click();
    if (operation !== "Archive") {
      const dialog = page.getByRole(
        operation === "Delete" ? "alertdialog" : "dialog",
      );
      await expect(dialog).toContainText("Report.pdf");
      await expect(dialog).not.toContainText("Notes.txt");
      if (operation !== "Details") {
        await page.keyboard.press("Escape");
        await expect(report.getByRole("button")).toBeFocused();
        await expect(region.getByRole("searchbox")).toHaveValue("Report");
        await expect(
          region.getByRole("combobox", { name: "Type", exact: true }),
        ).toHaveValue("PDF");
        await expect(report.getByRole("checkbox")).not.toBeChecked();
        await report.getByRole("button").click();
        if (operation === "Move")
          await page
            .getByRole("menuitem", { name: "Move", exact: true })
            .click();
        await page
          .getByRole("menuitem", {
            name: messageFor("file-manager", commandLocator) as string,
            exact: true,
          })
          .click();
      }
      if (operation === "Rename")
        await dialog
          .getByRole("textbox", { name: "Name", exact: true })
          .fill("Report final.pdf");
      if (operation === "Move")
        await dialog
          .getByRole("combobox", { name: "Destination" })
          .selectOption("Archive");
      await dialog
        .getByRole("button", {
          name: operation === "Details" ? "Close" : operation,
          exact: true,
        })
        .click();
    }
    await expect(region.getByRole("searchbox")).toHaveValue("Report");
    await expect(
      region.getByRole("combobox", { name: "Type", exact: true }),
    ).toHaveValue("PDF");
    await expect(
      region.getByRole("status").filter({ hasText: /selected in this folder/ }),
    ).toHaveText("1 selected in this folder · 1 hidden by page or filter");
    expect(await region.evaluate((el, before) => el === before, original)).toBe(
      true,
    );
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Documents",
    );
    // The remaining selected file can still be acted on in bulk, immediately.
    await region.getByRole("button", { name: "Move selected" }).click();
    const bulk = page.getByRole("dialog");
    await expect(bulk.getByRole("listitem")).toHaveCount(1);
    await expect(bulk).toContainText("Notes.txt");
    await expect(bulk).not.toContainText("Report.pdf");
    await page.keyboard.press("Escape");
    await region.getByRole("button", { name: "Clear search" }).click();
    await region
      .getByRole("combobox", { name: "Type", exact: true })
      .selectOption("All");
    await expect(
      region.getByRole("checkbox", { name: "Notes.txt", exact: true }),
    ).toBeChecked();
    if (operation === "Details" || operation === "Rename") {
      await expect(
        region.getByRole("checkbox", {
          name: operation === "Rename" ? "Report final.pdf" : "Report.pdf",
          exact: true,
        }),
      ).not.toBeChecked();
    } else await expect(report).toHaveCount(0);
  });
}
