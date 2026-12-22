// Derive the modality interaction from a selected, already recognized object.
import {
  gesture,
  type Gesture,
  keyboard,
  pointer,
  tap,
  type Description,
  type Hand,
  type PortableQuery,
  type Session,
  type Ref,
} from "./executor.ts";
import { assertNever, type Id } from "./model.ts";
import { address } from "./observation.ts";
import { awaitRead } from "./reading.ts";
import type { PhysicalStep } from "./materialisation.ts";

export type Selected = Description &
  Readonly<{ ref: Ref; target?: readonly PortableQuery[] | undefined }>;
export type InteractionIntent =
  | Readonly<{ kind: "reach" }>
  | Readonly<{ kind: "activate" }>
  | Readonly<{ kind: "mutate"; value: string }>;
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
  intent: InteractionIntent,
): readonly Action[] {
  if (modality === tap) {
    switch (intent.kind) {
      case "reach":
        throw new Error(
          "Unsupported: touch adjacency needs a declared gesture; tapping can activate a different command",
        );
      case "activate":
        return [{ kind: "tap", aim }];
      case "mutate":
        return [
          { kind: "tap", aim },
          { kind: "mutate", aim, value: intent.value },
        ];
      default:
        return assertNever(intent, "Unexpected interaction intent");
    }
  }
  if (modality !== pointer && modality !== keyboard)
    throw new Error(
      `Unsupported: no generated materialisation for ${modality}`,
    );
  const reach = {
    kind: modality === pointer ? "pointAt" : "focusMove",
    aim,
  } as const;
  switch (intent.kind) {
    case "reach":
      return [reach];
    case "activate":
      return [reach, { kind: "activate", aim }];
    case "mutate":
      return [
        reach,
        ...(modality === pointer ? [{ kind: "activate", aim } as const] : []),
        { kind: "mutate", aim, value: intent.value },
      ];
    default:
      return assertNever(intent, "Unexpected interaction intent");
  }
}

export type Performed = Description &
  Readonly<{ kind: Action["kind"]; value?: string; key?: string }>;

// The physical operations never consult or change the semantic Frame.
export async function perform(
  hand: Hand,
  modality: Id,
  actions: readonly Action[],
  performed: Performed[],
  projection?: { session: Session; steps: PhysicalStep[] },
) {
  for (const action of actions) {
    const {
      kind,
      aim: { ref, role, name, target },
    } = action;
    if (kind === "focusMove") {
      if (!hand.moveFocus) throw new Error("The modality cannot move focus");
      const before = performed.length;
      await hand.moveFocus(
        ref,
        async ({ ref: reached, key, moveKind, ...description }) => {
          performed.push({ kind, key, ...description });
          if (projection) {
            const location =
              reached === ref && target
                ? target
                : await awaitRead(projection.session, (view) =>
                    address(view, reached),
                  );
            projection.steps.push({
              type: "MoveStep",
              moveKind,
              target: location,
            });
          }
        },
      );
      if (actions.length === 1 && performed.length === before)
        throw new Error("Focus did not move");
    } else {
      const step: Gesture =
        kind === "mutate"
          ? { type: "MutationStep", value: action.value }
          : kind === "pointAt"
            ? { type: "MoveStep", moveKind: "pointAt" }
            : { type: "ActivationStep" };
      if ((await gesture(hand, modality, step, ref)) === false) {
        if (actions.length === 1) throw new Error("Pointer did not move");
        continue;
      }
      if (projection) {
        if (!target) throw new Error("Missing portable action target");
        projection.steps.push({ ...step, target });
      }
      performed.push({
        kind,
        role,
        name,
        ...(kind === "mutate" && { value: action.value }),
      });
    }
  }
}
