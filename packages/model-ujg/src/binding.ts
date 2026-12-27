// UJG ModelBinding & plugin contracts so host composes UJG purely through execution-model.
import {
  contract,
  verifyCheck,
  type DeclaredCheck,
  type Expectation,
  type Id,
  type Materialisation,
  type ModelBinding,
  type ModelPlugin,
  type PreparedJourney,
  type RelationshipMaterialisation,
  type ResolverPlugin,
  type Settings,
} from "@ux-app-patterns/execution-model";
import { telling } from "./events.ts";
import { defaultEntryOf, inputsOf, loadModel, type Model } from "./model.ts";
import { open, type EffectVerifier, type Step } from "./realize.ts";
import { resolve, type Resolver } from "./resolve.ts";

export const ujgModelContract = contract<Model>("@ux-app-patterns/ujg/v1");

export type NamedResolverCase = Readonly<{
  caseId: string;
  /** The relationships that it has to take, in this order. Which members it chooses on the way, only a page can tell. */
  path?: readonly Id[];
  create(): Resolver;
}>;

export type UjgResolverOutput =
  | Readonly<{ kind: "single"; create(): Resolver }>
  | Readonly<{ kind: "cases"; cases: readonly NamedResolverCase[] }>;

export type UjgCheckProposal = Omit<DeclaredCheck, "id" | "binding">;

export interface CheckProvider {
  checks(steps: readonly Step[], model: Model): readonly UjgCheckProposal[];
}

export function defineUjgResolverPlugin(
  create: (
    model: Model,
    options: Settings,
    select: Id,
  ) => Resolver | UjgResolverOutput,
): ResolverPlugin<Model> {
  return {
    kind: "resolver",
    modelContract: ujgModelContract,
    create(model, options, select): UjgResolverOutput {
      const output = create(model, options, select);
      if ("kind" in output) return output;
      return {
        kind: "single",
        create: () => create(model, options, select) as Resolver,
      };
    },
  };
}

function nextDeclaredCheck(
  counts: Map<string, number>,
  binding: string,
  proposal: UjgCheckProposal,
): DeclaredCheck {
  const count = (counts.get(binding) ?? 0) + 1;
  counts.set(binding, count);
  const id = count === 1 ? binding : `${binding}#${count}`;
  return {
    id,
    binding,
    ...proposal,
  };
}

export function createUjgModelBinding(
  effects?: Readonly<Record<Id, EffectVerifier>>,
): ModelBinding<Model> {
  return {
    modelContract: ujgModelContract,
    prepare({
      source,
      select,
      resolver,
      checks,
      continuation,
      transitionValues = {},
    }) {
      const model = loadModel(source);
      const inputs = inputsOf(model, transitionValues);
      const entry = defaultEntryOf(model, select);
      const created = resolver.plugin.create(
        model,
        resolver.options,
        select,
      ) as UjgResolverOutput | Resolver;
      const cases: readonly (Omit<NamedResolverCase, "caseId"> &
        Readonly<{ caseId?: string }>)[] =
        "kind" in created
          ? created.kind === "single"
            ? [{ create: created.create }]
            : created.cases
          : [{ create: () => created }];
      const boundChecks = checks.map(({ id, plugin, options }) => ({
        id,
        provider: plugin.create(options) as CheckProvider,
      }));

      return cases.map(({ caseId, path, create }): PreparedJourney => {
        // Validate resolver creation upfront during preflight.
        create();
        return {
          ...(caseId !== undefined && { caseId }),
          entry,
          ...(path && { path }),
          execute: (executor, emit, pace) =>
            executor.withSession(
              entry,
              async (session) => {
                const experience = {
                  model,
                  session,
                  inputs,
                  ...(effects ? { effects } : {}),
                  ...(continuation ? { continuation } : {}),
                };
                const frame = await open(experience, select);
                const realizedSteps: Step[] = [];
                const checkCounts = new Map<string, number>();
                return resolve(
                  experience,
                  create(),
                  frame,
                  async (step) => {
                    realizedSteps.push(step);
                    for (const { id, provider } of boundChecks) {
                      const proposed = provider.checks(realizedSteps, model);
                      for (const proposal of proposed) {
                        if (proposal.atStep !== step.stepIndex) continue;
                        await verifyCheck(
                          emit,
                          session,
                          nextDeclaredCheck(checkCounts, id, proposal),
                        );
                      }
                    }
                    await pace?.();
                  },
                  telling(emit),
                );
              },
              boundChecks.length
                ? { trackTargets: { kind: "all" } }
                : undefined,
            ),
          materialise: (executor, emit) =>
            executor.withSession(entry, async (session) => {
              const experience = {
                model,
                session,
                inputs,
                ...(effects ? { effects } : {}),
                ...(continuation ? { continuation } : {}),
                materialising: true as const,
              };
              let opening: readonly Expectation[] = [];
              const frame = await open(experience, select, (expectations) => {
                opening = expectations;
              });
              const realizedSteps: Step[] = [];
              const relationships: RelationshipMaterialisation[] = [];
              await resolve(
                experience,
                create(),
                frame,
                (step) => {
                  realizedSteps.push(step);
                  relationships.push(step.materialisation!);
                },
                telling(emit),
              );
              const declaredChecks: DeclaredCheck[] = [];
              const checkCounts = new Map<string, number>();
              for (const { id, provider } of boundChecks) {
                for (const proposal of provider.checks(realizedSteps, model)) {
                  declaredChecks.push(
                    nextDeclaredCheck(checkCounts, id, proposal),
                  );
                }
              }
              const materialisation: Materialisation = {
                version: 4,
                entry,
                inputMode: session.inputMode,
                opening,
                relationships,
                ...(declaredChecks.length ? { checks: declaredChecks } : {}),
              };
              return materialisation;
            }),
        };
      });
    },
  };
}

export function createUjgModelPlugin(
  effects?: Readonly<Record<Id, EffectVerifier>>,
): ModelPlugin<Model> {
  return {
    kind: "model",
    modelContract: ujgModelContract,
    create: () => createUjgModelBinding(effects),
  };
}

export const ujgModelPlugin: ModelPlugin<Model> = createUjgModelPlugin();
