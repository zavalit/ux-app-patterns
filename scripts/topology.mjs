// Renders the Graph topology of a UJG YAML-LD document as a self-contained HTML page of nested boxes.
// Usage: node scripts/topology.mjs <model.yamlld> [--out <file.html>]
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";

const args = process.argv.slice(2);
const outFlag = args.indexOf("--out");
const out = path.resolve(
  outFlag >= 0 ? args.splice(outFlag, 2)[1] : ".topology/topology.html",
);
const [input] = args;
if (!input) {
  console.error(
    "Usage: node scripts/topology.mjs <model.yamlld> [--out <file.html>]",
  );
  process.exit(1);
}

// Load the root document and every document it imports, transitively.
const documents = [];
const seen = new Set();
const load = async (file) => {
  if (seen.has(file)) return;
  seen.add(file);
  const doc = parse(await readFile(file, "utf8"));
  documents.push(doc);
  for (const ref of doc.imports ?? [])
    await load(path.resolve(path.dirname(file), ref));
};
await load(path.resolve(input));

// Index every embedded definition by id.
const index = new Map();
const walk = (value) => {
  if (Array.isArray(value)) return value.forEach(walk);
  if (!value || typeof value !== "object") return;
  if (typeof value.id === "string" && value.type && !index.has(value.id))
    index.set(value.id, value);
  Object.values(value).forEach(walk);
};
documents.forEach((doc) => walk(doc.nodes ?? []));

const graphTypes = new Set([
  "Journey",
  "StateCollection",
  "Condition",
  "Command",
]);
const roots = documents
  .flatMap((doc) => doc.nodes ?? [])
  .filter((node) => graphTypes.has(node.type));
const resolve = (ref) =>
  typeof ref === "string" ? (index.get(ref) ?? { id: ref }) : ref;
const list = (value) => (value === undefined ? [] : [value].flat());
const short = (id) => id.slice(id.lastIndexOf(":") + 1);
const label = (ref) => {
  const node = resolve(ref);
  return node.label ?? short(node.id);
};
const esc = (text) =>
  String(text).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const dom = (id) => "n-" + id.replace(/[^A-Za-z0-9_-]/g, "_");

// Transitions grouped by the node they leave from.
const outgoing = new Map();
const leave = (from, transition) => {
  const key = resolve(from).id;
  outgoing.set(key, [...(outgoing.get(key) ?? []), resolve(transition)]);
};
for (const node of index.values()) {
  for (const t of list(node.transitions)) leave(resolve(t).from, t);
  for (const t of list(node.memberTransitions)) leave(resolve(t).from, t);
  for (const t of list(node.toEntryTransitions)) leave(node.id, t);
}

// Where a transition lands: an entry resolves to its State or StateCollection.
const landing = (t) => {
  if (t.toEntry) {
    const entry = resolve(t.toEntry);
    return { id: resolve(entry.state ?? entry.id).id, via: entry };
  }
  return { id: resolve(t.to).id };
};

const glyph = {
  Transition: "→",
  CompositionTransition: "⇉",
  InvokingTransition: "⧉",
  OutgoingTransition: "↗",
  ApplicationTransition: "⚙",
  AdjacentTransition: "↕",
};

const renderTransitions = (from) => {
  const transitions = outgoing.get(from) ?? [];
  if (!transitions.length) return "";
  const rows = transitions.map((t) => {
    const target = landing(t);
    const self = target.id === from;
    const name = t.command ? label(t.command) : (t.label ?? short(t.id));
    const via = target.via
      ? ` <span class="via" title="${esc(target.via.label ?? target.via.id)}">via ${esc(short(target.via.id))}</span>`
      : "";
    const condition = t.condition
      ? ` <span class="tag cond" title="${esc(label(t.condition))}">if ${esc(short(resolve(t.condition).id))}</span>`
      : "";
    const effect = t.effect
      ? ` <span class="tag eff" title="${esc(label(t.effect))}">⚡ ${esc(short(resolve(t.effect).id))}</span>`
      : "";
    return `<li class="t t-${esc(t.type)}" data-target="${dom(target.id)}" title="${esc(`${t.type}\n${t.id}`)}">
  <span class="g">${glyph[t.type] ?? "→"}</span> <span class="cmd">${esc(name)}</span>
  <span class="to">${self ? "↺ self" : `→ ${esc(label(target.id))}`}${via}</span>${condition}${effect}
</li>`;
  });
  return `<ul class="tlist">${rows.join("")}</ul>`;
};

const header = (node, kind, extra = "") =>
  `<header><span class="kind">${kind}</span> <span class="name">${esc(label(node))}</span>${extra}<code class="id">${esc(short(node.id))}</code></header>`;

const renderState = (state, role = "") => {
  const s = resolve(state);
  const composite = s.type === "CompositeState";
  const badge = role ? ` <span class="tag role">${role}</span>` : "";
  const subjourneys = composite
    ? `<div class="children">${list(s.subjourneys).map(renderJourney).join("")}</div>`
    : "";
  return `<div class="box ${composite ? "composite" : "state"}" id="${dom(s.id)}">
${header(s, composite ? "Composite" : "State", badge)}${renderTransitions(s.id)}${subjourneys}
</div>`;
};

const renderCollection = (collection, owned) => {
  const c = resolve(collection);
  const members = list(c.memberState).map((m) => resolve(m));
  members.forEach((m) => owned.add(m.id));
  const empty = c.emptyState ? resolve(c.emptyState) : undefined;
  if (empty) owned.add(empty.id);
  return `<div class="box collection" id="${dom(c.id)}">
${header(c, "Collection")}${renderTransitions(c.id)}
<div class="children">${members.map((m) => renderState(m, "member")).join("")}${empty ? renderState(empty, "empty") : ""}</div>
</div>`;
};

function renderJourney(journey) {
  const j = resolve(journey);
  const entries = list(j.entries).map(resolve);
  const defaultEntry = j.defaultEntry ? resolve(j.defaultEntry).id : undefined;
  const pins = entries
    .map((e) => {
      const target = resolve(e.state);
      const mark = e.id === defaultEntry ? " default" : "";
      return `<li class="pin entry${mark}" data-target="${dom(target.id)}" title="${esc(e.label ?? e.id)}">▸ ${esc(short(e.id))} <span class="to">→ ${esc(label(target))}</span></li>`;
    })
    .join("");
  const owned = new Set();
  const collections = [
    ...new Set(
      entries
        .map((e) => resolve(e.state))
        .filter((s) => s.type === "StateCollection")
        .map((s) => s.id),
    ),
  ].map((id) => renderCollection(id, owned));
  const states = list(j.states)
    .map(resolve)
    .filter((s) => !owned.has(s.id))
    .map((s) => renderState(s));
  const exits = list(j.exits)
    .map(resolve)
    .map(
      (x) =>
        `<li class="pin exit" id="${dom(x.id)}" title="${esc(x.id)}">⏏ ${esc(label(x))}</li>`,
    )
    .join("");
  return `<section class="box journey" id="${dom(j.id)}">
${header(j, "Journey")}
${pins ? `<ul class="pins">${pins}</ul>` : ""}
<div class="children">${[...collections, ...states].join("")}</div>
${exits ? `<ul class="pins">${exits}</ul>` : ""}
</section>`;
}

const nested = new Set(
  [...index.values()].flatMap((n) =>
    list(n.subjourneys).map((s) => resolve(s).id),
  ),
);
const invoked = new Set(
  [...index.values()]
    .filter((n) => n.type === "InvokingTransition")
    .map((t) => landing(t).id),
);
const journeys = roots.filter((n) => n.type === "Journey" && !nested.has(n.id));
const isInvoked = (j) =>
  list(j.entries).some((e) => invoked.has(resolve(resolve(e).state).id));
const main = journeys.filter((j) => !isInvoked(j));
const overlays = journeys.filter(isInvoked);
const conditions = roots.filter((n) => n.type === "Condition");

const legend = Object.entries(glyph)
  .map(([type, g]) => `<span><b>${g}</b> ${type}</span>`)
  .join("");
const title = path.relative(process.cwd(), path.resolve(input));

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Topology · ${esc(title)}</title>
<style>
:root { color-scheme: dark; --bg:#161616; --box:#1f1f1f; --line:#444; --fg:#eee; --dim:#999; --hi:#f5a524; }
* { box-sizing: border-box; }
body { margin:0; padding:16px 20px 80px; background:var(--bg); color:var(--fg); font:13px/1.35 system-ui, sans-serif; }
h1 { font-size:15px; margin:0 0 8px; } h2 { font-size:13px; color:var(--dim); margin:20px 0 8px; text-transform:uppercase; letter-spacing:.06em; }
.bar { position:sticky; top:0; z-index:3; background:var(--bg); padding:6px 0 10px; display:flex; gap:16px; flex-wrap:wrap; align-items:center; border-bottom:1px solid #2a2a2a; margin-bottom:12px; }
.bar label { cursor:pointer; } .legend { display:flex; gap:12px; color:var(--dim); } .legend b { color:var(--fg); }
.layout { display:grid; grid-template-columns:minmax(0,3fr) minmax(280px,1fr); gap:20px; align-items:start; }
.box { border:1px solid var(--line); border-radius:10px; padding:8px 10px; background:var(--box); margin:6px 0; }
.journey { border-color:#555; }
.journey > header .kind { background:#2d3b55; }
.composite > header .kind { background:#4a2d55; }
.collection { border-style:dashed; border-color:#5b7; } .collection > header .kind { background:#24452f; }
.state { background:#000; border-color:#2a2a2a; } .state > header .kind { background:#333; }
header { display:flex; gap:6px; align-items:baseline; flex-wrap:wrap; }
.kind { font-size:10px; text-transform:uppercase; letter-spacing:.05em; padding:1px 5px; border-radius:4px; color:#ddd; }
.name { font-weight:600; font-size:14px; }
.id { color:var(--dim); font-size:11px; margin-left:auto; display:none; } body.ids .id { display:inline; }
.children { display:flex; flex-wrap:wrap; gap:0 8px; align-items:flex-start; } .children > .box { flex:1 1 260px; }
.pins, .tlist { list-style:none; margin:4px 0 0; padding:0; display:flex; flex-wrap:wrap; gap:4px; }
.tlist { flex-direction:column; } body.no-t .tlist { display:none; }
.pin { font-size:11px; padding:1px 6px; border-radius:10px; border:1px solid var(--line); color:var(--dim); cursor:default; }
.pin.default { color:var(--fg); border-color:#6a8ad0; } .exit { border-style:dashed; }
.t { font-size:12px; padding:2px 6px; border-radius:5px; background:#ffffff08; cursor:pointer; }
.t:hover, .t.pinned, .pin.entry:hover { background:#f5a52422; outline:1px solid var(--hi); }
.g { display:inline-block; width:1.1em; text-align:center; color:var(--hi); }
.to, .via { color:var(--dim); } .via { font-size:11px; }
.tag { font-size:10px; padding:0 4px; border-radius:4px; margin-left:3px; }
.cond { background:#3c3520; color:#e8cf7a; } .eff { background:#20323c; color:#7ac4e8; } .role { background:#24452f; color:#9d9; }
.t-ApplicationTransition .cmd { font-style:italic; }
.target { outline:2px solid var(--hi) !important; outline-offset:2px; }
#arrows { position:absolute; left:0; top:0; pointer-events:none; z-index:2; overflow:visible; }
#arrows path { fill:none; stroke:var(--hi); stroke-width:2; }
.conds li { margin:4px 0; color:var(--dim); } .conds code { color:#e8cf7a; }
</style>
</head>
<body>
<h1>Topology · ${esc(title)}</h1>
<div class="bar">
<label><input type="checkbox" id="show-t" checked> transitions</label>
<label><input type="checkbox" id="show-ids"> ids</label>
<span class="legend">${legend}</span>
<span class="legend">hover a transition or entry to point at its target · click to pin</span>
</div>
<div class="layout">
<main><h2>Journeys</h2>${main.map(renderJourney).join("")}</main>
<aside><h2>Invoked journeys</h2>${overlays.map(renderJourney).join("")}
<h2>Conditions</h2><ul class="conds">${conditions.map((c) => `<li><code>${esc(short(c.id))}</code> ${esc(c.label ?? "")}</li>`).join("")}</ul></aside>
</div>
<svg id="arrows"><defs><marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="#f5a524"/></marker></defs></svg>
<script>
const svg = document.getElementById("arrows");
let pinned = null;
const clear = () => {
  svg.querySelectorAll("path.a").forEach((p) => p.remove());
  document.querySelectorAll(".target").forEach((n) => n.classList.remove("target"));
};
const point = (from) => {
  clear();
  const to = document.getElementById(from.dataset.target);
  if (!to) return;
  to.classList.add("target");
  const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
  const x1 = a.right + scrollX, y1 = a.top + a.height / 2 + scrollY;
  const right = b.left > a.right;
  const x2 = (right ? b.left : b.right) + scrollX, y2 = b.top + Math.min(14, b.height / 2) + scrollY;
  const bend = Math.max(60, Math.abs(x2 - x1) / 2);
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("class", "a");
  p.setAttribute("marker-end", "url(#head)");
  p.setAttribute("d", "M" + x1 + "," + y1 + " C" + (x1 + bend) + "," + y1 + " " + (right ? x2 - bend : x2 + bend) + "," + y2 + " " + x2 + "," + y2);
  svg.append(p);
};
const size = () => { svg.setAttribute("width", 0); svg.setAttribute("height", 0); svg.setAttribute("width", document.documentElement.scrollWidth); svg.setAttribute("height", document.documentElement.scrollHeight); };
size(); addEventListener("resize", () => { size(); pinned ? point(pinned) : clear(); });
document.querySelectorAll("[data-target]").forEach((el) => {
  el.addEventListener("mouseenter", () => point(el));
  el.addEventListener("mouseleave", () => (pinned ? point(pinned) : clear()));
  el.addEventListener("click", () => {
    pinned?.classList.remove("pinned");
    pinned = pinned === el ? null : el;
    pinned?.classList.add("pinned");
    pinned ? point(pinned) : clear();
  });
});
document.getElementById("show-t").onchange = (e) => { document.body.classList.toggle("no-t", !e.target.checked); size(); pinned = null; clear(); };
document.getElementById("show-ids").onchange = (e) => { document.body.classList.toggle("ids", e.target.checked); size(); };
</script>
</body>
</html>
`;

await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, html);
const missing = [...outgoing.values()]
  .flat()
  .map((t) => landing(t).id)
  .filter((id) => !index.has(id));
for (const id of new Set(missing)) console.warn("Unresolved target: " + id);
console.log("Wrote " + path.relative(process.cwd(), out));
