// The contract between the semantic layer and what operates a rendered interface. An executor interprets locators, owns
// the objects they find and acts on them. It is told nothing about States, relationships or an application.
import type { Id } from "./core.ts";

export const keyboard =
  "https://ujg.specs.openuji.org/ed/ns/observability#keyboard";

/** Concrete touch profile of the standard UJG pointer modality, not a UJG vocabulary term. */
export const tap = "urn:ux-app-patterns:input-mode:tap";

export const pointer =
  "https://ujg.specs.openuji.org/ed/ns/observability#pointer";

/** Refers to one rendered object. Only the executor that issued it can say what it stands for, and whether it still does. */
export type Ref = string & { readonly __ref: unique symbol };

export interface AccessibleQuery<Q = Query> {
  readonly kind: "accessible";
  readonly locator: Id;
  /** A bound context must still name exactly one object in a fresh session. */
  readonly unique?: true;
  readonly role?: string;
  readonly name?: string;
  readonly description?: string;
  readonly features: Readonly<Record<string, string>>;
  readonly relations: readonly Readonly<{ type: string; target: Q }>[];
  /** The object lies within one that each of these finds. */
  readonly within: readonly Q[];
}
export interface CustomQuery<Q = Query> {
  readonly kind: "custom";
  readonly locator: Id;
  readonly unique?: true;
  readonly extensions: Readonly<Record<string, unknown>>;
  /** The object lies within one that each of these finds. */
  readonly within: readonly Q[];
}
export type RefQuery = Readonly<{
  kind: "ref";
  ref: Ref;
  hints?: readonly Query[];
}>;
/** What to look for, or an object that is already established. */
export type Query = AccessibleQuery | CustomQuery | RefQuery;
export type PortableQuery =
  AccessibleQuery<PortableQuery> | CustomQuery<PortableQuery>;

export type Description = Readonly<{
  role?: string | undefined;
  name?: string | undefined;
}>;

/** One consistent look at the interface. */
export interface View {
  /** The objects that `query` finds, in presentation order; nothing when this executor cannot interpret it. */
  find(query: Query): Promise<readonly Ref[] | undefined>;
  /** Those of `refs` that are, or lie inside, one of `containers`. */
  inside(
    refs: readonly Ref[],
    containers: readonly Ref[],
  ): Promise<readonly Ref[]>;
  arrange(refs: readonly Ref[]): Promise<readonly Ref[]>;
  /** What an object that this look found is called. */
  describe(ref: Ref): Promise<Description>;
}

export type FocusMovement = Description &
  Readonly<{ key: string; ref: Ref; moveKind: FocusMoveKind }>;
export type FocusMoveKind =
  "nextStop" | "previousStop" | "nextItem" | "previousItem";

/** Performs gestures through one modality. It rejects when they could not be completed. */
export interface Hand {
  pointAt(ref: Ref): Promise<boolean | void>;
  /** Touch activation at the selected object, without hovering or mouse input. */
  tap?(ref: Ref): Promise<void>;
  /** Sends focus-moving keys, reporting each actual move. Never sets focus directly. */
  moveFocus?(
    ref: Ref,
    record: (move: FocusMovement) => void | Promise<void>,
  ): Promise<void>;
  /** Executes exactly one recorded focus move and verifies its destination. */
  focusStep?(kind: FocusMoveKind, ref: Ref): Promise<void>;
  /** Acts on `ref`, which has to be reached through this modality, or on whatever is. */
  activate(ref?: Ref): Promise<void>;
  enter(ref: Ref, value: string): Promise<void>;
}

/** The physical vocabulary is shared by generation and saved execution. */
export type Gesture =
  | Readonly<{ type: "MoveStep"; moveKind: "pointAt" | FocusMoveKind }>
  | Readonly<{ type: "ActivationStep" }>
  | Readonly<{ type: "MutationStep"; value: string }>;

export async function gesture(
  hand: Hand,
  modality: Id,
  step: Gesture,
  ref: Ref,
) {
  switch (step.type) {
    case "MoveStep":
      if (step.moveKind === "pointAt" && modality === pointer)
        return hand.pointAt(ref);
      if (
        step.moveKind !== "pointAt" &&
        modality === keyboard &&
        hand.focusStep
      )
        return hand.focusStep(step.moveKind, ref);
      throw new Error("Unsupported recorded move");
    case "ActivationStep":
      if (modality === tap) {
        if (!hand.tap) throw new Error("The modality cannot tap");
        return hand.tap(ref);
      }
      return hand.activate(ref);
    case "MutationStep":
      return hand.enter(ref, step.value);
    default:
      throw new Error("Unsupported physical step");
  }
}

export interface Session {
  readonly modalities: readonly Id[];
  /** The longest that a recognition is awaited. */
  readonly timeoutMs: number;
  /** What `work` reads, or nothing when the interface changed while it was reading. */
  read<T>(work: (view: View) => Promise<T>): Promise<T | undefined>;
  hand(modality: Id): Hand;
}

export interface Executor {
  /** Opens `entry` and closes the session when `work` is done. */
  withSession<T>(entry: Id, work: (session: Session) => Promise<T>): Promise<T>;
}

/** Knows where one application's entries are. */
export interface Client {
  urlOf(entry: Id): string;
}

export interface ModalitySelector {
  select(available: readonly Id[]): Id;
}
