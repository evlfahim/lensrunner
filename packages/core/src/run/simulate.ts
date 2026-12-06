/**
 * Run simulation: the photon advances along the traced beam polyline at a
 * fixed timestep while the scene may be re-traced (retarget) as the player
 * moves optics.
 *
 * Rules:
 *  - The photon rides the brightest beam that starts at the emitter origin
 *    (the beam-center ray), at `photonSpeed` world units per second.
 *  - It dies with reason "sub-threshold" when the beam intensity at its
 *    position drops below `minBeamIntensity`.
 *  - It dies with reason "beam-break" when it reaches the end of the path
 *    without every receiver locked (the beam escaped, was absorbed, blocked,
 *    or ran out of bounces/rays before delivering enough energy).
 *  - It charges while near a lens focal point (within `chargeRadius`);
 *    charge decays slowly when it leaves.
 *  - When the photon reaches the end of the path, every receiver whose
 *    channel matches the beam and whose intensity meets the receiver's
 *    `minIntensity` locks; locking all receivers wins the run.
 *
 * Determinism: fixed timestep, no wall-clock reads, no RNG in the core loop.
 * Two controllers created with identical options and stepped in lockstep
 * produce byte-identical state snapshots at every step.
 */

import { add, distance, scale, type Vec2 } from "../math/vec2.js";
import { clamp01 } from "../math/scalar.js";
import type { Scene } from "../tracer/scene.js";
import { trace, type Beam, type TraceOptions } from "../tracer/trace.js";

/** Terminal states of a run. */
export type RunStatus = "running" | "won" | "died";

/** Why a run ended in death (null while running or won). */
export type DeathReason = "beam-break" | "sub-threshold" | "no-beam";

export interface RunOptions {
  /** Fixed timestep in seconds. Default 1/60. */
  fixedDt?: number;
  /** Photon speed in world units per second. Default 4. */
  photonSpeed?: number;
  /** Distance to a lens focal point that counts as "charged". Default 0.3. */
  chargeRadius?: number;
  /** Charge gained per second while near a focal point. Default 2. */
  chargeRate?: number;
  /** Beam intensity below which the photon dies. Default 1e-4. */
  minBeamIntensity?: number;
  /** Safety cap on steps before the run is force-ended. Default 36000 (10 min). */
  maxSteps?: number;
}

/** Per-receiver run state. */
export interface ReceiverState {
  locked: boolean;
  /** 0..1 — set to 1 when locked; otherwise 0 (locks are instantaneous). */
  charge: number;
}

/** A full snapshot of the run. Immutable: every step returns a fresh object. */
export interface RunState {
  /** Simulated seconds elapsed. */
  time: number;
  status: RunStatus;
  deathReason: DeathReason | null;
  /** Photon position, or null once the run is over. */
  photon: Vec2 | null;
  /** Distance traveled along the current path. */
  traveled: number;
  /** Total length of the current path. */
  pathLength: number;
  /** Beam intensity at the photon's current position. */
  beamIntensity: number;
  /** Focus charge 0..1. */
  charge: number;
  /** Receiver id -> state. */
  receivers: Record<string, ReceiverState>;
  /** Deterministic score: locks + charge + a time bonus for winning. */
  score: number;
}

/** Events emitted by the run controller. */
export type RunEvent =
  | { type: "photonDied"; reason: DeathReason }
  | { type: "receiverLocked"; receiverId: string }
  | { type: "focusCharged" }
  | { type: "runEnd"; status: RunStatus };

export type RunEventKind = RunEvent["type"];

type RunListener = (event: RunEvent) => void;

/** The run controller returned by `createRun`. */
export interface RunController {
  /** Current state snapshot (fresh object; safe to keep). */
  readonly state: RunState;
  /** The beams the photon path was selected from (read-only). */
  readonly beams: readonly Beam[];
  /** Restart the run from the emitter with the current scene. */
  reset(): void;
  /** Re-trace the scene and rebind the photon path (keeps traveled/charge). */
  retarget(): void;
  /**
   * Swap in a new scene (e.g. after the player dragged an optic) and re-trace
   * mid-run, keeping the photon's progress (traveled/charge/status). This is
   * the differentiator: the beam changes under the player while the run
   * continues, deterministically.
   */
  setScene(scene: Scene): void;
  /** Advance one fixed step (dt defaults to `fixedDt`). */
  step(dt?: number): RunState;
  /** Advance exactly `steps` fixed steps. */
  advance(steps: number): RunState;
  /** Subscribe to an event; returns an unsubscribe function. */
  on(event: RunEventKind, listener: RunListener): () => void;
}

const DEFAULTS: Required<RunOptions> = {
  fixedDt: 1 / 60,
  photonSpeed: 4,
  chargeRadius: 0.3,
  chargeRate: 2,
  minBeamIntensity: 1e-4,
  maxSteps: 36000,
};

/** Tolerance for matching a beam's first point to the emitter origin. */
const ORIGIN_EPS = 1e-6;

/**
 * Pick the beam the photon rides: the brightest beam whose first point is the
 * emitter origin (the beam-center ray). Ties break on the earliest
 * termination sequence so the choice is deterministic.
 */
function selectPhotonBeam(scene: Scene, beams: readonly Beam[]): Beam | null {
  const origin = scene.emitter.origin;
  let best: Beam | null = null;
  for (const beam of beams) {
    if (beam.points.length < 2) continue;
    const p0 = beam.points[0];
    if (Math.abs(p0.x - origin.x) > ORIGIN_EPS || Math.abs(p0.y - origin.y) > ORIGIN_EPS) {
      continue;
    }
    if (
      best === null ||
      beam.intensity > best.intensity ||
      (beam.intensity === best.intensity && beam.finishSeq < best.finishSeq)
    ) {
      best = beam;
    }
  }
  return best;
}

/** Cumulative arc length at each polyline vertex. */
function cumulativeLengths(points: readonly Vec2[]): number[] {
  const cum: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + distance(points[i - 1], points[i]));
  }
  return cum;
}

/**
 * Interpolated intensity at each vertex. The beam starts at the emitter
 * intensity and ends at the beam's final intensity; interactions happen at
 * vertices, so linear interpolation between them is the natural model.
 */
function vertexIntensities(beam: Beam, emitterIntensity: number): number[] {
  const n = beam.points.length;
  const out: number[] = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 1 : i / (n - 1);
    out[i] = emitterIntensity + (beam.intensity - emitterIntensity) * t;
  }
  return out;
}

/** World-space focal points of every lens in the scene (both sides). */
function focalPoints(scene: Scene): Vec2[] {
  const points: Vec2[] = [];
  for (const lens of scene.lenses) {
    points.push(add(lens.center, scale(lens.axis, lens.focalLength)));
    points.push(add(lens.center, scale(lens.axis, -lens.focalLength)));
  }
  return points;
}

/** Position along the polyline at arc length `d`. */
function pointAtDistance(points: readonly Vec2[], cum: readonly number[], d: number): Vec2 {
  const last = points.length - 1;
  if (d <= 0) return points[0];
  if (d >= cum[last]) return points[last];
  // Linear scan: paths are short (tens of vertices at most).
  for (let i = 1; i <= last; i++) {
    if (d <= cum[i]) {
      const segLen = cum[i] - cum[i - 1];
      const t = segLen > 0 ? (d - cum[i - 1]) / segLen : 0;
      return {
        x: points[i - 1].x + (points[i].x - points[i - 1].x) * t,
        y: points[i - 1].y + (points[i].y - points[i - 1].y) * t,
      };
    }
  }
  return points[last];
}

/** Interpolated beam intensity at arc length `d`. */
function intensityAtDistance(
  intensities: readonly number[],
  cum: readonly number[],
  d: number,
): number {
  const last = intensities.length - 1;
  if (d <= 0) return intensities[0];
  if (d >= cum[last]) return intensities[last];
  for (let i = 1; i <= last; i++) {
    if (d <= cum[i]) {
      const segLen = cum[i] - cum[i - 1];
      const t = segLen > 0 ? (d - cum[i - 1]) / segLen : 0;
      return intensities[i - 1] + (intensities[i] - intensities[i - 1]) * t;
    }
  }
  return intensities[last];
}

/**
 * Create a run controller for a scene. The controller is fully deterministic:
 * same scene + same options + same step sequence => byte-identical states.
 */
export function createRun(
  initialScene: Scene,
  opts: RunOptions & { trace?: TraceOptions } = {},
): RunController {
  const options = { ...DEFAULTS, ...opts };
  const traceOptions = opts.trace ?? {};
  // The scene the controller traces against. `setScene` swaps it mid-run
  // (the player dragged an optic); everything else reads this binding.
  let scene = initialScene;

  // --- Event plumbing. ---
  const listeners = new Map<RunEventKind, Set<RunListener>>();
  const emit = (event: RunEvent): void => {
    const set = listeners.get(event.type);
    if (set) for (const listener of [...set]) listener(event);
  };

  // --- Path state (rebuilt on reset/retarget). ---
  let beams: Beam[] = [];
  let path: Vec2[] = [];
  let cum: number[] = [];
  let intensities: number[] = [];
  let pathLength = 0;

  // --- Run state. ---
  let time = 0;
  let steps = 0;
  let status: RunStatus = "running";
  let deathReason: DeathReason | null = null;
  let traveled = 0;
  let charge = 0;
  let focusChargedFired = false;
  let receiverStates: Record<string, ReceiverState> = {};

  function rebuildPath(): void {
    beams = trace(scene, traceOptions);
    const beam = selectPhotonBeam(scene, beams);
    if (beam === null) {
      path = [];
      cum = [];
      intensities = [];
      pathLength = 0;
      return;
    }
    path = beam.points;
    cum = cumulativeLengths(path);
    intensities = vertexIntensities(beam, scene.emitter.intensity);
    pathLength = cum[cum.length - 1];
  }

  function initReceiverStates(): void {
    receiverStates = {};
    for (const receiver of scene.receivers) {
      receiverStates[receiver.elementId] = { locked: false, charge: 0 };
    }
  }

  function snapshot(): RunState {
    const photon =
      status === "running" && path.length > 0 ? pointAtDistance(path, cum, traveled) : null;
    const beamIntensity =
      status === "running" && path.length > 0 ? intensityAtDistance(intensities, cum, traveled) : 0;
    let lockedCount = 0;
    for (const id of Object.keys(receiverStates)) {
      if (receiverStates[id].locked) lockedCount++;
    }
    const score =
      lockedCount * 250 +
      Math.round(charge * 100) +
      (status === "won" ? Math.max(0, 1000 - Math.floor(time * 10)) : 0);
    return {
      time,
      status,
      deathReason,
      photon: photon ? { x: photon.x, y: photon.y } : null,
      traveled,
      pathLength,
      beamIntensity,
      charge,
      receivers: Object.fromEntries(
        Object.entries(receiverStates).map(([id, s]) => [id, { ...s }]),
      ),
      score,
    };
  }

  function die(reason: DeathReason): void {
    if (status !== "running") return;
    status = "died";
    deathReason = reason;
    emit({ type: "photonDied", reason });
    emit({ type: "runEnd", status });
  }

  function win(): void {
    if (status !== "running") return;
    status = "won";
    emit({ type: "runEnd", status });
  }

  function allLocked(): boolean {
    // A run with no receivers can never be won: there is nothing to lock.
    if (Object.keys(receiverStates).length === 0) return false;
    for (const id of Object.keys(receiverStates)) {
      if (!receiverStates[id].locked) return false;
    }
    return true;
  }

  /**
   * Closest approach of a polyline to a point, plus the arc length at that
   * point. Returns Infinity when the polyline is empty.
   */
  function closestApproach(
    points: readonly Vec2[],
    cum: readonly number[],
    p: Vec2,
  ): { distSq: number; arc: number } {
    let bestDistSq = Infinity;
    let bestArc = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const abLenSq = abx * abx + aby * aby;
      let t = 0;
      if (abLenSq > 0) {
        t = clamp01(((p.x - a.x) * abx + (p.y - a.y) * aby) / abLenSq);
      }
      const px = a.x + abx * t;
      const py = a.y + aby * t;
      const dx = p.x - px;
      const dy = p.y - py;
      const dSq = dx * dx + dy * dy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestArc = cum[i - 1] + t * Math.sqrt(abLenSq);
      }
    }
    return { distSq: bestDistSq, arc: bestArc };
  }

  /**
   * Lock receivers at the end of the path. A receiver locks when a beam
   * carrying its channel passes within its capture radius with intensity at
   * the closest approach meeting the receiver's threshold. The photon's own
   * path counts first; any other traced beam that captured the receiver also
   * counts (this is what makes multi-channel levels — e.g. a prism fanning
   * R/G/B into three color-keyed receivers — winnable by a single photon).
   * Winning requires every receiver locked.
   */
  function resolveEndOfPath(): void {
    const photonBeam = selectPhotonBeam(scene, beams);
    for (const receiver of scene.receivers) {
      const state = receiverStates[receiver.elementId];
      if (!state || state.locked) continue;
      let locked = false;
      for (const beam of beams) {
        if (beam.points.length < 2) continue;
        if (!receiver.channels.includes(beam.channel)) continue;
        const beamCum = cumulativeLengths(beam.points);
        const beamIntensities = vertexIntensities(beam, scene.emitter.intensity);
        const approach = closestApproach(beam.points, beamCum, receiver.center);
        if (approach.distSq > receiver.radius * receiver.radius) continue;
        const intensity = intensityAtDistance(beamIntensities, beamCum, approach.arc);
        if (intensity < receiver.minIntensity) continue;
        locked = true;
        break;
      }
      // The photon's own path is authoritative even if the trace changed.
      if (!locked && photonBeam !== null && receiver.channels.includes(photonBeam.channel)) {
        const approach = closestApproach(path, cum, receiver.center);
        if (approach.distSq <= receiver.radius * receiver.radius) {
          const intensity = intensityAtDistance(intensities, cum, approach.arc);
          if (intensity >= receiver.minIntensity) locked = true;
        }
      }
      if (locked) {
        state.locked = true;
        state.charge = 1;
        emit({ type: "receiverLocked", receiverId: receiver.elementId });
      }
    }
    if (allLocked()) win();
    else die("beam-break");
  }

  function doStep(dt: number): void {
    if (status !== "running") return;
    time += dt;
    steps++;

    if (path.length === 0) {
      die("no-beam");
      return;
    }
    if (steps > options.maxSteps) {
      die("beam-break");
      return;
    }

    traveled += options.photonSpeed * dt;
    // Tolerance: floating-point accumulation can land a hair short of the
    // path end; the photon must still resolve the end of the path.
    const reachedEnd = traveled >= pathLength - 1e-9;
    if (reachedEnd) traveled = pathLength;

    const position = pointAtDistance(path, cum, traveled);
    const intensity = intensityAtDistance(intensities, cum, traveled);

    // Sub-threshold energy kills the photon mid-path.
    if (intensity < options.minBeamIntensity) {
      die("sub-threshold");
      return;
    }

    // Focus charge: near any lens focal point.
    let nearFocus = false;
    for (const focal of focalPoints(scene)) {
      const dx = position.x - focal.x;
      const dy = position.y - focal.y;
      if (dx * dx + dy * dy <= options.chargeRadius * options.chargeRadius) {
        nearFocus = true;
        break;
      }
    }
    if (nearFocus) {
      charge = clamp01(charge + options.chargeRate * dt);
      if (charge >= 1 && !focusChargedFired) {
        focusChargedFired = true;
        emit({ type: "focusCharged" });
      }
    } else {
      charge = clamp01(charge - options.chargeRate * 0.5 * dt);
    }

    if (reachedEnd) resolveEndOfPath();
  }

  // --- Initial construction. ---
  rebuildPath();
  initReceiverStates();

  const controller: RunController = {
    get state() {
      return snapshot();
    },
    get beams() {
      return beams;
    },
    reset() {
      time = 0;
      steps = 0;
      status = "running";
      deathReason = null;
      traveled = 0;
      charge = 0;
      focusChargedFired = false;
      rebuildPath();
      initReceiverStates();
    },
    retarget() {
      rebuildPath();
      // Keep progress but clamp to the new path; a vanished path kills the run.
      if (path.length === 0) {
        die("no-beam");
        return;
      }
      if (traveled > pathLength) traveled = pathLength;
    },
    setScene(nextScene) {
      scene = nextScene;
      // Mid-run scene swap: re-trace against the new scene and keep the
      // photon's progress. Receiver states persist (locks are permanent);
      // focal points and the photon beam now come from the new scene.
      rebuildPath();
      if (path.length === 0) {
        die("no-beam");
        return;
      }
      if (traveled > pathLength) traveled = pathLength;
    },
    step(dt = options.fixedDt) {
      doStep(dt);
      return snapshot();
    },
    advance(steps_) {
      for (let i = 0; i < steps_; i++) doStep(options.fixedDt);
      return snapshot();
    },
    on(event, listener) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(listener);
      return () => {
        set.delete(listener);
      };
    },
  };

  return controller;
}
