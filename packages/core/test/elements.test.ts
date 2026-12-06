import { describe, expect, it } from "vitest";
import {
  ELEMENT_REGISTRY,
  computeGeometry,
  focusParallelRays,
  getDefinition,
  hasKind,
  validateElementData,
  validateLevel,
  type ElementData,
  type ValidatedElement,
  type Vec2,
} from "@lensrunner/core";

function lens(overrides: Partial<ValidatedElement> = {}): ValidatedElement {
  return {
    id: "lens1",
    kind: "lens",
    position: { x: 0, y: 0 },
    rotationDeg: 0,
    params: { focalLength: 2, aperture: 1.2, shape: "convex" },
    ...overrides,
  };
}

/** Perpendicular distance from point `p` to the infinite line through `origin` with unit `direction`. */
function distanceToLine(p: Vec2, origin: Vec2, direction: Vec2): number {
  const dx = p.x - origin.x;
  const dy = p.y - origin.y;
  return Math.abs(dx * direction.y - dy * direction.x);
}

describe("thin lens focusing", () => {
  it("focuses parallel rays to the computed focal point (convex)", () => {
    const el = lens();
    const f = el.params.focalLength as number;
    const focal: Vec2 = { x: f, y: 0 }; // position (0,0), axis +x, convex

    const rays = [-0.5, -0.2, 0, 0.2, 0.5].map((y) => ({
      origin: { x: -3, y },
      direction: { x: 1, y: 0 },
    }));

    const out = focusParallelRays(el, rays);
    expect(out).toHaveLength(rays.length);

    for (const ray of out) {
      // The bend happens on the lens plane (x = 0 for rotationDeg 0).
      expect(ray.origin.x).toBeCloseTo(0, 10);
      // Direction must stay unit-length.
      expect(Math.hypot(ray.direction.x, ray.direction.y)).toBeCloseTo(1, 10);
      // The outgoing ray must pass through the focal point.
      expect(distanceToLine(focal, ray.origin, ray.direction)).toBeLessThan(1e-9);
      // And the focal point must be forward along the outgoing ray.
      const t = (focal.x - ray.origin.x) / ray.direction.x;
      expect(t).toBeGreaterThan(0);
    }
  });

  it("focuses parallel rays at an arbitrary focal length and position", () => {
    const el = lens({
      position: { x: 5, y: -2 },
      rotationDeg: 90, // optical axis along +y
      params: { focalLength: 3, aperture: 1, shape: "convex" },
    });
    const focal: Vec2 = { x: 5, y: -2 + 3 };

    const rays = [
      { origin: { x: 3, y: -10 }, direction: { x: 0, y: 1 } },
      { origin: { x: 5, y: -10 }, direction: { x: 0, y: 1 } },
      { origin: { x: 7, y: -10 }, direction: { x: 0, y: 1 } },
    ];
    const out = focusParallelRays(el, rays);
    for (const ray of out) {
      expect(ray.origin.y).toBeCloseTo(-2, 10);
      expect(distanceToLine(focal, ray.origin, ray.direction)).toBeLessThan(1e-9);
    }
  });

  it("diverges parallel rays from the virtual focal point (concave)", () => {
    const el = lens({
      params: { focalLength: 2, aperture: 1.2, shape: "concave" },
    });
    const virtualFocal: Vec2 = { x: -2, y: 0 };

    const rays = [-0.4, 0, 0.4].map((y) => ({
      origin: { x: -3, y },
      direction: { x: 1, y: 0 },
    }));
    const out = focusParallelRays(el, rays);
    for (const ray of out) {
      expect(ray.origin.x).toBeCloseTo(0, 10);
      // Backward extension passes through the virtual focus: the focal point
      // lies behind the outgoing ray (t < 0).
      const t = (virtualFocal.x - ray.origin.x) / ray.direction.x;
      expect(t).toBeLessThan(0);
      expect(distanceToLine(virtualFocal, ray.origin, ray.direction)).toBeLessThan(1e-9);
    }
  });

  it("passes rays parallel to the lens plane through unchanged", () => {
    const el = lens();
    const ray = { origin: { x: -1, y: 0.7 }, direction: { x: 0, y: 1 } };
    const out = focusParallelRays(el, [ray]);
    expect(out[0].origin).toEqual(ray.origin);
    expect(out[0].direction).toEqual(ray.direction);
  });
});

describe("element registry", () => {
  it("registers all nine element kinds", () => {
    const kinds = [
      "emitter",
      "mirror",
      "lens",
      "prism",
      "slit",
      "splitter",
      "absorber",
      "receiver",
      "gate",
    ];
    for (const kind of kinds) {
      expect(ELEMENT_REGISTRY.has(kind as never)).toBe(true);
      expect(hasKind(kind)).toBe(true);
      expect(getDefinition(kind as never).label).toBeTruthy();
    }
    expect(ELEMENT_REGISTRY.size).toBe(9);
  });

  it("rejects unknown kinds", () => {
    expect(hasKind("blackhole")).toBe(false);
    expect(() => getDefinition("blackhole" as never)).toThrow(/unknown element kind/);
  });
});

describe("element geometry", () => {
  it("mirror geometry spans its length with a perpendicular unit normal", () => {
    const el: ValidatedElement = {
      id: "m",
      kind: "mirror",
      position: { x: 1, y: 0 },
      rotationDeg: 0,
      params: { length: 4, reflectivity: 0.9 },
    };
    const geo = computeGeometry(el);
    expect(geo.surfaces).toHaveLength(1);
    const s = geo.surfaces[0];
    expect(s.a).toEqual({ x: -1, y: 0 });
    expect(s.b).toEqual({ x: 3, y: 0 });
    expect(s.normal).toEqual({ x: 0, y: 1 });
  });

  it("lens geometry exposes focal points and aperture half-width", () => {
    const geo = computeGeometry(lens());
    expect(geo.lens).toBeDefined();
    expect(geo.lens!.center).toEqual({ x: 0, y: 0 });
    expect(geo.focalPoints).toEqual([
      { x: 2, y: 0 },
      { x: -2, y: 0 },
    ]);
    expect(geo.apertureHalfWidth).toBeCloseTo(0.6, 10);
  });

  it("concave lens focal points are virtual (negative sign)", () => {
    const el = lens({ params: { focalLength: 2, aperture: 1, shape: "concave" } });
    const geo = computeGeometry(el);
    expect(geo.focalPoints).toEqual([
      { x: -2, y: 0 },
      { x: 2, y: 0 },
    ]);
  });

  it("prism geometry builds one surface per polygon edge with unit normals", () => {
    const el: ValidatedElement = {
      id: "p",
      kind: "prism",
      position: { x: 0, y: 0 },
      rotationDeg: 0,
      params: {
        vertices: [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 0.5, y: 1 },
        ],
        index: 1.5,
      },
    };
    const geo = computeGeometry(el);
    expect(geo.surfaces).toHaveLength(3);
    for (const s of geo.surfaces) {
      expect(Math.hypot(s.normal.x, s.normal.y)).toBeCloseTo(1, 10);
    }
    // Bottom edge (0,0)->(1,0) of a CCW polygon has outward normal (0,-1).
    expect(geo.surfaces[0].a).toEqual({ x: 0, y: 0 });
    expect(geo.surfaces[0].b).toEqual({ x: 1, y: 0 });
    expect(geo.surfaces[0].normal).toEqual({ x: 0, y: -1 });
  });

  it("slit geometry leaves a central gap between two barrier segments", () => {
    const el: ValidatedElement = {
      id: "s",
      kind: "slit",
      position: { x: 0, y: 0 },
      rotationDeg: 0,
      params: { length: 4, gap: 1 },
    };
    const geo = computeGeometry(el);
    expect(geo.surfaces).toHaveLength(2);
    expect(geo.surfaces[0].b).toEqual({ x: -0.5, y: 0 });
    expect(geo.surfaces[1].a).toEqual({ x: 0.5, y: 0 });
    expect(geo.apertureHalfWidth).toBeCloseTo(0.5, 10);
  });

  it("receiver and emitter have no surfaces", () => {
    const receiver: ValidatedElement = {
      id: "r",
      kind: "receiver",
      position: { x: 3, y: 3 },
      rotationDeg: 0,
      params: { radius: 0.5, channels: "R", minIntensity: 0.1 },
    };
    const emitter: ValidatedElement = {
      id: "e",
      kind: "emitter",
      position: { x: 0, y: 0 },
      rotationDeg: 0,
      params: { beamWidth: 1, intensity: 1, channels: "RGB" },
    };
    expect(computeGeometry(receiver).surfaces).toHaveLength(0);
    expect(computeGeometry(emitter).surfaces).toHaveLength(0);
  });
});

describe("element data validation", () => {
  it("accepts a valid emitter and applies defaults", () => {
    const data: ElementData = {
      id: "e1",
      kind: "emitter",
      position: { x: 0, y: 0 },
      rotationDeg: 45,
      params: { beamWidth: 0.5 },
    };
    const result = validateElementData(data);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.element.params.beamWidth).toBe(0.5);
      expect(result.element.params.intensity).toBe(1); // default applied
      expect(result.element.params.channels).toBe("RGB");
    }
  });

  it("rejects invalid params, unknown params and bad base fields", () => {
    const bad: ElementData = {
      id: "",
      kind: "mirror",
      position: { x: Number.NaN, y: 0 },
      rotationDeg: Number.NaN,
      params: { length: -1, reflectivity: 2, sparkle: true },
    };
    const result = validateElementData(bad);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.includes("id"))).toBe(true);
      expect(result.errors.some((e) => e.includes("position"))).toBe(true);
      expect(result.errors.some((e) => e.includes("rotationDeg"))).toBe(true);
      expect(result.errors.some((e) => e.includes("params.length"))).toBe(true);
      expect(result.errors.some((e) => e.includes("params.reflectivity"))).toBe(true);
      expect(result.errors.some((e) => e.includes("unknown param"))).toBe(true);
    }
  });

  it("rejects unknown element kinds", () => {
    const result = validateElementData({
      id: "x",
      kind: "portal" as never,
      position: { x: 0, y: 0 },
      rotationDeg: 0,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]).toMatch(/unknown element kind/);
  });

  it("requires >= 3 finite vertices for a prism", () => {
    const tooFew = validateElementData({
      id: "p",
      kind: "prism",
      position: { x: 0, y: 0 },
      rotationDeg: 0,
      params: {
        vertices: [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
        ],
      },
    });
    expect(tooFew.ok).toBe(false);

    const badVertex = validateElementData({
      id: "p",
      kind: "prism",
      position: { x: 0, y: 0 },
      rotationDeg: 0,
      params: {
        vertices: [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: "a", y: 1 },
        ],
      },
    });
    expect(badVertex.ok).toBe(false);
  });
});

describe("level JSON schema", () => {
  it("accepts a well-formed level document", () => {
    const doc = {
      version: 1,
      id: "reflection/1",
      name: "First Bounce",
      emitter: {
        id: "emitter",
        kind: "emitter",
        position: { x: 0, y: 0 },
        rotationDeg: 0,
        params: { beamWidth: 0.5, intensity: 1 },
      },
      elements: [
        {
          id: "mirror1",
          kind: "mirror",
          position: { x: 5, y: 0 },
          rotationDeg: 45,
          params: { length: 3, reflectivity: 0.95 },
        },
      ],
      receivers: [
        {
          id: "recv",
          kind: "receiver",
          position: { x: 5, y: 5 },
          rotationDeg: 0,
          params: { radius: 0.5, channels: "R" },
        },
      ],
    };
    const result = validateLevel(doc);
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it("reports issues for malformed documents without throwing", () => {
    const result = validateLevel({
      version: 2,
      emitter: { id: "e", kind: "blackhole", position: { x: 0, y: 0 }, rotationDeg: 0 },
      elements: "not-an-array",
      receivers: [
        { id: "r1", kind: "receiver", position: { x: 1, y: 1 }, rotationDeg: 0 },
        { id: "r1", kind: "receiver", position: { x: 2, y: 2 }, rotationDeg: 0 },
      ],
    });
    expect(result.ok).toBe(false);
    const paths = result.issues.map((i) => `${i.path}: ${i.message}`);
    expect(paths.some((s) => s.includes("version"))).toBe(true);
    expect(paths.some((s) => s.includes("unknown element kind: blackhole"))).toBe(true);
    expect(paths.some((s) => s.includes("elements must be an array"))).toBe(true);
    expect(paths.some((s) => s.includes("duplicate element id: r1"))).toBe(true);
  });

  it("rejects an emitter placed in the elements array", () => {
    const result = validateLevel({
      elements: [{ id: "e", kind: "emitter", position: { x: 0, y: 0 }, rotationDeg: 0 }],
    });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes("not allowed"))).toBe(true);
  });

  it("rejects non-object documents", () => {
    expect(validateLevel(null).ok).toBe(false);
    expect(validateLevel(42).ok).toBe(false);
    expect(validateLevel("level").ok).toBe(false);
  });
});
