/**
 * Input controller: translates pointer, wheel, keyboard and touch events into
 * game actions (drag, rotate, nudge, select, place, remove, undo/redo, reset).
 *
 * The controller is DOM-agnostic: it takes a minimal `InputTarget` (the canvas
 * plus a few callbacks) so it can be unit-tested headlessly with synthetic
 * events (see apps/web/test/input.test.ts). `attachDom` wires real DOM events.
 *
 * Interaction model:
 *  - pointerdown near an element selects + grabs it; dragging moves it live
 *    (the beam re-traces every frame while dragging),
 *  - pointerup ends the drag and records one undoable edit,
 *  - wheel (or Q/E) rotates the selected element by a fixed step,
 *  - arrow keys nudge the selected element by a small world-space step,
 *  - Delete/Backspace removes the selected element,
 *  - Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z (or Ctrl+Y) redoes,
 *  - R resets the run, Shift+R restores the untouched level,
 *  - touch: same pointer events (pointer events cover touch), plus a large
 *    grab radius so fingers get generous hit targets.
 */

import type { ElementData, ElementKind, LevelFile } from "@lensrunner/core";
import type { Game } from "../render/game.js";

/** Rotation step for wheel / Q / E, in degrees. */
export const ROTATE_STEP_DEG = 5;
/** Keyboard nudge step, in world units. */
export const NUDGE_STEP = 0.1;
/** Pointer grab radius in world units (mouse/pen). */
export const GRAB_RADIUS = 0.6;
/** Touch grab radius in world units (large hit target for fingers). */
export const TOUCH_GRAB_RADIUS = 1.2;

/** The minimal surface the controller needs from its host. */
export interface InputTarget {
  /** Convert a client-space point to world space. */
  toWorld(clientX: number, clientY: number): { x: number; y: number };
  /** True when the pointer type is touch (widens the grab radius). */
  isTouch(event: { pointerType?: string | undefined }): boolean;
  /** Capture the pointer for the duration of a drag. */
  capturePointer?(pointerId: number): void;
  /** Release a captured pointer. */
  releasePointer?(pointerId: number): void;
}

/** A placement request from the inventory UI. */
export interface PlacementRequest {
  kind: ElementKind;
  position: { x: number; y: number };
  rotationDeg?: number;
  params?: Record<string, unknown>;
}

export interface InputController {
  /** The currently selected element id (null when nothing is selected). */
  readonly selectedId: string | null;
  /** Handle a pointerdown (start drag/select). */
  pointerDown(clientX: number, clientY: number, pointerId: number, pointerType?: string): void;
  /** Handle a pointermove (drag the grabbed element). */
  pointerMove(clientX: number, clientY: number): void;
  /** Handle a pointerup/cancel (end drag, record the edit). */
  pointerUp(pointerId: number): void;
  /** Handle a wheel event (rotate the selected element). */
  wheel(deltaY: number): void;
  /** Handle a keydown. Returns true when the key was consumed. */
  keyDown(key: string, mods: { ctrl?: boolean; meta?: boolean; shift?: boolean }): boolean;
  /** Place an element from the inventory (undoable). */
  place(request: PlacementRequest): boolean;
  /** Remove the selected element (undoable). */
  removeSelected(): boolean;
  /** Undo the most recent edit. */
  undo(): boolean;
  /** Redo the most recently undone edit. */
  redo(): boolean;
  /** Reset the run (photon back to the emitter). */
  resetRun(): void;
  /** Restore the untouched level and restart the run. */
  resetLevel(): void;
  /** Detach: end any in-flight drag without recording it. */
  detach(): void;
}

let placementCounter = 0;

/** Generate a unique id for inventory-placed elements. */
export function nextPlacementId(kind: ElementKind): string {
  placementCounter += 1;
  return `${kind}-${placementCounter}`;
}

/** Reset the placement counter (tests). */
export function resetPlacementCounter(): void {
  placementCounter = 0;
}

/**
 * Create an input controller bound to a game and an input target.
 * The controller mutates the game through its public edit API only.
 */
export function createInputController(game: Game, target: InputTarget): InputController {
  let selectedId: string | null = null;
  let grabbedId: string | null = null;
  let grabbedPointerId: number | null = null;
  // Drag bookkeeping: an open edit handle so the whole drag records as a
  // single undoable edit (beginEdit snapshots the pre-drag elements).
  let dragEdit: { commit(): void; cancel(): void } | null = null;

  function select(id: string | null): void {
    selectedId = id;
    game.select(id);
  }

  function findMovable(clientX: number, clientY: number, pointerType?: string): string | null {
    const p = target.toWorld(clientX, clientY);
    const radius = target.isTouch({ pointerType }) ? TOUCH_GRAB_RADIUS : GRAB_RADIUS;
    let bestId: string | null = null;
    let bestDist = radius;
    for (const el of game.level.elements) {
      const d = Math.hypot(el.position.x - p.x, el.position.y - p.y);
      if (d < bestDist) {
        bestDist = d;
        bestId = el.id;
      }
    }
    return bestId;
  }

  function rotateSelected(deltaDeg: number): void {
    if (!selectedId) return;
    const el = game.level.elements.find((e) => e.id === selectedId);
    if (!el) return;
    game.rotateElement(selectedId, el.rotationDeg + deltaDeg);
  }

  function nudgeSelected(dx: number, dy: number): void {
    if (!selectedId) return;
    const el = game.level.elements.find((e) => e.id === selectedId);
    if (!el) return;
    game.moveElement(selectedId, { x: el.position.x + dx, y: el.position.y + dy });
  }

  const controller: InputController = {
    get selectedId() {
      return selectedId;
    },
    pointerDown(clientX, clientY, pointerId, pointerType) {
      const id = findMovable(clientX, clientY, pointerType);
      if (id === null) {
        select(null);
        return;
      }
      select(id);
      grabbedId = id;
      grabbedPointerId = pointerId;
      dragEdit = game.beginEdit(`move ${id}`);
      game.setDragging(true);
      target.capturePointer?.(pointerId);
    },
    pointerMove(clientX, clientY) {
      if (!grabbedId) return;
      const p = target.toWorld(clientX, clientY);
      game.moveElement(grabbedId, p);
    },
    pointerUp(pointerId) {
      if (grabbedPointerId !== null && grabbedPointerId !== pointerId) return;
      // Commit the drag as one undoable edit (no-op when nothing moved).
      dragEdit?.commit();
      dragEdit = null;
      grabbedId = null;
      grabbedPointerId = null;
      game.setDragging(false);
      target.releasePointer?.(pointerId);
    },
    wheel(deltaY) {
      if (deltaY === 0) return;
      rotateSelected(deltaY > 0 ? ROTATE_STEP_DEG : -ROTATE_STEP_DEG);
    },
    keyDown(key, mods) {
      const lower = key.toLowerCase();
      // Undo / redo.
      if ((mods.ctrl || mods.meta) && lower === "z") {
        if (mods.shift) {
          controller.redo();
        } else {
          controller.undo();
        }
        return true;
      }
      if ((mods.ctrl || mods.meta) && lower === "y") {
        controller.redo();
        return true;
      }
      if (mods.ctrl || mods.meta || mods.shift) return false;
      switch (key) {
        case "q":
        case "Q":
          rotateSelected(-ROTATE_STEP_DEG);
          return true;
        case "e":
        case "E":
          rotateSelected(ROTATE_STEP_DEG);
          return true;
        case "ArrowLeft":
          nudgeSelected(-NUDGE_STEP, 0);
          return true;
        case "ArrowRight":
          nudgeSelected(NUDGE_STEP, 0);
          return true;
        case "ArrowUp":
          nudgeSelected(0, NUDGE_STEP);
          return true;
        case "ArrowDown":
          nudgeSelected(0, -NUDGE_STEP);
          return true;
        case "Delete":
        case "Backspace":
          return controller.removeSelected();
        case "r":
          controller.resetRun();
          return true;
        case "R":
          controller.resetLevel();
          return true;
        case "Escape":
          select(null);
          return true;
        default:
          return false;
      }
    },
    place(request) {
      const element: ElementData = {
        id: nextPlacementId(request.kind),
        kind: request.kind,
        position: { x: request.position.x, y: request.position.y },
        rotationDeg: request.rotationDeg ?? 0,
        ...(request.params !== undefined ? { params: request.params } : {}),
      };
      const ok = game.addElement(element, true);
      if (ok) select(element.id);
      return ok;
    },
    removeSelected() {
      if (!selectedId) return false;
      const ok = game.removeElement(selectedId, true);
      if (ok) select(null);
      return ok;
    },
    undo() {
      const ok = game.undo();
      if (ok && selectedId && !game.level.elements.some((e) => e.id === selectedId)) {
        select(null);
      }
      return ok;
    },
    redo() {
      return game.redo();
    },
    resetRun() {
      game.reset();
    },
    resetLevel() {
      game.resetLevel();
      select(null);
    },
    detach() {
      if (grabbedId) {
        // Abandon the drag without recording it.
        dragEdit?.cancel();
        dragEdit = null;
        grabbedId = null;
        grabbedPointerId = null;
        game.setDragging(false);
      }
    },
  };

  return controller;
}

/**
 * Attach the controller to real DOM events on a canvas. Returns a detach
 * function that removes every listener.
 */
export function attachDom(controller: InputController, canvas: HTMLCanvasElement): () => void {
  const onPointerDown = (event: PointerEvent): void => {
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    controller.pointerDown(event.clientX, event.clientY, event.pointerId, event.pointerType);
  };
  const onPointerMove = (event: PointerEvent): void => {
    controller.pointerMove(event.clientX, event.clientY);
  };
  const onPointerUp = (event: PointerEvent): void => {
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
    controller.pointerUp(event.pointerId);
  };
  const onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    controller.wheel(event.deltaY);
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (
      controller.keyDown(event.key, {
        ctrl: event.ctrlKey,
        meta: event.metaKey,
        shift: event.shiftKey,
      })
    ) {
      event.preventDefault();
    }
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  window.addEventListener("keydown", onKeyDown);

  return () => {
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("pointercancel", onPointerUp);
    canvas.removeEventListener("wheel", onWheel);
    window.removeEventListener("keydown", onKeyDown);
  };
}

/** Build an input target for a canvas + camera pair (used by attachDom hosts). */
export function domInputTarget(
  canvas: HTMLCanvasElement,
  camera: { wx(px: number): number; wy(py: number): number },
): InputTarget {
  return {
    toWorld(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      return { x: camera.wx(clientX - rect.left), y: camera.wy(clientY - rect.top) };
    },
    isTouch(event) {
      return event.pointerType === "touch";
    },
  };
}

/** Convenience: the level's movable element ids (for tests/debug). */
export function movableIds(level: LevelFile): string[] {
  return level.elements.map((el) => el.id);
}
