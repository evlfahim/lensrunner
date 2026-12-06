/**
 * Undo/redo history for element edits.
 *
 * The history stores full snapshots of the level's `elements` array (deep
 * clones). Snapshots are cheap — levels hold a handful of small optics — and
 * whole-snapshot undo is immune to the bugs partial patches accumulate.
 *
 * The controller is pure: it takes snapshots in and hands back commands, so
 * it can be unit-tested headlessly (see apps/web/test/history.test.ts).
 */

import type { ElementData } from "@lensrunner/core";

/** A single undoable edit. */
export interface Edit {
  /** Human-readable description (shown in the HUD). */
  label: string;
  /** The elements array before the edit. */
  before: ElementData[];
  /** The elements array after the edit. */
  after: ElementData[];
}

export interface HistoryController {
  /**
   * Begin recording an edit. The caller supplies the pre-edit snapshot (or
   * the controller takes it lazily — see the game's beginEdit). Returns a
   * handle: `commit(after)` finishes the edit, `cancel()` abandons it.
   */
  begin(
    label: string,
    before?: ElementData[],
  ): {
    /** Finish the edit with the new snapshot; pushes it onto the undo stack. */
    commit(after: ElementData[]): void;
    /** Abandon the edit (no history entry is created). */
    cancel(): void;
  };
  /**
   * Record a completed edit directly: `before` is the snapshot to restore on
   * undo, `after` the current state. Used for drags, which mutate the live
   * elements continuously and cannot use begin/commit.
   */
  record(label: string, before: ElementData[], after: ElementData[]): void;
  /** Undo the most recent edit; returns false when there is nothing to undo. */
  undo(): boolean;
  /** Redo the most recently undone edit; returns false when nothing to redo. */
  redo(): boolean;
  /** Drop all history (e.g. after a level reset). */
  clear(): void;
  /** True when undo is available. */
  readonly canUndo: boolean;
  /** True when redo is available. */
  readonly canRedo: boolean;
  /** Number of undoable edits. */
  readonly undoCount: number;
  /** Number of redoable edits. */
  readonly redoCount: number;
}

function cloneElements(elements: readonly ElementData[]): ElementData[] {
  return JSON.parse(JSON.stringify(elements)) as ElementData[];
}

/** Create an undo/redo history controller. */
export function createHistory(limit = 100): HistoryController {
  const undoStack: Edit[] = [];
  const redoStack: Edit[] = [];

  return {
    begin(label, beforeArg) {
      let started = true;
      const before: ElementData[] = beforeArg ? cloneElements(beforeArg) : [];
      return {
        commit(after) {
          if (!started) return;
          started = false;
          const edit: Edit = { label, before, after: cloneElements(after) };
          undoStack.push(edit);
          if (undoStack.length > limit) undoStack.shift();
          redoStack.length = 0; // a new edit invalidates the redo branch
        },
        cancel() {
          started = false;
        },
      };
    },
    record(label, before, after) {
      const edit: Edit = { label, before: cloneElements(before), after: cloneElements(after) };
      undoStack.push(edit);
      if (undoStack.length > limit) undoStack.shift();
      redoStack.length = 0; // a new edit invalidates the redo branch
    },
    undo() {
      const edit = undoStack.pop();
      if (!edit) return false;
      redoStack.push(edit);
      return true;
    },
    redo() {
      const edit = redoStack.pop();
      if (!edit) return false;
      undoStack.push(edit);
      return true;
    },
    clear() {
      undoStack.length = 0;
      redoStack.length = 0;
    },
    get canUndo() {
      return undoStack.length > 0;
    },
    get canRedo() {
      return redoStack.length > 0;
    },
    get undoCount() {
      return undoStack.length;
    },
    get redoCount() {
      return redoStack.length;
    },
  };
}
