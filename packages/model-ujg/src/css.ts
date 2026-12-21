// Interprets a CustomLocator that carries a CSS selector.
import type { LocatorAdapter } from "./playwright.ts";

/** The key of the extension in which such a locator states its `selector`. */
export const cssExtension = "org.openuji.css-locator";

export const cssLocator: LocatorAdapter = (tab, payload) => {
  const { selector } = (payload ?? {}) as { selector?: unknown };
  if (typeof selector !== "string" || !selector)
    throw new Error(`${cssExtension} needs a selector`);
  return tab.locator(`css=${selector}`);
};
