import { describe, expect, it, beforeEach } from "vitest";
import { createRequire } from "node:module";
import { LEVEL_FILES, type ElementData } from "@lensrunner/core";
import { createGame } from "../src/render/game.js";
import {
  createInputController,
  nextPlacementId,
  resetPlacementCounter,
  ROTATE_STEP_DEG,
  NUDGE_STEP,
  GRAB_RADIUS,
  TOUCH_GRAB_RADIUS,
  type InputTarget,
} from "../src/input/input.js";

const require = createRequire(import.meta.url);
const { createCanvas } = require("canvas") as {
  createCanvas(width: number, height: number): { getContext(kind: "2d"): unknown };
};

const WIDTH = 960;
const HEIGHT = 540;
const SCALE = 60;

/** Build a game with a real node-canvas context. */
function makeGame(levelIndex = 0) {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
  return createGame(ctx, LEVEL_FILES[levelIndex], { width: WIDTH, height: HEIGHT, scale: SCALE });
}

/**
 * A headless input target: client pixels map 1:1 through the game camera.
 * `touch` flips isTouch to exercise the large touch grab radius.
 */
function makeTarget(game: ReturnType<typeof makeGame>, touch = false): InputTarget {
  return {
    toWorld(clientX, clientY) {
      return { x: game.camera.wx(clientX), y: game.camera.wy(clientY) };
    },
    isTouch() {
      return touch;
    },
  };
}

/** World -> client pixels (inverse of the target mapping). */
function toScreen(game: ReturnType<typeof makeGame>, x: number, y: number) {
  return { x: game.camera.px(x), y: game.camera.py(y) };
}

function elementAt(game: ReturnType<typeof makeGame>, id: string): ElementData {
  const el = game.level.elements.find((e) => e.id === id);
  if (!el) throw new Error(`element ${id} not found`);
  return el;
}

beforeEach(() => {
  resetPlacementCounter();
});

describe("input: drag to move", () => {
  it("grabs the nearest element and moves it live while dragging", () => {
    const game = makeGame();
    const input = createInputController(game, makeTarget(game));
    const mirror = game.level.elements[0];
    const home = { ...mirror.position };
    const start = toScreen(game, home.x, home.y);

    input.pointerDown(start.x, start.y, 1, "mouse");
    expect(input.selectedId).toBe(mirror.id);
    expect(game.dragging).toBe(true);

    const dest = toScreen(game, home.x + 1, home.y + 0.5);
    input.pointerMove(dest.x, dest.y);
    expect(elementAt(game, mirror.id).position.x).toBeCloseTo(home.x + 1, 6);
    expect(elementAt(game, mirror.id).position.y).toBeCloseTo(home.y + 0.5, 6);

    input.pointerUp(1);
    expect(game.dragging).toBe(false);
  });

  it("records a whole drag as one undoable edit", () => {
    const game = makeGame();
    const input = createInputController(game, makeTarget(game));
    const mirror = game.level.elements[0];
    const home = { ...mirror.position };
    const start = toScreen(game, home.x, home.y);

    input.pointerDown(start.x, start.y, 1, "mouse");
    // Several moves during the drag...
    for (let i = 1; i <= 5; i++) {
      const p = toScreen(game, home.x + i * 0.2, home.y);
      input.pointerMove(p.x, p.y);
    }
    input.pointerUp(1);

    expect(game.history.canUndo).toBe(true);
    expect(game.undo()).toBe(true);
    // One undo restores the pre-drag position.
    expect(elementAt(game, mirror.id).position.x).toBeCloseTo(home.x, 6);
    expect(elementAt(game, mirror.id).position.y).toBeCloseTo(home.y, 6);
    expect(game.redo()).toBe(true);
    expect(elementAt(game, mirror.id).position.x).toBeCloseTo(home.x + 1.0, 6);
  });

  it("a drag that ends where it started records no edit", () => {
    const game = makeGame();
    const input = createInputController(game, makeTarget(game));
    const mirror = game.level.elements[0];
    const start = toScreen(game, mirror.position.x, mirror.position.y);

    input.pointerDown(start.x, start.y, 1, "mouse");
    const away = toScreen(game, mirror.position.x + 2, mirror.position.y);
    input.pointerMove(away.x, away.y);
    input.pointerMove(start.x, start.y); // back to the exact start
    input.pointerUp(1);

    expect(game.history.canUndo).toBe(false);
  });

  it("clicking empty space deselects", () => {
    const game = makeGame();
    const input = createInputController(game, makeTarget(game));
    const mirror = game.level.elements[0];
    const start = toScreen(game, mirror.position.x, mirror.position.y);
    input.pointerDown(start.x, start.y, 1, "mouse");
    expect(input.selectedId).toBe(mirror.id);

    const empty = toScreen(game, game.camera.x + 50, game.camera.y + 50);
    input.pointerDown(empty.x, empty.y, 2, "mouse");
    expect(input.selectedId).toBe(null);
  });

  it("touch pointers get a larger grab radius", () => {
    const game = makeGame();
    const touchInput = createInputController(game, makeTarget(game, true));
    const mouseInput = createInputController(game, makeTarget(game, false));
    const mirror = game.level.elements[0];

    // A point just inside the touch radius but outside the mouse radius.
    const offset = (GRAB_RADIUS + TOUCH_GRAB_RADIUS) / 2;
    const p = toScreen(game, mirror.position.x + offset, mirror.position.y);

    touchInput.pointerDown(p.x, p.y, 1, "touch");
    expect(touchInput.selectedId).toBe(mirror.id);

    mouseInput.pointerDown(p.x, p.y, 1, "mouse");
    expect(mouseInput.selectedId).toBe(null);
  });
});

describe("input: rotation", () => {
  it("wheel rotates the selected element by the fixed step", () => {
    const game = makeGame();
    const input = createInputController(game, makeTarget(game));
    const mirror = game.level.elements[0];
    const start = toScreen(game, mirror.position.x, mirror.position.y);
    input.pointerDown(start.x, start.y, 1, "mouse");
    input.pointerUp(1);

    const before = elementAt(game, mirror.id).rotationDeg;
    input.wheel(120); // one notch down -> +step
    expect(elementAt(game, mirror.id).rotationDeg).toBeCloseTo(before + ROTATE_STEP_DEG, 6);
    input.wheel(-120);
    expect(elementAt(game, mirror.id).rotationDeg).toBeCloseTo(before, 6);
  });

  it("Q and E rotate counter-clockwise and clockwise", () => {
    const game = makeGame();
    const input = createInputController(game, makeTarget(game));
    const mirror = game.level.elements[0];
    const start = toScreen(game, mirror.position.x, mirror.position.y);
    input.pointerDown(start.x, start.y, 1, "mouse");
    input.pointerUp(1);

    const before = elementAt(game, mirror.id).rotationDeg;
    expect(input.keyDown("e", {})).toBe(true);
    expect(elementAt(game, mirror.id).rotationDeg).toBeCloseTo(before + ROTATE_STEP_DEG, 6);
    expect(input.keyDown("q", {})).toBe(true);
    expect(elementAt(game, mirror.id).rotationDeg).toBeCloseTo(before, 6);
  });

  it("rotation without a selection is a no-op", () => {
    const game = makeGame();
    const input = createInputController(game, makeTarget(game));
    const before = game.level.elements.map((e) => e.rotationDeg);
    input.wheel(120);
    input.keyDown("q", {});
    expect(game.level.elements.map((e) => e.rotationDeg)).toEqual(before);
  });
});

describe("input: keyboard nudging", () => {
  it("arrow keys nudge the selected element by the fixed step", () => {
    const game = makeGame();
    const input = createInputController(game, makeTarget(game));
    const mirror = game.level.elements[0];
    const start = toScreen(game, mirror.position.x, mirror.position.y);
    input.pointerDown(start.x, start.y, 1, "mouse");
    input.pointerUp(1);

    const home = { ...elementAt(game, mirror.id).position };
    input.keyDown("ArrowRight", {});
    expect(elementAt(game, mirror.id).position.x).toBeCloseTo(home.x + NUDGE_STEP, 6);
    input.keyDown("ArrowUp", {});
    expect(elementAt(game, mirror.id).position.y).toBeCloseTo(home.y + NUDGE_STEP, 6);
    input.keyDown("ArrowLeft", {});
    input.keyDown("ArrowDown", {});
    expect(elementAt(game, mirror.id).position.x).toBeCloseTo(home.x, 6);
    expect(elementAt(game, mirror.id).position.y).toBeCloseTo(home.y, 6);
  });

  it("unknown keys are not consumed", () => {
    const game = makeGame();
    const input = createInputController(game, makeTarget(game));
    expect(input.keyDown("x", {})).toBe(false);
  });
});

describe("input: inventory placement", () => {
  it("places an element, selects it, and undoes", () => {
    const game = makeGame();
    const input = createInputController(game, makeTarget(game));
    const count = game.level.elements.length;

    const ok = input.place({ kind: "lens", position: { x: 3, y: 1 }, rotationDeg: 30 });
    expect(ok).toBe(true);
    expect(game.level.elements.length).toBe(count + 1);
    const placed = game.level.elements[game.level.elements.length - 1];
    expect(placed.kind).toBe("lens");
    expect(placed.rotationDeg).toBe(30);
    const placedId = placed.id;
    expect(input.selectedId).toBe(placedId);

    // Undo through the controller so the selection is cleared too.
    expect(input.undo()).toBe(true);
    expect(game.level.elements.length).toBe(count);
    expect(input.selectedId).toBe(null);
  });

  it("rejects duplicate ids", () => {
    const game = makeGame();
    const existing = game.level.elements[0];
    const ok = game.addElement({ ...existing, id: existing.id }, true);
    expect(ok).toBe(false);
  });

  it("placement ids are unique and kind-prefixed", () => {
    expect(nextPlacementId("mirror")).toBe("mirror-1");
    expect(nextPlacementId("lens")).toBe("lens-2");
  });
});

describe("input: remove, reset, undo/redo", () => {
  it("Delete removes the selected element and undo restores it", () => {
    const game = makeGame();
    const input = createInputController(game, makeTarget(game));
    const mirror = game.level.elements[0];
    const start = toScreen(game, mirror.position.x, mirror.position.y);
    input.pointerDown(start.x, start.y, 1, "mouse");
    input.pointerUp(1);

    const count = game.level.elements.length;
    expect(input.keyDown("Delete", {})).toBe(true);
    expect(game.level.elements.length).toBe(count - 1);
    expect(input.selectedId).toBe(null);

    expect(game.undo()).toBe(true);
    expect(game.level.elements.length).toBe(count);
  });

  it("R resets the run; Shift+R (capital R) restores the level", () => {
    const game = makeGame();
    const input = createInputController(game, makeTarget(game));
    const mirror = game.level.elements[0];
    const home = { ...mirror.position };

    // Move the mirror, then restore the level.
    const start = toScreen(game, home.x, home.y);
    input.pointerDown(start.x, start.y, 1, "mouse");
    const dest = toScreen(game, home.x + 2, home.y);
    input.pointerMove(dest.x, dest.y);
    input.pointerUp(1);
    expect(elementAt(game, mirror.id).position.x).toBeCloseTo(home.x + 2, 6);

    input.keyDown("R", {});
    expect(elementAt(game, mirror.id).position.x).toBeCloseTo(home.x, 6);
    expect(game.history.canUndo).toBe(false);
    expect(game.state.status).toBe("running");
  });

  it("Ctrl+Z undoes and Ctrl+Shift+Z redoes", () => {
    const game = makeGame();
    const input = createInputController(game, makeTarget(game));
    input.place({ kind: "mirror", position: { x: 1, y: 1 } });
    expect(game.level.elements.length).toBe(2);

    expect(input.keyDown("z", { ctrl: true })).toBe(true);
    expect(game.level.elements.length).toBe(1);
    expect(input.keyDown("z", { ctrl: true, shift: true })).toBe(true);
    expect(game.level.elements.length).toBe(2);
  });

  it("Ctrl+Y redoes", () => {
    const game = makeGame();
    const input = createInputController(game, makeTarget(game));
    input.place({ kind: "mirror", position: { x: 1, y: 1 } });
    input.keyDown("z", { ctrl: true });
    expect(input.keyDown("y", { ctrl: true })).toBe(true);
    expect(game.level.elements.length).toBe(2);
  });

  it("detach() abandons an in-flight drag without recording it", () => {
    const game = makeGame();
    const input = createInputController(game, makeTarget(game));
    const mirror = game.level.elements[0];
    const home = { ...mirror.position };
    const start = toScreen(game, home.x, home.y);

    input.pointerDown(start.x, start.y, 1, "mouse");
    const dest = toScreen(game, home.x + 3, home.y);
    input.pointerMove(dest.x, dest.y);
    input.detach();

    expect(game.dragging).toBe(false);
    expect(game.history.canUndo).toBe(false);
    // The element kept its dragged position (detach does not roll back),
    // but no history entry exists, so undo is a no-op.
    expect(game.undo()).toBe(false);
  });
});
