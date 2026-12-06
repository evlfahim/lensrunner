/**
 * Author mode: the pure logic behind the in-browser level editor.
 *
 * Responsibilities:
 *  - `createAuthorSession`: a DOM-agnostic session over a level document that
 *    supports editing (place/move/rotate/remove), applying the authored
 *    solution, JSON export/import, and solvability checks — including the
 *    accidental-completion warning (a level that wins with zero moves).
 *  - `checkDraft`: a quick schema + accidental-completion check used by the
 *    editor UI to surface warnings inline while authoring.
 *
 * The session never throws for bad input: schema problems, broken solutions
 * and simulation failures are all reported through its result objects, so the
 * overlay can render them inline.
 */

import {
  applySolution,
  buildScene,
  checkLevelSolvability,
  createRun,
  parseLevelFile,
  validateLevelFile,
  type ElementData,
  type LevelFile,
  type RunState,
  type SchemaIssue,
  type SolutionMove,
} from "@lensrunner/core";

/** Deep-clone a JSON value (level documents are plain JSON). */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Find an element by id across `elements` and `receivers`. */
function findElement(doc: LevelFile, id: string): ElementData | undefined {
  return doc.elements.find((el) => el.id === id) ?? doc.receivers.find((el) => el.id === id);
}

/** Remove an element by id from whichever list holds it. */
function removeElement(doc: LevelFile, id: string): boolean {
  const i = doc.elements.findIndex((el) => el.id === id);
  if (i >= 0) {
    doc.elements.splice(i, 1);
    return true;
  }
  const j = doc.receivers.findIndex((el) => el.id === id);
  if (j >= 0) {
    doc.receivers.splice(j, 1);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Draft checking (inline editor warnings)
// ---------------------------------------------------------------------------

/** The result of checking a draft level document. */
export interface DraftCheck {
  /** True when the document is schema-valid. */
  ok: boolean;
  /** Schema issues (empty when ok). */
  issues: SchemaIssue[];
  /** True when the untouched draft wins with zero moves (accidental completion). */
  accidentalCompletion: boolean;
  /** Human-readable warnings (accidental completion, etc.). */
  warnings: string[];
}

/**
 * Quick check of a draft level: schema validation plus an accidental-
 * completion simulation. Never throws: a schema-invalid draft only gets
 * schema issues (the simulation is skipped).
 */
export function checkDraft(doc: unknown, maxSteps = 36000): DraftCheck {
  const schema = validateLevelFile(doc);
  if (!schema.ok) {
    return { ok: false, issues: schema.issues, accidentalCompletion: false, warnings: [] };
  }
  const warnings: string[] = [];
  let accidentalCompletion = false;
  try {
    const level = doc as LevelFile;
    const scene = buildScene(level);
    const run = createRun(scene, {
      ...(level.run?.photonSpeed !== undefined ? { photonSpeed: level.run.photonSpeed } : {}),
      ...(level.run?.maxSteps !== undefined ? { maxSteps: level.run.maxSteps } : {}),
    });
    let state: RunState = run.state;
    for (let i = 0; i < maxSteps && state.status === "running"; i++) {
      state = run.step();
    }
    if (state.status === "won") {
      accidentalCompletion = true;
      warnings.push(
        "This level completes with zero moves — the puzzle solves itself. " +
          "Move a receiver out of the beam or add an obstacle.",
      );
    }
  } catch (err) {
    warnings.push(
      `Could not simulate the draft: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return { ok: true, issues: [], accidentalCompletion, warnings };
}

// ---------------------------------------------------------------------------
// Author session
// ---------------------------------------------------------------------------

/** The result of applying the authored solution to the session's level. */
export interface ApplySolutionResult {
  /** True when the solution was applied (schema-valid level, valid moves). */
  ok: boolean;
  /** Failure reasons (empty on success). */
  issues: string[];
}

/** The result of importing a JSON level document. */
export interface ImportResult {
  /** True when the document parsed and passed the level schema. */
  ok: boolean;
  /** Schema issues (empty on success). */
  issues: SchemaIssue[];
}

/** The result of exporting the session's level. */
export interface ExportResult {
  /** Pretty-printed JSON of the current level document. */
  json: string;
}

/** An author-mode session over one level document. */
export interface AuthorSession {
  /** The live level document (mutated by the edit API). */
  readonly level: LevelFile;
  /** Replace the whole level document (used by import). Throws on invalid input. */
  replaceLevel(doc: unknown): void;
  /** Add or replace an element by id. Returns false when the id is taken by a different kind. */
  place(element: ElementData): boolean;
  /** Move an element. Returns false when the id is unknown. */
  move(id: string, position: { x: number; y: number }): boolean;
  /** Rotate an element. Returns false when the id is unknown. */
  rotate(id: string, rotationDeg: number): boolean;
  /** Remove an element by id. Returns false when the id is unknown. */
  remove(id: string): boolean;
  /** Apply the authored solution moves to the live level. */
  applySolution(): ApplySolutionResult;
  /** Export the current level document as pretty JSON. */
  exportJson(): ExportResult;
  /** Import a JSON string, replacing the session's level. */
  importJson(text: string): ImportResult;
  /** Quick draft check (schema + accidental completion) for inline warnings. */
  checkDraft(): DraftCheck;
  /** Full solvability check (authored solution wins + untouched does not complete). */
  checkSolvability(): ReturnType<typeof checkLevelSolvability>;
}

/**
 * Create an author session over a level document. The document is validated
 * up front (throws with a readable message when invalid) and deep-copied, so
 * the caller's document is never mutated.
 */
export function createAuthorSession(doc: unknown): AuthorSession {
  const level = parseLevelFile(doc);
  const state: { level: LevelFile } = { level: clone(level) };

  function place(element: ElementData): boolean {
    const existing = findElement(state.level, element.id);
    if (existing && existing.kind !== element.kind) return false;
    const data = clone(element);
    if (existing) {
      // Replace in place, keeping the element in its original list.
      const i = state.level.elements.findIndex((el) => el.id === element.id);
      if (i >= 0) state.level.elements[i] = data;
      else {
        const j = state.level.receivers.findIndex((el) => el.id === element.id);
        state.level.receivers[j] = data;
      }
      return true;
    }
    if (data.kind === "receiver") state.level.receivers.push(data);
    else state.level.elements.push(data);
    return true;
  }

  const session: AuthorSession = {
    get level() {
      return state.level;
    },
    replaceLevel(doc) {
      state.level = parseLevelFile(doc);
    },
    place,
    move(id, position) {
      const el = findElement(state.level, id);
      if (!el) return false;
      el.position = { x: position.x, y: position.y };
      return true;
    },
    rotate(id, rotationDeg) {
      const el = findElement(state.level, id);
      if (!el) return false;
      el.rotationDeg = rotationDeg;
      return true;
    },
    remove(id) {
      return removeElement(state.level, id);
    },
    applySolution() {
      const issues: string[] = [];
      try {
        const solved = applySolution(state.level, state.level.solution.moves);
        state.level.elements = solved.elements ?? [];
        state.level.receivers = solved.receivers ?? [];
      } catch (err) {
        issues.push(err instanceof Error ? err.message : String(err));
      }
      return { ok: issues.length === 0, issues };
    },
    exportJson() {
      return { json: JSON.stringify(state.level, null, 2) };
    },
    importJson(text) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch (err) {
        return {
          ok: false,
          issues: [
            {
              path: "",
              message: `invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
      const schema = validateLevelFile(parsed);
      if (!schema.ok) return { ok: false, issues: schema.issues };
      state.level = parsed as LevelFile;
      return { ok: true, issues: [] };
    },
    checkDraft() {
      return checkDraft(state.level);
    },
    checkSolvability() {
      return checkLevelSolvability(state.level);
    },
  };

  return session;
}

/** Re-export for convenience (keeps author-mode consumers on one import). */
export type { SolutionMove };
