import type { Page } from "@playwright/test";
import type { Hand, Ref } from "@ux-app-patterns/execution-model";
import { withElement } from "./dom-registry.ts";
import { editText } from "./keyboard.ts";

const isPointedAt = (page: Page, ref: Ref) =>
  page.evaluate(
    (id) => window.__ujg.elementOf(id)?.matches(":hover") ?? false,
    ref,
  );

export const pointerOn = (page: Page, timeout: number): Hand => ({
  async pointAt(ref) {
    if (await isPointedAt(page, ref)) return false;
    await withElement(page, ref, (element) => element.hover({ timeout }));
    if (!(await isPointedAt(page, ref)))
      throw new Error("The pointer did not reach its object");
    return true;
  },
  async activate(ref) {
    if (ref !== undefined && !(await isPointedAt(page, ref)))
      throw new Error("The pointer is not at the object to activate");
    await page.mouse.down();
    await page.mouse.up();
  },
  async enter(ref, value) {
    const isSelect = await withElement(page, ref, async (element) => {
      if (await element.evaluate((node) => node instanceof HTMLSelectElement)) {
        await element.selectOption({ label: value }, { timeout });
        return true;
      }
      return false;
    });
    if (!isSelect) await editText(page, ref, value);
  },
});

export const touchOn = (page: Page, timeout: number): Hand => ({
  async pointAt() {
    throw new Error("Touch does not hover");
  },
  async activate() {
    throw new Error("Touch activation requires a tap");
  },
  async tap(ref) {
    await withElement(page, ref, (element) => element.tap({ timeout }));
  },
  enter: (ref, value) => editText(page, ref, value),
});
