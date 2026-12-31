// What a session's browser is like, as data. Nothing here starts one.
import type { BrowserContextOptions, LaunchOptions } from "@playwright/test";
import type { ClientProxy, Settings } from "@ux-app-patterns/execution-model";

/** In CSS pixels. */
type Size = Readonly<{ width: number; height: number }>;

type Screen = Readonly<{ viewport: Size; deviceScaleFactor: number }>;

type Orientation = "portrait" | "landscape";

/** Whatever is left out is as Playwright has it. */
export type BrowserEnvironment = Partial<Screen> &
  Readonly<{
    /** It has touch, and lays out pages like the browser of a phone. */
    phone?: true;
    locale?: string;
    timezone?: string;
  }>;

/** The screen of a phone, as far as the options `viewport` and `deviceScaleFactor` do not state another one. */
const defaultPhoneScreens: Readonly<Record<Orientation, Screen>> = {
  portrait: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 },
  landscape: { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2 },
};

function phoneOf(phone: unknown): BrowserEnvironment {
  if (phone === undefined) return {};
  if (phone !== "portrait" && phone !== "landscape")
    throw new Error("phone must be portrait or landscape");
  return { phone: true, ...defaultPhoneScreens[phone] };
}

const isLength = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) > 0;

function viewportOf(viewport: unknown): Size {
  const { width, height, ...others } = Object(viewport) as Settings;
  if (!isLength(width) || !isLength(height) || Object.keys(others).length)
    throw new Error("viewport must state width and height in whole pixels");
  return { width, height };
}

function scaleOf(factor: unknown): number {
  if (typeof factor !== "number" || !Number.isFinite(factor) || factor <= 0)
    throw new Error("deviceScaleFactor must be a number above 0");
  return factor;
}

/** `accepts` throws if a browser would not know the value either. */
function knownName(
  option: string,
  value: unknown,
  accepts: (value: string) => unknown,
): string {
  if (typeof value !== "string" || !value)
    throw new Error(`${option} must be a text`);
  try {
    accepts(value);
  } catch (cause) {
    throw new Error(`Unknown ${option} ${value}`, { cause });
  }
  return value;
}

export function environmentOf({
  phone,
  viewport,
  deviceScaleFactor,
  locale,
  timezone,
}: Settings): BrowserEnvironment {
  return {
    ...phoneOf(phone),
    ...(viewport !== undefined && { viewport: viewportOf(viewport) }),
    ...(deviceScaleFactor !== undefined && {
      deviceScaleFactor: scaleOf(deviceScaleFactor),
    }),
    ...(locale !== undefined && {
      locale: knownName("locale", locale, Intl.getCanonicalLocales),
    }),
    ...(timezone !== undefined && {
      timezone: knownName("timezone", timezone, (timeZone) =>
        Intl.DateTimeFormat(undefined, { timeZone }),
      ),
    }),
  };
}

/** A browser belongs to one session, so its proxy also gets what the browser requests outside of the page. */
export const launchOptionsOf = (
  headless: boolean,
  proxy: ClientProxy | undefined,
): LaunchOptions => ({
  headless,
  ...(proxy && { proxy: { server: proxy.server } }),
  // Unlike Playwright's ignoreHTTPSErrors, this accepts one key and keeps refusing every other.
  ...(proxy?.publicKey !== undefined && {
    args: [`--ignore-certificate-errors-spki-list=${proxy.publicKey}`],
  }),
});

export const contextOptionsOf = ({
  phone,
  timezone,
  ...others
}: BrowserEnvironment): BrowserContextOptions => ({
  ...others,
  ...(phone && { hasTouch: true, isMobile: true }),
  ...(timezone !== undefined && { timezoneId: timezone }),
});
