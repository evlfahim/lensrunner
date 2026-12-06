/**
 * Pure 2D vector math. All functions are allocation-light and side-effect free.
 * Vectors are plain `{ x, y }` objects so they serialize cleanly to JSON levels.
 */

export interface Vec2 {
  x: number;
  y: number;
}

/** Tolerance used for "equal within epsilon" comparisons. */
export const EPSILON = 1e-9;

export function vec(x: number, y: number): Vec2 {
  return { x, y };
}

export function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

/** Component-wise multiply (Hadamard product). */
export function mul(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x * b.x, y: a.y * b.y };
}

/** Scale by a scalar. */
export function scale(a: Vec2, s: number): Vec2 {
  return { x: a.x * s, y: a.y * s };
}

export function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

/** 2D "cross product": the z-component of the 3D cross product. */
export function cross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x;
}

export function lengthSq(a: Vec2): number {
  return a.x * a.x + a.y * a.y;
}

export function length(a: Vec2): number {
  return Math.sqrt(lengthSq(a));
}

export function distance(a: Vec2, b: Vec2): number {
  return length(sub(a, b));
}

export function distanceSq(a: Vec2, b: Vec2): number {
  return lengthSq(sub(a, b));
}

/**
 * Returns a unit vector in the same direction, or a zero vector if the input
 * is (near) zero. Never throws — callers that require a valid direction should
 * check `lengthSq` first or use `normalizeOrThrow`.
 */
export function normalize(a: Vec2): Vec2 {
  const len = length(a);
  if (len < EPSILON) return { x: 0, y: 0 };
  return { x: a.x / len, y: a.y / len };
}

/** Like `normalize` but throws on a (near) zero vector. */
export function normalizeOrThrow(a: Vec2, message = "cannot normalize a zero vector"): Vec2 {
  const len = length(a);
  if (len < EPSILON) throw new RangeError(message);
  return { x: a.x / len, y: a.y / len };
}

/** Left-hand perpendicular (rotate +90° in a y-up frame). */
export function perp(a: Vec2): Vec2 {
  return { x: -a.y, y: a.x };
}

/** Rotate by `rad` radians around the origin. */
export function rotate(a: Vec2, rad: number): Vec2 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: a.x * c - a.y * s, y: a.x * s + a.y * c };
}

/** Angle of the vector from the +x axis, in (-PI, PI]. */
export function angle(a: Vec2): number {
  return Math.atan2(a.y, a.x);
}

/** Unit vector at the given angle. */
export function fromAngle(rad: number): Vec2 {
  return { x: Math.cos(rad), y: Math.sin(rad) };
}

/** Linear interpolation between two vectors. */
export function lerpVec(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** True when both components are finite numbers. */
export function isFiniteVec(a: Vec2): boolean {
  return Number.isFinite(a.x) && Number.isFinite(a.y);
}

/** True when the two vectors are within `eps` (defaults to EPSILON). */
export function equals(a: Vec2, b: Vec2, eps = EPSILON): boolean {
  return Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps;
}
