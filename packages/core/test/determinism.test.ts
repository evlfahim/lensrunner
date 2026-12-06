/**
 * Step 7 quality gates:
 *
 *  1. Export cleanliness — the public surface of `index.ts` is exactly the
 *     intended set: every tracer/math/element export is present, and nothing
 *     stray leaks out.
 *  2. Determinism — two identical traces of a complex scene (splitter fork,
 *     prism dispersion, lens, mirror, receiver, fanned RGB beam) produce
 *     byte-identical JSON, and the output order is a strict total order
 *     (channel, spawnIndex, finishSeq) with no ties.
 */

import { describe, expect, it } from "vitest";
import * as core from "../src/index.js";
import { buildScene, trace, type Beam, type LevelDocument, type Vec2 } from "@lensrunner/core";

// ---------------------------------------------------------------------------
// 1. Export cleanliness
// ---------------------------------------------------------------------------

/** The exact runtime export surface the package promises. */
const EXPECTED_EXPORTS = [
  // index.ts
  "CORE_VERSION",
  "createRng",
  // math/vec2.ts
  "EPSILON",
  "vec",
  "add",
  "sub",
  "mul",
  "scale",
  "dot",
  "cross",
  "lengthSq",
  "length",
  "distance",
  "distanceSq",
  "normalize",
  "normalizeOrThrow",
  "perp",
  "rotate",
  "angle",
  "fromAngle",
  "lerpVec",
  "isFiniteVec",
  "equals",
  // math/scalar.ts
  "clamp",
  "clamp01",
  "lerp",
  "inverseLerp",
  "remap",
  "snap",
  "wrapAngle",
  "wrapAngleSigned",
  "approxEqual",
  // math/ray.ts
  "makeRay",
  "rayPointAt",
  "makeSegment",
  "segmentLength",
  "segmentDirection",
  "segmentPointAt",
  "intersectRaySegment",
  "intersectSegmentSegment",
  "intersectRayLine",
  "closestPointOnSegment",
  "reflect",
  "refract",
  "criticalAngle",
  // elements/common.ts
  "rotateDeg",
  "makeSurface",
  // elements/definitions.ts
  "axisDir",
  "planeDir",
  "validateElement",
  "validateElementData",
  "computeGeometry",
  "focusParallelRays",
  "getDefinition",
  "hasKind",
  "ELEMENT_REGISTRY",
  // elements/schema.ts
  "validateLevel",
  // tracer/channels.ts
  "CHANNELS",
  "CAUCHY_B_UM2",
  "CAUCHY_REF_UM",
  "CHANNEL_WAVELENGTH_UM",
  "channelIndexOf",
  "parseChannels",
  // tracer/scene.ts
  "SceneBuildError",
  "buildScene",
  "offsetPerpendicular",
  // tracer/trace.ts
  "trace",
  // run/simulate.ts
  "createRun",
  // levels/schema.ts
  "LEVEL_SCHEMA_VERSION",
  "validateLevelFile",
  "parseLevelFile",
  // levels/solvability.ts
  "applySolution",
  "checkLevelSolvability",
  // levels/levels.ts
  "LEVEL_FILES",
  "LEVEL_IDS",
] as const;

describe("public exports", () => {
  it("exports exactly the intended surface — nothing missing, nothing stray", () => {
    const actual = Object.keys(core).sort();
    expect(actual).toEqual([...EXPECTED_EXPORTS].sort());
  });

  it("every tracer export is a usable function or value", () => {
    expect(typeof core.trace).toBe("function");
    expect(typeof core.buildScene).toBe("function");
    expect(typeof core.channelIndexOf).toBe("function");
    expect(typeof core.parseChannels).toBe("function");
    expect(Array.isArray(core.CHANNELS)).toBe(true);
    expect(core.CHANNELS).toEqual(["R", "G", "B"]);
  });
});

// ---------------------------------------------------------------------------
// 2. Determinism of the sorted beam output
// ---------------------------------------------------------------------------

function emitter(position: Vec2, rotationDeg = 0, params: Record<string, unknown> = {}) {
  return { id: "src", kind: "emitter" as const, position, rotationDeg, params };
}

/**
 * A scene that exercises every tracer branch: a fanned RGB beam hits a
 * splitter (fork), the transmitted child passes a lens, the reflected child
 * bounces off a mirror into a prism (dispersion), and a receiver sits in the
 * path. Splitter children share channel + spawn index, which is exactly the
 * tie the total-order sort must resolve deterministically.
 */
const complexDoc: LevelDocument = {
  version: 1,
  emitter: emitter({ x: -6, y: 0 }, 0, { channels: "RGB", beamWidth: 0.4, intensity: 1 }),
  elements: [
    {
      id: "s1",
      kind: "splitter",
      position: { x: -3, y: 0 },
      rotationDeg: 90, // vertical splitter line; normal +x
      params: { length: 4, splitRatio: 0.5 },
    },
    {
      id: "l1",
      kind: "lens",
      position: { x: 0, y: 0 },
      rotationDeg: 0,
      params: { focalLength: 2, aperture: 1.2, shape: "convex" },
    },
    {
      id: "m1",
      kind: "mirror",
      position: { x: -3, y: 3 },
      rotationDeg: 0, // horizontal mirror; normal +y
      params: { length: 4, reflectivity: 0.9 },
    },
    {
      id: "p1",
      kind: "prism",
      position: { x: 2, y: 3 },
      rotationDeg: 0,
      params: {
        vertices: [
          { x: 0, y: 0 },
          { x: 2, y: 0 },
          { x: 0, y: 2 },
        ],
        index: 1.5,
      },
    },
  ],
  receivers: [
    {
      id: "r1",
      kind: "receiver",
      position: { x: 6, y: 0 },
      rotationDeg: 0,
      params: { radius: 0.5, channels: "RGB", minIntensity: 0.05 },
    },
  ],
};

/** Sort key the tracer promises: (channel, spawnIndex, finishSeq). */
function sortKey(b: Beam): string {
  const spawn = Number(b.id.split(":").pop());
  return `${b.channel}:${spawn}:${b.finishSeq}`;
}

describe("trace determinism", () => {
  it("produces byte-identical output across two identical runs", () => {
    const a = trace(buildScene(complexDoc));
    const b = trace(buildScene(complexDoc));
    expect(a.length).toBeGreaterThan(0);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("produces byte-identical output across repeated runs (10x)", () => {
    const first = JSON.stringify(trace(buildScene(complexDoc)));
    for (let i = 0; i < 10; i++) {
      expect(JSON.stringify(trace(buildScene(complexDoc)))).toBe(first);
    }
  });

  it("output is sorted by (channel, spawnIndex, finishSeq) with no ties", () => {
    const beams = trace(buildScene(complexDoc));
    const keys = beams.map(sortKey);
    // Compare against a numeric sort of the same key parts (string sort would
    // misorder multi-digit numbers).
    const sorted = [...beams].sort((a, b) => {
      const ka = sortKey(a).split(":").map(Number);
      const kb = sortKey(b).split(":").map(Number);
      return ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2];
    });
    expect(keys).toEqual(sorted.map(sortKey));
    // Strict total order: no two beams share a key.
    expect(new Set(keys).size).toBe(keys.length);
    // finishSeq is strictly increasing within each (channel, spawn) group.
    for (let i = 1; i < beams.length; i++) {
      const prev = beams[i - 1];
      const cur = beams[i];
      const sameGroup =
        prev.channel === cur.channel && prev.id.split(":").pop() === cur.id.split(":").pop();
      if (sameGroup) {
        expect(cur.finishSeq).toBeGreaterThan(prev.finishSeq);
      }
    }
  });

  it("resolves splitter ties deterministically (same ids, distinct finishSeq)", () => {
    const beams = trace(buildScene(complexDoc));
    // The splitter forks: at least one (channel, spawnIndex) pair appears
    // twice in the output.
    const ids = beams.map((b) => b.id);
    expect(new Set(ids).size).toBeLessThan(ids.length);
    // Every duplicated id still has a unique (id, finishSeq) pair.
    const pairs = beams.map((b) => `${b.id}#${b.finishSeq}`);
    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it("is insensitive to scene rebuild order (fresh buildScene each time)", () => {
    // Build the scene three times from the same document; traces must match.
    const results = [0, 1, 2].map(() => JSON.stringify(trace(buildScene(complexDoc))));
    expect(results[0]).toBe(results[1]);
    expect(results[1]).toBe(results[2]);
  });
});
