// Loads what a suite names with `use:`. The place in the suite knows which role it needs; this knows none.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import type { Component, Settings } from "@ux-app-patterns/execution-model";

type AnyComponent = Component<string, never, unknown>;

/** How a suite names a component. */
export type ComponentRef = Readonly<{ use: string; options: Settings }>;

/** The component itself, not yet anything it creates. */
export type Loaded<C> = ComponentRef & Readonly<{ component: C }>;

/** Resolves `use` from the suite file: a package its project depends on, or a path relative to it. */
function resolveFrom(suiteFile: string, use: string, role: string): string {
  try {
    return createRequire(suiteFile).resolve(use);
  } catch (cause) {
    const [reason] = String((cause as Error).message).split("\n");
    throw new Error(
      `Cannot resolve ${role} ${use} from ${suiteFile}: ${reason}`,
      { cause },
    );
  }
}

/** Accepts any of `roles`, where a place in the suite takes more than one. */
export async function loadComponent<C extends AnyComponent>(
  suiteFile: string,
  { use, options }: ComponentRef,
  ...roles: readonly [C["role"], ...C["role"][]]
): Promise<Loaded<C>> {
  const expected = roles.join(" or ");
  const { href } = pathToFileURL(resolveFrom(suiteFile, use, expected));
  const { default: component } = (await import(href)) as {
    default?: Partial<AnyComponent>;
  };
  if (!component?.role || typeof component.create !== "function")
    throw new Error(`${use} does not export a component by default`);
  if (!roles.includes(component.role))
    throw new Error(
      `${use} has the role ${component.role}, expected ${expected}`,
    );
  return { use, options, component: component as C };
}
