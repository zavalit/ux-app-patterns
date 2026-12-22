// An executor for the web that uses Playwright. It interprets locators, owns the elements they find and moves a pointer.
import { chromium } from "@playwright/test";
import {
  keyboard,
  pointer,
  tap,
  type Client,
  type Executor,
} from "@ux-app-patterns/execution-model";
import { install, isInterrupted, readOnce } from "./dom-registry.ts";
import { pointerOn, touchOn } from "./hands.ts";
import { keyboardOn } from "./keyboard.ts";
import { Look, type LocatorAdapters } from "./look.ts";

export type PlaywrightOptions = Readonly<{
  headless?: boolean;
  timeoutMs?: number;
  phone?: "portrait" | "landscape";
}>;

export const playwrightExecutor = (
  { headless = true, timeoutMs = 5000, phone }: PlaywrightOptions,
  client: Client,
  adapters: LocatorAdapters = {},
): Executor => ({
  async withSession(entry, work) {
    const browser = await chromium.launch({ headless });
    try {
      const page = await browser.newPage(
        phone
          ? {
              hasTouch: true,
              isMobile: true,
              viewport:
                phone === "portrait"
                  ? { width: 390, height: 844 }
                  : { width: 844, height: 390 },
              deviceScaleFactor: 2,
            }
          : {},
      );

      await page.addInitScript(install);
      await page.goto(client.urlOf(entry));
      return await work({
        modalities: phone ? [tap, keyboard] : [pointer, keyboard],
        timeoutMs,
        async read(read) {
          try {
            return await readOnce(page, () => read(new Look(page, adapters)));
          } catch (error) {
            if (isInterrupted(error)) return undefined;
            throw error;
          }
        },
        hand(modality) {
          if (phone && modality === tap) return touchOn(page, timeoutMs);
          if (!phone && modality === pointer) return pointerOn(page, timeoutMs);
          if (modality === keyboard) return keyboardOn(page, timeoutMs);
          throw new Error(`Unsupported: the modality ${modality}`);
        },
      });
    } finally {
      await browser.close();
    }
  },
});
