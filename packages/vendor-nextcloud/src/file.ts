// A file that an account has for as long as something depends on it. It is called as it is on this machine.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import type { PreparationComponent } from "@ux-app-patterns/execution-model";
import { accountOf, requestAs, where, type Account } from "./access.ts";
import { change, errorsOf, hold } from "./held.ts";
import { statusOf } from "./http.ts";
import { localFileOf, mappingOf, refuseUnknown, textOf } from "./settings.ts";

export type OwnedFile = Readonly<{ owner: Account; name: string }>;

/** `etag` identifies the version that was uploaded, so a later one is never mistaken for it. */
type StoredFile = OwnedFile & Readonly<{ etag: string }>;

export function ownedFileOf(what: string, value: unknown): OwnedFile {
  const { owner, name } = mappingOf(what, value);
  return {
    owner: accountOf(`${what}.owner`, owner),
    name: textOf(`${what}.name`, name),
  };
}

const pathOf = ({ owner, name }: OwnedFile) =>
  `remote.php/dav/files/${encodeURIComponent(owner.user)}/${encodeURIComponent(name)}`;

const placeOf = ({ owner, name }: OwnedFile) => `${name} of ${where(owner)}`;

/** What `If-Match` and `If-None-Match` answer before anything is changed. */
const preconditionFailed = 412;

/** Undefined when there already is a file of this name. */
const upload = (file: OwnedFile, content: Uint8Array<ArrayBuffer>) =>
  change(`creating ${placeOf(file)}`, "the file", async () => {
    const response = await requestAs(file.owner, pathOf(file), {
      method: "PUT",
      headers: { "If-None-Match": "*" },
      body: content,
    });
    if (response.status === preconditionFailed) return undefined;
    if (!response.ok) throw new Error(`it answers ${await statusOf(response)}`);
    return textOf("ETag", response.headers.get("ETag"));
  });

/** False when it is no longer the version that was uploaded. It does not go to the trash. */
const remove = (file: StoredFile) =>
  change(`deleting ${placeOf(file)}`, "the file", async () => {
    const response = await requestAs(file.owner, pathOf(file), {
      method: "DELETE",
      headers: { "If-Match": file.etag, "X-NC-Skip-Trashbin": "true" },
    });
    if (response.status === preconditionFailed) return false;
    if (!response.ok) throw new Error(`it answers ${await statusOf(response)}`);
    return true;
  });

export default {
  role: "preparation",
  create({ options, suiteDirectory }) {
    refuseUnknown("option", options, ["source"]);
    const source = localFileOf("source", options.source, suiteDirectory);
    return ({ inputs }, use) =>
      hold(
        {
          async make(): Promise<StoredFile> {
            refuseUnknown("input", inputs, ["owner"]);
            const file = {
              owner: accountOf("The input owner", inputs.owner),
              name: basename(source),
            };
            const etag = await upload(
              file,
              new Uint8Array(await readFile(source)),
            );
            if (etag === undefined)
              throw new Error(
                `Left as it is, because it already exists: ${placeOf(file)}`,
              );
            return { ...file, etag };
          },
          remove: (file) =>
            errorsOf(async () => {
              if (!(await remove(file)))
                throw new Error(
                  `Left as it is, because it was changed meanwhile: ${placeOf(file)}`,
                );
            }),
        },
        ({ owner, name }) => use({ owner, name }),
      );
  },
} satisfies PreparationComponent<OwnedFile>;
