// Leads one experience directly, so that a test can change the page, the resolver or the executor on its own.
import { fileURLToPath } from "node:url";
import { fileEffects } from "../fixtures/file-manager.ts";
import { adapters } from "../fixtures/registry.ts";
import { intentsFor, scripted, type Script } from "../fixtures/script.ts";
import { tap, type Client, type Session } from "../src/executor.ts";
import { staysOf } from "../src/frame.ts";
import { loadModel, type Id, type Model } from "../src/model.ts";
import { playwrightExecutor, pointer } from "../src/playwright.ts";
import type { Step } from "../src/realize.ts";
import { open, resolve, type Situation } from "../src/resolve.ts";

export const pathOf = (path: string) =>
  fileURLToPath(new URL(path, import.meta.url));

export const files = "urn:ux-app-patterns:file-manager:";
export const tiles = "urn:ux-app-patterns:tiles:";
export const fileManager = loadModel(
  pathOf("../../../apps/file-manager/model/model.yamlld"),
);
export const board = loadModel(pathOf("../fixtures/tiles/model/model.yamlld"));

export const inFiles = intentsFor(files);
export const inTiles = intentsFor(tiles);

export const stayAt = ({ frame }: Situation, vertex: Id) =>
  staysOf(frame).find((stay) => stay.vertex === vertex);

export async function lead(
  model: Model,
  journey: Id,
  client: Client,
  script: Script,
  change: (session: Session) => Session = (session) => session,
  inputMode: Id = pointer,
): Promise<readonly Step[]> {
  const steps: Step[] = [];
  const modality = { select: () => inputMode };
  await playwrightExecutor(
    { timeoutMs: 1500, ...(inputMode === tap ? { phone: "portrait" } : {}) },
    client,
    adapters,
  ).withSession(journey, async (session) => {
    const experience = {
      model,
      session: change(session),
      modality,
      effects: fileEffects,
    };
    const frame = await open(experience, journey);
    await resolve(experience, scripted(script), frame, (step) => {
      steps.push(step);
    });
  });
  return steps;
}

const address: Client = { urlOf: () => "http://localhost:4520/" };

export const leadFiles = (
  script: Script,
  change?: (session: Session) => Session,
) => lead(fileManager, `${files}drive`, address, script, change);
