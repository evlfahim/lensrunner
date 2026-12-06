/**
 * Run monitor: watches a game's run controller and reports run outcomes to
 * the state machine.
 *
 * Responsibilities:
 *  - track the lowest beam intensity seen during the run (for the clean-beam
 *    star criterion),
 *  - count optics the player added beyond the authored level,
 *  - detect the run ending (won / died) and hand a scored result to an
 *    `onFinish` callback exactly once per `arm()` cycle.
 *
 * DOM-agnostic and testable headlessly.
 */

import type { RunState } from "@lensrunner/core";
import type { Game } from "../render/game.js";
import { scoreRun, type ScoreResult, type ScoreRules } from "./scoring.js";

export interface RunMonitorOptions {
  /** Scoring knobs for the level being played. */
  rules?: ScoreRules;
  /** Called once when the run ends. */
  onFinish(result: {
    won: boolean;
    score: ScoreResult;
    time: number;
    minIntensitySeen: number;
  }): void;
}

export interface RunMonitor {
  /**
   * Poll the run state (call once per frame while running). Fires `onFinish`
   * at most once per `arm()` cycle.
   */
  poll(): void;
  /**
   * Arm the monitor for a fresh run: resets the intensity tracker and the
   * fired flag. `authoredCount` is the number of optics in the pristine level.
   */
  arm(authoredCount: number): void;
  /** Lowest beam intensity seen since the last `arm()` (0 = never seen). */
  readonly minIntensitySeen: number;
  /** Optics added beyond the authored level since the last `arm()`. */
  readonly opticsAdded: number;
}

/** Create a run monitor for a game. */
export function createRunMonitor(game: Game, opts: RunMonitorOptions): RunMonitor {
  let minIntensitySeen = 0;
  let fired = false;
  let armed = false;
  let authoredCount = 0;

  function opticsAdded(): number {
    return Math.max(0, game.level.elements.length - authoredCount);
  }

  function poll(): void {
    if (!armed || fired) return;
    const state: RunState = game.state;
    if (state.status === "running") {
      if (state.beamIntensity > 0) {
        minIntensitySeen =
          minIntensitySeen === 0
            ? state.beamIntensity
            : Math.min(minIntensitySeen, state.beamIntensity);
      }
      return;
    }
    fired = true;
    const seen = minIntensitySeen === 0 ? state.beamIntensity : minIntensitySeen;
    const score = scoreRun({
      run: state,
      opticsAdded: opticsAdded(),
      minIntensitySeen: seen,
      ...(opts.rules !== undefined ? { rules: opts.rules } : {}),
    });
    opts.onFinish({
      won: state.status === "won",
      score,
      time: state.time,
      minIntensitySeen: seen,
    });
  }

  return {
    poll,
    arm(count) {
      authoredCount = count;
      minIntensitySeen = 0;
      fired = false;
      armed = true;
    },
    get minIntensitySeen() {
      return minIntensitySeen;
    },
    get opticsAdded() {
      return opticsAdded();
    },
  };
}
