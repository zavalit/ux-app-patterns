// Bounded, retracing keyboard probe executed under AttemptOutcome observation.
// `follow` respects `timeoutMs`, while `retrace` always completes its reverse moves
// so focus is never left displaced by an expired search deadline.
import type { Page } from "@playwright/test";
import { withObservation } from "../attempt.ts";
import type {
  KeyboardMoveKind,
  KeyboardProbe,
  MoveProbeResult,
  ProbeLeg,
} from "../contract.ts";
import type { PlaywrightRecognition } from "../recognition.ts";

const oppositeMove: Readonly<Record<KeyboardMoveKind, KeyboardMoveKind>> = {
  nextStop: "previousStop",
  previousStop: "nextStop",
  nextItem: "previousItem",
  previousItem: "nextItem",
};

export function createKeyboardProbe(
  page: Page,
  recognition: PlaywrightRecognition,
  moveKeys: Readonly<Record<KeyboardMoveKind, string>>,
  timeoutMs: number,
): KeyboardProbe {
  return {
    explore: async ({ fromKey, routes }): Promise<MoveProbeResult> =>
      withObservation(page, async ({ send, observed }) => {
        const deadline = Date.now() + timeoutMs;

        const press = async (moveKind: KeyboardMoveKind): Promise<void> => {
          await send("move", () => page.keyboard.press(moveKeys[moveKind]));
        };

        const follow = async (
          route: readonly ProbeLeg[],
        ): Promise<
          Readonly<{ moves: readonly KeyboardMoveKind[]; arrived: boolean }>
        > => {
          const moves: KeyboardMoveKind[] = [];
          let at = await recognition.focusedKey();
          for (const leg of route) {
            const stopAt = new Set(leg.stopAtKeys);
            const passed = new Set<string | undefined>([at]);
            for (let count = 0; !stopAt.has(at ?? ""); count++) {
              const before = at;
              if (count >= leg.max || Date.now() >= deadline)
                return { moves, arrived: false };
              await press(leg.moveKind);
              at = await recognition.focusedKey();
              if (at === before) return { moves, arrived: false };
              moves.push(leg.moveKind);
              if (at === fromKey) return { moves: [], arrived: false };
              if (passed.has(at)) return { moves, arrived: false };
              passed.add(at);
            }
          }
          return { moves, arrived: true };
        };

        const retrace = async (
          moves: readonly KeyboardMoveKind[],
        ): Promise<boolean> => {
          for (const moveKind of [...moves].reverse()) {
            await press(oppositeMove[moveKind]);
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
          if (arrived) return { kind: "moves", moveKinds: moves };
        }
        return {
          kind: "none",
          reason: "no bounded keyboard route reached the target safely",
        };
      }),
  };
}
