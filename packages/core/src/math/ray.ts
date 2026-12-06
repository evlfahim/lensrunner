/**
 * Ray and segment primitives plus intersection routines.
 *
 * Conventions:
 *  - A Ray has an origin and a unit direction; it extends infinitely forward.
 *  - A Segment has two endpoints; it is finite.
 *  - Intersection helpers return a discriminated union so callers can branch
 *    on `kind` without exceptions in the hot path.
 */

import { EPSILON, add, cross, dot, lengthSq, normalize, scale, sub, type Vec2 } from "./vec2.js";

export interface Ray {
  origin: Vec2;
  /** Must be normalized for `pointAt` distances to be true distances. */
  direction: Vec2;
}

export interface Segment {
  a: Vec2;
  b: Vec2;
}

export function makeRay(origin: Vec2, direction: Vec2): Ray {
  return { origin, direction: normalize(direction) };
}

/** Point at parameter `t` along the ray (t >= 0). */
export function rayPointAt(ray: Ray, t: number): Vec2 {
  return add(ray.origin, scale(ray.direction, t));
}

export function makeSegment(a: Vec2, b: Vec2): Segment {
  return { a, b };
}

export function segmentLength(seg: Segment): number {
  return Math.sqrt(lengthSq(sub(seg.b, seg.a)));
}

/** Unit direction along the segment from a to b. */
export function segmentDirection(seg: Segment): Vec2 {
  return normalize(sub(seg.b, seg.a));
}

/** Point at parameter t in [0, 1] along the segment. */
export function segmentPointAt(seg: Segment, t: number): Vec2 {
  return add(seg.a, scale(sub(seg.b, seg.a), t));
}

/**
 * Result of intersecting a ray with a segment.
 * `t` is the distance along the ray (direction is unit), `u` in [0,1] is the
 * position along the segment.
 */
export interface RaySegmentHit {
  kind: "hit";
  t: number;
  u: number;
  point: Vec2;
}

export interface RaySegmentMiss {
  kind: "miss";
}

export type RaySegmentResult = RaySegmentHit | RaySegmentMiss;

/**
 * Intersect an infinite ray with a finite segment.
 * Returns a miss when the segment is degenerate, the ray is parallel to it,
 * or the crossing lies behind the ray origin or outside the segment.
 */
export function intersectRaySegment(ray: Ray, seg: Segment): RaySegmentResult {
  const segDir = sub(seg.b, seg.a);
  const denom = cross(ray.direction, segDir);
  if (Math.abs(denom) < EPSILON) return { kind: "miss" }; // parallel or degenerate

  const originDiff = sub(seg.a, ray.origin);
  const t = cross(originDiff, segDir) / denom;
  const u = cross(originDiff, ray.direction) / denom;

  if (t < 0 || u < 0 || u > 1) return { kind: "miss" };
  return { kind: "hit", t, u, point: rayPointAt(ray, t) };
}

/**
 * Result of intersecting two finite segments.
 * `t` is the fraction along segment 1, `u` the fraction along segment 2.
 */
export interface SegmentSegmentHit {
  kind: "hit";
  t: number;
  u: number;
  point: Vec2;
}

export interface SegmentSegmentMiss {
  kind: "miss";
}

export type SegmentSegmentResult = SegmentSegmentHit | SegmentSegmentMiss;

/**
 * Intersect two finite segments. Collinear overlap returns a miss (the tracer
 * never needs degenerate overlaps and callers should reject them earlier).
 */
export function intersectSegmentSegment(s1: Segment, s2: Segment): SegmentSegmentResult {
  const r = sub(s1.b, s1.a);
  const s = sub(s2.b, s2.a);
  const denom = cross(r, s);
  if (Math.abs(denom) < EPSILON) return { kind: "miss" }; // parallel or collinear

  const originDiff = sub(s2.a, s1.a);
  const t = cross(originDiff, s) / denom;
  const u = cross(originDiff, r) / denom;

  if (t < 0 || t > 1 || u < 0 || u > 1) return { kind: "miss" };
  return { kind: "hit", t, u, point: add(s1.a, scale(r, t)) };
}

/**
 * Intersect an infinite ray with an infinite line through `point` with
 * direction `lineDir`. Returns the signed distance along the ray, or null
 * when parallel.
 */
export function intersectRayLine(ray: Ray, point: Vec2, lineDir: Vec2): number | null {
  const denom = cross(ray.direction, lineDir);
  if (Math.abs(denom) < EPSILON) return null;
  const originDiff = sub(point, ray.origin);
  return cross(originDiff, lineDir) / denom;
}

/**
 * Closest point on segment `seg` to point `p`, and the squared distance.
 * Used by apertures/receivers to measure beam width cheaply.
 */
export function closestPointOnSegment(seg: Segment, p: Vec2): { point: Vec2; distanceSq: number } {
  const ab = sub(seg.b, seg.a);
  const abLenSq = lengthSq(ab);
  if (abLenSq < EPSILON) {
    // Degenerate segment: closest point is its single endpoint.
    return { point: seg.a, distanceSq: lengthSq(sub(p, seg.a)) };
  }
  const t = clamp01Local(dot(sub(p, seg.a), ab) / abLenSq);
  const point = add(seg.a, scale(ab, t));
  return { point, distanceSq: lengthSq(sub(p, point)) };
}

function clamp01Local(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Reflect direction `d` about a surface with unit normal `n` (either side).
 * Formula: d - 2(d·n)n. The result is unit-length when d and n are.
 */
export function reflect(d: Vec2, n: Vec2): Vec2 {
  const dn = dot(d, n);
  return { x: d.x - 2 * dn * n.x, y: d.y - 2 * dn * n.y };
}

export interface RefractResult {
  kind: "refract";
  /** Unit direction of the refracted ray. */
  direction: Vec2;
}

export interface TotalInternalReflection {
  kind: "tir";
}

export type RefractOutcome = RefractResult | TotalInternalReflection;

/**
 * Snell's law refraction of unit direction `d` crossing an interface with
 * unit normal `n` pointing AGAINST the incident ray (i.e. toward the side
 * the ray comes from — the usual ray-tracing convention). `eta = n1 / n2`
 * (ratio of indices of refraction, incident over refracting medium).
 *
 * Returns `{ kind: "tir" }` when total internal reflection occurs
 * (the refracted sine would exceed 1).
 */
export function refract(d: Vec2, n: Vec2, eta: number): RefractOutcome {
  const cosI = -dot(d, n); // n points toward the incident side, so cosI > 0
  const sin2I = 1 - cosI * cosI;
  const sin2T = eta * eta * sin2I;
  if (sin2T > 1) return { kind: "tir" };
  const cosT = Math.sqrt(1 - sin2T);
  return {
    kind: "refract",
    direction: {
      x: eta * d.x + (eta * cosI - cosT) * n.x,
      y: eta * d.y + (eta * cosI - cosT) * n.y,
    },
  };
}

/**
 * Critical angle (radians) for total internal reflection from index `n1`
 * into index `n2`, or null when n1 <= n2 (TIR impossible).
 */
export function criticalAngle(n1: number, n2: number): number | null {
  if (n1 <= n2) return null;
  return Math.asin(n2 / n1);
}
