// Observes whether the application may have changed during an interaction attempt.
// Strictly black-box: reads aria snapshots, document timeOrigin/URL, and HTTP requests; zero page script injection.
import type { Frame, Page, Request } from "@playwright/test";
import {
  AttemptError,
  type AttemptOutcome,
} from "@ux-app-patterns/execution-model";

export type AttemptCommand = "move" | "activate" | "mutate" | "press";

export type AttemptChannel = Readonly<{
  /** Routes every physical input sent during an attempt so decisive actions and state changes are tracked. */
  send(command: AttemptCommand, dispatch: () => Promise<void>): Promise<void>;
}>;

export type ObservedAttempt = AttemptChannel &
  Readonly<{
    observed(): Promise<AttemptOutcome>;
  }>;

const readMethods: readonly string[] = ["GET", "HEAD", "OPTIONS"];

type PageReading =
  | Readonly<{ kind: "ok"; url: string; document: number; objects: string }>
  | Readonly<{ kind: "unreadable"; reason: string }>;

async function frameSnapshot(frame: Frame): Promise<string> {
  const objects = await frame.locator("html").ariaSnapshot({ timeout: 2000 });
  const values = await frame
    .locator("[aria-valuenow],[aria-valuetext],[aria-current]")
    .evaluateAll((elements) =>
      elements.map((element) => [
        element.getAttribute("aria-valuenow"),
        element.getAttribute("aria-valuetext"),
        element.getAttribute("aria-current"),
      ]),
    );
  return `${objects}\n${JSON.stringify(values)}`;
}

async function readApplicationState(page: Page): Promise<PageReading> {
  try {
    const document = await page.evaluate(() => performance.timeOrigin);
    const objects = (
      await Promise.all(page.frames().map((frame) => frameSnapshot(frame)))
    ).join("\n");
    return { kind: "ok", url: page.url(), document, objects };
  } catch (error) {
    return {
      kind: "unreadable",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

function changeObserved(
  before: PageReading,
  after: PageReading,
): string | undefined {
  if (before.kind === "unreadable" || after.kind === "unreadable")
    return "the state of the page could not be read before and after the moves";
  if (before.document !== after.document || before.url !== after.url)
    return "the page navigated during the moves";
  return before.objects === after.objects
    ? undefined
    : "objects on the page changed during the moves";
}

/** Runs `work` under black-box observation; returns an `observed()` query reporting `unchanged` vs `uncertain`. */
export async function withObservation<T>(
  page: Page,
  work: (attempt: ObservedAttempt) => Promise<T>,
): Promise<T> {
  let before: PageReading | undefined;
  let written: string | undefined;
  let decisive: string | undefined;

  const onRequest = (request: Request) => {
    if (before && !readMethods.includes(request.method()))
      written ??= request.method();
  };

  const send = async (
    command: AttemptCommand,
    dispatch: () => Promise<void>,
  ) => {
    before ??= await readApplicationState(page);
    if (command !== "move")
      decisive ??= `input that can take the transition was sent (${command})`;
    try {
      await dispatch();
    } catch (error) {
      decisive ??= `sending a ${command} did not complete`;
      throw error;
    }
  };

  const observed = async (): Promise<AttemptOutcome> => {
    const reason =
      decisive ??
      (before
        ? changeObserved(before, await readApplicationState(page))
        : undefined) ??
      (written
        ? `the page sent a ${written} request during the moves`
        : undefined);
    return reason ? { kind: "uncertain", reason } : { kind: "unchanged" };
  };

  page.context().on("request", onRequest);
  try {
    return await work({ send, observed });
  } finally {
    page.context().off("request", onRequest);
  }
}

/** Runs one interaction attempt; if `work` throws, wraps the error in `AttemptError` with its observed `AttemptOutcome`. */
export async function withObservedAttempt<T>(
  page: Page,
  work: (attempt: AttemptChannel) => Promise<T>,
): Promise<T> {
  return withObservation(page, async ({ send, observed }) => {
    try {
      return await work({ send });
    } catch (error) {
      if (error instanceof AttemptError) throw error;
      const outcome = await observed();
      const message = error instanceof Error ? error.message : String(error);
      throw new AttemptError(message, outcome, { cause: error });
    }
  });
}
