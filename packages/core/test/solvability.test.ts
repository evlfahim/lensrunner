/**
 * Step 9: solvability harness tests.
 *
 * Every shipped level file must satisfy two assertions:
 *  1. Applying its authored solution locks every receiver (the run wins).
 *  2. The untouched level does not accidentally complete (the run dies).
 *
 * This suite runs over every file in `packages/core/src/levels/*.json` via
 * the LEVEL_FILES registry, plus unit tests for the harness itself
 * (applySolution semantics, schema gate, failure reporting).
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  LEVEL_FILES,
  LEVEL_IDS,
  applySolution,
  checkLevelSolvability,
  parseLevelFile,
  validateLevelFile,
  type LevelFile,
} from "@lensrunner/core";

const LEVELS_DIR = fileURLToPath(new URL("../src/levels", import.meta.url));

/** Load every *.json level file from disk (the shipped campaign). */
function loadLevelFiles(): Array<{ file: string; doc: unknown }> {
  return readdirSync(LEVELS_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((file) => ({
      file,
      doc: JSON.parse(readFileSync(join(LEVELS_DIR, file), "utf8")) as unknown,
    }));
}

const levelFiles = loadLevelFiles();

// ---------------------------------------------------------------------------
// Every shipped level file passes the solvability harness
// ---------------------------------------------------------------------------

describe("solvability: every level file", () => {
  it("ships at least one level", () => {
    expect(levelFiles.length).toBeGreaterThan(0);
  });

  it("LEVEL_FILES registry matches the files on disk", () => {
    expect(LEVEL_FILES.length).toBe(levelFiles.length);
    const byId = new Map(levelFiles.map((l) => [(l.doc as { id: string }).id, l.doc]));
    expect(LEVEL_FILES.length).toBe(byId.size);
    for (const doc of LEVEL_FILES) {
      const id = (doc as { id: string }).id;
      expect(byId.has(id), `registry id ${id} missing on disk`).toBe(true);
      expect(doc).toEqual(byId.get(id));
    }
  });

  it.each(levelFiles.map((l) => [l.file, l.doc] as const))(
    "%s: authored solution wins and untouched level does not complete",
    (_file, doc) => {
      const report = checkLevelSolvability(doc);
      expect(report.issues, report.issues.join("\n")).toEqual([]);
      expect(report.ok).toBe(true);
      // The solution run must have won with every receiver locked.
      expect(report.solutionState?.status).toBe("won");
      const solutionReceivers = report.solutionState
        ? Object.values(report.solutionState.receivers)
        : [];
      expect(solutionReceivers.length).toBeGreaterThan(0);
      for (const state of solutionReceivers) {
        expect(state.locked).toBe(true);
      }
      // The untouched run must NOT have won.
      expect(report.untouchedState?.status).not.toBe("won");
    },
  );
});

// ---------------------------------------------------------------------------
// Schema gate
// ---------------------------------------------------------------------------

describe("solvability: schema gate", () => {
  it("rejects a document missing required fields", () => {
    const report = checkLevelSolvability({ version: 1 });
    expect(report.ok).toBe(false);
    expect(report.issues.length).toBeGreaterThan(0);
    expect(report.solutionState).toBeNull();
    expect(report.untouchedState).toBeNull();
  });

  it("rejects a wrong schema version", () => {
    const doc = JSON.parse(JSON.stringify(levelFiles[0].doc)) as Record<string, unknown>;
    doc.version = 2;
    const result = validateLevelFile(doc);
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.path === "version")).toBe(true);
  });

  it("rejects a malformed solution move", () => {
    const doc = JSON.parse(JSON.stringify(levelFiles[0].doc)) as Record<string, unknown>;
    (doc.solution as { moves: unknown[] }).moves = [{ op: "fly", id: "m1" }];
    const report = checkLevelSolvability(doc);
    expect(report.ok).toBe(false);
    expect(report.issues.some((i) => i.includes("solution.moves[0]"))).toBe(true);
  });

  it("parseLevelFile throws with a readable message for bad input", () => {
    expect(() => parseLevelFile({ nope: true })).toThrow(/invalid level file/);
  });

  it("parseLevelFile returns the typed document for a valid level", () => {
    const level = parseLevelFile(levelFiles[0].doc);
    expect(level.id).toBe((levelFiles[0].doc as { id: string }).id);
    expect(LEVEL_IDS).toContain(level.id);
    expect(level.hints.length).toBe(3);
    expect(level.solution.moves.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// applySolution semantics
// ---------------------------------------------------------------------------

describe("solvability: applySolution", () => {
  const base: LevelFile = {
    version: 1,
    id: "unit/test",
    name: "Unit",
    emitter: {
      id: "src",
      kind: "emitter",
      position: { x: 0, y: 0 },
      rotationDeg: 0,
      params: { beamWidth: 0, intensity: 1, channels: "R" },
    },
    elements: [
      {
        id: "m1",
        kind: "mirror",
        position: { x: 2, y: 3 },
        rotationDeg: 0,
        params: { length: 2, reflectivity: 0.95 },
      },
    ],
    receivers: [],
    hints: ["a", "b", "c"],
    solution: { moves: [] },
  };

  it("does not mutate the input document", () => {
    const before = JSON.stringify(base);
    applySolution(base, [
      { op: "move", id: "m1", position: { x: 9, y: 9 } },
      { op: "rotate", id: "m1", rotationDeg: 45 },
    ]);
    expect(JSON.stringify(base)).toBe(before);
  });

  it("move and rotate update position/rotation", () => {
    const out = applySolution(base, [
      { op: "move", id: "m1", position: { x: 9, y: 9 } },
      { op: "rotate", id: "m1", rotationDeg: 45 },
    ]);
    const m1 = out.elements.find((el) => el.id === "m1")!;
    expect(m1.position).toEqual({ x: 9, y: 9 });
    expect(m1.rotationDeg).toBe(45);
  });

  it("place adds a new element and replaces an existing one", () => {
    const placed = applySolution(base, [
      {
        op: "place",
        id: "l1",
        element: {
          id: "l1",
          kind: "lens",
          position: { x: 4, y: 0 },
          rotationDeg: 0,
          params: { focalLength: 2, aperture: 1.2, shape: "convex" },
        },
      },
      {
        op: "place",
        id: "m1",
        element: {
          id: "m1",
          kind: "mirror",
          position: { x: 0, y: 0 },
          rotationDeg: 90,
          params: { length: 4, reflectivity: 1 },
        },
      },
    ]);
    expect(placed.elements.some((el) => el.id === "l1")).toBe(true);
    const m1 = placed.elements.filter((el) => el.id === "m1");
    expect(m1.length).toBe(1);
    expect(m1[0].rotationDeg).toBe(90);
  });

  it("place routes receiver-kind elements into the receivers list", () => {
    const out = applySolution(base, [
      {
        op: "place",
        id: "rx1",
        element: {
          id: "rx1",
          kind: "receiver",
          position: { x: 8, y: 0 },
          rotationDeg: 0,
          params: { radius: 0.5, channels: "R", minIntensity: 0.1 },
        },
      },
    ]);
    expect(out.receivers.some((el) => el.id === "rx1")).toBe(true);
    expect(out.elements.some((el) => el.id === "rx1")).toBe(false);
  });

  it("remove deletes an element; removing a missing id is a no-op", () => {
    const out = applySolution(base, [
      { op: "remove", id: "m1" },
      { op: "remove", id: "ghost" },
    ]);
    expect(out.elements.length).toBe(0);
  });

  it("throws when move/rotate reference an unknown element", () => {
    expect(() =>
      applySolution(base, [{ op: "move", id: "ghost", position: { x: 0, y: 0 } }]),
    ).toThrow(/unknown element id: ghost/);
    expect(() => applySolution(base, [{ op: "rotate", id: "ghost", rotationDeg: 10 }])).toThrow(
      /unknown element id: ghost/,
    );
  });
});

// ---------------------------------------------------------------------------
// Failure reporting
// ---------------------------------------------------------------------------

describe("solvability: failure reporting", () => {
  it("reports an accidental self-solving level", () => {
    // A receiver directly in the beam: the untouched level wins by itself.
    const doc: LevelFile = {
      version: 1,
      id: "unit/accidental",
      name: "Accidental",
      emitter: {
        id: "src",
        kind: "emitter",
        position: { x: 0, y: 0 },
        rotationDeg: 0,
        params: { beamWidth: 0, intensity: 1, channels: "R" },
      },
      elements: [],
      receivers: [
        {
          id: "rx1",
          kind: "receiver",
          position: { x: 5, y: 0 },
          rotationDeg: 0,
          params: { radius: 0.6, channels: "R", minIntensity: 0.1 },
        },
      ],
      hints: ["a", "b", "c"],
      solution: { moves: [] },
    };
    const report = checkLevelSolvability(doc);
    expect(report.ok).toBe(false);
    expect(report.issues.some((i) => i.includes("accidentally"))).toBe(true);
    expect(report.untouchedState?.status).toBe("won");
  });

  it("reports a solution that does not win", () => {
    const doc = JSON.parse(JSON.stringify(levelFiles[0].doc)) as LevelFile;
    doc.solution.moves = []; // no moves: the untouched state cannot win
    const report = checkLevelSolvability(doc);
    expect(report.ok).toBe(false);
    expect(report.issues.some((i) => i.includes("authored solution did not win"))).toBe(true);
  });

  it("reports a solution referencing an unknown element", () => {
    const doc = JSON.parse(JSON.stringify(levelFiles[0].doc)) as LevelFile;
    doc.solution.moves = [{ op: "move", id: "ghost", position: { x: 1, y: 1 } }];
    const report = checkLevelSolvability(doc);
    expect(report.ok).toBe(false);
    expect(report.issues.some((i) => i.includes("unknown element id: ghost"))).toBe(true);
  });
});
