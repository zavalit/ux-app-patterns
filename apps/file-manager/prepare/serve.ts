// Serves a built site for as long as something depends on it. Vite owns the server and its lifecycle.
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type {
  Inputs,
  PreparationComponent,
} from "@ux-app-patterns/execution-model";
import { preview, type PreviewServer } from "vite";
import { refuseUnknown } from "./validate.ts";

const root = fileURLToPath(new URL("../", import.meta.url));

const asError = (cause: unknown): Error =>
  cause instanceof Error ? cause : new Error(String(cause), { cause });

/** Whatever a preparation provides as the site arrives unchecked. Vite would serve a missing directory too. */
function directoryOf(site: unknown): string {
  if (
    typeof site !== "object" ||
    site === null ||
    !("directory" in site) ||
    typeof site.directory !== "string" ||
    !statSync(site.directory, { throwIfNoEntry: false })?.isDirectory()
  )
    throw new Error(
      "The serve input site must be a mapping with an existing directory",
    );
  return site.directory;
}

type Started =
  | Readonly<{ kind: "listening"; server: PreviewServer; url: string }>
  | Readonly<{ kind: "not-provided"; error: Error }>;

async function start(inputs: Inputs): Promise<Started> {
  try {
    refuseUnknown("serve input", inputs, ["site"]);
    const server = await preview({
      root,
      configFile: false,
      appType: "mpa",
      logLevel: "warn",
      build: { outDir: directoryOf(inputs.site) },
      // The system chooses a free port; Vite reports which.
      preview: { host: "127.0.0.1", port: 0 },
    });
    const url = server.resolvedUrls?.local[0];
    if (url !== undefined) return { kind: "listening", server, url };
    await server.close();
    throw new Error("Vite reports no local address");
  } catch (cause) {
    return { kind: "not-provided", error: asError(cause) };
  }
}

async function close(server: PreviewServer): Promise<readonly Error[]> {
  try {
    await server.close();
    return [];
  } catch (cause) {
    return [asError(cause)];
  }
}

export default {
  role: "preparation",
  create(options) {
    refuseUnknown("serve option", options);
    return async ({ inputs }, use) => {
      const started = await start(inputs);
      if (started.kind === "not-provided") return started;
      // By contract `use` never rejects, but the server is closed even if it does.
      const [dependents] = await Promise.allSettled([
        use({ url: started.url }),
      ]);
      const releaseErrors = await close(started.server);
      if (dependents.status === "rejected") throw dependents.reason;
      return { kind: "provided", result: dependents.value, releaseErrors };
    };
  },
} satisfies PreparationComponent<{ url: string }>;
