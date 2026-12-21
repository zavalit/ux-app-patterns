// Renders a result for people. It adds nothing to it and decides nothing.
import {
  difference,
  occurrencesOf,
  positionsOf,
  type Frame,
  type Member,
  type Stay,
} from "./frame.ts";
import type { Step, Taken } from "./realize.ts";
import type { JourneyResult } from "./suite.ts";

const local = (id: string) => id.slice(id.lastIndexOf(":") + 1);

const objectText = ({ role, name }: { role?: string; name?: string }) =>
  `${role ?? "object"}${name === undefined ? "" : ` "${name}"`}`;

const memberText = ({ objects, position: { index, of } }: Member) =>
  `${objects.map(objectText).join(" = ")} (${index + 1} of ${of})`;

const stayText = ({ id, vertex, member }: Stay) =>
  `${id} ${local(vertex)}${member ? ` at ${memberText(member)}` : ""}`;

const listed = (title: string, items: readonly string[]) =>
  items.length
    ? [`     ${title.padEnd(10)} ${items.join("\n                ")}`]
    : [];

/** The entries that arrived at a collection and wait for a member to be selected. */
const arrivalsText = (frame: Frame) =>
  occurrencesOf(frame).flatMap(({ journey: { id, journey, at } }) =>
    "vertex" in at
      ? []
      : [
          `${id} ${local(journey)}, at no member of ${local(at.collection)} yet`,
        ],
  );

function interactionText({ interaction }: Taken): string {
  if (!interaction) return "taken by the application, recognized only";
  const { modality, materialization, performed } = interaction;
  const actions = performed.map(
    (action) => `${action.kind} ${objectText(action)}`,
  );
  return `${modality.slice(modality.indexOf("#") + 1)}, ${materialization ? local(materialization) : "derived"}: ${actions.join(", ")}`;
}

const titleText = (step: Step) =>
  "established" in step
    ? `establish ${local(step.established.state)}, selected among the members of ${local(step.established.member.collection)}`
    : `${local(step.relationship.id)}${step.direction ? ` ${step.direction}` : ""} (${step.relationship.type}) ${interactionText(step)}`;

function stepText(step: Step, index: number): readonly string[] {
  const { before, after, conditions } = step;
  const { entered, left, retained, suspended, resumed } = difference(
    before,
    after,
  );
  return [
    `${String(index + 1).padStart(3)}. ${titleText(step)}`,
    ...listed(
      "condition",
      conditions.map(({ id, standing }) => `${local(id)} (${standing})`),
    ),
    ...listed("entered", entered.map(stayText)),
    ...listed("arriving", arrivalsText(after)),
    ...listed("suspended", suspended.map(stayText)),
    ...listed("resumed", resumed.map(stayText)),
    ...(left.length
      ? [`     left       ${left.map(({ id }) => id).join(" ")}`]
      : []),
    `     retained   ${retained.map(({ id }) => id).join(" ")}`,
  ];
}

const openedText = (frame: Frame) => [
  `  0. open ${local(frame.root.journey)}`,
  ...listed(
    "entered",
    positionsOf(frame).map(({ journey }) => stayText(journey.at)),
  ),
  ...listed("arriving", arrivalsText(frame)),
];

export function traceOf(result: JourneyResult): string {
  const { opened, steps } = result;
  return [
    `${result.test} / ${result.journey} / ${result.inputMode}`,
    ...(opened ? openedText(opened) : []),
    ...steps.flatMap(stepText),
    result.status === "completed"
      ? `COMPLETED ${result.completion.reason}`
      : `FAILED after ${steps.length} steps: ${result.failure.message}`,
  ].join("\n");
}
