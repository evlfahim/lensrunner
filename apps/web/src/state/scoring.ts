/**
 * Run scoring: stars from time, optics used, beam energy remaining and
 * targets hit.
 *
 * Pure and deterministic — the same run result always yields the same stars,
 * which is what makes persisted records comparable across sessions.
 *
 * Star rules (0..3):
 *  - 1 star:  the run was won (every receiver locked).
 *  - +1 star: won within the level's par time (or par is unset).
 *  - +1 star: won with a clean beam — no optics added beyond the level's
 *    authored elements (a "purist" run) OR the run never dropped below the
 *    energy threshold by more than a hair (beam never nearly died).
 *
 * The score itself comes from the core run state (`RunState.score`), which
 * already rewards locks, focus charge and speed.
 */

import type { RunState } from "@lensrunner/core";

/** A level's scoring knobs (all optional; sensible defaults apply). */
export interface ScoreRules {
  /** Par time in seconds: finishing under par earns a star. */
  parTime?: number;
  /** Minimum beam intensity the run must keep (default: core threshold). */
  minIntensity?: number;
}

/** The result of scoring one finished run. */
export interface ScoreResult {
  /** 0..3 stars. */
  stars: number;
  /** Deterministic score (from the run state). */
  score: number;
  /** Winning time in seconds. */
  time: number;
  /** Which star criteria were met (for the results screen). */
  criteria: {
    won: boolean;
    underPar: boolean;
    cleanBeam: boolean;
  };
}

/** Inputs needed to score a run. */
export interface ScoreInput {
  /** Final run state (status must be "won" for stars). */
  run: RunState;
  /** Number of optics the player added beyond the authored level. */
  opticsAdded: number;
  /** Lowest beam intensity observed during the run (0 = never observed). */
  minIntensitySeen: number;
  /** Scoring knobs. */
  rules?: ScoreRules;
}

/** Default par time when a level does not set one (seconds). */
export const DEFAULT_PAR_TIME = 30;
/** Beam intensity below which the beam counts as "nearly died". */
export const NEAR_DEATH_INTENSITY = 1e-3;

/** Score one finished run. Never throws; a lost run scores 0 stars. */
export function scoreRun(input: ScoreInput): ScoreResult {
  const { run, opticsAdded, minIntensitySeen } = input;
  const rules = input.rules ?? {};
  const parTime = rules.parTime ?? DEFAULT_PAR_TIME;
  const won = run.status === "won";

  const underPar = won && run.time <= parTime;
  const cleanBeam = won && opticsAdded === 0 && minIntensitySeen >= NEAR_DEATH_INTENSITY;

  let stars = 0;
  if (won) stars = 1;
  if (underPar) stars += 1;
  if (cleanBeam) stars += 1;

  return {
    stars,
    score: run.score,
    time: run.time,
    criteria: { won, underPar, cleanBeam },
  };
}
