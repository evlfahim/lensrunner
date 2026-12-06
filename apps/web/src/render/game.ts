/**
 * Game loop: owns the run controller, the camera and the frame cadence.
 *
 * Every frame:
 *  1. advance the run simulation by the accumulated real time (fixed timestep),
 *  2. re-trace the scene (`retarget`) so beams update continuously — including
 *     while the player is dragging an element,
 *  3. follow the photon with the camera,
 *  4. render one frame.
 *
 * The loop is renderer-agnostic: it takes any 2D context, so the headless
 * benchmark can drive the exact same code path with node-canvas.
 */

import {
  buildScene,
  createRun,
  parseLevelFile,
  type Beam,
  type LevelFile,
  type RunController,
  type RunState,
  type Scene,
} from "@lensrunner/core";
import { Camera } from "./camera.js";
import { renderFrame } from "./renderer.js";

export interface GameOptions {
  /** Canvas width/height in pixels. */
  width: number;
  height: number;
  /** Pixels per world unit. */
  scale?: number;
  /** Fixed simulation timestep in seconds. Default 1/60. */
  fixedDt?: number;
  /** Max simulation steps per frame (spiral-of-death guard). Default 5. */
  maxSubSteps?: number;
  /** Camera smoothing time constant in seconds. Default 0.12. */
  cameraSmoothing?: number;
}

export interface Game {
  /** The level document being played. */
  readonly level: LevelFile;
  /** Current scene (rebuilt when elements move). */
  readonly scene: Scene;
  /** The run controller (trace + simulation). */
  readonly run: RunController;
  readonly camera: Camera;
  /** Latest traced beams (re-traced every frame). */
  readonly beams: readonly Beam[];
  /** Latest run state snapshot. */
  readonly state: RunState;
  /** True while an element is being dragged (beams still re-trace). */
  readonly dragging: boolean;
  /** Move an element to a world position and re-trace immediately. */
  moveElement(id: string, position: { x: number; y: number }): void;
  /** Rotate an element and re-trace immediately. */
  rotateElement(id: string, rotationDeg: number): void;
  /** Begin/end a drag interaction (affects HUD + re-trace cadence). */
  setDragging(dragging: boolean): void;
  /** Restart the run from the emitter. */
  reset(): void;
  /**
   * Advance and render exactly one frame. `dt` is real seconds since the
   * previous frame; the benchmark passes a fixed 1/60.
   */
  frame(dt: number): void;
}

/** Create a game bound to a 2D context and a level document. */
export function createGame(
  ctx: CanvasRenderingContext2D,
  levelDoc: unknown,
  opts: GameOptions,
): Game {
  const level = parseLevelFile(levelDoc);
  const fixedDt = opts.fixedDt ?? 1 / 60;
  const maxSubSteps = opts.maxSubSteps ?? 5;
  const scale = opts.scale ?? 48;

  let scene = buildScene(level);
  const runOpts = {
    ...(level.run?.photonSpeed !== undefined ? { photonSpeed: level.run.photonSpeed } : {}),
    ...(level.run?.maxSteps !== undefined ? { maxSteps: level.run.maxSteps } : {}),
  };
  let run = createRun(scene, runOpts);

  const bounds = level.bounds ?? { width: 12, height: 8 };
  const camera = new Camera({
    scale,
    width: opts.width,
    height: opts.height,
    boundsWidth: bounds.width,
    boundsHeight: bounds.height,
    smoothing: opts.cameraSmoothing ?? 0.12,
  });

  // Start the camera on the emitter so frame 0 is already composed.
  camera.snapTo(scene.emitter.origin.x, scene.emitter.origin.y);

  let dragging = false;
  let accumulator = 0;
  let simTime = 0;

  /** Rebuild the scene from the (mutated) level document and re-trace. */
  function rebuild(): void {
    scene = buildScene(level);
    // Rebuild the controller against the new scene. A fresh run keeps the
    // photon on the new path from the emitter; run progress resets with it.
    run = createRun(scene, runOpts);
  }

  function findElement(id: string) {
    return level.elements.find((el) => el.id === id) ?? level.receivers.find((el) => el.id === id);
  }

  const game: Game = {
    get level() {
      return level;
    },
    get scene() {
      return scene;
    },
    get run() {
      return run;
    },
    get camera() {
      return camera;
    },
    get beams() {
      return run.beams;
    },
    get state() {
      return run.state;
    },
    get dragging() {
      return dragging;
    },
    moveElement(id, position) {
      const el = findElement(id);
      if (!el) throw new Error(`unknown element id: ${id}`);
      el.position = { x: position.x, y: position.y };
      rebuild();
    },
    rotateElement(id, rotationDeg) {
      const el = findElement(id);
      if (!el) throw new Error(`unknown element id: ${id}`);
      el.rotationDeg = rotationDeg;
      rebuild();
    },
    setDragging(value) {
      dragging = value;
    },
    reset() {
      run.reset();
      accumulator = 0;
      simTime = 0;
    },
    frame(dt) {
      // --- 1. Fixed-timestep simulation. ---
      accumulator += Math.min(dt, 0.25); // clamp huge gaps (tab switch)
      let subSteps = 0;
      while (accumulator >= fixedDt && subSteps < maxSubSteps) {
        run.step(fixedDt);
        accumulator -= fixedDt;
        subSteps++;
        simTime += fixedDt;
      }
      if (subSteps === maxSubSteps) accumulator = 0; // drop the backlog

      // --- 2. Continuous re-trace (the beam follows the player's edits). ---
      run.retarget();

      // --- 3. Camera follow. ---
      const photon = run.state.photon;
      if (photon) {
        camera.follow(photon.x, photon.y, dt);
      }

      // --- 4. Render. ---
      renderFrame(ctx, {
        level,
        scene,
        beams: run.beams,
        run: run.state,
        camera,
        time: simTime,
      });
    },
  };

  return game;
}

/** requestAnimationFrame loop driver (browser only). */
export function startLoop(game: Game): () => void {
  let last = performance.now();
  let raf = 0;
  let stopped = false;
  const tick = (now: number): void => {
    if (stopped) return;
    const dt = (now - last) / 1000;
    last = now;
    game.frame(dt);
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
  };
}
