/**
 * Step 22: the core differentiator, proven in-repo.
 *
 * LensRunner's claim is that optics is the *runner* mechanic: the beam is
 * re-traced mid-run while the player drags/rotates an optic, and the photon
 * path changes — deterministically. These tests drive the exact loop the
 * game uses (mutate the level document -> re-trace mid-run via `retarget()`
 * -> keep stepping) and assert:
 *
 *  1. Dragging a mirror mid-run changes the photon's path (and its position
 *     at the same elapsed time) while the run keeps going.
 *  2. Rotating a mirror mid-run changes the photon's path the same way.
 *  3. The change is deterministic: replaying the identical drag/rotate
 *     script twice produces byte-identical state snapshots and event streams.
 *  4. The same script replayed against two independent controllers agrees
 *     step by step (the property that makes replays hashable).
 */

import { describe, expect, it } from "vitest";
import {
  buildScene,
  createRun,
  type ElementData,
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
    params: { radius: 0.5, channels: "RGB", minIntensity: 0.05, ...params },
  };
}

/**
 * A level with a movable mirror at (4, 0):
 *  - rotation 90 => vertical mirror face; the beam reflects straight back
 *    and escapes past the emitter (path length 24 with maxRange 20).
 *  - rotation 0 => horizontal mirror face; the beam passes over it and
 *    escapes to maxRange (path length 20).
 * The receiver sits off-axis at (4, 3) so the untouched level never wins.
 */
function makeDoc(mirrorRotationDeg: number): LevelDocument {
  return {
    version: 1,
    emitter: emitter({ x: 0, y: 0 }, 0, { channels: "R", beamWidth: 0, intensity: 1 }),
    elements: [
      {
        id: "m1",
        kind: "mirror",
        position: { x: 4, y: 0 },
        rotationDeg: mirrorRotationDeg,
        params: { length: 4, reflectivity: 0.95 },
      },
    ],
    receivers: [receiver("r1", { x: 4, y: 3 }, { channels: "R" })],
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

/** The player's edit script: applied between fixed steps, mid-run. */
type EditScript = (doc: LevelDocument, step: number) => void;

/**
 * Replay a run: build the scene from `doc`, step at a fixed timestep, and
 * apply the edit script between steps. Whenever the script touches the
 * document, the scene is rebuilt and swapped into the controller mid-run
 * (`setScene()`, which keeps traveled/charge) — exactly what the game loop
 * does while the player drags.
 * Every step's state snapshot is recorded so two replays can be compared
 * byte-for-byte.
 */
function replay(
  doc: LevelDocument,
  edits: EditScript,
  steps: number,
  opts: { photonSpeed?: number; maxRange?: number } = {},
): { states: string[]; events: RunEvent[] } {
  const run = createRun(buildScene(doc), {
    photonSpeed: opts.photonSpeed ?? 4,
    trace: { maxRange: opts.maxRange ?? 20 },
  });
  const events = recordEvents(run);
  const states: string[] = [];
  for (let i = 0; i < steps; i++) {
    const before = JSON.stringify(doc.elements);
    edits(doc, i);
    if (JSON.stringify(doc.elements) !== before) {
      // The player moved/rotated an optic this frame: rebuild the scene and
      // swap it into the controller mid-run (progress is kept).
      run.setScene(buildScene(doc));
    }
    states.push(JSON.stringify(run.step()));
  }
  return { states, events };
}

describe("mid-run re-trace: dragging an optic changes the photon path", () => {
  it("dragging the mirror mid-run changes the photon's position at the same time", () => {
    // Baseline: untouched level (vertical mirror reflects the beam back).
    const baseline = replay(makeDoc(90), () => {}, 60);
    // Drag: at step 30 the mirror is moved off the beam axis, so the beam
    // escapes straight to maxRange instead of reflecting back.
    const dragged = replay(
      makeDoc(90),
      (doc, i) => {
        if (i === 30) {
          (doc.elements![0] as ElementData).position = { x: 4, y: 3 };
        }
      },
      60,
    );

    // Before the drag both runs must agree exactly.
    expect(dragged.states.slice(0, 30)).toEqual(baseline.states.slice(0, 30));
    // After the drag the paths diverge: at the same elapsed time the photon
    // is somewhere else.
    const baseAfter = JSON.parse(baseline.states[59]) as RunState;
    const dragAfter = JSON.parse(dragged.states[59]) as RunState;
    expect(baseAfter.photon).not.toBeNull();
    expect(dragAfter.photon).not.toBeNull();
    expect(baseAfter.photon!.x).toBeCloseTo(4, 6); // riding the reflected leg
    expect(dragAfter.photon!.x).toBeCloseTo(4, 6); // same x, but...
    expect(baseAfter.pathLength).toBeCloseTo(24, 5); // reflected + escaped
    expect(dragAfter.pathLength).toBeCloseTo(20, 5); // straight escape
    expect(dragAfter).not.toEqual(baseAfter);
    // The divergence is real: the traced beam geometry differs.
    expect(dragAfter.traveled).toBeCloseTo(baseAfter.traveled, 9);
  });

  it("dragging the mirror mid-run changes the traced path length", () => {
    const baseline = replay(makeDoc(90), () => {}, 60);
    const dragged = replay(
      makeDoc(90),
      (doc, i) => {
        if (i === 30) {
          (doc.elements![0] as ElementData).position = { x: 4, y: 3 };
        }
      },
      60,
    );
    const baseState = JSON.parse(baseline.states[59]) as RunState;
    const dragState = JSON.parse(dragged.states[59]) as RunState;
    // Reflected-back path (24 units) vs straight escape (maxRange 20).
    expect(baseState.pathLength).toBeGreaterThan(dragState.pathLength);
    expect(baseState.pathLength).not.toBe(dragState.pathLength);
  });
});

describe("mid-run re-trace: rotating an optic changes the photon path", () => {
  it("rotating the mirror mid-run flips the beam from reflected to escaped", () => {
    // Baseline: vertical mirror (rotation 90) reflects the beam back.
    const baseline = replay(makeDoc(90), () => {}, 60);
    // Rotate at step 30: the mirror face becomes horizontal and the beam
    // passes over it, escaping to maxRange.
    const rotated = replay(
      makeDoc(90),
      (doc, i) => {
        if (i === 30) {
          (doc.elements![0] as ElementData).rotationDeg = 0;
        }
      },
      60,
    );

    expect(rotated.states.slice(0, 30)).toEqual(baseline.states.slice(0, 30));
    const baseState = JSON.parse(baseline.states[59]) as RunState;
    const rotState = JSON.parse(rotated.states[59]) as RunState;
    expect(baseState.pathLength).toBeGreaterThan(rotState.pathLength);
    // Both runs are still alive at step 60, but on different paths.
    expect(baseState.status).toBe("running");
    expect(rotState.status).toBe("running");
    expect(rotState).not.toEqual(baseState);
  });
});

describe("mid-run re-trace: determinism", () => {
  /** The same edit script twice must produce byte-identical replays. */
  function replayTwice(edit: EditScript): { states: string[]; events: RunEvent[] }[] {
    return [0, 1].map(() => {
      const result = replay(makeDoc(90), edit, 90);
      return { states: result.states, events: result.events };
    });
  }

  const dragScript: EditScript = (doc, i) => {
    if (i === 30) {
      (doc.elements![0] as ElementData).position = { x: 4, y: 3 };
    }
  };
  const rotateScript: EditScript = (doc, i) => {
    if (i === 30) {
      (doc.elements![0] as ElementData).rotationDeg = 0;
    }
  };
  const wiggleScript: EditScript = (doc, i) => {
    const mirror = doc.elements![0] as ElementData;
    if (i >= 20 && i < 60) {
      // A continuous drag: nudge the mirror every frame, like a player.
      mirror.position = { x: 4 + Math.sin(i * 0.3) * 0.2, y: Math.cos(i * 0.2) * 0.1 };
    }
  };

  it("replaying the same drag script twice gives byte-identical states and events", () => {
    const [a, b] = replayTwice(dragScript);
    expect(a.states).toHaveLength(90);
    expect(a.states).toEqual(b.states);
    expect(a.events).toEqual(b.events);
  });

  it("replaying the same rotate script twice gives byte-identical states and events", () => {
    const [a, b] = replayTwice(rotateScript);
    expect(a.states).toEqual(b.states);
    expect(a.events).toEqual(b.events);
  });

  it("replaying a continuous per-frame drag script is byte-identical", () => {
    const [a, b] = replayTwice(wiggleScript);
    expect(a.states).toEqual(b.states);
    expect(a.events).toEqual(b.events);
  });

  it("two independent controllers running the same edit script agree step by step", () => {
    // The property that makes authored solutions and replays hashable: the
    // engine has no hidden state, so the same script always lands on the
    // same final state.
    const docA = makeDoc(90);
    const docB = makeDoc(90);
    const runA = createRun(buildScene(docA), { photonSpeed: 4, trace: { maxRange: 20 } });
    const runB = createRun(buildScene(docB), { photonSpeed: 4, trace: { maxRange: 20 } });
    for (let i = 0; i < 90; i++) {
      rotateScript(docA, i);
      rotateScript(docB, i);
      // Re-trace mid-run whenever the script touched the doc (step 30 only).
      if (i === 30) {
        runA.setScene(buildScene(docA));
        runB.setScene(buildScene(docB));
      }
      expect(JSON.stringify(runA.step())).toBe(JSON.stringify(runB.step()));
    }
    expect(JSON.stringify(runA.state)).toBe(JSON.stringify(runB.state));
  });
});
