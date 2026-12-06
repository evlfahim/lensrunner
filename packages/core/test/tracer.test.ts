/**
 * Golden-trace snapshot tests for the deterministic ray tracer.
 *
 * Each scene is traced twice; the two results must be byte-identical
 * (determinism), and each must match a golden snapshot (behavior).
 * Snapshots round points to 4 decimals and intensity to 6 so they stay
 * readable and stable.
 */

import { describe, expect, it } from "vitest";
import {
  buildScene,
  channelIndexOf,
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
    ...(b.receiverId !== undefined ? { receiverId: b.receiverId } : {}),
    points: b.points.map((p) => [Number(p.x.toFixed(4)), Number(p.y.toFixed(4))]),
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
        rotationDeg: 45, // mirror line along (1,1); normal (-0.707, +0.707)
        params: { length: 4, reflectivity: 0.8 },
      },
    ],
  };

  it("reflects a horizontal ray upward and attenuates by reflectivity", () => {
    // reflect((1,0), (-0.707, 0.707)) = (0, +1): the 45° mirror with this
    // normal orientation sends a rightward ray upward. Physically correct.
    const beams = expectDeterministic(doc);
    expect(golden(beams)).toMatchInlineSnapshot(`
      [
        {
          "channel": "R",
          "depth": 1,
          "end": "escape",
          "id": "src:R:0",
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
              10000,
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
    // The beam was absorbed at the mirror, after one reflection.
    expect(dim[0].depth).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Lens scene
// ---------------------------------------------------------------------------

describe("golden trace: lens", () => {
  // Convex lens f=2 at origin, optical axis +x, aperture 1.2 (half-width 0.6).
  // A ray parallel to the axis at height 0.5 crosses the lens plane at (0,0.5)
  // and must bend toward the image-side focal point (2,0). (A ray aimed at the
  // focal point from the left would hit the lens *center*, which a thin lens
  // never bends — the physically correct focusing test is a parallel ray.)
  const lensParams = { focalLength: 2, aperture: 1.2, shape: "convex" };
  const doc: LevelDocument = {
    version: 1,
    emitter: emitter({ x: -2, y: 0.5 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
    elements: [
      {
        id: "l1",
        kind: "lens",
        position: { x: 0, y: 0 },
        rotationDeg: 0,
        params: lensParams,
      },
    ],
  };

  it("focuses a parallel ray toward the focal point", () => {
    const beams = expectDeterministic(doc);
    expect(beams).toHaveLength(1);
    const b = beams[0];
    expect(b.end).toBe("escape");
    expect(b.depth).toBe(1);
    expect(b.intensity).toBe(1); // an ideal thin lens has no loss
    // Crosses the lens plane at (0, 0.5), then travels toward (2, 0).
    expect(b.points[0]).toEqual({ x: -2, y: 0.5 });
    expect(b.points[1]).toEqual({ x: 0, y: 0.5 });
    // The outgoing segment must pass within 0.01 of the focal point (2, 0):
    // the per-channel index (nR ≈ 1.4972) makes fR ≈ 2.011, so the ray lands
    // a hair off the nominal focal point — dispersion, not an error.
    const a = b.points[1];
    const c = b.points[2];
    const dx = c.x - a.x;
    const dy = c.y - a.y;
    const len = Math.hypot(dx, dy);
    const t = ((2 - a.x) * dx + (0 - a.y) * dy) / (len * len);
    const closest = { x: a.x + dx * t, y: a.y + dy * t };
    expect(Math.hypot(closest.x - 2, closest.y - 0)).toBeLessThan(0.01);
    // The per-channel focal length must match the lensmaker relation
    // f_ch = f * (n_base - 1) / (n_ch - 1) exactly: nR ≈ 1.49721 gives
    // fR ≈ 2.0112, so the outgoing slope is -0.5/fR ≈ -0.248605.
    const fR = (2 * (1.5 - 1)) / (channelIndexOf(1.5, "R") - 1);
    const slope = (b.points[2].y - b.points[1].y) / (b.points[2].x - b.points[1].x);
    expect(slope).toBeCloseTo(-0.5 / fR, 6);
    expect(golden(beams)).toMatchInlineSnapshot(`
      [
        {
          "channel": "R",
          "depth": 1,
          "end": "escape",
          "id": "src:R:0",
          "intensity": 1,
          "points": [
            [
              -2,
              0.5,
            ],
            [
              0,
              0.5,
            ],
            [
              9704.6016,
              -2412.1143,
            ],
          ],
        },
      ]
    `);
  });

  it("blocks rays that miss the aperture", () => {
    // Same lens, but the emitter aims straight along +x from y=2: the lens
    // plane crossing is 2 units off-axis, outside the 0.6 half-aperture.
    const missDoc: LevelDocument = {
      version: 1,
      emitter: emitter({ x: -2, y: 2 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
      elements: [
        {
          id: "l1",
          kind: "lens",
          position: { x: 0, y: 0 },
          rotationDeg: 0,
          params: lensParams,
        },
      ],
    };
    const missBeams = trace(buildScene(missDoc));
    expect(missBeams[0].end).toBe("blocked");
    // The on-axis ray from the first scene escapes through the aperture.
    const beams = trace(buildScene(doc));
    expect(beams[0].end).toBe("escape");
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
    // Aim 30° up so the ray enters the vertical face, refracts, and meets the
    // hypotenuse at ~26° — BELOW the ~41.8° critical angle — so every channel
    // refracts out instead of TIR-ing. The per-channel indices (nB > nG > nR)
    // then bend blue most, producing genuine angular separation.
    const doc: LevelDocument = {
      version: 1,
      emitter: emitter({ x: -3, y: 0 }, 30, { channels: "RGB", beamWidth: 0, intensity: 1 }),
      elements: [
        { id: "p1", kind: "prism", position: { x: 0, y: 0 }, rotationDeg: 0, params: prismParams },
      ],
    };
    const beams = expectDeterministic(doc);
    // One ray per channel (zero-width beam), sorted R, G, B.
    expect(beams).toHaveLength(3);
    expect(beams.map((b) => b.channel)).toEqual(["R", "G", "B"]);
    // Every beam entered the prism (depth >= 1) and escaped.
    for (const b of beams) {
      expect(b.depth).toBeGreaterThanOrEqual(1);
      expect(b.end).toBe("escape");
    }
    // Dispersion: compare the exit direction angle of each channel. Blue
    // (highest index) bends most downward, red least: angleB < angleG < angleR.
    const exitAngle = (ch: string): number => {
      const b = beams.find((x) => x.channel === ch)!;
      const n = b.points.length;
      const a = b.points[n - 2];
      const c = b.points[n - 1];
      return Math.atan2(c.y - a.y, c.x - a.x);
    };
    const r = exitAngle("R");
    const g = exitAngle("G");
    const bCh = exitAngle("B");
    expect(bCh).toBeLessThan(g);
    expect(g).toBeLessThan(r);
    // The separation must be visible, not just floating-point noise.
    expect(r - bCh).toBeGreaterThan(1e-3);
    // Intensity attenuation must be reasonable: two Fresnel transmission
    // losses (entering + exiting), each a few percent. The higher the index,
    // the larger the Fresnel loss, so B ends up dimmest and R brightest.
    for (const beam of beams) {
      expect(beam.intensity).toBeGreaterThan(0.9);
      expect(beam.intensity).toBeLessThan(1);
    }
    const iR = beams.find((x) => x.channel === "R")!.intensity;
    const iG = beams.find((x) => x.channel === "G")!.intensity;
    const iB = beams.find((x) => x.channel === "B")!.intensity;
    expect(iB).toBeLessThan(iG);
    expect(iG).toBeLessThan(iR);
    // Golden snapshot of the R ray geometry.
    const rBeam = beams.find((x) => x.channel === "R")!;
    expect(golden([rBeam])).toMatchInlineSnapshot(`
      [
        {
          "channel": "R",
          "depth": 2,
          "end": "escape",
          "id": "src:R:0",
          "intensity": 0.922237,
          "points": [
            [
              -3,
              0,
            ],
            [
              0,
              1.7321,
            ],
            [
              0.1979,
              1.8021,
            ],
            [
              9963.9078,
              852.9684,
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
    // Enter (refract, no deviation along the normal), TIR off the hypotenuse
    // (downward), then exit through the bottom face without deviation.
    expect(b.depth).toBe(3);
    expect(b.end).toBe("escape");
    expect(b.points).toHaveLength(5);
    // Physics pin 1: the incidence angle at the hypotenuse (45°) is ABOVE the
    // per-channel critical angle asin(1/nR) ≈ 42.0°, so TIR is mandatory.
    const nR = channelIndexOf(1.5, "R");
    const critical = Math.asin(1 / nR);
    const incidence = Math.PI / 4; // hypotenuse normal (0.707, 0.707) vs dir (1,0)
    expect(incidence).toBeGreaterThan(critical);
    // Physics pin 2: the reflected segment must be exactly reflect((1,0),
    // (0.707,0.707)) = (0,-1) — straight down, NOT a refracted escape ray.
    const hit = b.points[2];
    const refl = b.points[3];
    expect(hit).toEqual({ x: 1, y: 1 });
    const rdx = refl.x - hit.x;
    const rdy = refl.y - hit.y;
    const rlen = Math.hypot(rdx, rdy);
    expect(rdx / rlen).toBeCloseTo(0, 9);
    expect(rdy / rlen).toBeCloseTo(-1, 9);
    expect(golden([b])).toMatchInlineSnapshot(`
      [
        {
          "channel": "R",
          "depth": 3,
          "end": "escape",
          "id": "src:R:0",
          "intensity": 0.922285,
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
              1,
            ],
            [
              1,
              0,
            ],
            [
              1,
              -10000,
            ],
          ],
        },
      ]
    `);
    // TIR preserves intensity: only the two Fresnel transmission losses
    // (entering + exiting) apply; the reflection itself is lossless. Both
    // crossings are at normal incidence (cosI = 1), so the expected intensity
    // is exactly (1 - r0)² with r0 = ((1 - nR)/(1 + nR))².
    const r0 = ((1 - nR) / (1 + nR)) ** 2;
    expect(b.intensity).toBeCloseTo((1 - r0) ** 2, 6);
    expect(b.intensity).toBeGreaterThan(0.9);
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
    // The splitter forks into a transmitted beam (captured by the receiver)
    // and a reflected beam (escapes).
    expect(beams).toHaveLength(2);
    const captured = beams.find((b) => b.end === "receiver")!;
    expect(captured.receiverId).toBe("r1");
    expect(captured.depth).toBe(1);
    expect(captured.intensity).toBeCloseTo(0.5, 9);
    const reflected = beams.find((b) => b.end === "escape")!;
    expect(reflected.intensity).toBeCloseTo(0.5, 9);
    expect(golden([captured])).toMatchInlineSnapshot(`
      [
        {
          "channel": "R",
          "depth": 1,
          "end": "receiver",
          "id": "src:R:0",
          "intensity": 0.5,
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
          "receiverId": "r1",
        },
      ]
    `);
  });

  it("caps bounces and reports maxBounce", () => {
    // The emitter sits BETWEEN two parallel vertical mirrors: each bounce
    // sends the beam straight back, trapping it forever (reflectivity 1).
    const doc: LevelDocument = {
      version: 1,
      emitter: emitter({ x: 3, y: 0 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
      elements: [
        {
          id: "ma",
          kind: "mirror",
          position: { x: 2, y: 0 },
          rotationDeg: 90, // vertical line; normal (-1, 0)
          params: { length: 4, reflectivity: 1 },
        },
        {
          id: "mb",
          kind: "mirror",
          position: { x: 4, y: 0 },
          rotationDeg: 90, // vertical line; normal (-1, 0)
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
