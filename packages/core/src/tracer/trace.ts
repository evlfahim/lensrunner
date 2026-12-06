/**
 * Deterministic ray tracer.
 *
 * Propagation model: a worklist of active rays. Each iteration picks the
 * ray at the head of the queue, finds its nearest interaction (surface,
 * lens plane, prism edge, or receiver capture), applies the interaction
 * (reflect / refract / bend / kill / fork), and pushes any children back on
 * the queue. Fully deterministic: FIFO queue, fixed spawn order, stable
 * sorted output.
 *
 * Per-channel dispersion: prisms and lenses use a Cauchy-style per-channel
 * index of refraction, so white light separates into R/G/B.
 */

import { add, dot, scale, sub, type Vec2 } from "../math/vec2.js";
import {
  intersectRayLine,
  intersectRaySegment,
  makeSegment,
  reflect,
  refract,
} from "../math/ray.js";
import { CHANNELS, channelIndexOf, type Channel } from "./channels.js";
import { offsetPerpendicular, type Scene, type SceneSurface } from "./scene.js";

/** Why a beam stopped. */
export type BeamEnd =
  | "escape" // left the scene (reached max range)
  | "absorbed" // hit an absorber or faded below the intensity floor
  | "blocked" // hit an opaque barrier or fell outside a lens aperture
  | "maxBounce" // hit the per-ray bounce cap
  | "maxRays" // the scene-wide ray budget was exhausted
  | "receiver"; // captured by a color-keyed receiver

/** One traced beam: a polyline with a single color channel. */
export interface Beam {
  /** Deterministic id: `{emitterId}:{channel}:{spawnIndex}`. */
  id: string;
  channel: Channel;
  /** Polyline vertices, starting at the spawn point. */
  points: Vec2[];
  /** Intensity at the END of the beam (after all losses). */
  intensity: number;
  /** Number of interactions (bends/reflections) the beam suffered. */
  depth: number;
  end: BeamEnd;
  /** Set when `end === "receiver"`. */
  receiverId?: string;
  /**
   * Monotonic termination sequence number. Two beams from the same emitter
   * channel and spawn index (e.g. splitter children) share an id; this field
   * makes the output order a total order and lets tests assert determinism.
   */
  finishSeq: number;
}

export interface TraceOptions {
  /** Max interactions per ray before it is cut. Default 32. */
  maxBounces?: number;
  /** Max distance a ray travels before declaring escape. Default 10000. */
  maxRange?: number;
  /** Max total rays processed (scene-wide budget). Default 256. */
  maxRays?: number;
  /** Beams dimmer than this are dropped as "absorbed". Default 1e-4. */
  minIntensity?: number;
}

const DEFAULTS: Required<TraceOptions> = {
  maxBounces: 32,
  maxRange: 10000,
  maxRays: 256,
  minIntensity: 1e-4,
};

/** Ignore intersections closer than this (prevents self-hits after events). */
const HIT_EPS = 1e-6;

/** Number of rays spawned per channel (beam edges + center). */
const RAYS_PER_CHANNEL = 3;

interface ActiveRay {
  origin: Vec2;
  direction: Vec2;
  intensity: number;
  channel: Channel;
  depth: number;
  points: Vec2[];
  spawnIndex: number;
}

interface NearestHit {
  t: number;
  point: Vec2;
  kind: "surface" | "lens" | "receiver";
  sceneSurface?: SceneSurface;
  lensIndex?: number;
  receiverIndex?: number;
}

/** Schlick Fresnel reflectance for unpolarized light at normal incidence angle. */
function fresnelReflectance(n1: number, n2: number, cosI: number): number {
  const r0 = ((n1 - n2) / (n1 + n2)) ** 2;
  const x = 1 - Math.min(1, Math.max(0, cosI));
  const x2 = x * x;
  return r0 + (1 - r0) * x2 * x2 * x;
}

/**
 * Trace every beam in the scene. Deterministic: same scene in, byte-identical
 * beams out. Output is sorted by (channel, spawn order, termination order).
 */
export function trace(scene: Scene, opts: TraceOptions = {}): Beam[] {
  const options = { ...DEFAULTS, ...opts };
  const beams: Beam[] = [];

  // --- Spawn: fan the emitter across its beam width, per channel. ---
  // A zero-width beam is a single ray; a finite-width beam fans out across
  // RAYS_PER_CHANNEL samples spanning [-w/2 .. +w/2].
  const rayCount = scene.emitter.beamWidth > 1e-9 ? RAYS_PER_CHANNEL : 1;
  const queue: ActiveRay[] = [];
  let spawnIndex = 0;
  let processed = 0;
  /** Monotonic counter: the order in which beams terminate. */
  let finishSeq = 0;
  for (const channel of scene.emitter.channels) {
    for (let i = 0; i < rayCount; i++) {
      const offset =
        rayCount === 1 ? 0 : scene.emitter.beamWidth * (i / (RAYS_PER_CHANNEL - 1) - 0.5); // [-w/2 .. +w/2]
      const start = offsetPerpendicular(scene.emitter.origin, scene.emitter.direction, offset);
      queue.push({
        origin: start,
        direction: scene.emitter.direction,
        intensity: scene.emitter.intensity,
        channel,
        depth: 0,
        points: [start],
        spawnIndex: spawnIndex++,
      });
    }
  }

  // --- Propagate. ---
  let head = 0;
  while (head < queue.length) {
    const ray = queue[head++];
    processed++;
    if (processed > options.maxRays) {
      beams.push(finishBeam(ray, scene.emitter.elementId, "maxRays", finishSeq++));
      continue;
    }

    let current = ray;
    let terminated = false;
    while (!terminated) {
      if (current.intensity < options.minIntensity) {
        beams.push(finishBeam(current, scene.emitter.elementId, "absorbed", finishSeq++));
        terminated = true;
        break;
      }
      if (current.depth >= options.maxBounces) {
        beams.push(finishBeam(current, scene.emitter.elementId, "maxBounce", finishSeq++));
        terminated = true;
        break;
      }

      const hit = findNearestHit(current, scene);
      if (!hit) {
        // Escape: extend to max range along the current direction.
        const end = add(current.origin, scale(current.direction, options.maxRange));
        current = { ...current, points: [...current.points, end] };
        beams.push(finishBeam(current, scene.emitter.elementId, "escape", finishSeq++));
        terminated = true;
        break;
      }

      const advanced: ActiveRay = {
        ...current,
        origin: hit.point,
        points: [...current.points, hit.point],
      };

      switch (hit.kind) {
        case "receiver": {
          const receiver = scene.receivers[hit.receiverIndex!];
          beams.push({
            ...finishBeam(advanced, scene.emitter.elementId, "receiver", finishSeq++),
            receiverId: receiver.elementId,
          });
          terminated = true;
          break;
        }
        case "lens": {
          const lens = scene.lenses[hit.lensIndex!];
          const h = dot(sub(hit.point, lens.center), lens.dir);
          if (Math.abs(h) > lens.halfWidth + HIT_EPS) {
            beams.push(finishBeam(advanced, scene.emitter.elementId, "blocked", finishSeq++));
            terminated = true;
            break;
          }
          // Thin lens: the plane component of the direction changes by -h/f.
          // Per-channel focal length from the lensmaker relation f ∝ 1/(n-1):
          // a higher index (blue) shortens the focal length, so blue bends
          // more than red — the same dispersion ordering as a prism.
          const nBase = 1.5; // reference; dispersion scales f per channel
          const nCh = channelIndexOf(nBase, current.channel);
          const f = (lens.focalLength * (nBase - 1)) / (nCh - 1);
          const bent = sub(current.direction, scale(lens.dir, h / f));
          const len = Math.hypot(bent.x, bent.y);
          current = {
            ...advanced,
            direction: { x: bent.x / len, y: bent.y / len },
            depth: current.depth + 1,
            origin: add(hit.point, scale(current.direction, HIT_EPS)),
          };
          break;
        }
        case "surface": {
          const role = hit.sceneSurface!.role;
          const surface = hit.sceneSurface!.surface;
          if (role === "absorber" || role === "slit" || role === "gate") {
            beams.push(
              finishBeam(
                advanced,
                scene.emitter.elementId,
                role === "absorber" ? "absorbed" : "blocked",
                finishSeq++,
              ),
            );
            terminated = true;
            break;
          }
          if (role === "mirror") {
            const dir = reflect(current.direction, surface.normal);
            current = {
              ...advanced,
              direction: dir,
              intensity: current.intensity * (hit.sceneSurface!.reflectivity ?? 1),
              depth: current.depth + 1,
              origin: add(hit.point, scale(dir, HIT_EPS)),
            };
            break;
          }
          if (role === "splitter") {
            const ratio = hit.sceneSurface!.reflectivity ?? 0.5;
            const dir = reflect(current.direction, surface.normal);
            // Reflected child.
            if (queue.length - head < options.maxRays) {
              queue.push({
                ...advanced,
                direction: dir,
                intensity: current.intensity * ratio,
                depth: current.depth + 1,
                origin: add(hit.point, scale(dir, HIT_EPS)),
              });
            } else {
              beams.push(finishBeam(advanced, scene.emitter.elementId, "maxRays", finishSeq++));
            }
            // Transmitted parent continues.
            current = {
              ...advanced,
              intensity: current.intensity * (1 - ratio),
              depth: current.depth + 1,
              origin: add(hit.point, scale(current.direction, HIT_EPS)),
            };
            break;
          }
          if (role === "prism") {
            const prism = scene.prisms.find((p) => p.elementId === hit.sceneSurface!.elementId)!;
            const nCh = channelIndexOf(prism.index, current.channel);
            const facing = dot(current.direction, surface.normal);
            // Outward normal against the incident ray.
            const n = facing < 0 ? surface.normal : { x: -surface.normal.x, y: -surface.normal.y };
            const entering = facing < 0;
            const n1 = entering ? 1 : nCh;
            const n2 = entering ? nCh : 1;
            const cosI = Math.abs(facing);
            const outcome = refract(current.direction, n, n1 / n2);
            if (outcome.kind === "tir") {
              // Total internal reflection: mirror-like bounce, no loss.
              const dir = reflect(current.direction, surface.normal);
              current = {
                ...advanced,
                direction: dir,
                depth: current.depth + 1,
                origin: add(hit.point, scale(dir, HIT_EPS)),
              };
            } else {
              // Fresnel transmission loss on the refracted ray.
              const loss = 1 - fresnelReflectance(n1, n2, cosI);
              current = {
                ...advanced,
                direction: outcome.direction,
                intensity: current.intensity * loss,
                depth: current.depth + 1,
                origin: add(hit.point, scale(outcome.direction, HIT_EPS)),
              };
            }
            break;
          }
          break;
        }
      }
    }
  }

  // Stable sort: channel order first, then spawn order, then termination
  // order. The termination sequence makes the comparator a total order even
  // when two beams share a channel and spawn index (e.g. splitter children),
  // so the output is byte-identical across runs regardless of sort stability.
  beams.sort((a, b) => {
    const ca = CHANNELS.indexOf(a.channel);
    const cb = CHANNELS.indexOf(b.channel);
    if (ca !== cb) return ca - cb;
    const sa = spawnIndexOf(a);
    const sb = spawnIndexOf(b);
    if (sa !== sb) return sa - sb;
    return a.finishSeq - b.finishSeq;
  });
  return beams;
}

function spawnIndexOf(beam: Beam): number {
  const parts = beam.id.split(":");
  return Number(parts[parts.length - 1]);
}

function finishBeam(ray: ActiveRay, emitterId: string, end: BeamEnd, seq: number): Beam {
  return {
    id: `${emitterId}:${ray.channel}:${ray.spawnIndex}`,
    channel: ray.channel,
    points: ray.points,
    intensity: ray.intensity,
    depth: ray.depth,
    end,
    finishSeq: seq,
  };
}

/** Find the nearest interaction along a ray, or null when it escapes. */
function findNearestHit(ray: ActiveRay, scene: Scene): NearestHit | null {
  let best: NearestHit | null = null;
  const consider = (candidate: NearestHit): void => {
    if (candidate.t > HIT_EPS && (best === null || candidate.t < best.t)) best = candidate;
  };

  // Surfaces (mirrors, absorbers, slits, gates, splitters, prism edges).
  for (let i = 0; i < scene.surfaces.length; i++) {
    const ss = scene.surfaces[i];
    const result = intersectRaySegment(ray, makeSegment(ss.surface.a, ss.surface.b));
    if (result.kind === "hit") {
      consider({ t: result.t, point: result.point, kind: "surface", sceneSurface: ss });
    }
  }
  for (let p = 0; p < scene.prisms.length; p++) {
    const prism = scene.prisms[p];
    for (let i = 0; i < prism.surfaces.length; i++) {
      const result = intersectRaySegment(
        ray,
        makeSegment(prism.surfaces[i].a, prism.surfaces[i].b),
      );
      if (result.kind === "hit") {
        const ss: SceneSurface = {
          elementId: prism.elementId,
          role: "prism",
          surface: prism.surfaces[i],
        };
        consider({ t: result.t, point: result.point, kind: "surface", sceneSurface: ss });
      }
    }
  }

  // Lens planes (infinite; aperture checked by the caller).
  for (let i = 0; i < scene.lenses.length; i++) {
    const lens = scene.lenses[i];
    const t = intersectRayLine(ray, lens.center, lens.dir);
    if (t !== null) {
      consider({ t, point: add(ray.origin, scale(ray.direction, t)), kind: "lens", lensIndex: i });
    }
  }

  // Receivers: capture when the ray passes within the capture radius.
  for (let i = 0; i < scene.receivers.length; i++) {
    const receiver = scene.receivers[i];
    if (!receiver.channels.includes(ray.channel)) continue;
    const toCenter = sub(receiver.center, ray.origin);
    const tClosest = dot(toCenter, ray.direction);
    if (tClosest <= HIT_EPS) continue;
    const closest = sub(toCenter, scale(ray.direction, tClosest));
    if (closest.x * closest.x + closest.y * closest.y <= receiver.radius * receiver.radius) {
      consider({
        t: tClosest,
        point: add(ray.origin, scale(ray.direction, tClosest)),
        kind: "receiver",
        receiverIndex: i,
      });
    }
  }

  return best;
}
