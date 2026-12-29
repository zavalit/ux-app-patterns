// The UJG model component and what its resolvers and check providers create, so the host composes UJG purely through
// execution-model.
import {
  contract,
  type CheckResult,
  type DeclaredCheck,
  type ExecutionOutcome,
  type ExecutionStep,
  type FailedStep,
  type Materialisation,
  type MaterialiseOutcome,
  type ModelBinding,
  type ModelComponent,
  type PreparedJourney,
  type ResolverComponent,
  type ResolverCreateInput,
  type Session,
} from "@ux-app-patterns/execution-model";
import { defaultEntryOf, inputsOf, loadModel, type Model } from "./model.ts";
import { open, Unrealized, type Step } from "./realize.ts";
import { resolve, type Resolver } from "./resolve.ts";
import { traceOf } from "./trace.ts";

export const ujgModelContract = contract<Model>("@ux-app-patterns/ujg/v1");

export type NamedResolverCase = Readonly<{
  caseId: string;
  create(): Resolver;
}>;

export type UjgResolverOutput =
  | Readonly<{ kind: "single"; create(): Resolver }>
  | Readonly<{ kind: "cases"; cases: readonly NamedResolverCase[] }>;

export type UjgCheckProposal = Omit<DeclaredCheck, "id" | "binding">;

export interface CheckProvider {
  checks(steps: readonly Step[], model: Model): readonly UjgCheckProposal[];
}

/** A resolver of UJG models. The host only knows it by its model contract. */
export const defineUjgResolver = (
  create: (input: ResolverCreateInput<Model>) => UjgResolverOutput,
): ResolverComponent<Model> => ({
  role: "resolver",
  modelContract: ujgModelContract,
  create,
});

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

function asExecutionStep(
  step: Step,
  checks?: readonly CheckResult[],
): ExecutionStep {
  return {
    relationship: step.took,
    performed: step.interaction?.performed ?? [],
    outcome: step.outcome,
    materialisation: step.materialisation,
    ...(checks?.length ? { checks } : {}),
    ...(step.canonicalFailure && { canonicalFailure: step.canonicalFailure }),
    trace: traceOf(step),
  };
}

const asError = (cause: unknown): Error =>
  cause instanceof Error ? cause : new Error(String(cause), { cause });

function failedStepOf(
  cause: unknown,
  currentStep?: Step,
): FailedStep | undefined {
  if (cause instanceof Unrealized) {
    return {
      stepIndex: cause.stepIndex,
      relationship: cause.relationship,
      performed: cause.performed,
      ...(cause.canonicalFailure && {
        canonicalFailure: cause.canonicalFailure,
      }),
    };
  }
  if (currentStep) {
    return {
      stepIndex: currentStep.stepIndex,
      relationship: currentStep.took,
      performed: currentStep.interaction?.performed ?? [],
      ...(currentStep.canonicalFailure && {
        canonicalFailure: currentStep.canonicalFailure,
      }),
    };
  }
  return undefined;
}

function createUjgModelBinding(): ModelBinding {
  return {
    prepare({
      source,
      select,
      createResolver,
      checks,
      strategy,
      continuation,
    }) {
      const model = loadModel(source);
      const entry = defaultEntryOf(model, select);
      const resolver = createResolver(model) as UjgResolverOutput;
      const cases: readonly { caseId?: string; create(): Resolver }[] =
        resolver.kind === "single"
          ? [{ create: resolver.create }]
          : resolver.cases;
      const boundChecks = checks.map(({ id, provider }) => ({
        id,
        provider: provider as CheckProvider,
      }));

      return cases.map(({ caseId, create }): PreparedJourney => {
        // Validate resolver creation upfront during preflight.
        create();
        return {
          ...(caseId !== undefined && { caseId }),
          entry,
          ...(boundChecks.length
            ? { trackTargets: { kind: "all" as const } }
            : {}),
          bind: (transitionValues) => {
            const inputs = inputsOf(model, transitionValues);
            const experienceFor = (session: Session) => ({
              model,
              session,
              ...(strategy ? { strategy } : {}),
              inputs,
              ...(continuation ? { continuation } : {}),
            });
            return {
              execute: async (session): Promise<ExecutionOutcome> => {
                const steps: ExecutionStep[] = [];
                let currentStep: Step | undefined;
                try {
                  const experience = experienceFor(session);
                  const { frame } = await open(experience, select);
                  const realizedSteps: Step[] = [];
                  const checkCounts = new Map<string, number>();
                  const stream = resolve(experience, create(), frame);
                  for (;;) {
                    const next = await stream.next();
                    if (next.done)
                      return { kind: "completed", steps, summary: next.value };
                    const step = next.value;
                    currentStep = step;
                    realizedSteps.push(step);
                    const stepResults: CheckResult[] = [];
                    for (const { id, provider } of boundChecks) {
                      const proposed = provider.checks(realizedSteps, model);
                      for (const proposal of proposed) {
                        if (proposal.atStep !== step.stepIndex) continue;
                        const declared = nextDeclaredCheck(
                          checkCounts,
                          id,
                          proposal,
                        );
                        if (!session.verifyCheck)
                          throw new Error(
                            `No observer available to verify check ${declared.id} (${declared.kind})`,
                          );
                        stepResults.push(await session.verifyCheck(declared));
                      }
                    }
                    steps.push(asExecutionStep(step, stepResults));
                    currentStep = undefined;
                  }
                } catch (cause) {
                  const failedStep = failedStepOf(cause, currentStep);
                  return {
                    kind: "failed",
                    steps,
                    ...(failedStep ? { failedStep } : {}),
                    error: asError(cause),
                  };
                }
              },
              materialise: async (session): Promise<MaterialiseOutcome> => {
                const steps: ExecutionStep[] = [];
                try {
                  const experience = experienceFor(session);
                  const { frame, expectations: opening } = await open(
                    experience,
                    select,
                  );
                  const realizedSteps: Step[] = [];
                  for await (const step of resolve(
                    experience,
                    create(),
                    frame,
                  )) {
                    realizedSteps.push(step);
                    steps.push(asExecutionStep(step));
                  }
                  const declaredChecks: DeclaredCheck[] = [];
                  const checkCounts = new Map<string, number>();
                  for (const { id, provider } of boundChecks) {
                    for (const proposal of provider.checks(
                      realizedSteps,
                      model,
                    )) {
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
                    relationships: realizedSteps.map(
                      (step) => step.materialisation,
                    ),
                    ...(declaredChecks.length
                      ? { checks: declaredChecks }
                      : {}),
                  };
                  return { kind: "completed", steps, materialisation };
                } catch (cause) {
                  const failedStep = failedStepOf(cause);
                  return {
                    kind: "failed",
                    steps,
                    ...(failedStep ? { failedStep } : {}),
                    error: asError(cause),
                  };
                }
              },
            };
          },
        };
      });
    },
  };
}

export default {
  role: "model",
  modelContract: ujgModelContract,
  create: createUjgModelBinding,
} satisfies ModelComponent<Model>;
