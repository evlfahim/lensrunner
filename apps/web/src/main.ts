import { CORE_VERSION, LEVEL_FILES, type ElementKind } from "@lensrunner/core";
import { createGame, startLoop } from "./render/game.js";
import {
  attachDom,
  createInputController,
  domInputTarget,
  type InputController,
} from "./input/input.js";

/**
 * Thin Canvas 2D adapter. The engine (@lensrunner/core) stays authoritative;
 * this file only draws and forwards events.
 *
 * Boots the first campaign level, runs the fixed-timestep game loop and wires
 * the full input controller: drag to move, wheel/Q/E to rotate, arrow keys to
 * nudge, Delete to remove, Ctrl/Cmd+Z / Ctrl/Cmd+Shift+Z for undo/redo, R to
 * reset the run, Shift+R to restore the level. Touch gets a large grab radius
 * plus on-screen rotate/reset buttons.
 */

const CANVAS_W = 960;
const CANVAS_H = 540;
const SCALE = 60; // pixels per world unit

/** Inventory kinds offered as placeable optics. */
const INVENTORY_KINDS: ElementKind[] = ["mirror", "lens", "prism", "slit", "splitter", "absorber"];

function boot(): void {
  const canvas = document.getElementById("bench");
  if (!(canvas instanceof HTMLCanvasElement)) {
    throw new Error("LensRunner: #bench canvas not found");
  }
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("LensRunner: 2D context unavailable");
  }

  const game = createGame(ctx, LEVEL_FILES[0], {
    width: CANVAS_W,
    height: CANVAS_H,
    scale: SCALE,
  });

  const input: InputController = createInputController(game, domInputTarget(canvas, game.camera));
  attachDom(input, canvas);

  // --- Inventory toolbar: place optics at the camera center. ---
  const toolbar = document.getElementById("inventory");
  if (toolbar) {
    for (const kind of INVENTORY_KINDS) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = `+ ${kind}`;
      button.setAttribute("aria-label", `Place a ${kind}`);
      button.addEventListener("click", () => {
        // Place at the camera center so the new optic is always visible.
        input.place({
          kind,
          position: { x: game.camera.x, y: game.camera.y },
        });
        updateStatus(input, game);
      });
      toolbar.appendChild(button);
    }
  }

  // --- Touch controls: large buttons for rotate / reset / undo. ---
  const touchBar = document.getElementById("touch-controls");
  if (touchBar) {
    const makeButton = (label: string, aria: string, action: () => void): void => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.setAttribute("aria-label", aria);
      button.addEventListener("click", action);
      touchBar.appendChild(button);
    };
    makeButton("⟲", "Rotate selected counter-clockwise", () => {
      input.keyDown("q", {});
      updateStatus(input, game);
    });
    makeButton("⟳", "Rotate selected clockwise", () => {
      input.keyDown("e", {});
      updateStatus(input, game);
    });
    makeButton("↺", "Undo", () => {
      input.undo();
      updateStatus(input, game);
    });
    makeButton("↻", "Redo", () => {
      input.redo();
      updateStatus(input, game);
    });
    makeButton("⏎", "Reset run", () => {
      input.resetRun();
      updateStatus(input, game);
    });
    makeButton("⌂", "Restore level", () => {
      input.resetLevel();
      updateStatus(input, game);
    });
  }

  startLoop(game);

  const status = document.getElementById("status");
  if (status) {
    status.textContent = `@lensrunner/core v${CORE_VERSION} — drag optics, wheel/Q/E rotate, arrows nudge, Ctrl+Z undo.`;
  }
}

function updateStatus(input: InputController, game: ReturnType<typeof createGame>): void {
  const status = document.getElementById("status");
  if (!status) return;
  const selected = input.selectedId;
  const undo = game.history.canUndo ? "undo ✓" : "undo —";
  const redo = game.history.canRedo ? "redo ✓" : "redo —";
  status.textContent = selected
    ? `selected: ${selected}   ${undo}   ${redo}`
    : `drag an optic to select it   ${undo}   ${redo}`;
}

boot();
