// Derive the pointer interaction from a selected, already recognized object.
import { pointer, type Description, type Ref } from "./executor.ts";
import type { Id } from "./model.ts";
import type { Offer } from "./frame.ts";

export type Selected = Description & Readonly<{ ref: Ref }>;
export type Action =
  | Readonly<{ kind: "pointAt" | "activate"; aim: Selected }>
  | Readonly<{ kind: "enter"; aim: Selected; value: string }>;

/** The interaction with the one object that offers a relationship, or that lies across the border to cross. */
export function derivedFor(
  modality: Id,
  aim: Selected,
  { type }: Pick<Offer["relationship"], "type">,
  value: string | undefined,
): readonly Action[] {
  if (modality !== pointer)
    throw new Error(
      `Unsupported: no generated materialisation for ${modality}`,
    );
  const pointAt = { kind: "pointAt", aim } as const;
  if (type === "AdjacentTransition") return [pointAt];
  return value === undefined
    ? [pointAt, { kind: "activate", aim }]
    : [pointAt, { kind: "enter", aim, value }];
}
