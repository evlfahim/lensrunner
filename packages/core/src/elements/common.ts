/**
 * Shared types for the optical element model.
 *
 * Elements are pure data (plain JSON-serializable objects) plus pure behavior
 * functions. The element registry maps a `kind` string to a definition that
 * knows how to validate/normalize data and how to compute the element's
 * geometry (segments, normals, focal points) in world space.
 */

import type { Vec2 } from "../math/vec2.js";

/** Unique element identifier within a level. */
export type ElementId = string;

/** Every element kind the engine understands. */
export type ElementKind =
  "emitter" | "mirror" | "lens" | "prism" | "slit" | "splitter" | "absorber" | "receiver" | "gate";

/**
 * A physical surface a ray can interact with. `a`/`b` are world-space
 * endpoints; `normal` is the unit normal (orientation is resolved by the
 * tracer against the incoming ray direction).
 */
export interface Surface {
  a: Vec2;
  b: Vec2;
  normal: Vec2;
}

/**
 * A thin lens plane: infinite for optics purposes (aperture is checked
 * separately), with the lens center and the plane direction.
 */
export interface LensPlane {
  center: Vec2;
  /** Unit direction along the lens plane (perpendicular to the optical axis). */
  dir: Vec2;
}

/**
 * World-space geometry derived from an element's data. Pure data so the
 * tracer (and future renderers) can consume it without re-running math.
 */
export interface ElementGeometry {
  /** Reflective/absorbing/limiting surfaces (finite segments). */
  surfaces: Surface[];
  /** Thin-lens plane, when the element is a lens. */
  lens?: LensPlane;
  /** Focal points (world space). Convex lenses have two; concave lenses have two virtual foci. */
  focalPoints: Vec2[];
  /** Effective aperture half-width (used for clipping), when finite. */
  apertureHalfWidth?: number;
}

/** Per-element data as stored in level JSON. */
export interface ElementData {
  id: ElementId;
  kind: ElementKind;
  /** World-space position. */
  position: Vec2;
  /** Rotation in degrees (clockwise-positive screen convention is up to the renderer; math is degrees). */
  rotationDeg: number;
  /** Kind-specific parameters. Validated by the registry definition. */
  params?: Record<string, unknown>;
}

/** A validated element: `params` narrowed to the kind's parameter shape. */
export interface ValidatedElement {
  id: ElementId;
  kind: ElementKind;
  position: Vec2;
  rotationDeg: number;
  params: Record<string, unknown>;
}

/** Result of validating/normalizing one element. */
export type ElementValidation =
  { ok: true; element: ValidatedElement } | { ok: false; errors: string[] };

/** A single validation error with a JSON-pointer-ish path. */
export interface SchemaIssue {
  path: string;
  message: string;
}

/** Result of validating a whole level document. */
export interface SchemaResult {
  ok: boolean;
  issues: SchemaIssue[];
}

/** Rotate a vector by `deg` degrees. */
export function rotateDeg(v: Vec2, deg: number): Vec2 {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

/** Build a surface from two endpoints, normalizing the normal. */
export function makeSurface(a: Vec2, b: Vec2, normal: Vec2): Surface {
  const len = Math.hypot(normal.x, normal.y);
  return { a, b, normal: { x: normal.x / len, y: normal.y / len } };
}
