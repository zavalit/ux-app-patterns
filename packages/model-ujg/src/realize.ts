// Recognition constructs the affected occurrence subtree directly. It never produces a second semantic tree.
import type {
  Description,
  ModalitySelector,
  Session,
  View,
} from "./executor.ts";
import {
  empty,
  entryFor,
  isStay,
  occurrenceOf,
  permittedIn,
  route,
  sameMember,
  splice,
  stayOf,
  subtree,
  type Edit,
  type Entry,
  type Frame,
  type Member,
  type Occurrence,
  type OccurrenceId,
  type Offer,
} from "./frame.ts";
import {
  authoredFor,
  derivedFor,
  type Action,
  type Selected,
} from "./interact.ts";
import {
  collectionOf,
  enters,
  entryInto,
  nodeOf,
  nodesOf,
  type Id,
  type Model,
} from "./model.ts";
import {
  affordancesOf,
  alone,
  candidates,
  choose,
  evaluate,
  extend,
  find,
  findFrom,
  isShown,
  matches,
  NotRecognized,
  shown,
  situationOf,
  type Affordance,
  type Choice,
  type Context,
  type Reading,
} from "./observe.ts";

export type Experience = Readonly<{
  model: Model;
  session: Session;
  modality: ModalitySelector;
}>;
export type Take = Offer &
  Readonly<{
    through?: (affordances: readonly Affordance[]) => Affordance | undefined;
    value?: string;
    choice?: Choice;
    assuming?: readonly Id[];
  }>;
export type Resolve = Readonly<{ entry: OccurrenceId; choice: Choice }>;
export type Performed = Description &
  Readonly<{ kind: Action["kind"]; value?: string }>;
export type Named = Readonly<{ id: OccurrenceId; vertex: Id; name?: string }>;
type Condition = Readonly<{ id: Id; standing: "observed" | "assumed" }>;
export type Step = Readonly<{
  source?: Named;
  took: Id;
  direction?: Offer["direction"];
  conditions: readonly Condition[];
  interaction?: Readonly<{
    modality: Id;
    materialization?: Id;
    performed: readonly Performed[];
  }>;
  outcome: "entered" | "retained" | "resumed";
  destination: Named | Readonly<{ unresolved: Id }>;
  entered: readonly Named[];
}>;
export type Realized = Readonly<{ successor: Frame; step: Step }>;
export class Refused extends Error {
  override name = "Refused";
}
export class Unrealized extends Error {
  override name = "Unrealized";
  readonly performed: readonly Performed[];
  constructor(
    relationship: Id,
    performed: readonly Performed[],
    cause: unknown,
  ) {
    super(
      `${relationship} was not realized: ${cause instanceof Error ? cause.message : cause}`,
      { cause },
    );
    this.performed = performed;
  }
}

// A read may be retried; physical interaction never is.
async function look<T>(
  experience: Experience,
  work: (reading: Reading) => Promise<T>,
): Promise<{ value: T } | { missing: string } | undefined> {
  try {
    return await experience.session.read(async (view) => ({
      value: await work({ model: experience.model, view }),
    }));
  } catch (error) {
    if (error instanceof NotRecognized) return { missing: error.message };
    throw error;
  }
}
export async function recognized<T>(
  experience: Experience,
  what: string,
  work: (reading: Reading) => Promise<T>,
): Promise<T> {
  const deadline = Date.now() + experience.session.timeoutMs;
  let reason = "interface kept changing";
  do {
    const result = await look(experience, work);
    if (result && "value" in result) return result.value;
    if (result && "missing" in result) reason = result.missing;
  } while (Date.now() < deadline);
  throw new Refused(`${what} was not recognized: ${reason}`);
}

type Constraint = Readonly<{ member: Member; same: boolean }>;
type Options = Readonly<{
  choice?: Choice | undefined;
  constraint?: Constraint | undefined;
  destination?: Id | undefined;
}>;
type Reached = Readonly<{
  successor: Frame;
  at: Occurrence;
  outcome: Step["outcome"];
}>;

// This is the only constructor of occurrences, for opening, entry selection and all movements.
async function establish(
  reading: Reading,
  frame: Frame,
  edit: Edit,
  options: Options,
): Promise<Reached> {
  const { model } = reading;
  let next = frame.next;
  const fresh = () => `o${next++}`;
  const added: Occurrence[] = [];
  let retained: Occurrence | undefined;
  let choiceUsed = false;

  async function visit(
    entry: Entry,
    context: Context,
    root = false,
  ): Promise<Occurrence> {
    let vertex = entry.target;
    let member: Member | undefined;
    const constraint = root ? options.constraint : undefined;
    const collection =
      constraint?.member.collection ??
      (model.nodes.get(vertex)?.type === "StateCollection"
        ? vertex
        : undefined);
    const current =
      root && edit.remove && isStay(edit.remove) ? edit.remove : undefined;
    if (collection) {
      let found = await candidates(reading, collection, context);
      if (constraint)
        found = found.filter(
          ({ member }) =>
            sameMember(member, constraint.member) === constraint.same,
        );
      if (root && options.destination) {
        const refs = await find(reading, options.destination, context.scope);
        if (refs?.length !== 1)
          throw new NotRecognized(
            "The authored destination locator must identify exactly one object",
          );
        found = found.filter(({ member }) => member.ref === refs[0]);
        if (found.length !== 1)
          throw new NotRecognized(
            "The authored destination does not identify a permitted member",
          );
      }
      const choice =
        options.choice?.collection === collection ? options.choice : undefined;
      if (choice) choiceUsed = true;
      const selected = await choose(
        reading,
        context,
        collection,
        found,
        current?.member,
        choice,
      );
      if (selected) {
        member = selected.member;
        vertex = member.state;
        context = extend(context, selected);
      } else {
        const { emptyState } = nodeOf(model, collection, "StateCollection");
        if (constraint || (!found.length && !emptyState))
          throw new NotRecognized(
            `${collection} does not show a permitted member`,
          );
        if (!found.length) vertex = emptyState!;
        else {
          if (current?.member)
            throw new NotRecognized(
              `${collection} has several possible destinations`,
            );
          if (!entry.entry)
            throw new Error("Unresolved collection has no entry");
          const waiting = {
            id: fresh(),
            slot: entry.slot ?? fresh(),
            journey: entry.journey,
            parent: entry.parent,
            invocation: entry.invocation,
            entry: entry.entry,
            collection,
          };
          added.push(waiting);
          return waiting;
        }
      }
    }
    const node = nodeOf(model, vertex, "State", "CompositeState");
    if (!member && !(await matches(reading, vertex, context.scope)).length)
      throw new NotRecognized(`${vertex} is not recognized`);
    // Retention is decided before descending through a CompositeState.
    if (
      root &&
      edit.retain &&
      current?.vertex === vertex &&
      sameMember(current.member, member)
    ) {
      retained = current;
      if (member && member.ref !== current.member?.ref)
        retained = { ...current, member };
      return retained;
    }
    const stay = {
      id: fresh(),
      slot: entry.slot ?? fresh(),
      journey: entry.journey,
      parent: entry.parent,
      invocation: entry.invocation,
      vertex,
      ...(member ? { member } : {}),
    };
    added.push(stay);
    if (node.type === "CompositeState") {
      for (const journey of node.subjourneys) {
        const child = entryFor(
          model,
          journey,
          entryInto(model, journey, entry.entry),
        );
        await visit({ ...child, parent: stay.id }, context);
      }
    }
    return stay;
  }
  const context = edit.into.invocation
    ? alone
    : await situationOf(reading, frame, edit.into.parent);
  const at = await visit(edit.into, context, true);
  if (options.choice && !choiceUsed)
    throw new NotRecognized("The requested collection was not entered");
  if (retained) {
    const successor =
      retained === edit.remove
        ? frame
        : {
            ...frame,
            items: frame.items.map((item) =>
              item === edit.remove ? retained! : item,
            ),
          };
    return { successor, at, outcome: "retained" };
  }
  return {
    successor: splice(frame, edit.remove, added, next),
    at,
    outcome: "entered",
  };
}

export async function open(
  experience: Experience,
  journey: Id,
): Promise<Frame> {
  const edit = { into: entryFor(experience.model, journey) };
  return (
    await recognized(experience, journey, (reading) =>
      establish(reading, empty, edit, {}),
    )
  ).successor;
}

async function named(
  view: View,
  occurrence: Occurrence,
): Promise<Step["destination"]> {
  if (!isStay(occurrence)) return { unresolved: occurrence.collection };
  const { id, vertex, member } = occurrence;
  const name = member && (await view.describe(member.ref)).name;
  return { id, vertex, ...(name !== undefined ? { name } : {}) };
}
async function resultOf(reading: Reading, before: Frame, reached: Reached) {
  const ids = new Set(before.items.map(({ id }) => id));
  const entered: Named[] = [];
  for (const item of reached.successor.items) {
    if (isStay(item) && !ids.has(item.id))
      entered.push((await named(reading.view, item)) as Named);
  }
  return {
    outcome: reached.outcome,
    entered,
    destination: await named(reading.view, reached.at),
  };
}

async function onlyObject(
  reading: Reading,
  frame: Frame,
  source: Id,
  locator: Id,
  context?: Context,
): Promise<Selected> {
  const refs = await findFrom(reading, frame, source, locator, context);
  if (refs.length !== 1)
    throw new NotRecognized(`${locator} finds ${refs.length} objects, not one`);
  return { ref: refs[0]!, ...(await reading.view.describe(refs[0]!)) };
}

async function perform(
  experience: Experience,
  frame: Frame,
  source: Id,
  modality: Id,
  action: Action,
): Promise<Performed> {
  const hand = experience.session.hand(modality);
  const { kind, aim } = action;
  if (!aim) {
    await hand.activate();
    return { kind };
  }
  const { ref, role, name } =
    "ref" in aim
      ? aim
      : await recognized(experience, aim.locator, (reading) =>
          onlyObject(reading, frame, source, aim.locator),
        );
  if (kind === "enter") {
    await hand.enter(ref, action.value);
    return { kind, role, name, value: action.value };
  }
  await hand[kind](ref);
  return { kind, role, name };
}

async function during<T>(
  experience: Experience,
  act: () => Promise<void>,
  see: (reading: Reading) => Promise<T>,
) {
  const initial = await look(experience, see);
  let absent = Boolean(initial && "missing" in initial);
  let acting = true;
  const watch = async () => {
    while (acting) {
      const result = await look(experience, see);
      if (result && "missing" in result) absent = true;
      if (result && "value" in result && absent) return result.value;
    }
    return undefined;
  };
  const [observed, performed] = await Promise.allSettled([
    watch(),
    act().finally(() => {
      acting = false;
    }),
  ]);
  if (performed.status === "rejected") throw performed.reason;
  if (observed.status === "rejected") throw observed.reason;
  return observed.value;
}

const choiceConditions = (choice?: Choice): readonly Condition[] =>
  (choice?.conditions ?? []).map((id) => ({ id, standing: "observed" }));

export async function realize(
  experience: Experience,
  frame: Frame,
  intent: Take | Resolve,
): Promise<Realized> {
  const { model, session } = experience;
  if ("entry" in intent) {
    const waiting = occurrenceOf(frame, intent.entry);
    if (isStay(waiting) || waiting.collection !== intent.choice.collection)
      throw new Refused("Not an unresolved entry of the chosen collection");
    const edit = {
      remove: waiting,
      into: {
        ...entryFor(model, waiting.journey, waiting.entry),
        parent: waiting.parent,
        invocation: waiting.invocation,
        slot: waiting.slot,
      },
    };
    return recognized(experience, waiting.entry, async (reading) => {
      const reached = await establish(reading, frame, edit, {
        choice: intent.choice,
      });
      return {
        successor: reached.successor,
        step: {
          took: waiting.entry,
          conditions: choiceConditions(intent.choice),
          ...(await resultOf(reading, frame, reached)),
        },
      };
    });
  }

  const offer = permittedIn(model, frame).find(
    (item) =>
      item.source === intent.source &&
      item.relationship.id === intent.relationship.id &&
      item.direction === intent.direction,
  );
  if (!offer) throw new Refused("The Graph does not permit the relationship");
  const { relationship: edge, source, direction } = offer;
  const edit = route(model, frame, offer);
  const stay = stayOf(frame, source);
  const application = edge.type === "ApplicationTransition";
  const memberMove =
    stay.member &&
    collectionOf(model, stay.vertex)?.memberTransitions?.includes(edge.id);
  if (
    intent.choice &&
    (!("into" in edit) ||
      !enters(
        model,
        memberMove ? stay.member!.collection : edit.into.target,
        intent.choice.collection,
        edit.into.entry,
      ))
  )
    throw new Refused("The relationship does not enter the chosen collection");

  const prepared = await recognized(experience, source, async (reading) => {
    const observableGuard =
      "condition" in edge &&
      edge.condition &&
      model.nodes.get(edge.condition)?.type === "ObservableCondition";
    const context =
      !application || observableGuard
        ? await situationOf(reading, frame, source)
        : alone;
    if (!application && !(await shown(reading, stay, context)))
      throw new NotRecognized("The source is not shown");
    const conditions: Condition[] = [];
    if ("condition" in edge && edge.condition) {
      const observed = await evaluate(reading, edge.condition, context);
      if (observed === "holds")
        conditions.push({ id: edge.condition, standing: "observed" });
      else if (model.nodes.get(edge.condition)?.type === "Condition") {
        if (!intent.assuming?.includes(edge.condition))
          throw new Refused(
            `${edge.condition} cannot be observed and was not assumed`,
          );
        conditions.push({ id: edge.condition, standing: "assumed" });
      } else throw new Refused(`${edge.condition} does not hold`);
    }
    let constraint: Constraint | undefined;
    let neighbor: Selected | undefined;
    if (edge.type === "AdjacentTransition") {
      const member = stay.member;
      if (!member) throw new Refused("Adjacency needs an established member");
      const context = await situationOf(
        reading,
        frame,
        stay.invocation ? undefined : stay.parent,
      );
      const shown = await candidates(reading, member.collection, context);
      const index = shown.findIndex((item) => sameMember(item.member, member));
      const target = shown[index + (direction === "forward" ? 1 : -1)];
      if (index < 0 || !target)
        throw new NotRecognized("There is no adjacent member");
      constraint = { member: target.member, same: true };
      neighbor = {
        ref: target.member.ref,
        ...(await reading.view.describe(target.member.ref)),
      };
    } else if (
      "to" in edge &&
      stay.member &&
      (edge.to === stay.vertex || edge.to === stay.member.collection)
    ) {
      const different =
        collectionOf(model, stay.vertex)?.memberTransitions?.includes(
          edge.id,
        ) ?? false;
      constraint = { member: stay.member, same: !different };
    } else if ("into" in edit && collectionOf(model, edit.into.target)) {
      throw new Refused(
        "The relationship names a member State without a member",
      );
    }
    const liveRef =
      stay.member && context.roots.get(stay.member.collection)?.[0];
    const namedSource = (await named(
      reading.view,
      liveRef && stay.member
        ? { ...stay, member: { ...stay.member, ref: liveRef } }
        : stay,
    )) as Named;
    if (application)
      return {
        conditions,
        namedSource,
        constraint,
        actions: [] as readonly Action[],
      };
    const modality = experience.modality.select(session.modalities);
    const authored = authoredFor(model, frame, offer, modality, intent.value);
    if (authored) {
      if (intent.through)
        throw new Refused(
          "Authored materialization leaves no object to select",
        );
      if (authored.source)
        await onlyObject(reading, frame, source, authored.source, context);
      if (
        authored.destination &&
        (!("into" in edit) ||
          model.nodes.get(edit.into.target)?.type !== "StateCollection")
      )
        throw new Refused(
          "Unsupported: authored destination outside a direct collection entry",
        );
      return {
        conditions,
        namedSource,
        constraint,
        modality,
        materialization: authored.id,
        destination: authored.destination,
        actions: authored.actions,
      };
    }
    let object = neighbor;
    if (!object) {
      const command = "command" in edge ? edge.command : undefined;
      if (!command) throw new Refused("No Command or authored materialization");
      const choices = await affordancesOf(
        reading,
        frame,
        source,
        command,
        context,
      );
      if (!choices.length) throw new NotRecognized("No affordance");
      const picked = intent.through
        ? intent.through(choices)
        : choices.length === 1
          ? choices[0]
          : undefined;
      if (!picked || !choices.includes(picked))
        throw new Refused(
          `${edge.id} is offered by ${choices.length} objects and not one was selected`,
        );
      object = picked;
    }
    return {
      conditions,
      namedSource,
      constraint,
      modality,
      actions: derivedFor(object, edge, intent.value),
    };
  });

  const performed: Performed[] = [];
  const act = async () => {
    for (const action of prepared.actions)
      performed.push(
        await perform(experience, frame, source, prepared.modality!, action),
      );
  };
  const see = async (reading: Reading) => {
    let reached: Reached;
    if ("resume" in edit) {
      const successor = splice(frame, edit.remove, [], frame.next);
      if (!(await isShown(reading, successor, edit.resume.id)))
        throw new NotRecognized("The resumed State is not shown");
      reached = { successor, at: edit.resume, outcome: "resumed" };
    } else {
      reached = await establish(reading, frame, edit, {
        constraint: prepared.constraint,
        choice: intent.choice,
        destination: prepared.destination,
      });
    }
    // A closed invocation must disappear. Ordinary co-present source States need not.
    if (edit.remove && reached.outcome !== "retained") {
      for (const item of subtree(frame, edit.remove.id)) {
        if (
          item.invocation &&
          isStay(item) &&
          (await isShown(reading, frame, item.id))
        )
          throw new NotRecognized(`Invocation ${item.vertex} is still shown`);
      }
    }
    return {
      successor: reached.successor,
      result: await resultOf(reading, frame, reached),
    };
  };
  try {
    const temporary =
      !application &&
      "into" in edit &&
      nodesOf(model, "ApplicationTransition").some(({ from }) =>
        enters(model, edit.into.target, from, edit.into.entry),
      );
    const transient = temporary
      ? await during(experience, act, see)
      : (await act(), undefined);
    const { successor, result } =
      transient ?? (await recognized(experience, "Destination", see));
    return {
      successor,
      step: {
        source: prepared.namedSource,
        took: edge.id,
        ...(direction ? { direction } : {}),
        conditions: [
          ...prepared.conditions,
          ...choiceConditions(intent.choice),
        ],
        ...(prepared.modality
          ? {
              interaction: {
                modality: prepared.modality,
                ...(prepared.materialization
                  ? { materialization: prepared.materialization }
                  : {}),
                performed,
              },
            }
          : {}),
        ...result,
      },
    };
  } catch (cause) {
    throw new Unrealized(edge.id, performed, cause);
  }
}
