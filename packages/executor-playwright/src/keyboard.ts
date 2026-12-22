import type { Page } from "@playwright/test";
import type {
  FocusMoveKind,
  FocusMovement,
  Hand,
  Ref,
} from "@ux-app-patterns/execution-model";
import { withElement } from "./dom-registry.ts";
import { readSnapshot } from "./look.ts";

/** Read focus, never assign it. The exact target is the already selected rendered object. */
const focused = (page: Page) =>
  page.evaluate(() =>
    window.__ujg.refOf(document.activeElement ?? document.body),
  );

async function requireFocus(page: Page, ref: Ref) {
  if ((await focused(page)) !== ref)
    throw new Error("The object does not have keyboard focus");
}

/** A text mutation is actual input, not assignment to a DOM property. */
export async function editText(page: Page, ref: Ref, value: string) {
  await requireFocus(page, ref);
  await withElement(page, ref, async (element) => {
    if (
      !(await element.evaluate(
        (node) =>
          node instanceof HTMLTextAreaElement ||
          (node instanceof HTMLInputElement &&
            ["text", "search", "email", "url", "tel", "password"].includes(
              node.type,
            )),
      ))
    )
      throw new Error("Unsupported: text mutation requires a text control");
    await page.keyboard.press("ControlOrMeta+A");
    if (value) await page.keyboard.type(value);
    else await page.keyboard.press("Backspace");
    await requireFocus(page, ref);
    if (
      (await element.evaluate(
        (node) => (node as HTMLInputElement | HTMLTextAreaElement).value,
      )) !== value
    )
      throw new Error(
        "The text mutation did not establish the requested value",
      );
  });
}

/** Tab between controls; use the vertical composite pattern when both objects are in the same tree or menu. */
async function focusKind(page: Page, target: Ref): Promise<FocusMoveKind> {
  return page.evaluate((ref) => {
    const aim = window.__ujg.elementOf(ref);
    if (!aim) throw new Error("The focus target is no longer present");
    const at = document.activeElement;
    const owner = aim.closest('[role="tree"], [role="menu"]');
    if (
      at &&
      owner &&
      at.closest('[role="tree"], [role="menu"]') === owner &&
      at.matches(
        '[role="treeitem"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]',
      ) &&
      aim.matches(
        '[role="treeitem"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]',
      )
    )
      return at.compareDocumentPosition(aim) & Node.DOCUMENT_POSITION_FOLLOWING
        ? "nextItem"
        : "previousItem";
    // Do not cycle through browser chrome when the desired stop is behind us.
    return at &&
      at !== document.body &&
      at.compareDocumentPosition(aim) & Node.DOCUMENT_POSITION_PRECEDING
      ? "previousStop"
      : "nextStop";
  }, target);
}

const focusKeys: Record<FocusMoveKind, string> = {
  nextStop: "Tab",
  previousStop: "Shift+Tab",
  nextItem: "ArrowDown",
  previousItem: "ArrowUp",
};

async function moveFocus(
  page: Page,
  target: Ref,
  timeout: number,
  record: (move: FocusMovement) => void | Promise<void>,
) {
  const visited = new Set<string>();
  const deadline = Date.now() + timeout;
  let at = await focused(page);
  while (at !== target) {
    if (visited.has(at) || visited.size >= 80 || Date.now() >= deadline)
      throw new Error(
        "The target is not reachable by the generated keyboard route",
      );
    visited.add(at);
    const moveKind = await focusKind(page, target);
    const key = focusKeys[moveKind];
    await page.keyboard.press(key);
    at = await focused(page);
    const description = readSnapshot(
      await page
        .locator(":focus")
        .ariaSnapshot({ timeout: 500 })
        .catch(() => ""),
    );
    await record({ key, moveKind, ref: at as Ref, ...description });
  }
}

export const keyboardOn = (page: Page, timeout: number): Hand => ({
  async pointAt() {
    throw new Error("A keyboard cannot point at an object");
  },
  moveFocus: (ref, record) => moveFocus(page, ref, timeout, record),
  async focusStep(kind, ref) {
    const before = await focused(page);
    await page.keyboard.press(focusKeys[kind]);
    await requireFocus(page, ref);
    if (before === ref) throw new Error("Focus did not move");
  },
  async activate(ref) {
    if (ref === undefined)
      throw new Error("Keyboard activation requires a target");
    await requireFocus(page, ref);
    const space = await withElement(page, ref, (element) =>
      element.evaluate((node) =>
        node.matches(
          'input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"]',
        ),
      ),
    );
    await page.keyboard.press(space ? "Space" : "Enter");
  },
  enter: (ref, value) => editText(page, ref, value),
});
