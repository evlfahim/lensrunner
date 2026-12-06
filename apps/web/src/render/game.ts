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
 *
 * Element edits (move/rotate/add/remove) go through the undo history: every
 * recorded edit stores before/after snapshots of the level's elements array,
 * so undo/redo restore whole states and re-trace immediately.
 */

import {
  buildScene,
  channelIndexOf,
  createRun,
  dot,
  intersectRaySegment,
  makeRay,
  parseLevelFile,
  refract,
  type Beam,
  type ElementData,
  type LevelFile,
  type RunController,
  type RunState,
  type Scene,
  type Vec2,
} from "@lensrunner/core";
import type { RunEvent } from "@lensrunner/core";
import { Camera } from "./camera.js";
import type { PaletteName } from "./palette.js";

/**
 * Run events the game surfaces to its host: the simulation's own events plus
 * a synthesized `tir` event (the tracer does not tag total-internal-reflection
 * bounces, so the game re-walks the photon path against prism faces).
 */
export type GameRunEvent = RunEvent | { type: "tir" };
import { renderFrame } from "./renderer.js";
import { createHistory, type Edit, type HistoryController } from "../input/history.js";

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
  /**
   * Ray-budget cap: max traced beams rendered per frame. Beams beyond this
   * are dropped from the render list (the simulation still sees all of them).
   * Default 256.
   */
  maxRenderBeams?: number;
  /** Camera smoothing time constant in seconds. Default 0.12. */
  cameraSmoothing?: number;
  /** Draw the physics overlay every frame (teacher mode). */
  physicsOverlay?: boolean;
  /** Large-text projector mode (bigger overlay fonts/markers). */
  largeText?: boolean;
  /** Reduced motion: freeze time-driven shimmer/pulse effects. */
  reducedMotion?: boolean;
  /** Color palette ("default" or "colorblind"). */
  palette?: PaletteName;
  /**
   * Called for every run event the simulation emits (focusCharged,
   * receiverLocked, photonDied, runEnd) plus synthesized `tir` events when
   * the photon's path crosses a prism face above the critical angle.
   */
  onRunEvent?: (event: GameRunEvent) => void;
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
  /** Currently selected element id (null when nothing is selected). */
  readonly selectedId: string | null;
  /** Undo/redo history for element edits. */
  readonly history: HistoryController;
  /** Move an element to a world position and re-trace immediately. */
  moveElement(id: string, position: { x: number; y: number }): void;
  /** Rotate an element and re-trace immediately. */
  rotateElement(id: string, rotationDeg: number): void;
  /** Begin/end a drag interaction (affects HUD + re-trace cadence). */
  setDragging(dragging: boolean): void;
  /**
   * Begin an undoable edit (e.g. a drag): snapshots the current elements.
   * The returned handle's `commit()` records the edit when the live elements
   * differ from the snapshot; `cancel()` discards it.
   */
  beginEdit(label: string): { commit(): void; cancel(): void };
  /** Select an element by id (null clears the selection). */
  select(id: string | null): void;
  /** Toggle the physics overlay (teacher mode). */
  setPhysicsOverlay(enabled: boolean): void;
  /** Toggle large-text projector mode. */
  setLargeText(enabled: boolean): void;
  /** Toggle reduced motion (freezes shimmer/pulse effects). */
  setReducedMotion(enabled: boolean): void;
  /** Select the color palette ("default" or "colorblind"). */
  setPalette(name: PaletteName): void;
  /**
   * Add a new element. When `record` is true the add is undoable.
   * Returns false when the id is already taken.
   */
  addElement(element: ElementData, record?: boolean): boolean;
  /** Remove an element by id. When `record` is true the removal is undoable. */
  removeElement(id: string, record?: boolean): boolean;
  /** Undo the most recent edit; returns false when nothing to undo. */
  undo(): boolean;
  /** Redo the most recently undone edit; returns false when nothing to redo. */
  redo(): boolean;
  /** Restart the run from the emitter. */
  reset(): void;
  /**
   * Restore the untouched level (elements back to their authored state,
   * history cleared) and restart the run.
   */
  resetLevel(): void;
  /**
   * Advance and render exactly one frame. `dt` is real seconds since the
   * previous frame; the benchmark passes a fixed 1/60.
   */
  frame(dt: number): void;
  /**
   * Cap on traced beams per frame (ray-budget cap): beams beyond this are
   * dropped from the render list so a pathological scene can never blow the
   * frame budget. The simulation still sees every beam. Default 256.
   */
  readonly maxRenderBeams: number;
}

function cloneElements(elements: readonly ElementData[]): ElementData[] {
  return JSON.parse(JSON.stringify(elements)) as ElementData[];
}

/**
 * Detect total internal reflection crossings along the photon's path.
 *
 * The tracer does not tag TIR bounces, so the game re-walks the traced
 * polyline against the scene's prism faces: each interior crossing is
 * classified with Snell's law (per-channel index via the Cauchy model), and
 * crossings above the critical angle are reported as `tir` events. The walk
 * is pure geometry — deterministic and side-effect free.
 */
function detectTirCrossings(
  scene: Scene,
  points: readonly Vec2[],
  channel: Beam["channel"],
): number {
  let count = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const segLen = Math.hypot(dx, dy);
    if (segLen < 1e-9) continue;
    const dir = { x: dx / segLen, y: dy / segLen };
    const ray = makeRay(a, dir);
    for (const prism of scene.prisms) {
      for (const surface of prism.surfaces) {
        const result = intersectRaySegment(ray, surface);
        if (result.kind !== "hit" || result.t <= 1e-6 || result.t >= segLen - 1e-6) continue;
        const nCh = channelIndexOf(prism.index, channel);
        const facing = dot(dir, surface.normal);
        // Outward normal against the incident ray (same convention as the tracer).
        const n = facing < 0 ? surface.normal : { x: -surface.normal.x, y: -surface.normal.y };
        const entering = facing < 0;
        const n1 = entering ? 1 : nCh;
        const n2 = entering ? nCh : 1;
        const outcome = refract(dir, n, n1 / n2);
        if (outcome.kind === "tir") count++;
      }
    }
  }
  return count;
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
  const maxRenderBeams = opts.maxRenderBeams ?? 256;
  const scale = opts.scale ?? 48;

  let scene = buildScene(level);
  const runOpts = {
    ...(level.run?.photonSpeed !== undefined ? { photonSpeed: level.run.photonSpeed } : {}),
    ...(level.run?.maxSteps !== undefined ? { maxSteps: level.run.maxSteps } : {}),
  };
  const run = createRun(scene, runOpts);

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
  let selectedId: string | null = null;
  let physicsOverlay = opts.physicsOverlay ?? false;
  let largeText = opts.largeText ?? false;
  let reducedMotion = opts.reducedMotion ?? false;
  let palette: PaletteName = opts.palette ?? "default";

  // --- Run-event plumbing: forward simulation events + synthesized TIR. ---
  const onRunEvent = opts.onRunEvent;
  let tirCrossings = 0;
  let lastTraveled = 0;
  let lastPathLength = 0;
  let lastBeamId: string | null = null;

  /** Emit a synthesized TIR event when the path gained new crossings. */
  function emitTirEvents(): void {
    if (!onRunEvent) return;
    const state = run.state;
    const beam = run.beams.find((b) => b.points.length >= 2);
    const beamId = beam?.id ?? null;
    const newPath =
      beamId !== lastBeamId ||
      state.pathLength < lastPathLength - 1e-9 ||
      state.traveled < lastTraveled;
    if (newPath) {
      tirCrossings = beam ? detectTirCrossings(scene, beam.points, beam.channel) : 0;
    }
    lastBeamId = beamId;
    lastTraveled = state.traveled;
    lastPathLength = state.pathLength;
    if (state.status !== "running" || !beam) return;
    const reached = detectTirCrossings(scene, beam.points, beam.channel);
    if (reached > tirCrossings) {
      tirCrossings = reached;
      onRunEvent({ type: "tir" });
    }
  }

  /** Subscribe the host callback to the run controller's events. */
  function bindRunEvents(): void {
    if (!onRunEvent) return;
    const kinds: RunEvent["type"][] = ["focusCharged", "receiverLocked", "photonDied", "runEnd"];
    for (const kind of kinds) run.on(kind, (event) => onRunEvent(event));
  }
  // The controller is never recreated (scene swaps go through setScene), so
  // the subscription is bound once and lives for the game's lifetime.
  bindRunEvents();

  // The untouched level snapshot: `resetLevel` restores elements from it.
  const pristineElements = cloneElements(level.elements);
  const history = createHistory();

  /** Rebuild the scene from the (mutated) level document and re-trace. */
  function rebuild(): void {
    scene = buildScene(level);
    // Swap the scene into the existing controller: the photon keeps its
    // progress (traveled/charge) while the beam re-traces under the player's
    // edits — the core LensRunner mechanic. Event listeners live on the
    // controller and survive the swap.
    run.setScene(scene);
    tirCrossings = 0;
    lastTraveled = 0;
    lastPathLength = 0;
    lastBeamId = null;
  }

  function findElement(id: string): ElementData | undefined {
    return level.elements.find((el) => el.id === id) ?? level.receivers.find((el) => el.id === id);
  }

  /**
   * Apply an edit with undo recording: snapshot before, mutate, snapshot
   * after, commit. `mutate` returns false to abort (no history entry).
   */
  function record(label: string, mutate: () => boolean): boolean {
    const before = cloneElements(level.elements);
    if (!mutate()) return false;
    const after = cloneElements(level.elements);
    history.begin(label, before).commit(after);
    undoStack.push({ label, before, after });
    redoStack.length = 0; // a new edit invalidates the redo branch
    return true;
  }

  /** Apply a stored snapshot to the live level and rebuild. */
  function applySnapshot(elements: readonly ElementData[]): void {
    level.elements = cloneElements(elements);
    if (selectedId !== null && !findElement(selectedId)) selectedId = null;
    rebuild();
  }

  /**
   * Undo/redo. The history controller owns the edit stacks (before/after
   * snapshots); the game mirrors them here so undo/redo can apply the right
   * snapshot to the live level.
   */
  const undoStack: Edit[] = [];
  const redoStack: Edit[] = [];

  function undoEdit(): boolean {
    const edit = undoStack.pop();
    if (!edit) return false;
    history.undo();
    redoStack.push(edit);
    applySnapshot(edit.before);
    return true;
  }

  function redoEdit(): boolean {
    const edit = redoStack.pop();
    if (!edit) return false;
    history.redo();
    undoStack.push(edit);
    applySnapshot(edit.after);
    return true;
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
    get selectedId() {
      return selectedId;
    },
    get history() {
      return history;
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
    beginEdit(label) {
      const before = cloneElements(level.elements);
      let started = true;
      return {
        commit() {
          if (!started) return;
          started = false;
          const after = cloneElements(level.elements);
          const changed =
            before.length !== after.length ||
            before.some((el, i) => {
              const other = after[i];
              return (
                !other ||
                el.id !== other.id ||
                el.rotationDeg !== other.rotationDeg ||
                el.position.x !== other.position.x ||
                el.position.y !== other.position.y
              );
            });
          if (changed) {
            history.record(label, before, after);
            undoStack.push({ label, before, after });
            redoStack.length = 0;
          }
        },
        cancel() {
          started = false;
        },
      };
    },
    select(id) {
      selectedId = id;
    },
    setPhysicsOverlay(enabled) {
      physicsOverlay = enabled;
    },
    setLargeText(enabled) {
      largeText = enabled;
    },
    setReducedMotion(enabled) {
      reducedMotion = enabled;
    },
    setPalette(name) {
      palette = name;
    },
    addElement(element, recordEditFlag = true) {
      if (findElement(element.id)) return false;
      const data = cloneElements([element])[0];
      if (recordEditFlag) {
        record(`place ${element.id}`, () => {
          level.elements.push(data);
          return true;
        });
      } else {
        level.elements.push(data);
        rebuild();
      }
      return true;
    },
    removeElement(id, recordEditFlag = true) {
      const index = level.elements.findIndex((el) => el.id === id);
      if (index < 0) return false;
      if (recordEditFlag) {
        record(`remove ${id}`, () => {
          const i = level.elements.findIndex((el) => el.id === id);
          if (i < 0) return false;
          level.elements.splice(i, 1);
          return true;
        });
      } else {
        level.elements.splice(index, 1);
        rebuild();
      }
      if (selectedId === id) selectedId = null;
      return true;
    },
    undo() {
      return undoEdit();
    },
    redo() {
      return redoEdit();
    },
    reset() {
      run.reset();
      accumulator = 0;
      simTime = 0;
      tirCrossings = 0;
      lastTraveled = 0;
      lastPathLength = 0;
      lastBeamId = null;
    },
    resetLevel() {
      level.elements = cloneElements(pristineElements);
      selectedId = null;
      history.clear();
      undoStack.length = 0;
      redoStack.length = 0;
      rebuild();
      run.reset();
      accumulator = 0;
      simTime = 0;
      tirCrossings = 0;
      lastTraveled = 0;
      lastPathLength = 0;
      lastBeamId = null;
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

      // --- 1b. Synthesized TIR events (the tracer does not tag them). ---
      emitTirEvents();

      // --- 2. Continuous re-trace (the beam follows the player's edits). ---
      run.retarget();

      // --- 3. Camera follow. ---
      const photon = run.state.photon;
      if (photon) {
        camera.follow(photon.x, photon.y, dt);
      }

      // --- 4. Render (ray-budget cap: only the first `maxRenderBeams`
      // beams are drawn; the simulation still sees every beam). ---
      renderFrame(ctx, {
        level,
        scene,
        beams: run.beams.length > maxRenderBeams ? run.beams.slice(0, maxRenderBeams) : run.beams,
        run: run.state,
        camera,
        time: simTime,
        selectedId,
        physicsOverlay,
        largeText,
        reducedMotion,
        palette,
      });
    },
    maxRenderBeams,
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
