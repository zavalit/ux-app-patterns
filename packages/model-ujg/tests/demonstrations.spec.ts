// The demonstrations, run as they are configured.
import { expect, test } from "@playwright/test";
import { registry } from "../fixtures/registry.ts";
import { loadSuite, traceOf, type Step } from "../src/index.ts";
import { pathOf } from "./support.ts";

const local = (id: string) => id.slice(id.lastIndexOf(":") + 1);
/** Each step as "relationship outcome destination". */
const summary = (steps: readonly Step[]) =>
  steps.map(({ took, outcome, destination }) =>
    [
      took,
      outcome,
      "unresolved" in destination ? destination.unresolved : destination.vertex,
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
    test(run.test, async () => {
      const steps: Step[] = [];
      await run.execute((step) => {
        steps.push(step);
      });
      expect(summary(steps), steps.map(traceOf).join("\n")).toEqual(
        expected[run.test],
      );
    });
