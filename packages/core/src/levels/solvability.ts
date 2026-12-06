/**
 * Solvability harness: proves a level file is a real puzzle.
 *
 * Two assertions per level:
 *  1. The authored solution wins — applying `solution.moves` to the untouched
 *     level and simulating the run must lock every receiver (status "won").
 *  2. The untouched level does not accidentally complete — simulating the
 *     level with zero moves must NOT win (the beam must break, dim, or miss).
 *
 * The harness is pure: it takes a level document (parsed JSON) and returns a
 * report with issues instead of throwing, so it can run over every level file
 * in CI (`npm test -- solvability`) and be reused by the author mode.
 */

import { buildScene } from "../tracer/scene.js";
import { createRun, type RunController, type RunOptions, type RunState } from "../run/simulate.js";
import type { TraceOptions } from "../tracer/trace.js";
import type { ElementData } from "../elements/common.js";
import type { LevelDocument } from "../elements/schema.js";
import { validateLevelFile, type LevelFile, type SolutionMove } from "./schema.js";

/** Options for `checkLevelSolvability`. */
export interface SolvabilityOptions {
  /** Trace options (bounce/ray/range budgets) shared by both runs. */
  trace?: TraceOptions;
  /** Run options (photon speed, charge rate, ...) shared by both runs. */
  run?: RunOptions;
  /** Cap on simulation steps per run. Default 36000 (10 min at 60 Hz). */
  maxSteps?: number;
}

/** The result of checking one level. */
export interface SolvabilityReport {
  /** True when the level passes every assertion. */
  ok: boolean;
  /** Human-readable failures (empty when ok). */
  issues: string[];
  /** Final state of the solution run (null when it could not be simulated). */
  solutionState: RunState | null;
  /** Final state of the untouched run (null when it could not be simulated). */
  untouchedState: RunState | null;
}

/** Find an element by id across `elements` and `receivers`. */
function findElement(doc: LevelDocument, id: string): ElementData | undefined {
  const inElements = doc.elements?.find((el) => el.id === id);
  if (inElements) return inElements;
  return doc.receivers?.find((el) => el.id === id);
}

/** Remove an element by id from whichever list holds it. */
function removeElement(doc: LevelDocument, id: string): boolean {
  const inElements = doc.elements?.findIndex((el) => el.id === id) ?? -1;
  if (inElements >= 0) {
    doc.elements!.splice(inElements, 1);
    return true;
  }
  const inReceivers = doc.receivers?.findIndex((el) => el.id === id) ?? -1;
  if (inReceivers >= 0) {
    doc.receivers!.splice(inReceivers, 1);
    return true;
  }
  return false;
}

/**
 * Apply authored solution moves to a deep copy of the level document.
 *
 * Move semantics:
 *  - `place`: adds the element (or replaces the element with the same id).
 *  - `move`: sets the element's position (element must exist).
 *  - `rotate`: sets the element's rotationDeg (element must exist).
 *  - `remove`: deletes the element by id (missing ids are a no-op).
 *
 * Throws when a move/rotate/remove references an unknown element id, so the
 * harness can report a broken authored solution instead of silently passing.
 */
export function applySolution(doc: LevelDocument, moves: readonly SolutionMove[]): LevelDocument {
  const out = JSON.parse(JSON.stringify(doc)) as LevelDocument;
  out.elements = out.elements ?? [];
  out.receivers = out.receivers ?? [];

  for (const move of moves) {
    switch (move.op) {
      case "place": {
        const element = JSON.parse(JSON.stringify(move.element)) as ElementData;
        const existing = findElement(out, move.id);
        if (existing) {
          // Replace in place, keeping the element in its original list.
          const inElements = out.elements.findIndex((el) => el.id === move.id);
          if (inElements >= 0) out.elements[inElements] = element;
          else {
            const inReceivers = out.receivers.findIndex((el) => el.id === move.id);
            out.receivers[inReceivers] = element;
          }
        } else if (element.kind === "receiver") {
          out.receivers.push(element);
        } else {
          out.elements.push(element);
        }
        break;
      }
      case "move": {
        const el = findElement(out, move.id);
        if (!el) throw new Error(`solution move references unknown element id: ${move.id}`);
        el.position = { x: move.position.x, y: move.position.y };
        break;
      }
      case "rotate": {
        const el = findElement(out, move.id);
        if (!el) throw new Error(`solution move references unknown element id: ${move.id}`);
        el.rotationDeg = move.rotationDeg;
        break;
      }
      case "remove": {
        removeElement(out, move.id);
        break;
      }
    }
  }
  return out;
}

/** Advance a run until it terminates or the step cap is hit. */
function advanceUntilDone(run: RunController, maxSteps: number): RunState {
  let state = run.state;
  for (let i = 0; i < maxSteps && state.status === "running"; i++) {
    state = run.step();
  }
  return state;
}

/** Translate a level's optional `run` tuning into run options. */
function levelRunOptions(level: LevelFile): RunOptions {
  const opts: RunOptions = {};
  if (level.run?.photonSpeed !== undefined) opts.photonSpeed = level.run.photonSpeed;
  if (level.run?.maxSteps !== undefined) opts.maxSteps = level.run.maxSteps;
  return opts;
}

function makeRunOptions(
  level: LevelFile,
  opts: SolvabilityOptions,
): RunOptions & { trace?: TraceOptions } {
  const runOpts: RunOptions & { trace?: TraceOptions } = {
    ...levelRunOptions(level),
    ...opts.run,
  };
  if (opts.trace) runOpts.trace = opts.trace;
  return runOpts;
}

function describeState(state: RunState): string {
  const locked = Object.values(state.receivers).filter((r) => r.locked).length;
  const total = Object.keys(state.receivers).length;
  const reason = state.deathReason ? `, reason: ${state.deathReason}` : "";
  return `status: ${state.status}${reason}, receivers locked: ${locked}/${total}`;
}

/**
 * Check one level file for solvability. Never throws: schema problems, broken
 * solutions and simulation failures are all reported as issues.
 */
export function checkLevelSolvability(
  doc: unknown,
  opts: SolvabilityOptions = {},
): SolvabilityReport {
  const issues: string[] = [];

  // --- Schema gate. ---
  const schema = validateLevelFile(doc);
  if (!schema.ok) {
    return {
      ok: false,
      issues: schema.issues.map((i) => `${i.path || "<root>"}: ${i.message}`),
      solutionState: null,
      untouchedState: null,
    };
  }
  const level = doc as LevelFile;
  const runOpts = makeRunOptions(level, opts);
  const maxSteps = opts.maxSteps ?? 36000;

  // --- Assertion 1: the authored solution wins. ---
  let solutionState: RunState | null = null;
  try {
    const solvedDoc = applySolution(level, level.solution.moves);
    const scene = buildScene(solvedDoc);
    const run = createRun(scene, runOpts);
    solutionState = advanceUntilDone(run, maxSteps);
    if (solutionState.status !== "won") {
      issues.push(`authored solution did not win (${describeState(solutionState)})`);
    } else {
      const unlocked = Object.entries(solutionState.receivers)
        .filter(([, s]) => !s.locked)
        .map(([id]) => id);
      if (unlocked.length > 0) {
        issues.push(`authored solution left receivers unlocked: ${unlocked.join(", ")}`);
      }
    }
  } catch (err) {
    issues.push(
      `authored solution failed to build/simulate: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // --- Assertion 2: the untouched level does not accidentally complete. ---
  let untouchedState: RunState | null = null;
  try {
    const scene = buildScene(level);
    const run = createRun(scene, runOpts);
    untouchedState = advanceUntilDone(run, maxSteps);
    if (untouchedState.status === "won") {
      issues.push(
        `untouched level completes accidentally (${describeState(untouchedState)}); ` +
          "the puzzle solves itself with zero moves",
      );
    }
  } catch (err) {
    issues.push(
      `untouched level failed to build/simulate: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  return { ok: issues.length === 0, issues, solutionState, untouchedState };
}
