// Dev-only browser overlay (`@ux-app-patterns/inspector/overlay`): outlines each ObservationBinding's matched elements.
// Depends strictly on @ux-app-patterns/execution-model and dom-accessibility-api; zero UJG, zero Astro.
import type { Locator } from "@ux-app-patterns/execution-model";
import {
  computeAccessibleDescription,
  computeAccessibleName,
  getRole,
  isDisabled,
} from "dom-accessibility-api";
import type { InspectorEntry } from "./types.ts";

export type OverlayLocatorAdapter = (payload: unknown) => Iterable<Element>;
export type OverlayLocatorAdapters = Readonly<
  Record<string, OverlayLocatorAdapter>
>;

export type OverlayOptions = Readonly<{
  adapters?: OverlayLocatorAdapters;
}>;

export const defaultOverlayAdapters: OverlayLocatorAdapters = Object.freeze({
  "urn:ux-app-patterns:locator:css": (selector) =>
    typeof selector === "string"
      ? document.body.querySelectorAll(selector)
      : [],
});

const colors = { state: "#3b82f6", command: "#f59e0b" } as const;
const storage = "ujg-inspector";

function canonicalKey(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalKey).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalKey(entry)}`).join(",")}}`;
}

/** Reads one consistent look of document.body; undefined means the locator cannot be evaluated here. */
function reader(adapters: OverlayLocatorAdapters) {
  const found = new Map<string, readonly Element[] | undefined>();
  const names = new Map<Element, string>();
  const nameOf = (el: Element) => {
    if (!names.has(el)) names.set(el, computeAccessibleName(el));
    return names.get(el)!;
  };
  const visible = [...document.body.querySelectorAll("*")].filter(
    (el) =>
      el.checkVisibility() && !el.closest('[aria-hidden="true"], [hidden]'),
  );

  const state = (el: Element, feature: string): string | null => {
    switch (feature) {
      case "checked":
        if (el instanceof HTMLInputElement && /checkbox|radio/.test(el.type))
          return el.indeterminate ? "mixed" : String(el.checked);
        return el.getAttribute("aria-checked");
      case "disabled":
        return String(
          isDisabled(el) || el.closest('[aria-disabled="true"]') !== null,
        );
      case "selected":
        if (el instanceof HTMLOptionElement) return String(el.selected);
        return el.getAttribute("aria-selected");
      case "has-popup":
        return el.getAttribute("aria-haspopup");
      default:
        return el.getAttribute(`aria-${feature}`);
    }
  };

  const inside = (els: readonly Element[], within: readonly Locator[]) => {
    let result = els;
    for (const context of within) {
      const scopes = find(context);
      if (!scopes) return undefined;
      result = result.filter((el) =>
        scopes.some((scope) => scope !== el && scope.contains(el)),
      );
    }
    return result;
  };

  function evaluate(locator: Locator): readonly Element[] | undefined {
    if (locator.kind === "custom") {
      const [key, ...more] = Object.keys(locator.extensions).filter((name) =>
        Object.hasOwn(adapters, name),
      );
      if (key === undefined || more.length) return undefined;
      const matches = new Set(adapters[key]!(locator.extensions[key]));
      return inside(
        visible.filter((el) => matches.has(el)),
        locator.within,
      );
    }
    const { role, name, description, features, relations } = locator;
    if (role === undefined || relations.some(({ type }) => type !== "owns"))
      return undefined;
    let result = visible.filter(
      (el) =>
        getRole(el) === role &&
        (name === undefined || nameOf(el) === name) &&
        (description === undefined ||
          computeAccessibleDescription(el) === description) &&
        Object.entries(features).every(
          ([feature, value]) => state(el, feature) === value,
        ),
    );
    for (const { target } of relations) {
      const owned = find(target);
      if (!owned) return undefined;
      result = result.filter((el) =>
        owned.some(
          (o) =>
            el.contains(o) ||
            (o.id !== "" &&
              (el.getAttribute("aria-owns") ?? "").split(/\s+/).includes(o.id)),
        ),
      );
    }
    return inside(result, locator.within);
  }

  function find(locator: Locator) {
    const key = canonicalKey(locator);
    if (!found.has(key)) found.set(key, evaluate(locator));
    return found.get(key);
  }

  /** The intersection of what each locator finds, in document order. */
  return (locators: readonly Locator[]) => {
    let result: readonly Element[] | undefined;
    for (const locator of locators) {
      const next = find(locator);
      if (!next) return undefined;
      result = result ? result.filter((el) => next.includes(el)) : next;
    }
    return result ?? [];
  };
}

const style = (el: HTMLElement, cssText: string) =>
  (el.style.cssText = cssText);

export function boot(
  manifest: readonly InspectorEntry[],
  options: OverlayOptions = {},
) {
  const adapters = options.adapters ?? defaultOverlayAdapters;
  const layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  style(
    layer,
    "position:fixed;inset:0;pointer-events:none;z-index:2147483647;font:10px/1.4 system-ui,sans-serif;margin:0;padding:0;border:0;background:none;overflow:visible",
  );
  const marks = document.createElement("div");
  const pill = document.createElement("button");
  style(
    pill,
    "position:fixed;right:12px;bottom:12px;pointer-events:auto;padding:4px 10px;border-radius:999px;border:1px solid #555;background:#111;color:#eee;font:600 12px system-ui,sans-serif;cursor:pointer",
  );
  layer.append(marks, pill);

  /** A modal dialog sits in the browser's top layer and makes the rest inert, so the layer moves into it. */
  const host = () =>
    [...document.querySelectorAll("dialog")].findLast((d) =>
      d.matches(":modal"),
    ) ?? document.documentElement;
  const mount = () => {
    const parent = host();
    if (layer.parentElement !== parent) parent.append(layer);
  };
  mount();

  const detailed = new Set<string>();
  const warned = new Set<string>();
  let frame = 0;
  const draw = () => {
    frame = 0;
    mount();
    const read = reader(adapters);
    const found = new Map<
      Element,
      { labels: string[]; kind: InspectorEntry["kind"] }
    >();
    let present = 0;
    for (const { label, kind, locators } of manifest) {
      const els = read(locators);
      if (!els) {
        if (!warned.has(label)) console.warn(`[ujg] cannot evaluate: ${label}`);
        warned.add(label);
        continue;
      }
      if (els.length) present++;
      els.forEach((el, i) => {
        const mark = found.get(el) ?? { labels: [], kind };
        mark.labels.push(els.length > 1 ? `${label} #${i + 1}` : label);
        found.set(el, mark);
      });
    }
    marks.replaceChildren(
      ...[...found].flatMap(([el, { labels, kind }]) => {
        const r = el.getBoundingClientRect();
        const text = labels.join(" · ");
        const color = colors[kind];
        const dot = document.createElement("span");
        dot.title = text;
        style(
          dot,
          `position:fixed;left:${r.left - 4}px;top:${r.top - 4}px;width:8px;height:8px;border-radius:50%;background:${color};box-shadow:0 0 0 1.5px #fff;pointer-events:auto;cursor:pointer`,
        );
        dot.addEventListener("click", (event) => {
          event.stopPropagation();
          if (!detailed.delete(text)) detailed.add(text);
          schedule();
        });
        if (!detailed.has(text)) return [dot];
        const box = document.createElement("span");
        style(
          box,
          `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;border:1.5px solid ${color};box-sizing:border-box`,
        );
        const tag = document.createElement("span");
        tag.textContent = text;
        style(
          tag,
          `position:absolute;left:6px;top:-15px;padding:0 3px;background:${color};color:#000;white-space:nowrap`,
        );
        box.append(tag);
        return [box, dot];
      }),
    );
    pill.textContent = `UJG ${present}`;
  };
  const schedule = () => (frame ||= requestAnimationFrame(draw));
  // Own redraws and re-mounting the layer are not changes of the application.
  const observer = new MutationObserver((records) => {
    if (
      records.some(
        (r) =>
          !layer.contains(r.target) &&
          ![...r.addedNodes, ...r.removedNodes].includes(layer),
      )
    )
      schedule();
  });

  const set = (on: boolean) => {
    localStorage.setItem(storage, on ? "on" : "off");
    observer.disconnect();
    cancelAnimationFrame(frame);
    frame = 0;
    removeEventListener("scroll", schedule, true);
    removeEventListener("resize", schedule);
    marks.replaceChildren();
    pill.textContent = "UJG";
    pill.style.opacity = on ? "1" : "0.6";
    if (!on) return;
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    addEventListener("scroll", schedule, true);
    addEventListener("resize", schedule);
    schedule();
  };
  pill.addEventListener("click", (event) => {
    event.stopPropagation();
    set(localStorage.getItem(storage) !== "on");
  });
  set(localStorage.getItem(storage) === "on");
}
