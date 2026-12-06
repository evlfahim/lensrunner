import { it } from "vitest";
import { buildScene, trace, type LevelDocument } from "@lensrunner/core";

function emitter(position: { x: number; y: number }, rotationDeg = 0, params: Record<string, unknown> = {}) {
  return { id: "src", kind: "emitter" as const, position, rotationDeg, params };
}

function dump(name: string, doc: LevelDocument, opts = {}) {
  const beams = trace(buildScene(doc), opts);
  console.log(`\n===== ${name} =====`);
  for (const b of beams) {
    console.log(
      JSON.stringify({
        id: b.id,
        ch: b.channel,
        end: b.end,
        depth: b.depth,
        intensity: Number(b.intensity.toFixed(6)),
        receiverId: b.receiverId,
        points: b.points.map((p) => [Number(p.x.toFixed(6)), Number(p.y.toFixed(6))]),
      }),
    );
  }
}

it("debug outputs", () => {
  // Mirror
  dump("mirror", {
    version: 1,
    emitter: emitter({ x: 0, y: 0 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
    elements: [
      { id: "m1", kind: "mirror", position: { x: 4, y: 0 }, rotationDeg: 45, params: { length: 4, reflectivity: 0.8 } },
    ],
  });

  // Lens
  dump("lens", {
    version: 1,
    emitter: emitter({ x: -2, y: 2 }, 45, { channels: "R", beamWidth: 0, intensity: 1 }),
    elements: [
      { id: "l1", kind: "lens", position: { x: 0, y: 0 }, rotationDeg: 0, params: { focalLength: 2, aperture: 1.2, shape: "convex" } },
    ],
  });

  // Prism dispersion
  const prismParams = { vertices: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 2 }], index: 1.5 };
  dump("prism-dispersion", {
    version: 1,
    emitter: emitter({ x: -3, y: 0.5 }, 0, { channels: "RGB", beamWidth: 0, intensity: 1 }),
    elements: [{ id: "p1", kind: "prism", position: { x: 0, y: 0 }, rotationDeg: 0, params: prismParams }],
  });

  // Prism TIR
  dump("prism-tir", {
    version: 1,
    emitter: emitter({ x: -3, y: 1 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
    elements: [{ id: "p1", kind: "prism", position: { x: 0, y: 0 }, rotationDeg: 0, params: prismParams }],
  });

  // Splitter + receiver
  dump("splitter-receiver", {
    version: 1,
    emitter: emitter({ x: 0, y: 0 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
    elements: [
      { id: "s1", kind: "splitter", position: { x: 3, y: 0 }, rotationDeg: 90, params: { length: 2, splitRatio: 0.5 } },
      { id: "r1", kind: "receiver", position: { x: 6, y: 0 }, rotationDeg: 0, params: { radius: 0.5, channels: "R", minIntensity: 0.1 } },
      { id: "a1", kind: "absorber", position: { x: 3, y: 3 }, rotationDeg: 0, params: { length: 2 } },
    ],
  });

  // Parallel mirrors
  dump("parallel-mirrors", {
    version: 1,
    emitter: emitter({ x: 0, y: 0 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
    elements: [
      { id: "ma", kind: "mirror", position: { x: 2, y: 0 }, rotationDeg: 90, params: { length: 4, reflectivity: 1 } },
      { id: "mb", kind: "mirror", position: { x: 4, y: 0 }, rotationDeg: 90, params: { length: 4, reflectivity: 1 } },
    ],
  }, { maxBounces: 5 });
});