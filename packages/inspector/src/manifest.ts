// Framework-agnostic manifest compiler (`@ux-app-patterns/inspector/manifest`).
// Depends strictly on @ux-app-patterns/model-ujg and @ux-app-patterns/execution-model; zero Astro, zero DOM.
import {
  loadModel,
  observationEntriesOf,
  sourceFilesOf,
} from "@ux-app-patterns/model-ujg";
import type { InspectorEntry, InspectorManifest } from "./types.ts";

export type { InspectorEntry, InspectorManifest };

/** Compiles a UJG model's ObservationBindings into portable overlay entries plus exact source file paths. */
export function compileManifest(modelPath: string): InspectorManifest {
  const model = loadModel(modelPath);
  const entries: InspectorEntry[] = observationEntriesOf(model).map(
    ({ label, kind, locators }) => ({ label, kind, locators }),
  );
  return { entries, files: sourceFilesOf(model) };
}
