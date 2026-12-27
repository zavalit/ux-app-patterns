// Prints a realized step the way a person reads it.
import type { Named, Step } from "./realize.ts";

const local = (id: string) => id.slice(id.lastIndexOf(":") + 1);
const quoted = (name: string | undefined) => (name ? ` "${name}"` : "");
const named = ({ id, vertex, name }: Named) =>
  `${local(vertex)}${quoted(name)} (${id})`;

export function traceOf(step: Step): string {
  const { source, took, direction, conditions, interaction } = step;
  const { destination, outcome, entered, effect } = step;
  const performed = interaction?.attempts
    .flatMap(({ performed }) => performed)
    .map(
      ({ kind, role, name, value, detail }) =>
        `${kind}${detail ? ` (${detail})` : ""}${role ? ` ${role}` : ""}${quoted(name)}${value === undefined ? "" : ` with "${value}"`}`,
    );
  const reached =
    destination.kind === "unresolved"
      ? `${local(destination.unresolved)}, no member selected yet`
      : `${local(destination.vertex)}${quoted(destination.name)}`;
  const occurrences = [
    ...(destination.kind === "stay" ? [destination] : []),
    ...entered.filter(
      ({ id, name }) =>
        name && !(destination.kind === "stay" && destination.id === id),
    ),
  ];
  return [
    source ? named(source) : "unresolved entry",
    `  → ${local(took)}${direction ? ` ${direction}` : ""}`,
    ...conditions.map(({ id, standing }) => `      ${standing}: ${local(id)}`),
    `  → ${performed ? `${performed.join(", ")} (derived)` : "no interaction"}`,
    `  → recognized: ${reached}`,
    ...(effect ? [`  → effect ${effect.standing}: ${local(effect.id)}`] : []),
    `  → ${outcome}: ${occurrences.map(named).join(", ") || "an unresolved entry"}`,
  ].join("\n");
}
