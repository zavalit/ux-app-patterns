// Graph-side resolver (`@ux-app-patterns/focus/invocations`).
// Depends strictly on @ux-app-patterns/model-ujg; zero Playwright, zero execution-model runtime coupling.
// Discovers every (InvokingTransition -> exit transition) return alternative in a Journey's structural scope
// and computes the shortest structural path witness for each using model-ujg's Frame/route semantics.
import {
  applyStructural,
  collectionPresence,
  conditionOf,
  defineUjgResolverPlugin,
  describeVertex,
  exitTransitionsOf,
  frameKey,
  hasInvocation,
  invokingTransitionsOf,
  journeyOfEntry,
  memberStatesOf,
  openStructural,
  permittedIn,
  resolveStructural,
  stayOf,
  topologyOf,
  unresolvedOf,
  type Frame,
  type Id,
  type Intent,
  type Model,
  type NamedResolverCase,
  type Offer,
  type Resolver,
  type Situation,
  type UjgResolverOutput,
} from "@ux-app-patterns/model-ujg";

type ReturnTarget = Readonly<{
  invocation: Id;
  exitEdge: Id;
}>;

type PlannedAction =
  | Readonly<{ kind: "ensure-member"; collection: Id; state: Id }>
  | Readonly<{
      kind: "take";
      relationship: Id;
      sourceVertex: Id;
      direction?: Offer["direction"];
      assuming?: readonly Id[];
      entersCollection?: true;
    }>;

const maxDepth = 32;
const maxStates = 2048;

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const searchKey = (frame: Frame, returned: boolean) =>
  `${returned ? "1" : "0"}:${frameKey(frame)}`;

function returnTargets(model: Model, journey: Id): readonly ReturnTarget[] {
  const invocations = [...invokingTransitionsOf(model, journey)].sort((a, b) =>
    compareText(a.id, b.id),
  );
  if (!invocations.length)
    throw new Error(
      `Resolver focus/invocations: ${journey} offers no InvokingTransition`,
    );

  const targets: ReturnTarget[] = [];
  for (const invocation of invocations) {
    const topology = topologyOf(invocation);
    if (topology.kind !== "invoke" || !topology.toEntry)
      throw new Error(
        `Resolver focus/invocations: ${invocation.id} leaves its invoked entry open`,
      );
    const invokedJourney = journeyOfEntry(model, topology.toEntry);
    const exits = [...exitTransitionsOf(model, invokedJourney)].sort((a, b) =>
      compareText(a.id, b.id),
    );
    if (!exits.length)
      throw new Error(
        `Resolver focus/invocations: ${invocation.id} has no exit Transition in ${invokedJourney}`,
      );
    for (const exitEdge of exits) {
      targets.push({ invocation: invocation.id, exitEdge: exitEdge.id });
    }
  }
  return targets;
}

type SearchNode = Readonly<{
  frame: Frame;
  returned: boolean;
  actions: readonly PlannedAction[];
}>;

function findWitness(
  model: Model,
  journey: Id,
  target: ReturnTarget,
): readonly PlannedAction[] {
  const visited = new Set<string>();
  const queue: SearchNode[] = [];
  for (const frame of openStructural(model, journey)) {
    const key = searchKey(frame, false);
    if (visited.has(key)) continue;
    visited.add(key);
    queue.push({ frame, returned: false, actions: [] });
  }

  for (let head = 0; head < queue.length; head++) {
    const current = queue[head]!;
    if (current.returned && !hasInvocation(current.frame))
      return current.actions;
    if (current.actions.length >= maxDepth) continue;

    // 1. Expand unresolved StateCollection entries to their declared member States.
    for (const waiting of unresolvedOf(current.frame)) {
      for (const memberState of memberStatesOf(model, waiting.collection)) {
        for (const nextFrame of resolveStructural(
          model,
          current.frame,
          waiting,
          memberState,
        )) {
          const key = searchKey(nextFrame, current.returned);
          if (visited.has(key) || visited.size >= maxStates) continue;
          visited.add(key);
          queue.push({
            frame: nextFrame,
            returned: current.returned,
            actions: [
              ...current.actions,
              {
                kind: "ensure-member",
                collection: waiting.collection,
                state: memberState,
              },
            ],
          });
        }
      }
    }

    // 2. Expand permitted Graph offers in deterministic order.
    const offers = [...permittedIn(model, current.frame)].sort(
      (a, b) =>
        compareText(a.relationship.id, b.relationship.id) ||
        compareText(a.direction ?? "", b.direction ?? "") ||
        compareText(
          stayOf(current.frame, a.source).vertex,
          stayOf(current.frame, b.source).vertex,
        ),
    );
    for (const offer of offers) {
      const applied = applyStructural(model, current.frame, offer);
      if (applied.kind === "inapplicable") continue;
      const matchedReturn =
        applied.route.kind === "resume" &&
        offer.relationship.id === target.exitEdge &&
        applied.route.invokedBy?.invocation === target.invocation;
      const returned = current.returned || matchedReturn;
      const entersCollection =
        applied.route.kind === "enter" &&
        describeVertex(model, applied.route.into.target).kind === "collection";
      const guard = conditionOf(model, offer.relationship);
      const action: PlannedAction = {
        kind: "take",
        relationship: offer.relationship.id,
        sourceVertex: stayOf(current.frame, offer.source).vertex,
        ...(offer.direction !== undefined && { direction: offer.direction }),
        ...(guard !== undefined && { assuming: [guard] }),
        ...(entersCollection && { entersCollection: true as const }),
      };
      for (const nextFrame of applied.frames) {
        const key = searchKey(nextFrame, returned);
        if (visited.has(key) || visited.size >= maxStates) continue;
        visited.add(key);
        queue.push({
          frame: nextFrame,
          returned,
          actions: [...current.actions, action],
        });
      }
    }
  }

  throw new Error(
    `Resolver focus/invocations: no structural witness found for ${target.invocation} -> ${target.exitEdge}`,
  );
}

function replayPlannedActions(
  caseId: string,
  actions: readonly PlannedAction[],
): Resolver {
  let index = 0;
  return {
    async select(situation: Situation): Promise<Intent> {
      while (index < actions.length) {
        const action = actions[index++]!;
        if (action.kind === "ensure-member") {
          const presence = collectionPresence(
            situation.frame,
            action.collection,
          );
          switch (presence.kind) {
            case "unresolved":
              return {
                kind: "resolve",
                entry: presence.entry.id,
                choice: {
                  collection: action.collection,
                  pick: (members) =>
                    members.find((member) => member.state === action.state),
                },
              };
            case "established":
              if (presence.stay.vertex === action.state) continue;
              throw new Error(
                `Collection ${action.collection} resolved to ${presence.stay.vertex}, expected ${action.state} for ${caseId}`,
              );
            case "absent":
              throw new Error(
                `Expected collection ${action.collection} to be present at ${action.state} for ${caseId}`,
              );
          }
        }
        const offer = situation.permitted.find(
          (candidate) =>
            candidate.relationship.id === action.relationship &&
            candidate.direction === action.direction &&
            stayOf(situation.frame, candidate.source).vertex ===
              action.sourceVertex,
        );
        if (!offer)
          throw new Error(
            `Planned relationship ${action.relationship} is not permitted for ${caseId}`,
          );
        return {
          kind: "take",
          ...offer,
          ...(action.assuming ? { assuming: action.assuming } : {}),
          ...(!action.entersCollection
            ? { through: (affordances) => affordances[0] }
            : {}),
        };
      }
      return {
        kind: "complete",
        completed: `Completed invocation return ${caseId}`,
      };
    },
  };
}

export function discoverInvocationCases(
  model: Model,
  journey: Id,
): readonly NamedResolverCase[] {
  return returnTargets(model, journey).map((target) => {
    const caseId = `${target.invocation} -> ${target.exitEdge}`;
    const witness = findWitness(model, journey, target);
    return {
      caseId,
      path: witness.flatMap((action) =>
        action.kind === "take" ? [action.relationship] : [],
      ),
      create: () => replayPlannedActions(caseId, witness),
    };
  });
}

export const focusInvocationsResolverPlugin = defineUjgResolverPlugin(
  (model, options, select): UjgResolverOutput => {
    const unknown = Object.keys(options);
    if (unknown.length)
      throw new Error(
        `Resolver focus/invocations: unknown options ${unknown.join(", ")}`,
      );
    return {
      kind: "cases",
      cases: discoverInvocationCases(model, select),
    };
  },
);

export default focusInvocationsResolverPlugin;
