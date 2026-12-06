import { CORE_VERSION, LEVEL_FILES } from "@lensrunner/core";
import { createGame, startLoop } from "./render/game.js";

/**
 * Thin Canvas 2D adapter. The engine (@lensrunner/core) stays authoritative;
 * this file only draws and forwards events.
 *
 * Boots the first campaign level, runs the fixed-timestep game loop and
 * supports a minimal pointer drag (full input arrives in step 12): dragging
 * an element re-traces the beam every frame while the run keeps advancing.
 */

const CANVAS_W = 960;
const CANVAS_H = 540;
const SCALE = 60; // pixels per world unit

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

  // --- Minimal drag: pointerdown grabs the nearest movable element, ---
  // --- pointermove drags it (beam re-traces continuously), up releases. ---
  let grabbedId: string | null = null;
  const movableIds = new Set(game.level.elements.map((el) => el.id));

  const toWorld = (event: PointerEvent): { x: number; y: number } => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: game.camera.wx(event.clientX - rect.left),
      y: game.camera.wy(event.clientY - rect.top),
    };
  };

  canvas.addEventListener("pointerdown", (event) => {
    const p = toWorld(event);
    let bestId: string | null = null;
    let bestDist = 0.6; // grab radius in world units
    for (const el of game.level.elements) {
      if (!movableIds.has(el.id)) continue;
      const d = Math.hypot(el.position.x - p.x, el.position.y - p.y);
      if (d < bestDist) {
        bestDist = d;
        bestId = el.id;
      }
    }
    grabbedId = bestId;
    if (grabbedId) {
      game.setDragging(true);
      canvas.setPointerCapture(event.pointerId);
    }
  });

  canvas.addEventListener("pointermove", (event) => {
    if (!grabbedId) return;
    const p = toWorld(event);
    game.moveElement(grabbedId, p);
  });

  const release = (event: PointerEvent): void => {
    if (grabbedId) {
      grabbedId = null;
      game.setDragging(false);
      if (canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
      }
    }
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);

  startLoop(game);

  const status = document.getElementById("status");
  if (status) {
    status.textContent = `@lensrunner/core v${CORE_VERSION} — drag the mirror, then watch the beam re-trace live.`;
  }
}

boot();
