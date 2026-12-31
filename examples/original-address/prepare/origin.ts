// Serves the library at its own https addresses, for as long as something depends on it. It is a proxy that answers by
// itself and passes nothing on, so whatever a browser requests through it ends here.
import { execFile } from "node:child_process";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import type { AddressInfo, Socket } from "node:net";
import { promisify } from "node:util";
import type {
  ClientProxy,
  PreparationComponent,
} from "@ux-app-patterns/execution-model";
import { answerOf, newLoan, type LibraryAnswer, type Loan } from "./library.ts";

const url = "https://www.library.example/";

const asError = (cause: unknown): Error =>
  cause instanceof Error ? cause : new Error(String(cause), { cause });

type Identity = Readonly<{ key: string; cert: string; publicKey: string }>;

/** A key of this run only. Nobody trusts its certificate, except a session that is told the digest of the key. */
async function newIdentity(): Promise<Identity> {
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const key = pair.privateKey.export({ type: "pkcs8", format: "pem" });
  const signing = promisify(execFile)("openssl", [
    ...["req", "-x509", "-key", "/dev/stdin"],
    ...["-subj", "/CN=library.example", "-days", "1"],
  ]);
  signing.child.stdin?.end(key);
  const { stdout: cert } = await signing;
  const spki = pair.publicKey.export({ type: "spki", format: "der" });
  return {
    key: String(key),
    cert,
    publicKey: createHash("sha256").update(spki).digest("base64"),
  };
}

const readerOf = ({ cookie = "" }: http.IncomingHttpHeaders) =>
  /(?:^|;\s*)reader=([^;]+)/.exec(cookie)?.[1];

function bodyOf({ body }: LibraryAnswer): string | Buffer | undefined {
  switch (body.kind) {
    case "none":
      return undefined;
    case "file":
      return readFileSync(new URL(`../site/${body.name}`, import.meta.url));
    case "loan":
      return JSON.stringify(body.loan);
  }
}

/** Each browser session gets a cookie, and so a loan, of its own. It is valid at all addresses of the library. */
function library(): http.RequestListener {
  const loans = new Map<string, Loan>();
  return (request, response) => {
    const { method = "GET", headers } = request;
    const known = readerOf(headers);
    const reader = known ?? randomUUID();
    const answer = answerOf(
      {
        method,
        url: `https://${headers.host}${request.url}`,
        origin: headers.origin,
      },
      loans.get(reader) ?? newLoan,
    );
    loans.set(reader, answer.loan);
    response.writeHead(answer.status, {
      ...answer.headers,
      ...(known === undefined && {
        "set-cookie": `reader=${reader}; Domain=library.example; Path=/; Secure; HttpOnly; SameSite=Lax`,
      }),
    });
    response.end(bodyOf(answer));
  };
}

type Started = Readonly<{
  proxy: ClientProxy;
  close(): Promise<void>;
}>;

async function start(): Promise<Started> {
  const { publicKey, ...identity } = await newIdentity();
  // It listens nowhere. The proxy hands it the connections that a browser opens to an https address.
  const site = https.createServer(identity, library());
  const tunnels = new Set<Socket>();
  const proxy = http.createServer((_, response) =>
    response.writeHead(502).end(),
  );
  proxy.on("connect", (_, socket: Socket) => {
    tunnels.add(socket);
    socket.on("close", () => tunnels.delete(socket));
    // A browser may end a connection at any time.
    socket.on("error", () => socket.destroy());
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    site.emit("connection", socket);
  });
  await new Promise<void>((resolve, reject) =>
    // The system chooses the port.
    proxy.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const { port } = proxy.address() as AddressInfo;
  return {
    proxy: { server: `http://127.0.0.1:${port}`, publicKey },
    close: () =>
      new Promise((resolve, reject) => {
        proxy.close((error) => (error ? reject(error) : resolve()));
        proxy.closeAllConnections();
        for (const socket of tunnels) socket.destroy();
      }),
  };
}

export default {
  role: "preparation",
  create({ options }) {
    const unknown = Object.keys(options);
    if (unknown.length)
      throw new Error(`Unknown origin option ${unknown.join(", ")}`);
    return async (_, use) => {
      let started: Started;
      try {
        started = await start();
      } catch (cause) {
        return { kind: "not-provided", error: asError(cause) };
      }
      const releaseErrors: Error[] = [];
      let result;
      try {
        result = await use({ url, proxy: started.proxy });
      } finally {
        // By contract `use` never fails, but the proxy is closed even if it does.
        await started.close().catch((cause: unknown) => {
          releaseErrors.push(asError(cause));
        });
      }
      return { kind: "provided", result, releaseErrors };
    };
  },
} satisfies PreparationComponent<{ url: string; proxy: ClientProxy }>;
