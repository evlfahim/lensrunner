/**
 * Golden-trace snapshot tests for the deterministic ray tracer.
 *
 * Each scene is traced twice; the two results must be byte-identical
 * (determinism), and each must match a golden snapshot (behavior).
 * Snapshots are rounded to 6 decimals so they stay readable and stable.
 */

import { describe, expect, it } from "vitest";
import {
  buildScene,
  trace,
  type Beam,
  type LevelDocument,
  type Vec2,
} from "@lensrunner/core";

/** Round a beam into a JSON-safe, readable golden form. */
function golden(beams: Beam[]): unknown {
  return beams.map((b) => ({
    id: b.id,
    channel: b.channel,
    end: b.end,
    depth: b.depth,
    intensity: Number(b.intensity.toFixed(6)),
    receiverId: b.receiverId,
    points: b.points.map((p) => [Number(p.x.toFixed(6)), Number(p.y.toFixed(6))]),
  }));
}

function emitter(position: Vec2, rotationDeg = 0, params: Record<string, unknown> = {}) {
  return { id: "src", kind: "emitter" as const, position, rotationDeg, params };
}

function expectDeterministic(doc: LevelDocument): Beam[] {
  const a = trace(buildScene(doc));
  const b = trace(buildScene(doc));
  expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  return a;
}

// ---------------------------------------------------------------------------
// Mirror scene
// ---------------------------------------------------------------------------

describe("golden trace: mirror", () => {
  const doc: LevelDocument = {
    version: 1,
    emitter: emitter({ x: 0, y: 0 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
    elements: [
      {
        id: "m1",
        kind: "mirror",
        position: { x: 4, y: 0 },
        rotationDeg: 45, // mirror line along (1,1); normal (0,1)
        params: { length: 4, reflectivity: 0.8 },
      },
    ],
  };

  it("reflects a horizontal ray downward and attenuates by reflectivity", () => {
    const beams = expectDeterministic(doc);
    expect(golden(beams)).toMatchInlineSnapshot(`
      [
        {
          "channel": "R",
          "depth": 1,
          "end": "escape",
          "id": "src:R:1",
          "intensity": 0.8,
          "points": [
            [
              0,
              0,
            ],
            [
              4,
              0,
            ],
            [
              4,
              -10000,
            ],
          ],
        },
      ]
    `);
  });

  it("drops beams below the intensity floor", () => {
    const dim = trace(buildScene(doc), { minIntensity: 0.9 });
    expect(dim).toHaveLength(1);
    expect(dim[0].end).toBe("absorbed");
    expect(dim[0].depth).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Lens scene
// ---------------------------------------------------------------------------

describe("golden trace: lens", () => {
  // Convex lens f=2 at origin, axis +x. A ray aimed at the focal point
  // (2,0) from (-2,2) must leave the lens traveling horizontally.
  const doc: LevelDocument = {
    version: 1,
    emitter: emitter({ x: -2, y: 2 }, 45, { channels: "R", beamWidth: 0, intensity: 1 }),
    elements: [
      {
        id: "l1",
        kind: "lens",
        position: { x: 0, y: 0 },
        rotationDeg: 0,
        params: { focalLength: 2, aperture: 1.2, shape: "convex" },
      },
    ],
  };

  it("bends a ray through the focal point to horizontal", () => {
    const beams = expectDeterministic(doc);
    expect(golden(beams)).toMatchInlineSnapshot(`
      [
        {
          "channel": "R",
          "depth": 1,
          "end": "escape",
          "id": "src:R:1",
          "intensity": 1,
          "points": [
            [
              -2,
              2,
            ],
            [
              0,
              0,
            ],
            [
              10000,
              0,
            ],
          ],
        },
      ]
    `);
  });

  it("blocks rays that miss the aperture", () => {
    const wide = trace(buildScene(doc), { maxRange: 10 });
    // Same scene but the emitter aims away from the lens plane center.
    const missDoc: LevelDocument = {
      version: 1,
      emitter: emitter({ x: -2, y: 2 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
      elements: [
        {
          id: "l1",
          kind: "lens",
          position: { x: 0, y: 0 },
          rotationDeg: 0,
          params: { focalLength: 2, aperture: 1.2, shape: "convex" },
        },
      ],
    };
    const missBeams = trace(buildScene(missDoc));
    expect(missBeams[0].end).toBe("blocked");
    expect(wide[0].end).toBe("escape");
  });
});

// ---------------------------------------------------------------------------
// Prism scene (dispersion + TIR)
// ---------------------------------------------------------------------------

describe("golden trace: prism", () => {
  // Right-angle prism: vertices (0,0), (2,0), (0,2) — CCW, outward normals
  // point away from the interior.
  const prismParams = {
    vertices: [
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 0, y: 2 },
    ],
    index: 1.5,
  };

  it("refracts through the prism with per-channel dispersion", () => {
    const doc: LevelDocument = {
      version: 1,
      emitter: emitter({ x: -3, y: 0.5 }, 0, { channels: "RGB", beamWidth: 0, intensity: 1 }),
      elements: [{ id: "p1", kind: "prism", position: { x: 0, y: 0 }, rotationDeg: 0, params: prismParams }],
    };
    const beams = expectDeterministic(doc);
    // 3 channels x 3 rays = 9 beams, sorted R, G, B.
    expect(beams).toHaveLength(9);
    expect(beams.map((b) => b.channel)).toEqual(["R", "R", "R", "G", "G", "G", "B", "B", "B"]);
    // Every beam entered the prism (depth >= 1) and escaped.
    for (const b of beams) {
      expect(b.depth).toBeGreaterThanOrEqual(1);
      expect(b.end).toBe("escape");
    }
    // The three channels must exit in different directions (dispersion):
    // compare the final direction of the center ray of each channel.
    const centerDir = (ch: string): Vec2 => {
      const b = beams.find((x) => x.channel === ch && x.id.endsWith(":1"))!;
      const n = b.points.length;
      const a = b.points[n - 2];
      const c = b.points[n - 1];
      const len = Math.hypot(c.x - a.x, c.y - a.y);
      return { x: (c.x - a.x) / len, y: (c.y - a.y) / len };
    };
    const r = centerDir("R");
    const g = centerDir("G");
    const bCh = centerDir("B");
    // Blue bends most, red least (indices: nB > nG > nR).
    expect(Math.abs(bCh.y)).toBeGreaterThan(Math.abs(r.y));
    expect(Math.abs(g.y)).toBeLessThanOrEqual(Math.abs(bCh.y));
    // Golden snapshot of the R center ray geometry.
    const rBeam = beams.find((x) => x.channel === "R" && x.id.endsWith(":1"))!;
    expect(golden([rBeam])).toMatchInlineSnapshot(`
      [
        {
          "channel": "R",
          "depth": 2,
          "end": "escape",
          "id": "src:R:1",
          "intensity": 0.992267,
          "points": [
            [
              -3,
              0.5,
            ],
            [
              0,
              0.5,
            ],
            [
              0.5,
              0,
            ],
            [
              9999.5,
              -0.5,
            ],
          ],
        },
      ]
    `);
  });

  it("totally internally reflects at a steep interior angle", () => {
    // Ray enters through the vertical face (0, y) traveling +x, then hits the
    // hypotenuse (x + y = 2) at 45° > critical angle asin(1/1.5) ≈ 41.8°.
    const doc: LevelDocument = {
      version: 1,
      emitter: emitter({ x: -3, y: 1 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
      elements: [
        { id: "p1", kind: "prism", position: { x: 0, y: 0 }, rotationDeg: 0, params: prismParams },
      ],
    };
    const beams = expectDeterministic(doc);
    const b = beams[0];
    // Enter (refract, no deviation along the normal), then TIR off the
    // hypotenuse, then escape.
    expect(b.depth).toBe(2);
    expect(b.end).toBe("escape");
    expect(b.points).toHaveLength(4);
    expect(golden([b])).toMatchInlineSnapshot(`
      [
        {
          "channel": "R",
          "depth": 2,
          "end": "escape",
          "id": "src:R:1",
          "intensity": 0.992267,
          "points": [
            [
              -3,
              1,
            ],
            [
              0,
              1,
            ],
            [
              1,
              0,
            ],
            [
              10000,
              -9999,
            ],
          ],
        },
      ]
    `);
  });
});

// ---------------------------------------------------------------------------
// Mixed scene: absorber, splitter, receiver
// ---------------------------------------------------------------------------

describe("golden trace: mixed elements", () => {
  it("splits a beam and captures a receiver", () => {
    const doc: LevelDocument = {
      version: 1,
      emitter: emitter({ x: 0, y: 0 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
      elements: [
        {
          id: "s1",
          kind: "splitter",
          position: { x: 3, y: 0 },
          rotationDeg: 90, // splitter line along +y; normal +x
          params: { length: 2, splitRatio: 0.5 },
        },
        {
          id: "r1",
          kind: "receiver",
          position: { x: 6, y: 0 },
          rotationDeg: 0,
          params: { radius: 0.5, channels: "R", minIntensity: 0.1 },
        },
        {
          id: "a1",
          kind: "absorber",
          position: { x: 3, y: 3 },
          rotationDeg: 0,
          params: { length: 2 },
        },
      ],
    };
    const beams = expectDeterministic(doc);
    expect(beams).toHaveLength(1);
    const b = beams[0];
    expect(b.end).toBe("receiver");
    expect(b.receiverId).toBe("r1");
    expect(b.depth).toBe(1);
    expect(b.intensity).toBeCloseTo(0.5, 9);
    expect(golden([b])).toMatchInlineSnapshot(`
      [
        {
          "channel": "R",
          "depth": 1,
          "end": "receiver",
          "id": "src:R:1",
          "intensity": 0.5,
          "receiverId": "r1",
          "points": [
            [
              0,
              0,
            ],
            [
              3,
              0,
            ],
            [
              6,
              0,
            ],
          ],
        },
      ]
    `);
  });

  it("caps bounces and reports maxBounce", () => {
    // Two parallel mirrors facing each other trap the beam.
    const doc: LevelDocument = {
      version: 1,
      emitter: emitter({ x: 0, y: 0 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
      elements: [
        {
          id: "ma",
          kind: "mirror",
          position: { x: 2, y: 0 },
          rotationDeg: 90,
          params: { length: 4, reflectivity: 1 },
        },
        {
          id: "mb",
          kind: "mirror",
          position: { x: 4, y: 0 },
          rotationDeg: 90,
          params: { length: 4, reflectivity: 1 },
        },
      ],
    };
    const beams = trace(buildScene(doc), { maxBounces: 5 });
    expect(beams).toHaveLength(1);
    expect(beams[0].end).toBe("maxBounce");
    expect(beams[0].depth).toBe(5);
  });
});