// Derive the modality interaction from a selected, already recognized object.
import {
  keyboard,
  pointer,
  tap,
  type Description,
  type Hand,
  type Ref,
} from "./executor.ts";
import type { Id } from "./model.ts";
import type { Offer } from "./frame.ts";

export type Selected = Description & Readonly<{ ref: Ref }>;
export type Action =
  | Readonly<{
      kind: "pointAt" | "focusMove" | "activate" | "tap";
      aim: Selected;
    }>
  | Readonly<{ kind: "mutate"; aim: Selected; value: string }>;

/** The interaction with the one object that offers a relationship, or that lies across the border to cross. */
export function derivedFor(
  modality: Id,
  aim: Selected,
  { type }: Pick<Offer["relationship"], "type">,
  value: string | undefined,
): readonly Action[] {
  if (modality === tap) {
    if (type === "AdjacentTransition")
      throw new Error(
        "Unsupported: touch adjacency needs a declared gesture; tapping can activate a different command",
      );
    return value === undefined
      ? [{ kind: "tap", aim }]
      : [
          { kind: "tap", aim },
          { kind: "mutate", aim, value },
        ];
  }
  if (modality !== pointer && modality !== keyboard)
    throw new Error(
      `Unsupported: no generated materialisation for ${modality}`,
    );
  const reach = {
    kind: modality === pointer ? "pointAt" : "focusMove",
    aim,
  } as const;
  if (type === "AdjacentTransition") return [reach];
  return value === undefined
    ? [reach, { kind: "activate", aim }]
    : [
        reach,
        ...(modality === pointer ? [{ kind: "activate", aim } as const] : []),
        { kind: "mutate", aim, value },
      ];
}

export type Performed = Description &
  Readonly<{ kind: Action["kind"]; value?: string; key?: string }>;

// The physical operations never consult or change the semantic Frame.
export async function perform(
  hand: Hand,
  actions: readonly Action[],
  performed: Performed[],
) {
  for (const action of actions) {
    const {
      kind,
      aim: { ref, role, name },
    } = action;
    if (kind === "focusMove") {
      if (!hand.moveFocus) throw new Error("The modality cannot move focus");
      await hand.moveFocus(ref, (movement) =>
        performed.push({ kind, ...movement }),
      );
    } else {
      if (kind === "mutate") await hand.enter(ref, action.value);
      else if (kind === "tap") {
        if (!hand.tap) throw new Error("The modality cannot tap");
        await hand.tap(ref);
      } else await hand[kind](ref);
      performed.push({
        kind,
        role,
        name,
        ...(kind === "mutate" && { value: action.value }),
      });
    }
  }
}
