// The contracts of the components a configuration composes. The kinds and their roles are those of Journey Mesh; a
// resolver differs, because it answers with one relationship at a time and never with a path.
import type { Frame, OccurrenceId, Offer, RecognizedObject } from "./frame.ts";
import type { Hand, View } from "./locator.ts";
import type { Id, Model } from "./model.ts";
import type { Candidate, RecognizedMember } from "./observation.ts";

/** A current Frame, with what the model can tell about it on the page now. */
export type Situation = Readonly<{
  frame: Frame;
  offers: readonly Offer[];
  /** The members `collection` shows in its current occurrence, in presentation order, at which all `conditions` hold. */
  members(
    collection: Id,
    conditions?: readonly Id[],
  ): Promise<readonly Candidate[]>;
  /** The member that `offer`, an AdjacentTransition, would enter. */
  neighbor(offer: Offer): Promise<RecognizedMember | undefined>;
  /** What the objects are like that `binding` recognizes for the vertex at `stay`. */
  objects(
    stay: OccurrenceId,
    binding: Id,
  ): Promise<readonly RecognizedObject[]>;
  /** The objects through which the command of `offer` can be given. */
  affordances(offer: Offer): Promise<readonly RecognizedObject[]>;
}>;

/** What a resolver intends: an offered relationship, and what the Graph leaves open about taking it. */
export type Selection = Offer &
  Readonly<{
    /** Which of several objects to act on. */
    through?: RecognizedObject;
    /** What to enter into that object. */
    value?: string;
    /** Conditions taken to hold although the model gives no way to observe them. */
    assuming?: readonly Id[];
  }>;

/** Why the intended experience is complete. */
export type Completion = Readonly<{ reason: string }>;

export type Resolver = Readonly<{
  /**
   * Yields the next relationship, or the member to establish where an entry arrived, and receives the situation it led
   * to; returning completes the experience.
   */
  resolve(
    start: Situation,
  ): AsyncGenerator<Selection | Candidate, Completion, Situation>;
}>;

/** Builds the resolver of the UJG Scenario `scenario`. It fails for what it does not support of it. */
export type ScenarioResolver = (model: Model, scenario: Id) => Resolver;

/** What an extension adds to the model, selected as `<extension id>/<name>`. */
export type ModelExtension = Readonly<{
  resolvers: Readonly<Record<string, Resolver>>;
}>;

export type Client = Readonly<{
  /** Where the application presents a JourneyEntry. */
  urlOf(entry: Id): URL;
}>;

/** One use of an application. */
export type Session = Readonly<{
  /** Lets `look` read one situation of the page. Its targets mean nothing afterwards. */
  read<T>(look: (view: View) => Promise<T>): Promise<T>;
  modalities: readonly Id[];
  /** Lets `act` read one situation and act in it. */
  interact<T>(modality: Id, act: (hand: Hand) => Promise<T>): Promise<T>;
  /** How long a destination may take to appear. */
  timeoutMs: number;
}>;

export type Executor = Readonly<{
  withSession<T>(entry: Id, work: (session: Session) => Promise<T>): Promise<T>;
}>;

export type ModalitySelector = Readonly<{
  select(available: readonly Id[]): Id;
}>;

/** Builds a component from its options, which only it interprets. */
export type Factory<T, D extends unknown[] = []> = (
  options: Readonly<Record<string, unknown>>,
  ...dependencies: D
) => T;

/** The components a configuration can name in `use`, by kind. */
export type Registry = Readonly<{
  models: Readonly<Record<string, Factory<(source: string) => Model>>>;
  extensions: Readonly<Record<string, Factory<ModelExtension>>>;
  /** The resolvers that take a Scenario of the model. */
  scenarioResolvers: Readonly<Record<string, ScenarioResolver>>;
  executors: Readonly<Record<string, Factory<Executor, [Client]>>>;
  clients: Readonly<Record<string, Factory<Client>>>;
  modalitySelectors: Readonly<Record<string, Factory<ModalitySelector>>>;
}>;
