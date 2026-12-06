/**
 * Step 8: run simulation tests.
 *
 * The photon rides the traced beam polyline at a fixed timestep. These tests
 * cover: winning by locking receivers, dying on beam break, dying on
 * sub-threshold energy, charging at focal points, receiver channel/intensity
 * keys, retargeting, and — the headline requirement — determinism: replaying
 * the same seed twice produces byte-identical state and event streams.
 */

import { describe, expect, it } from "vitest";
import {
  buildScene,
  createRun,
  type LevelDocument,
  type RunEvent,
  type RunState,
  type Vec2,
} from "@lensrunner/core";

function emitter(position: Vec2, rotationDeg = 0, params: Record<string, unknown> = {}) {
  return { id: "src", kind: "emitter" as const, position, rotationDeg, params };
}

function receiver(id: string, position: Vec2, params: Record<string, unknown> = {}) {
  return {
    id,
    kind: "receiver" as const,
    position,
    rotationDeg: 0,
    params: { radius: 0.5, channels: "RGB", minIntensity: 0.1, ...params },
  };
}

/** Record every event a controller emits, in order. */
function recordEvents(run: ReturnType<typeof createRun>): RunEvent[] {
  const events: RunEvent[] = [];
  for (const kind of ["photonDied", "receiverLocked", "focusCharged", "runEnd"] as const) {
    run.on(kind, (event) => events.push(event));
  }
  return events;
}

/** A straight run to a receiver: emitter (0,0) -> receiver (6,0). */
const straightDoc: LevelDocument = {
  version: 1,
  emitter: emitter({ x: 0, y: 0 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
  receivers: [receiver("r1", { x: 6, y: 0 }, { channels: "R" })],
};

describe("run simulation: winning", () => {
  it("locks the receiver and wins when the photon reaches the end of the path", () => {
    const run = createRun(buildScene(straightDoc), { photonSpeed: 4 });
    const events = recordEvents(run);
    // Path length 6 at speed 4 => 1.5 s => 90 fixed steps at 1/60.
    const state = run.advance(90);
    expect(state.status).toBe("won");
    expect(state.deathReason).toBeNull();
    expect(state.receivers["r1"].locked).toBe(true);
    expect(state.time).toBeCloseTo(1.5, 9);
    expect(events).toContainEqual({ type: "receiverLocked", receiverId: "r1" });
    expect(events).toContainEqual({ type: "runEnd", status: "won" });
    expect(state.score).toBeGreaterThan(0);
  });

  it("the photon travels the polyline: position advances with time", () => {
    const run = createRun(buildScene(straightDoc), { photonSpeed: 4 });
    const s30 = run.advance(30); // 0.5 s => 2 units
    expect(s30.photon).toEqual({ x: 2, y: 0 });
    expect(s30.traveled).toBeCloseTo(2, 9);
    expect(s30.beamIntensity).toBeCloseTo(1, 9);
    const s60 = run.advance(30); // 1.0 s => 4 units
    expect(s60.photon!.x).toBeCloseTo(4, 9);
    expect(s60.photon!.y).toBeCloseTo(0, 9);
  });

  it("a fanned beam rides the center ray (path starts at the emitter origin)", () => {
    const doc: LevelDocument = {
      version: 1,
      emitter: emitter({ x: 0, y: 0 }, 0, { channels: "R", beamWidth: 0.4, intensity: 1 }),
      receivers: [receiver("r1", { x: 6, y: 0 }, { channels: "R" })],
    };
    const run = createRun(buildScene(doc), { photonSpeed: 4 });
    const state = run.advance(120);
    expect(state.status).toBe("won");
    // The center ray is exactly on the axis, so the photon stays at y=0.
    expect(state.photon).toBeNull(); // run over
    expect(run.beams.length).toBe(3); // three fan rays
  });
});

describe("run simulation: death", () => {
  it("dies with beam-break when the path ends without locking every receiver", () => {
    const doc: LevelDocument = {
      version: 1,
      emitter: emitter({ x: 0, y: 0 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
      // No receiver: the beam escapes and the run cannot complete.
    };
    const run = createRun(buildScene(doc), { photonSpeed: 4, trace: { maxRange: 20 } });
    const events = recordEvents(run);
    // Path length 20 at speed 4 => 5 s => 300 fixed steps at 1/60.
    const state = run.advance(300);
    expect(state.status).toBe("died");
    expect(state.deathReason).toBe("beam-break");
    expect(events).toContainEqual({ type: "photonDied", reason: "beam-break" });
    expect(events).toContainEqual({ type: "runEnd", status: "died" });
  });

  it("dies with sub-threshold when the beam dims below the floor mid-path", () => {
    // A mirror with reflectivity 0.05 sends the beam back at 5% intensity.
    // With minBeamIntensity 0.6 the photon dies on the return leg, before the
    // intensity floor of the tracer (1e-4) would have absorbed the beam.
    const doc: LevelDocument = {
      version: 1,
      emitter: emitter({ x: 0, y: 0 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
      elements: [
        {
          id: "m1",
          kind: "mirror",
          position: { x: 4, y: 0 },
          rotationDeg: 90, // vertical mirror; beam reflects back
          params: { length: 4, reflectivity: 0.05 },
        },
      ],
    };
    const run = createRun(buildScene(doc), {
      photonSpeed: 4,
      minBeamIntensity: 0.6,
    });
    const events = recordEvents(run);
    const state = run.advance(120);
    expect(state.status).toBe("died");
    expect(state.deathReason).toBe("sub-threshold");
    expect(events).toContainEqual({ type: "photonDied", reason: "sub-threshold" });
  });

  it("dies with beam-break when an absorber cuts the path short", () => {
    const doc: LevelDocument = {
      version: 1,
      emitter: emitter({ x: 0, y: 0 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
      elements: [
        {
          id: "a1",
          kind: "absorber",
          position: { x: 3, y: 0 },
          rotationDeg: 90,
          params: { length: 2 },
        },
      ],
      receivers: [receiver("r1", { x: 6, y: 0 }, { channels: "R" })],
    };
    const run = createRun(buildScene(doc), { photonSpeed: 4 });
    const state = run.advance(120);
    expect(state.status).toBe("died");
    expect(state.deathReason).toBe("beam-break");
    // The receiver was never reached, so it never locked.
    expect(state.receivers["r1"].locked).toBe(false);
  });
});

describe("run simulation: receiver keys", () => {
  it("does not lock a receiver whose channel does not match the beam", () => {
    const doc: LevelDocument = {
      version: 1,
      emitter: emitter({ x: 0, y: 0 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
      receivers: [receiver("r1", { x: 6, y: 0 }, { channels: "B" })],
    };
    const run = createRun(buildScene(doc), { photonSpeed: 4, trace: { maxRange: 20 } });
    // Path length 20 at speed 4 => 300 fixed steps.
    const state = run.advance(300);
    expect(state.status).toBe("died");
    expect(state.receivers["r1"].locked).toBe(false);
  });

  it("does not lock a receiver whose minIntensity exceeds the beam intensity", () => {
    // Splitter halves the beam to 0.5; the receiver demands 0.9.
    const doc: LevelDocument = {
      version: 1,
      emitter: emitter({ x: 0, y: 0 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
      elements: [
        {
          id: "s1",
          kind: "splitter",
          position: { x: 3, y: 0 },
          rotationDeg: 90,
          params: { length: 2, splitRatio: 0.5 },
        },
      ],
      receivers: [receiver("r1", { x: 6, y: 0 }, { channels: "R", minIntensity: 0.9 })],
    };
    const run = createRun(buildScene(doc), { photonSpeed: 4, trace: { maxRange: 20 } });
    const state = run.advance(120);
    expect(state.status).toBe("died");
    expect(state.receivers["r1"].locked).toBe(false);
  });
});

describe("run simulation: focus charge", () => {
  // Emitter (-2, 0.5) -> convex lens f=2 at origin: the refracted ray passes
  // within ~0.01 of the focal point (2, 0), well inside the charge radius.
  const focusDoc: LevelDocument = {
    version: 1,
    emitter: emitter({ x: -2, y: 0.5 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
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

  it("charges while passing near a lens focal point and fires focusCharged", () => {
    const run = createRun(buildScene(focusDoc), {
      photonSpeed: 4,
      chargeRadius: 0.3,
      chargeRate: 100, // fast charge so a brief pass fills it
      trace: { maxRange: 20 },
    });
    const events = recordEvents(run);
    // The path ends at maxRange 20 (~22 units of travel): 22/4 = 5.5 s => 330
    // fixed steps at 1/60; step a few extra to be safe.
    const state = run.advance(340);
    // The photon passes the focal point around t=1 s and charge fills at
    // chargeRate 100/s; it then decays away from the focus, so assert the
    // event fired rather than the final charge value.
    expect(events).toContainEqual({ type: "focusCharged" });
    // No receivers in the level: the run still ends in beam-break.
    expect(state.status).toBe("died");
    expect(state.deathReason).toBe("beam-break");
  });

  it("charge peaks while near the focal point and decays afterwards", () => {
    const run = createRun(buildScene(focusDoc), {
      photonSpeed: 4,
      chargeRadius: 0.3,
      chargeRate: 100,
      trace: { maxRange: 20 },
    });
    // The focal point (2, 0) is reached at ~1 s => ~60 fixed steps.
    const atFocus = run.advance(60);
    expect(atFocus.charge).toBe(1);
    // Well past the focus the charge has decayed back toward 0.
    const later = run.advance(240);
    expect(later.charge).toBeLessThan(1);
  });

  it("charge decays when the photon is away from any focal point", () => {
    const run = createRun(buildScene(straightDoc), {
      photonSpeed: 4,
      chargeRadius: 0.3,
      chargeRate: 100,
    });
    // No lenses in the scene: charge stays 0 the whole run.
    const state = run.advance(30);
    expect(state.charge).toBe(0);
  });
});

describe("run simulation: retarget and reset", () => {
  it("retarget keeps progress and re-traces the path", () => {
    const run = createRun(buildScene(straightDoc), { photonSpeed: 4 });
    run.advance(30); // traveled = 2
    run.retarget();
    const state = run.state;
    expect(state.traveled).toBeCloseTo(2, 9);
    expect(state.status).toBe("running");
    expect(state.pathLength).toBeCloseTo(6, 9);
  });

  it("reset restarts the run from the emitter", () => {
    const run = createRun(buildScene(straightDoc), { photonSpeed: 4 });
    run.advance(120); // wins
    expect(run.state.status).toBe("won");
    run.reset();
    const state = run.state;
    expect(state.status).toBe("running");
    expect(state.time).toBe(0);
    expect(state.traveled).toBe(0);
    expect(state.charge).toBe(0);
    expect(state.receivers["r1"].locked).toBe(false);
  });
});

describe("run simulation: determinism", () => {
  /**
   * Replay the same seed twice: two controllers built from the same scene and
   * options, stepped in lockstep, must produce byte-identical state snapshots
   * at every step and identical event streams.
   */
  function replay(seed: number): { states: string[]; events: RunEvent[] } {
    void seed; // the simulation is RNG-free; the seed exists for future use
    const doc: LevelDocument = {
      version: 1,
      emitter: emitter({ x: -6, y: 0 }, 0, { channels: "RGB", beamWidth: 0.4, intensity: 1 }),
      elements: [
        {
          id: "s1",
          kind: "splitter",
          position: { x: -3, y: 0 },
          rotationDeg: 90,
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
          rotationDeg: 0,
          params: { length: 4, reflectivity: 0.9 },
        },
      ],
      receivers: [receiver("r1", { x: 6, y: 0 }, { channels: "RGB", minIntensity: 0.05 })],
    };
    const run = createRun(buildScene(doc), { seed, photonSpeed: 4, trace: { maxRange: 50 } });
    const events = recordEvents(run);
    const states: string[] = [];
    for (let i = 0; i < 300; i++) {
      states.push(JSON.stringify(run.step()));
    }
    return { states, events };
  }

  it("replaying the same seed twice gives byte-identical states and events", () => {
    const a = replay(12345);
    const b = replay(12345);
    expect(a.states).toHaveLength(300);
    expect(a.states).toEqual(b.states);
    expect(a.events).toEqual(b.events);
  });

  it("the run reaches a terminal state deterministically", () => {
    const a = replay(12345);
    const lastA = JSON.parse(a.states[a.states.length - 1]) as RunState;
    const lastB = JSON.parse(replay(12345).states[299]) as RunState;
    expect(lastA).toEqual(lastB);
    expect(["won", "died"]).toContain(lastA.status);
  });

  it("two controllers on the same scene agree step by step", () => {
    const runA = createRun(buildScene(straightDoc), { photonSpeed: 4 });
    const runB = createRun(buildScene(straightDoc), { photonSpeed: 4 });
    for (let i = 0; i < 120; i++) {
      expect(JSON.stringify(runA.step())).toBe(JSON.stringify(runB.step()));
    }
    expect(runA.state.status).toBe("won");
    expect(runB.state.status).toBe("won");
  });
});
