// Bounded, retracing keyboard probe executed under AttemptOutcome observation.
// `follow` respects `timeoutMs`, while `retrace` always completes its reverse moves
// so focus is never left displaced by an expired search deadline.
import type { Page } from "@playwright/test";
import { withObservation } from "../attempt.ts";
import type { KeyboardProbe, MoveProbeResult, ProbeLeg } from "../contract.ts";
import type { PlaywrightRecognition } from "../recognition.ts";

export function createKeyboardProbe(
  page: Page,
  recognition: PlaywrightRecognition,
  timeoutMs: number,
): KeyboardProbe {
  return {
    explore: async ({ fromKey, routes }): Promise<MoveProbeResult> =>
      withObservation(page, async ({ send, observed }) => {
        const deadline = Date.now() + timeoutMs;

        const press = (key: string): Promise<void> =>
          send("move", () => page.keyboard.press(key));

        const follow = async (
          route: readonly ProbeLeg[],
        ): Promise<
          Readonly<{ moves: readonly ProbeLeg[]; arrived: boolean }>
        > => {
          const moves: ProbeLeg[] = [];
          let at = await recognition.focusedKey();
          for (const leg of route) {
            const stopAt = new Set(leg.stopAtKeys);
            const passed = new Set<string | undefined>([at]);
            for (let count = 0; !stopAt.has(at ?? ""); count++) {
              const before = at;
              if (count >= leg.max || Date.now() >= deadline)
                return { moves, arrived: false };
              await press(leg.key);
              at = await recognition.focusedKey();
              if (at === before) return { moves, arrived: false };
              moves.push(leg);
              if (at === fromKey) return { moves: [], arrived: false };
              if (passed.has(at)) return { moves, arrived: false };
              passed.add(at);
            }
          }
          return { moves, arrived: true };
        };

        const retrace = async (
          moves: readonly ProbeLeg[],
        ): Promise<boolean> => {
          for (const { back } of [...moves].reverse()) {
            await press(back);
          }
          return (await recognition.focusedKey()) === fromKey;
        };

        for (const route of routes) {
          const { moves, arrived } = await follow(route);
          if (!(await retrace(moves)))
            return {
              kind: "none",
              reason:
                "focus did not return to its starting position while retracing",
            };
          const outcome = await observed();
          if (outcome.kind === "uncertain")
            return {
              kind: "none",
              reason: `the application may have changed: ${outcome.reason}`,
            };
          if (arrived)
            return { kind: "arrived", pressed: moves.map(({ key }) => key) };
        }
        return {
          kind: "none",
          reason: "no bounded keyboard route reached the target safely",
        };
      }),
  };
}
