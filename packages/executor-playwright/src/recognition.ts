// Read-only black-box UI structure recognition for Playwright.
// Never sends input, never injects scripts or window globals; ephemeral JSHandle WeakMap is disposed on close.
import type { ElementHandle, JSHandle, Page } from "@playwright/test";
import type { Locator } from "@ux-app-patterns/execution-model";
import {
  compositeContainers,
  compositeWidgetRoles,
  type RecognizedObject,
  type RecognizedOption,
  type RecognizedStop,
  type RecognizedStructure,
  type RecognizedSurface,
  type RecognizedWidget,
} from "./contract.ts";
import {
  isInterrupted,
  withUniqueElement,
  type LocatorAdapters,
} from "./locators.ts";

const itemRoles = Object.keys(compositeContainers);
const focusableSelector =
  'a[href],area[href],button,input:not([type="hidden"]),select,textarea,details>summary:first-of-type,[contenteditable]:not([contenteditable="false"])';

type Vocabulary = Readonly<{
  nativeRoles: readonly (readonly [selector: string, role: string])[];
  focusable: string;
  controls: readonly string[];
  widgets: readonly string[];
  namedByContent: readonly string[];
}>;

const vocabulary: Vocabulary = {
  nativeRoles: [
    ["a[href],area[href]", "link"],
    [
      'button,input:is([type="button"],[type="submit"],[type="reset"],[type="image"],[type="file"])',
      "button",
    ],
    ['input[type="checkbox"]', "checkbox"],
    ['input[type="radio"]', "radio"],
    ['input[type="search"]', "searchbox"],
    ["input,textarea", "textbox"],
    ["select", "combobox"],
    ["dialog", "dialog"],
    ["h1,h2,h3,h4,h5,h6", "heading"],
  ],
  focusable: focusableSelector,
  controls: [
    ...itemRoles,
    "button",
    "checkbox",
    "combobox",
    "link",
    "searchbox",
    "switch",
    "textbox",
  ],
  widgets: [...compositeWidgetRoles],
  namedByContent: [
    ...itemRoles,
    "button",
    "checkbox",
    "heading",
    "link",
    "switch",
  ],
};

type PageObject = RecognizedObject &
  Readonly<{
    within: readonly string[];
    widget: boolean;
    modal?: "declared" | "top-layer";
    autofocus: boolean;
    current: boolean;
  }>;

type PageReading = Readonly<{
  document: string;
  objects: readonly PageObject[];
  targetKey: string;
  position?: RecognizedObject;
}>;

type ElementRegistry = {
  readonly keys: WeakMap<Element, string>;
  next: number;
};

/** Self-contained page function reading the visible DOM tree into pure structure data. Never mutates the page. */
const readPage = ({
  registry,
  target,
  vocabulary,
}: Readonly<{
  registry: ElementRegistry;
  target: Element;
  vocabulary: Vocabulary;
}>): PageReading => {
  const objects: PageObject[] = [];
  const dom = {
    keyOf(el: Element): string {
      const known = registry.keys.get(el);
      if (known) return known;
      const key = `${performance.timeOrigin}/${registry.next++}`;
      registry.keys.set(el, key);
      return key;
    },
    isHidden(el: Element): boolean {
      if (
        el.getAttribute("aria-hidden") === "true" ||
        (el as HTMLElement).inert
      )
        return true;
      return (
        getComputedStyle(el).display !== "contents" && !el.checkVisibility()
      );
    },
    roleOf(el: Element): string {
      const declared = (el.getAttribute("role") ?? "")
        .trim()
        .split(/\s+/)[0]
        ?.toLowerCase();
      if (declared && declared !== "none" && declared !== "presentation")
        return declared;
      return (
        vocabulary.nativeRoles.find(([sel]) => el.matches(sel))?.[1] ??
        "generic"
      );
    },
    focusOf(el: Element, role: string): RecognizedObject["focus"] {
      if (el.hasAttribute("tabindex"))
        return (el as HTMLElement).tabIndex < 0 ? "programmatic" : "stop";
      if (el.matches(vocabulary.focusable)) return "stop";
      return vocabulary.controls.includes(role) ? "missing" : "none";
    },
    nameOf(el: Element, role: string): string {
      const root = el.getRootNode() as Document | ShadowRoot;
      const labelled = (el.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => root.getElementById(id)?.textContent ?? "")
        .join(" ");
      const labels = [...((el as HTMLInputElement).labels ?? [])]
        .map((label) => label.textContent ?? "")
        .join(" ");
      for (const raw of [
        labelled,
        el.getAttribute("aria-label"),
        labels,
        vocabulary.namedByContent.includes(role) ? el.textContent : "",
        el.getAttribute("title"),
        el.getAttribute("placeholder"),
      ]) {
        const text = (raw ?? "").replace(/\s+/g, " ").trim();
        if (text) return text;
      }
      return "";
    },
    optionsOf(el: Element): readonly RecognizedOption[] | undefined {
      if (!(el instanceof HTMLSelectElement) || el.multiple || el.size > 1)
        return undefined;
      return [...el.options]
        .filter((option) => getComputedStyle(option).display !== "none")
        .map((option) => ({
          name: option.label,
          chosen: option.selected,
          disabled: option.matches(":disabled"),
        }));
    },
    describe(el: Element): RecognizedObject {
      const role = dom.roleOf(el);
      const options = dom.optionsOf(el);
      return {
        key: dom.keyOf(el),
        role,
        name: dom.nameOf(el, role),
        focus: dom.focusOf(el, role),
        ...(options && { options }),
      };
    },
    visit(el: Element, within: readonly string[]): void {
      if (dom.isHidden(el)) return;
      const role = dom.roleOf(el);
      const modal: PageObject["modal"] = el.matches(":modal")
        ? "top-layer"
        : el.getAttribute("aria-modal") === "true"
          ? "declared"
          : undefined;
      const widget =
        vocabulary.widgets.includes(role) && el.hasAttribute("role");
      const isControl =
        !el.matches(":disabled") &&
        (vocabulary.controls.includes(role) ||
          dom.focusOf(el, role) === "stop");
      let entry: PageObject | undefined;
      if (
        el === target ||
        ((widget || modal || isControl) &&
          getComputedStyle(el).visibility === "visible")
      ) {
        const current =
          role === "radio"
            ? el.getAttribute("aria-checked") === "true" ||
              (el as HTMLInputElement).checked === true
            : el.getAttribute("aria-selected") === "true" ||
              !["false", null].includes(el.getAttribute("aria-current"));
        entry = {
          ...dom.describe(el),
          within,
          widget,
          autofocus: el.hasAttribute("autofocus"),
          current,
          ...(modal ? { modal } : {}),
        };
        objects.push(entry);
      }
      if (el.matches("select")) return;
      const nextWithin =
        entry && (entry.modal || entry.widget)
          ? [entry.key, ...within]
          : within;
      for (const child of el.children) dom.visit(child, nextWithin);
    },
  };

  dom.visit(document.documentElement, []);
  const active = document.activeElement;
  const pos =
    active && active !== document.body && active !== document.documentElement
      ? active
      : null;
  return {
    document: `${performance.timeOrigin}`,
    objects,
    targetKey: dom.keyOf(target),
    ...(pos ? { position: dom.describe(pos) } : {}),
  };
};

const objectOf = ({
  key,
  role,
  name,
  focus,
  options,
}: RecognizedObject): RecognizedObject => ({
  key,
  role,
  name,
  focus,
  ...(options && { options }),
});

type OpenersOf = (container: string) => readonly RecognizedObject[];

function stopsOf(
  members: readonly PageObject[],
  openersOf: OpenersOf,
): readonly RecognizedStop[] {
  const widgets = new Map(
    members.filter((item) => item.widget).map((item) => [item.key, item]),
  );
  const holderOf = ({ role, within }: PageObject) =>
    within.find((key) =>
      compositeContainers[role]?.includes(widgets.get(key)?.role ?? ""),
    );
  const stops: RecognizedStop[] = [];
  for (const item of members) {
    if (holderOf(item)) continue;
    if (item.widget) {
      const items = members.filter((cand) => holderOf(cand) === item.key);
      const current = items.find((cand) => cand.current)?.key;
      stops.push({
        kind: "widget",
        container: objectOf(item),
        items: items.map(objectOf),
        ...(current ? { current } : {}),
        openers: openersOf(item.key),
      });
    } else {
      stops.push({ kind: "object", object: objectOf(item) });
    }
  }
  return stops;
}

function structureOf(
  { document, objects }: Pick<PageReading, "document" | "objects">,
  openersOf: OpenersOf,
): RecognizedStructure {
  const modals = (["declared", "top-layer"] as const).flatMap((kind) =>
    objects.filter(({ modal }) => modal === kind),
  );
  const surfaceOf = ({ within }: PageObject) =>
    within.find((key) => modals.some((modal) => modal.key === key)) ?? document;
  const surface = (container: RecognizedObject): RecognizedSurface => {
    const members = objects.filter(
      (item) => !item.modal && surfaceOf(item) === container.key,
    );
    const autofocus = members.find((item) => item.autofocus)?.key;
    return {
      kind: "surface",
      container,
      ...(autofocus ? { autofocus } : {}),
      stops: stopsOf(members, openersOf),
      openers: openersOf(container.key),
    };
  };
  return {
    surfaces: [
      surface({ key: document, role: "document", name: "", focus: "none" }),
      ...modals.map((modal) => surface(objectOf(modal))),
    ],
  };
}

function openContainerKeys({
  surfaces,
}: RecognizedStructure): ReadonlySet<string> {
  return new Set(
    surfaces.flatMap((surface) => [
      surface.container.key,
      ...surface.stops
        .filter((stop): stop is RecognizedWidget => stop.kind === "widget")
        .map((widget) => widget.container.key),
    ]),
  );
}

function enclosingOpeners(
  { surfaces }: RecognizedStructure,
  key: string,
): readonly RecognizedObject[] {
  for (const surface of surfaces) {
    const stop = surface.stops.find((candidate) =>
      candidate.kind === "object"
        ? candidate.object.key === key
        : candidate.container.key === key ||
          candidate.items.some((item) => item.key === key),
    );
    if (!stop) continue;
    return stop.kind === "widget"
      ? [...stop.openers, ...surface.openers]
      : surface.openers;
  }
  return [];
}

export type RecognizedTargetPage = Readonly<{
  structure: RecognizedStructure;
  target: RecognizedObject;
  observedPosition?: RecognizedObject;
}>;

/** Session-scoped read-only UI structure recognizer with out-of-band handle disposal. */
export class PlaywrightRecognition {
  private readonly page: Page;
  private readonly adapters: LocatorAdapters;
  private registry: JSHandle<ElementRegistry> | undefined;
  private readonly openers = new Map<string, readonly RecognizedObject[]>();
  private lastInteraction?: Readonly<{
    target: RecognizedObject;
    before: RecognizedStructure;
  }>;

  constructor(page: Page, adapters: LocatorAdapters) {
    this.page = page;
    this.adapters = adapters;
  }

  recordOpenedFrom(
    target: RecognizedObject,
    before: RecognizedStructure,
  ): void {
    this.lastInteraction = { target, before };
  }

  private openersOf(container: string): readonly RecognizedObject[] {
    if (
      this.lastInteraction &&
      !openContainerKeys(this.lastInteraction.before).has(container)
    ) {
      const { before, target } = this.lastInteraction;
      this.openers.set(container, [
        target,
        ...enclosingOpeners(before, target.key),
      ]);
    }
    return this.openers.get(container) ?? [];
  }

  async recognizeTarget(
    locators: readonly Locator[],
  ): Promise<RecognizedTargetPage> {
    return withUniqueElement(
      this.page,
      this.adapters,
      locators,
      async ({ handle }) => this.recognizeHandle(handle),
    );
  }

  private async recognizeHandle(
    target: ElementHandle<HTMLElement>,
  ): Promise<RecognizedTargetPage> {
    const registry = await this.currentRegistry();
    const reading = await this.page.evaluate(readPage, {
      registry,
      target,
      vocabulary,
    });
    const found = reading.objects.find(
      (object) => object.key === reading.targetKey,
    );
    if (!found)
      throw new Error(
        "The target element is not part of the recognized visible UI structure",
      );
    return {
      structure: structureOf(reading, (container) => this.openersOf(container)),
      target: objectOf(found),
      ...(reading.position ? { observedPosition: reading.position } : {}),
    };
  }

  async focusedKey(): Promise<string | undefined> {
    const registry = await this.currentRegistry();
    return this.page.evaluate((reg) => {
      const active = document.activeElement;
      if (
        !active ||
        active === document.body ||
        active === document.documentElement
      )
        return undefined;
      return reg.keys.get(active);
    }, registry);
  }

  private async currentRegistry(): Promise<JSHandle<ElementRegistry>> {
    if (this.registry) {
      try {
        await this.registry.evaluate(() => true);
        return this.registry;
      } catch (error) {
        if (!isInterrupted(error)) throw error;
        await this.registry.dispose().catch(() => {});
        this.registry = undefined;
      }
    }
    this.registry = await this.page.evaluateHandle(() => ({
      keys: new WeakMap<Element, string>(),
      next: 0,
    }));
    return this.registry;
  }

  async dispose(): Promise<void> {
    if (this.registry) {
      await this.registry.dispose().catch(() => {});
      this.registry = undefined;
    }
    this.openers.clear();
  }
}
