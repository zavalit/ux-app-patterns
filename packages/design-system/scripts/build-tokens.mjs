import StyleDictionary from "style-dictionary";
import { readdir, readFile, mkdir, writeFile, rename } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
const src = fileURLToPath(new URL("../src/", import.meta.url));
const tokens = new Map(),
  names = new Set();
function visit(group, prefix = [], type) {
  for (const [key, node] of Object.entries(group)) {
    if (key.startsWith("$")) continue;
    const parts = [...prefix, key],
      id = parts.join(".");
    const tokenType = node.$type ?? group.$type ?? type;
    if (!("$value" in node)) {
      visit(node, parts, tokenType);
      continue;
    }
    const name = parts.join("-").toLowerCase();
    if (tokens.has(id) || names.has(name))
      throw Error("Duplicate token or CSS name: " + id);
    names.add(name);
    tokens.set(id, { type: tokenType, value: node.$value, name });
  }
}
const sources = (await readdir(src, { recursive: true }))
  .filter((f) => f.endsWith(".tokens.json"))
  .sort()
  .map((f) => path.join(src, f));
for (const file of sources) visit(JSON.parse(await readFile(file, "utf8")));
function validate(id, seen = new Set()) {
  if (seen.has(id)) throw Error("Token cycle: " + id);
  const t = tokens.get(id);
  if (!t) throw Error("Missing token: " + id);
  const v = t.value;
  if (typeof v === "string" && /^\{[^{}]+\}$/.test(v)) {
    if (validate(v.slice(1, -1), new Set([...seen, id])) !== t.type)
      throw Error("Alias type: " + id);
  } else {
    const valid =
      (t.type === "dimension" &&
        Number.isFinite(v?.value) &&
        v.value >= 0 &&
        ["px", "rem"].includes(v.unit)) ||
      (t.type === "color" &&
        v?.colorSpace === "srgb" &&
        v.components?.length === 3 &&
        v.components.every((c) => Number.isFinite(c) && c >= 0 && c <= 1) &&
        v.hex ===
          "#" +
            v.components
              .map((c) =>
                Math.round(c * 255)
                  .toString(16)
                  .padStart(2, "0"),
              )
              .join("")) ||
      (t.type === "fontFamily" &&
        Array.isArray(v) &&
        v.length &&
        v.every((f) => typeof f === "string" && f.length > 0));
    if (!valid) throw Error("Unsupported token: " + id);
  }
  return t.type;
}
for (const id of tokens.keys()) validate(id);
const dictionary = new StyleDictionary({
  source: sources,
  usesDtcg: true,
  platforms: {
    css: {
      transformGroup: "css",
      files: [
        {
          destination: "tokens.css",
          format: "css/variables",
          options: { outputReferences: true, showFileHeader: false },
        },
      ],
    },
  },
});
const [file] = await dictionary.formatPlatform("css");
const dest = path.join(src, "styles/generated/tokens.css");
await mkdir(path.dirname(dest), { recursive: true });
if ((await readFile(dest, "utf8").catch(() => null)) !== file.output) {
  const tmp = dest + "." + process.pid;
  await writeFile(tmp, file.output);
  await rename(tmp, dest);
}
