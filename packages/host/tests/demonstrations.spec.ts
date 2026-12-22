// The demonstrations, run as they are configured.
import { expect, test } from "@playwright/test";
import { keyboard, pointer, tap } from "@ux-app-patterns/execution-model";
import { traceOf, type Step } from "@ux-app-patterns/model-ujg";
import { loadSuite } from "../src/index.ts";
import { registry } from "../fixtures/registry.ts";
import { pathOf } from "./support.ts";

const local = (id: string) => id.slice(id.lastIndexOf(":") + 1);
/** Each step as "relationship outcome destination". */
const summary = (steps: readonly Step[]) =>
  steps.map(({ took, outcome, destination }) =>
    [
      took,
      outcome,
      destination.kind === "unresolved"
        ? destination.unresolved
        : destination.vertex,
    ]
      .map(local)
      .join(" "),
  );

const expected: Record<string, readonly string[]> = {
  "unselected-file": ["entry-contents entered file"],
  "neighboring-file": [
    "entry-contents entered folder-row",
    "folder-contents-adjacent entered file",
    "select-file entered file",
    "move-selected entered destination",
    "cancel-move resumed result-controls",
  ],
  "sorted-and-filtered": [
    "entry-contents entered file",
    "sort retained file",
    "filter entered file",
  ],
  "searched-file": [
    "entry-contents entered file",
    "search entered pending-contents",
    "search-completed entered established-contents",
    "select-file entered file",
  ],
  "moved-file": [
    "entry-contents entered file",
    "search entered pending-contents",
    "search-completed entered established-contents",
    "select-file entered file",
    "move-selected entered destination",
    "commit-move entered folder",
    "invoke-folder-chooser entered folder-option",
    "choose-folder entered folder",
    "open-folder entered folder",
  ],
  "custom-locators": [
    "entry-board entered tile",
    "tiles-adjacent entered tile",
    "mark entered tile",
    "open entered opened",
    "return entered tiles",
  ],
};

for (const file of ["../../../mesh.yaml", "../fixtures/tiles/mesh.yaml"])
  for (const run of loadSuite(pathOf(file), registry))
    test(`${run.test} (${run.inputMode})`, async () => {
      const steps: Step[] = [];
      await run.execute((step) => {
        steps.push(step);
      });
      expect(summary(steps), steps.map(traceOf).join("\n")).toEqual(
        run.test === "moved-file-portrait"
          ? [
              ...expected["moved-file"]!.slice(0, -1),
              "expand-navigation entered folder-navigation",
              "open-folder entered folder",
              "collapse-navigation entered folder-navigation-collapsed",
            ]
          : expected[run.test.replace(/-portrait$/, "")],
      );
      const acts = steps.flatMap((step) => step.interaction?.performed ?? []);
      if (run.test.startsWith("moved-file")) {
        expect(
          steps.find((step) => local(step.took) === "commit-move")?.effect,
        ).toEqual({
          id: "urn:ux-app-patterns:file-manager:membership-change",
          standing: "unverified",
        });
      }
      if (run.inputMode === "keyboard") {
        expect(
          steps
            .filter((step) => step.interaction)
            .every((step) => step.interaction!.modality === keyboard),
        ).toBe(true);
        expect(
          acts.some(({ kind, key }) => kind === "focusMove" && key === "Tab"),
        ).toBe(true);
        expect(acts.some(({ kind }) => kind === "pointAt")).toBe(false);
        if (run.test.startsWith("moved-file")) {
          for (const [relationship, key, role] of [
            ["choose-folder", "ArrowDown", "menuitem"],
            ["open-folder", "ArrowUp", "treeitem"],
          ] as const) {
            const step = steps.find(
              ({ took }) => local(took) === relationship,
            )!;
            expect(step.interaction?.performed).toContainEqual(
              expect.objectContaining({ kind: "focusMove", key, role }),
            );
          }
        }
      } else if (run.inputMode === "tap") {
        expect(
          steps
            .filter((step) => step.interaction)
            .every((step) => step.interaction!.modality === tap),
        ).toBe(true);
        if (run.test === "unselected-file-portrait") {
          expect(acts).toHaveLength(0);
        } else {
          expect(acts.some(({ kind }) => kind === "tap")).toBe(true);
        }
        expect(
          acts.every(({ kind }) => kind === "tap" || kind === "mutate"),
        ).toBe(true);
      } else {
        expect(
          steps
            .filter((step) => step.interaction)
            .every((step) => step.interaction!.modality === pointer),
        ).toBe(true);
      }
      if (
        ["searched-file", "moved-file"].includes(
          run.test.replace(/-portrait$/, ""),
        )
      ) {
        const search = steps.find(({ took }) => local(took) === "search")!;
        expect(search.interaction?.performed.at(-1)).toMatchObject({
          kind: "mutate",
          role: "searchbox",
        });
        expect(search.interaction?.performed.at(-1)?.value).toBeTruthy();
        expect(
          steps.find(({ took }) => local(took) === "search-completed")!
            .interaction,
        ).toBeUndefined();
      }
    });
