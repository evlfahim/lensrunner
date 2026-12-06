/**
 * Scene builder: turns a validated level document into the flat, indexed
 * structures the tracer walks. Pure data — no DOM, no mutation after build.
 */

import { add, scale, sub, type Vec2 } from "../math/vec2.js";
import { axisDir, computeGeometry, validateElementData } from "../elements/definitions.js";
import type { ElementData, Surface, ValidatedElement } from "../elements/common.js";
import type { LevelDocument } from "../elements/schema.js";
import type { Channel } from "./channels.js";
import { parseChannels } from "./channels.js";

/** A surface tagged with the element it belongs to and how it behaves. */
export type SurfaceRole =
  | "mirror" // reflect (double-sided)
  | "absorber" // kill the ray
  | "slit" // opaque barrier (kills the ray)
  | "gate" // opaque barrier (kills the ray)
  | "splitter" // fork into pass + reflect
  | "prism"; // refract in/out with dispersion

export interface SceneSurface {
  elementId: string;
  role: SurfaceRole;
  surface: Surface;
  /** Reflectivity for mirrors, split ratio for splitters. */
  reflectivity?: number;
}

export interface SceneLens {
  elementId: string;
  center: Vec2;
  /** Unit direction along the lens plane. */
  dir: Vec2;
  /** Unit direction along the optical axis. */
  axis: Vec2;
  /** Signed focal length: positive convex, negative concave. */
  focalLength: number;
  /** Aperture half-width. */
  halfWidth: number;
}

export interface ScenePrism {
  elementId: string;
  /** Base index of refraction (per-channel indices derive from it). */
  index: number;
  /** Polygon edges in world space, with outward normals. */
  surfaces: Surface[];
}

export interface SceneReceiver {
  elementId: string;
  center: Vec2;
  radius: number;
  channels: Channel[];
  minIntensity: number;
}

export interface SceneEmitter {
  elementId: string;
  origin: Vec2;
  /** Unit spawn direction. */
  direction: Vec2;
  beamWidth: number;
  intensity: number;
  channels: Channel[];
}

export interface Scene {
  emitter: SceneEmitter;
  surfaces: SceneSurface[];
  lenses: SceneLens[];
  prisms: ScenePrism[];
  receivers: SceneReceiver[];
}

/** Thrown when a level document cannot be turned into a scene. */
export class SceneBuildError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`invalid scene: ${issues.join("; ")}`);
    this.name = "SceneBuildError";
    this.issues = issues;
  }
}

function validateOrThrow(data: ElementData, issues: string[]): ValidatedElement {
  const result = validateElementData(data);
  if (!result.ok) {
    issues.push(...result.errors.map((e) => `${data.id}: ${e}`));
    throw new SceneBuildError(issues);
  }
  return result.element;
}

function buildEmitter(el: ValidatedElement): SceneEmitter {
  return {
    elementId: el.id,
    origin: el.position,
    direction: axisDir(el.rotationDeg),
    beamWidth: el.params.beamWidth as number,
    intensity: el.params.intensity as number,
    channels: parseChannels(el.params.channels),
  };
}

/**
 * Build a scene from a level document. The document must contain exactly one
 * emitter; every other element is indexed by role. Throws `SceneBuildError`
 * with a list of issues when validation fails.
 */
export function buildScene(doc: LevelDocument): Scene {
  const issues: string[] = [];

  if (doc.emitter === undefined) {
    throw new SceneBuildError(["level document has no emitter"]);
  }
  const emitterEl = validateOrThrow(doc.emitter, issues);
  if (emitterEl.kind !== "emitter") {
    issues.push(`emitter: expected kind "emitter", got "${emitterEl.kind}"`);
    throw new SceneBuildError(issues);
  }

  const scene: Scene = {
    emitter: buildEmitter(emitterEl),
    surfaces: [],
    lenses: [],
    prisms: [],
    receivers: [],
  };

  const all: ElementData[] = [...(doc.elements ?? []), ...(doc.receivers ?? [])];
  for (const data of all) {
    const el = validateOrThrow(data, issues);
    const geo = computeGeometry(el);
    switch (el.kind) {
      case "emitter":
        issues.push(`${el.id}: only one emitter is allowed (the level emitter)`);
        throw new SceneBuildError(issues);
      case "mirror":
        for (const surface of geo.surfaces) {
          scene.surfaces.push({
            elementId: el.id,
            role: "mirror",
            surface,
            reflectivity: el.params.reflectivity as number,
          });
        }
        break;
      case "lens": {
        const lens = geo.lens!;
        const shape = el.params.shape as string;
        const f = el.params.focalLength as number;
        scene.lenses.push({
          elementId: el.id,
          center: lens.center,
          dir: lens.dir,
          axis: axisDir(el.rotationDeg),
          focalLength: shape === "convex" ? f : -f,
          halfWidth: geo.apertureHalfWidth!,
        });
        break;
      }
      case "prism":
        scene.prisms.push({
          elementId: el.id,
          index: el.params.index as number,
          surfaces: geo.surfaces,
        });
        break;
      case "slit":
        for (const surface of geo.surfaces) {
          scene.surfaces.push({ elementId: el.id, role: "slit", surface });
        }
        break;
      case "gate":
        for (const surface of geo.surfaces) {
          scene.surfaces.push({ elementId: el.id, role: "gate", surface });
        }
        break;
      case "splitter":
        for (const surface of geo.surfaces) {
          scene.surfaces.push({
            elementId: el.id,
            role: "splitter",
            surface,
            reflectivity: el.params.splitRatio as number,
          });
        }
        break;
      case "absorber":
        for (const surface of geo.surfaces) {
          scene.surfaces.push({ elementId: el.id, role: "absorber", surface });
        }
        break;
      case "receiver":
        scene.receivers.push({
          elementId: el.id,
          center: el.position,
          radius: el.params.radius as number,
          channels: parseChannels(el.params.channels),
          minIntensity: el.params.minIntensity as number,
        });
        break;
    }
  }

  return scene;
}

/**
 * Offset the emitter spawn point sideways by `offset` along the plane
 * perpendicular to the beam direction. Used to fan out the beam edges.
 */
export function offsetPerpendicular(origin: Vec2, direction: Vec2, offset: number): Vec2 {
  return add(origin, scale({ x: -direction.y, y: direction.x }, offset));
}