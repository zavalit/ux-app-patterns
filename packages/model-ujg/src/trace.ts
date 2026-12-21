// Renders a result for people. It adds nothing to it and decides nothing.
import {
  difference,
  positionsOf,
  type Frame,
  type Member,
  type Stay,
} from "./frame.ts";
import type { Model } from "./model.ts";
import type { Step } from "./realize.ts";
import type { JourneyResult } from "./suite.ts";

const local = (id: string) => id.slice(id.lastIndexOf(":") + 1);

const memberText = ({ objects }: Member) =>
  objects.map(({ role, name }) => `${role} "${name}"`).join(" = ");

const stayText = (model: Model, { id, vertex, member }: Stay) =>
  `${id} ${
    model.nodes.get(vertex)?.type === "StateCollection"
      ? `(no single member of ${local(vertex)} is established)`
      : local(vertex)
  }${member ? ` at ${memberText(member)}` : ""}`;

const listed = (model: Model, title: string, stays: readonly Stay[]) =>
  stays.length
    ? [
        `     ${title.padEnd(10)} ${stays.map((stay) => stayText(model, stay)).join("\n                ")}`,
      ]
    : [];

function interactionText({ relationship, interaction }: Step): string {
  if (!interaction) return "taken by the application, recognized only";
  const { modality, through, value } = interaction;
  const entered = value === undefined ? "" : `, entering "${value}"`;
  return `${modality.slice(modality.indexOf("#") + 1)} on ${through.role} "${through.name}"${entered}, ${relationship.type}`;
}

function stepText(model: Model, step: Step, index: number): readonly string[] {
  const { relationship, before, after, condition } = step;
  const { entered, left, retained, suspended, resumed } = difference(
    before,
    after,
  );
  return [
    `${String(index + 1).padStart(3)}. ${local(relationship.id)}: ${interactionText(step)}`,
    ...(condition
      ? [`     condition  ${local(condition.id)} (${condition.standing})`]
      : []),
    ...listed(model, "entered", entered),
    ...listed(model, "suspended", suspended),
    ...listed(model, "resumed", resumed),
    ...(left.length
      ? [`     left       ${left.map(({ id }) => id).join(" ")}`]
      : []),
    `     retained   ${retained.map(({ id }) => id).join(" ")}`,
  ];
}

const openedText = (model: Model, { root, ...frame }: Frame) => [
  `  0. open ${local(root.journey)}`,
  ...listed(
    model,
    "entered",
    positionsOf({ root, ...frame }).map(({ journey }) => journey.at),
  ),
];

export function traceOf(result: JourneyResult): string {
  const { model, opened, steps } = result;
  return [
    `${result.test} / ${result.journey} / ${result.inputMode}`,
    ...(opened ? openedText(model, opened) : []),
    ...steps.flatMap((step, index) => stepText(model, step, index)),
    result.status === "completed"
      ? `COMPLETED ${result.completion.reason}`
      : `FAILED after ${steps.length} steps: ${result.failure.message}`,
  ].join("\n");
}
