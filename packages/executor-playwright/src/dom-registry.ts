import type { ElementHandle, Page } from "@playwright/test";
import type { Ref } from "@ux-app-patterns/execution-model";

/** What the page keeps for this executor: names for its elements, and how often it changed. */
export type DomRegistry = {
  document: string;
  changes: number;
  refOf(element: Element): string;
  elementOf(ref: string): Element | undefined;
};

declare global {
  interface Window {
    __ujg: DomRegistry;
  }
}

/** Runs in the page before anything else does. Must stay self-contained for `page.addInitScript`. */
export function install() {
  const refs = new WeakMap<Element, string>();
  const elements = new Map<string, WeakRef<Element>>();
  const cleanup = new FinalizationRegistry<string>((ref) => {
    elements.delete(ref);
  });
  const document_ = crypto.randomUUID();
  let nextId = 0;
  const registry: DomRegistry = {
    document: document_,
    changes: 0,
    refOf(element) {
      const known = refs.get(element);
      if (known !== undefined) return known;
      const ref = `${document_}/${nextId++}`;
      refs.set(element, ref);
      elements.set(ref, new WeakRef(element));
      cleanup.register(element, ref);
      return ref;
    },
    elementOf(ref) {
      const element = elements.get(ref)?.deref();
      return element?.isConnected ? element : undefined;
    },
  };
  window.__ujg = registry;
  new MutationObserver(() => registry.changes++).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  // What a person enters or checks changes no node.
  for (const type of ["input", "change"])
    addEventListener(type, () => registry.changes++, true);
}

/** Acquires a live element handle for `ref` and guarantees disposal on both success and failure. */
export async function withElement<T>(
  page: Page,
  ref: Ref,
  work: (element: ElementHandle<HTMLElement>) => Promise<T>,
): Promise<T> {
  const handle = await page.evaluateHandle(
    (id) => window.__ujg.elementOf(id) as HTMLElement | undefined,
    ref,
  );
  const element = handle.asElement() as ElementHandle<HTMLElement> | null;
  if (!element) {
    await handle.dispose();
    throw new Error("The object is not there any more");
  }
  try {
    return await work(element);
  } finally {
    await element.dispose();
  }
}

export const stateOf = (page: Page) =>
  page.evaluate(() => `${window.__ujg.document}/${window.__ujg.changes}`);

/** Whether `error` says that the page changed, not that something was asked wrongly. */
export const isInterrupted = (error: unknown): boolean =>
  error instanceof Error &&
  /context was destroyed|Cannot find context with specified id|Timeout .* exceeded/i.test(
    error.message,
  );

export async function readOnce<T>(
  page: Page,
  work: () => Promise<T>,
): Promise<T | undefined> {
  const before = await stateOf(page);
  const isSame = async () => (await stateOf(page)) === before;
  try {
    const result = await work();
    return (await isSame()) ? result : undefined;
  } catch (error) {
    // What was not found in a page that changed meanwhile says nothing about the page.
    if (!isInterrupted(error) && (await isSame())) throw error;
    return undefined;
  }
}
