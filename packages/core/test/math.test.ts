import { describe, expect, it } from "vitest";
import {
  add,
  angle,
  approxEqual,
  clamp,
  clamp01,
  closestPointOnSegment,
  cross,
  criticalAngle,
  distance,
  distanceSq,
  dot,
  equals,
  fromAngle,
  intersectRayLine,
  intersectRaySegment,
  intersectSegmentSegment,
  inverseLerp,
  isFiniteVec,
  lerp,
  lerpVec,
  length,
  lengthSq,
  makeRay,
  makeSegment,
  mul,
  normalize,
  normalizeOrThrow,
  perp,
  rayPointAt,
  reflect,
  refract,
  remap,
  rotate,
  scale,
  segmentDirection,
  segmentLength,
  segmentPointAt,
  snap,
  sub,
  vec,
  wrapAngle,
  wrapAngleSigned,
} from "../src/index.js";

function expectVecClose(actual: { x: number; y: number }, x: number, y: number): void {
  expect(actual.x).toBeCloseTo(x, 9);
  expect(actual.y).toBeCloseTo(y, 9);
}

describe("Vec2 basics", () => {
  it("adds, subtracts, scales and multiplies component-wise", () => {
    const a = vec(3, 4);
    const b = vec(-1, 2);
    expectVecClose(add(a, b), 2, 6);
    expectVecClose(sub(a, b), 4, 2);
    expectVecClose(scale(a, 2), 6, 8);
    expectVecClose(mul(a, b), -3, 8);
  });

  it("computes dot and cross products", () => {
    expect(dot(vec(1, 2), vec(4, 3))).toBe(10);
    expect(cross(vec(1, 0), vec(0, 1))).toBe(1);
    expect(cross(vec(0, 1), vec(1, 0))).toBe(-1);
    expect(cross(vec(2, 4), vec(1, 2))).toBe(0); // parallel
  });

  it("computes lengths and distances", () => {
    expect(lengthSq(vec(3, 4))).toBe(25);
    expect(length(vec(3, 4))).toBe(5);
    expect(distance(vec(0, 0), vec(3, 4))).toBe(5);
    expect(distanceSq(vec(1, 1), vec(4, 5))).toBe(25);
  });

  it("normalizes to unit length", () => {
    const n = normalize(vec(0, 5));
    expectVecClose(n, 0, 1);
    expect(length(n)).toBeCloseTo(1, 12);
  });

  it("returns a zero vector when normalizing a zero vector", () => {
    expectVecClose(normalize(vec(0, 0)), 0, 0);
  });

  it("normalizeOrThrow throws on a zero vector", () => {
    expect(() => normalizeOrThrow(vec(0, 0))).toThrow(RangeError);
    expectVecClose(normalizeOrThrow(vec(10, 0)), 1, 0);
  });

  it("perp rotates 90 degrees", () => {
    expectVecClose(perp(vec(1, 0)), 0, 1);
    expectVecClose(perp(vec(0, 1)), -1, 0);
  });

  it("rotates by an angle", () => {
    const r = rotate(vec(1, 0), Math.PI / 2);
    expectVecClose(r, 0, 1);
    const r2 = rotate(vec(1, 0), Math.PI);
    expectVecClose(r2, -1, 0);
  });

  it("round-trips angle/fromAngle", () => {
    const a = 0.7;
    expect(angle(fromAngle(a))).toBeCloseTo(a, 12);
    expectVecClose(fromAngle(Math.PI), -1, 0);
  });

  it("interpolates and compares vectors", () => {
    expectVecClose(lerpVec(vec(0, 0), vec(10, 20), 0.5), 5, 10);
    expect(equals(vec(1, 1), vec(1, 1 + 1e-12))).toBe(true);
    expect(equals(vec(1, 1), vec(1, 1.1))).toBe(false);
    expect(isFiniteVec(vec(1, Infinity))).toBe(false);
    expect(isFiniteVec(vec(1, 2))).toBe(true);
  });
});

describe("scalar helpers", () => {
  it("clamps into range", () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(clamp(0.3, 0, 1)).toBe(0.3);
    expect(clamp01(2)).toBe(1);
    expect(clamp01(-1)).toBe(0);
  });

  it("returns NaN for inverted clamp bounds", () => {
    expect(clamp(0.5, 1, 0)).toBeNaN();
  });

  it("lerps and inverse-lerps", () => {
    expect(lerp(0, 10, 0.25)).toBe(2.5);
    expect(inverseLerp(0, 10, 2.5)).toBe(0.25);
    expect(inverseLerp(3, 3, 99)).toBe(0); // degenerate range
  });

  it("remaps with clamping", () => {
    expect(remap(5, 0, 10, 0, 100)).toBe(50);
    expect(remap(-5, 0, 10, 0, 100)).toBe(0);
    expect(remap(15, 0, 10, 0, 100)).toBe(100);
    expect(remap(5, 5, 5, 0, 100)).toBe(0); // degenerate input range
  });

  it("snaps to multiples", () => {
    expect(snap(17, 5)).toBe(15);
    expect(snap(18, 5)).toBe(20);
    expect(snap(3, 0)).toBe(3);
  });

  it("wraps angles", () => {
    expect(wrapAngle(-Math.PI / 2)).toBeCloseTo((3 * Math.PI) / 2, 12);
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapAngleSigned(Math.PI)).toBeCloseTo(-Math.PI, 12);
    expect(wrapAngleSigned(-Math.PI)).toBeCloseTo(-Math.PI, 12);
    expect(approxEqual(0.1 + 0.2, 0.3, 1e-9)).toBe(true);
    expect(approxEqual(0.1 + 0.2, 0.31, 1e-12)).toBe(false);
  });
});

describe("ray/segment intersection", () => {
  it("hits a segment straight ahead", () => {
    const ray = makeRay(vec(0, 0), vec(1, 0));
    const seg = makeSegment(vec(5, -2), vec(5, 2));
    const res = intersectRaySegment(ray, seg);
    expect(res.kind).toBe("hit");
    if (res.kind !== "hit") return;
    expect(res.t).toBeCloseTo(5, 12);
    expect(res.u).toBeCloseTo(0.5, 12);
    expectVecClose(res.point, 5, 0);
  });

  it("misses when the segment is behind the ray", () => {
    const ray = makeRay(vec(0, 0), vec(1, 0));
    const seg = makeSegment(vec(-5, -2), vec(-5, 2));
    expect(intersectRaySegment(ray, seg).kind).toBe("miss");
  });

  it("misses when the crossing is beyond the segment ends", () => {
    const ray = makeRay(vec(0, 0), vec(1, 0));
    const seg = makeSegment(vec(5, 1), vec(5, 3)); // crossing at y=0 is outside
    expect(intersectRaySegment(ray, seg).kind).toBe("miss");
  });

  it("misses when ray and segment are parallel", () => {
    const ray = makeRay(vec(0, 0), vec(1, 0));
    const seg = makeSegment(vec(2, 1), vec(6, 1));
    expect(intersectRaySegment(ray, seg).kind).toBe("miss");
  });

  it("misses when the segment is degenerate (zero length)", () => {
    const ray = makeRay(vec(0, 0), vec(1, 0));
    const seg = makeSegment(vec(5, 0), vec(5, 0));
    expect(intersectRaySegment(ray, seg).kind).toBe("miss");
  });

  it("hits exactly at a segment endpoint (u boundary)", () => {
    const ray = makeRay(vec(0, 0), vec(1, 0));
    const seg = makeSegment(vec(5, 0), vec(5, 2));
    const res = intersectRaySegment(ray, seg);
    expect(res.kind).toBe("hit");
    if (res.kind !== "hit") return;
    expect(res.u).toBeCloseTo(0, 12);
    expectVecClose(res.point, 5, 0);
  });

  it("normalizes the ray direction on construction", () => {
    const ray = makeRay(vec(0, 0), vec(0, 7));
    expect(length(ray.direction)).toBeCloseTo(1, 12);
    expectVecClose(rayPointAt(ray, 3), 0, 3);
  });

  it("computes segment length, direction and points", () => {
    const seg = makeSegment(vec(0, 0), vec(0, 10));
    expect(segmentLength(seg)).toBe(10);
    expectVecClose(segmentDirection(seg), 0, 1);
    expectVecClose(segmentPointAt(seg, 0.25), 0, 2.5);
    expectVecClose(segmentPointAt(seg, 1), 0, 10);
  });

  it("intersects two finite segments", () => {
    const s1 = makeSegment(vec(0, 0), vec(10, 0));
    const s2 = makeSegment(vec(5, -3), vec(5, 3));
    const res = intersectSegmentSegment(s1, s2);
    expect(res.kind).toBe("hit");
    if (res.kind !== "hit") return;
    expect(res.t).toBeCloseTo(0.5, 12);
    expect(res.u).toBeCloseTo(0.5, 12);
    expectVecClose(res.point, 5, 0);
  });

  it("misses non-crossing and parallel segments", () => {
    const s1 = makeSegment(vec(0, 0), vec(10, 0));
    expect(intersectSegmentSegment(s1, makeSegment(vec(20, -3), vec(20, 3))).kind).toBe("miss");
    expect(intersectSegmentSegment(s1, makeSegment(vec(2, -3), vec(8, -3))).kind).toBe("miss");
    // collinear overlap also reports miss (callers reject degenerate cases)
    expect(intersectSegmentSegment(s1, makeSegment(vec(2, 0), vec(8, 0))).kind).toBe("miss");
  });

  it("intersects a ray with an infinite line", () => {
    const ray = makeRay(vec(0, 0), vec(1, 0));
    expect(intersectRayLine(ray, vec(7, 0), vec(0, 1))).toBeCloseTo(7, 12);
    expect(intersectRayLine(ray, vec(0, 5), vec(1, 0))).toBeNull(); // parallel
  });

  it("finds the closest point on a segment", () => {
    const seg = makeSegment(vec(0, 0), vec(10, 0));
    const mid = closestPointOnSegment(seg, vec(5, 3));
    expectVecClose(mid.point, 5, 0);
    expect(mid.distanceSq).toBe(9);
    const before = closestPointOnSegment(seg, vec(-4, 1));
    expectVecClose(before.point, 0, 0);
    expect(before.distanceSq).toBe(17);
    const after = closestPointOnSegment(seg, vec(14, 0));
    expectVecClose(after.point, 10, 0);
    // degenerate segment falls back to its endpoint
    const deg = closestPointOnSegment(makeSegment(vec(2, 2), vec(2, 2)), vec(5, 6));
    expectVecClose(deg.point, 2, 2);
    expect(deg.distanceSq).toBe(25);
  });
});

describe("reflection", () => {
  it("reflects off a vertical mirror", () => {
    const d = vec(1, 0); // traveling +x
    const n = vec(-1, 0); // mirror normal facing the ray
    const r = reflect(d, n);
    expectVecClose(r, -1, 0);
  });

  it("reflects at 45 degrees", () => {
    const d = vec(Math.SQRT1_2, Math.SQRT1_2); // down-right (y-up frame: up-right)
    const n = vec(-1, 0);
    const r = reflect(d, n);
    expectVecClose(r, -Math.SQRT1_2, Math.SQRT1_2);
  });

  it("is independent of which side the normal faces", () => {
    const d = vec(1, -1);
    const n1 = vec(0, 1);
    const n2 = vec(0, -1);
    const r1 = reflect(d, n1);
    const r2 = reflect(d, n2);
    expectVecClose(r1, 1, 1);
    expect(r1).toEqual(r2);
  });

  it("preserves unit length", () => {
    const d = normalize(vec(3, 4));
    const n = normalize(vec(-1, 2));
    expect(length(reflect(d, n))).toBeCloseTo(1, 12);
  });

  it("a ray hitting a surface head-on reflects straight back", () => {
    const r = reflect(vec(0, -1), vec(0, 1));
    expectVecClose(r, 0, 1);
  });
});

describe("Snell refraction and TIR", () => {
  it("passes straight through at normal incidence", () => {
    const d = vec(0, -1); // traveling down
    const n = vec(0, 1); // interface normal against the ray
    const res = refract(d, n, 1 / 1.5);
    expect(res.kind).toBe("refract");
    if (res.kind !== "refract") return;
    expectVecClose(res.direction, 0, -1);
  });

  it("bends toward the normal entering a denser medium (eta < 1)", () => {
    // 45 degrees incidence, air -> glass (n1=1, n2=1.5)
    const d = vec(Math.SQRT1_2, -Math.SQRT1_2);
    const n = vec(0, 1);
    const res = refract(d, n, 1 / 1.5);
    expect(res.kind).toBe("refract");
    if (res.kind !== "refract") return;
    // sin(thetaT) = sin(45)/1.5 -> thetaT < 45, so x-component shrinks
    expect(res.direction.x).toBeLessThan(Math.SQRT1_2);
    expect(res.direction.y).toBeLessThan(0); // still going down
    expect(length(res.direction)).toBeCloseTo(1, 12);
    // verify Snell's law numerically: n1 sin(i) == n2 sin(t)
    const sinI = Math.abs(d.x);
    const sinT = Math.abs(res.direction.x);
    expect(1 * sinI).toBeCloseTo(1.5 * sinT, 9);
  });

  it("bends away from the normal exiting a denser medium (eta > 1)", () => {
    const d = normalize(vec(1, -1.5)); // mostly downward, some +x
    const n = vec(0, 1);
    const res = refract(d, n, 1.5); // glass -> air
    expect(res.kind).toBe("refract");
    if (res.kind !== "refract") return;
    expect(res.direction.x).toBeGreaterThan(d.x);
    expect(length(res.direction)).toBeCloseTo(1, 12);
  });

  it("detects total internal reflection past the critical angle", () => {
    // glass (1.5) -> air (1.0): critical angle asin(1/1.5) ~ 41.8 degrees
    const crit = criticalAngle(1.5, 1.0);
    expect(crit).not.toBeNull();
    if (crit === null) return;
    // incidence just past critical: sin(i) = 0.9 > 1/1.5 = 0.6667
    const sinI = 0.9;
    const cosI = Math.sqrt(1 - sinI * sinI);
    const d = vec(sinI, -cosI);
    const n = vec(0, 1);
    const res = refract(d, n, 1.5); // glass -> air: eta = 1.5 / 1.0
    expect(res.kind).toBe("tir");
  });

  it("refracts just inside the critical angle", () => {
    const sinI = 0.6; // < 1/1.5
    const cosI = Math.sqrt(1 - sinI * sinI);
    const d = vec(sinI, -cosI);
    const n = vec(0, 1);
    const res = refract(d, n, 1.5); // glass -> air
    expect(res.kind).toBe("refract");
  });

  it("never TIRs when going into a denser medium", () => {
    const d = vec(0.999, -0.0447); // grazing incidence
    const n = vec(0, 1);
    const res = refract(d, n, 1 / 1.5);
    expect(res.kind).toBe("refract");
  });

  it("reports the critical angle only for dense -> rare", () => {
    expect(criticalAngle(1.5, 1.0)).toBeCloseTo(Math.asin(1 / 1.5), 12);
    expect(criticalAngle(1.0, 1.5)).toBeNull();
    expect(criticalAngle(1.5, 1.5)).toBeNull();
  });

  it("grazing incidence at the critical boundary stays finite", () => {
    // exactly at critical angle: sin2T == 1, cosT == 0, refracted ray grazes
    const sinI = 1 / 1.5;
    const cosI = Math.sqrt(1 - sinI * sinI);
    const res = refract(vec(sinI, -cosI), vec(0, 1), 1.5); // glass -> air
    expect(res.kind).toBe("refract");
    if (res.kind !== "refract") return;
    expectVecClose(res.direction, 1, 0); // grazes along the interface
    expect(isFiniteVec(res.direction)).toBe(true);
  });
});
