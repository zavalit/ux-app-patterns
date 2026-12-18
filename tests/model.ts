import { readFileSync } from "node:fs";
import { parse } from "yaml";
// Read source declarations by identity. Browser actions and role/name assertions live in each app test.
type Node = { id: string; type: string; [property: string]: unknown };
export function modelNodes(app: string, module: string): Node[] {
  const file = new URL(
    "../apps/" + app + "/model/modules/" + module + ".yamlld",
    import.meta.url,
  );
  const doc = parse(readFileSync(file, "utf8"));
  const result: Node[] = [];
  function visit(value: unknown) {
    if (!value || typeof value !== "object") return;
    if ("id" in value && "type" in value) result.push(value as Node);
    Object.values(value).forEach(visit);
  }
  visit(doc.nodes);
  return result;
}
export function node(app: string, module: string, key: string) {
  const result = modelNodes(app, module).find(
    (n) => n.id === "urn:ux-app-patterns:" + app + ":" + key,
  );
  if (!result) throw Error("Missing " + module + " declaration " + key);
  return result;
}
export function messageFor(app: string, locator: Node) {
  const messages = modelNodes(app, "localization");
  const meta = messages.find(
    (n) => n.id === locator.accessibleName && n.type === "MessageMeta",
  );
  if (!meta) throw Error("Missing accessible name " + locator.id);
  return messages.find(
    (n) => n.messageMeta === meta.id && n.locale === meta.defaultLocale,
  )?.messageValue;
}
