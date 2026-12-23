// Pure shared data types between inspector/manifest and inspector/overlay.
import type { Locator } from "@ux-app-patterns/execution-model";

export type InspectorEntry = Readonly<{
  label: string;
  kind: "state" | "command";
  locators: readonly Locator[];
}>;

export type InspectorManifest = Readonly<{
  entries: readonly InspectorEntry[];
  files: readonly string[];
}>;
