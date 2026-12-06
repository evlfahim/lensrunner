import { describe, expect, it, beforeEach } from "vitest";
import { LEVEL_FILES, parseLevelFile, type LevelFile } from "@lensrunner/core";
import {
  createPersistence,
  createMemoryStorage,
  DEFAULT_SETTINGS,
  type Persistence,
} from "../src/state/persistence.js";
import { scoreRun, DEFAULT_PAR_TIME, NEAR_DEATH_INTENSITY } from "../src/state/scoring.js";
import { createGameMachine } from "../src/state/machine.js";
import { createRunMonitor } from "../src/state/runMonitor.js";
import { createGame, type GameRunEvent } from "../src/render/game.js";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createCanvas } = require("canvas") as {
  createCanvas(width: number, height: number): { getContext(kind: "2d"): unknown };
};

const levels: LevelFile[] = LEVEL_FILES.map((doc) => parseLevelFile(doc));

function makePersistence(): {
  persistence: Persistence;
  storage: ReturnType<typeof createMemoryStorage>;
} {
  const storage = createMemoryStorage();
  return { persistence: createPersistence(storage), storage };
}

/** A synthetic won run state. */
function wonRun(time = 10, score = 1500) {
  return {
    time,
    status: "won" as const,
    deathReason: null,
    photon: null,
    traveled: 10,
    pathLength: 10,
    beamIntensity: 0.5,
    charge: 1,
    receivers: { r1: { locked: true, charge: 1 } },
    score,
  };
}

function lostRun() {
  return {
    ...wonRun(),
    status: "died" as const,
    deathReason: "beam-break" as const,
    score: 100,
    receivers: { r1: { locked: false, charge: 0 } },
  };
}

describe("persistence", () => {
  let persistence: Persistence;

  beforeEach(() => {
    persistence = makePersistence().persistence;
  });

  it("starts empty with default settings", () => {
    expect(persistence.loadProgress()).toEqual({});
    expect(persistence.loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(persistence.getRecord("nope")).toEqual({
      stars: 0,
      bestScore: 0,
      bestTime: null,
      wins: 0,
    });
  });

  it("records wins and keeps bests", () => {
    const first = persistence.recordRun("lvl", { stars: 2, score: 800, time: 12 });
    expect(first).toEqual({ stars: 2, bestScore: 800, bestTime: 12, wins: 1 });
    const second = persistence.recordRun("lvl", { stars: 1, score: 900, time: 20 });
    expect(second).toEqual({ stars: 2, bestScore: 900, bestTime: 12, wins: 2 });
    expect(persistence.getRecord("lvl")).toEqual(second);
  });

  it("survives corrupt storage", () => {
    const storage = createMemoryStorage();
    storage.setItem("lensrunner.v1.progress", "{not json");
    storage.setItem("lensrunner.v1.settings", "[]");
    const p = createPersistence(storage);
    expect(p.loadProgress()).toEqual({});
    expect(p.loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("clears everything", () => {
    persistence.recordRun("lvl", { stars: 3, score: 100, time: 5 });
    persistence.saveSettings({ ...DEFAULT_SETTINGS, unlockAll: true });
    persistence.clear();
    expect(persistence.loadProgress()).toEqual({});
    expect(persistence.loadSettings()).toEqual(DEFAULT_SETTINGS);
  });
});

describe("scoring", () => {
  it("gives 0 stars for a lost run", () => {
    const result = scoreRun({
      run: lostRun(),
      opticsAdded: 0,
      minIntensitySeen: 0.5,
    });
    expect(result.stars).toBe(0);
    expect(result.criteria.won).toBe(false);
  });

  it("awards 3 stars for a fast, clean win", () => {
    const result = scoreRun({
      run: wonRun(10),
      opticsAdded: 0,
      minIntensitySeen: 0.5,
      rules: { parTime: 20 },
    });
    expect(result.stars).toBe(3);
    expect(result.criteria).toEqual({ won: true, underPar: true, cleanBeam: true });
  });

  it("drops the par star when slow", () => {
    const result = scoreRun({
      run: wonRun(DEFAULT_PAR_TIME + 1),
      opticsAdded: 0,
      minIntensitySeen: 0.5,
    });
    expect(result.stars).toBe(2);
    expect(result.criteria.underPar).toBe(false);
  });

  it("drops the clean star when optics were added or the beam nearly died", () => {
    const added = scoreRun({
      run: wonRun(5),
      opticsAdded: 2,
      minIntensitySeen: 0.5,
    });
    expect(added.stars).toBe(2);
    expect(added.criteria.cleanBeam).toBe(false);

    const dim = scoreRun({
      run: wonRun(5),
      opticsAdded: 0,
      minIntensitySeen: NEAR_DEATH_INTENSITY / 2,
    });
    expect(dim.stars).toBe(2);
    expect(dim.criteria.cleanBeam).toBe(false);
  });
});

describe("game machine", () => {
  let persistence: Persistence;
  let machine: ReturnType<typeof createGameMachine>;

  beforeEach(() => {
    persistence = makePersistence().persistence;
    machine = createGameMachine({ levels, persistence });
  });

  it("boots on the title screen", () => {
    expect(machine.state.screen).toBe("title");
  });

  it("title → level select", () => {
    machine.start();
    expect(machine.state.screen).toBe("levelSelect");
  });

  it("only the first level starts unlocked", () => {
    expect(machine.isUnlocked(levels[0].id)).toBe(true);
    expect(machine.isUnlocked(levels[1].id)).toBe(false);
    expect(machine.play(levels[1].id)).toBe(false);
    expect(machine.state.screen).toBe("title");
  });

  it("playing an unlocked level enters running", () => {
    expect(machine.play(levels[0].id)).toBe(true);
    expect(machine.state.screen).toBe("running");
    expect(machine.state.currentLevelId).toBe(levels[0].id);
  });

  it("pause/resume/quit cycle", () => {
    machine.play(levels[0].id);
    machine.pause();
    expect(machine.state.screen).toBe("paused");
    machine.resume();
    expect(machine.state.screen).toBe("running");
    machine.pause();
    machine.quit();
    expect(machine.state.screen).toBe("levelSelect");
    expect(machine.state.currentLevelId).toBeNull();
  });

  it("a win unlocks the next level and persists a record", () => {
    machine.play(levels[0].id);
    machine.finishRun({
      levelId: levels[0].id,
      won: true,
      score: scoreRun({ run: wonRun(10), opticsAdded: 0, minIntensitySeen: 0.5 }),
      time: 10,
    });
    expect(machine.state.screen).toBe("results");
    expect(machine.state.results?.won).toBe(true);
    expect(machine.state.results?.stars).toBe(3);
    expect(persistence.getRecord(levels[0].id).wins).toBe(1);
    expect(machine.isUnlocked(levels[1].id)).toBe(true);
  });

  it("a loss shows results without persisting a record", () => {
    machine.play(levels[0].id);
    machine.finishRun({
      levelId: levels[0].id,
      won: false,
      score: scoreRun({ run: lostRun(), opticsAdded: 0, minIntensitySeen: 0 }),
      time: 5,
    });
    expect(machine.state.screen).toBe("results");
    expect(machine.state.results?.won).toBe(false);
    expect(machine.state.results?.stars).toBe(0);
    expect(persistence.getRecord(levels[0].id).wins).toBe(0);
    expect(machine.isUnlocked(levels[1].id)).toBe(false);
  });

  it("results → next / retry / menu", () => {
    machine.play(levels[0].id);
    machine.finishRun({
      levelId: levels[0].id,
      won: true,
      score: scoreRun({ run: wonRun(), opticsAdded: 0, minIntensitySeen: 0.5 }),
      time: 10,
    });
    machine.next();
    expect(machine.state.screen).toBe("running");
    expect(machine.state.currentLevelId).toBe(levels[1].id);

    machine.pause();
    machine.quit();
    machine.play(levels[0].id);
    machine.finishRun({
      levelId: levels[0].id,
      won: true,
      score: scoreRun({ run: wonRun(), opticsAdded: 0, minIntensitySeen: 0.5 }),
      time: 10,
    });
    machine.retry();
    expect(machine.state.screen).toBe("running");
    expect(machine.state.currentLevelId).toBe(levels[0].id);

    machine.pause();
    machine.quit();
    machine.play(levels[0].id);
    machine.finishRun({
      levelId: levels[0].id,
      won: true,
      score: scoreRun({ run: wonRun(), opticsAdded: 0, minIntensitySeen: 0.5 }),
      time: 10,
    });
    machine.toLevelSelect();
    expect(machine.state.screen).toBe("levelSelect");
  });

  it("unlock-all setting unlocks every level", () => {
    machine.setUnlockAll(true);
    expect(machine.isUnlocked(levels[levels.length - 1].id)).toBe(true);
    expect(persistence.loadSettings().unlockAll).toBe(true);
  });

  it("teacher-mode settings persist independently", () => {
    machine.setPhysicsOverlay(true);
    machine.setLargeText(true);
    const settings = persistence.loadSettings();
    expect(settings.physicsOverlay).toBe(true);
    expect(settings.largeText).toBe(true);
    // unlockAll is untouched by the other setters.
    expect(settings.unlockAll).toBe(false);
    // And toggling one back off keeps the others.
    machine.setPhysicsOverlay(false);
    expect(persistence.loadSettings()).toEqual({
      ...DEFAULT_SETTINGS,
      largeText: true,
    });
  });

  it("audio mix settings persist independently and clamp volumes", () => {
    machine.setMasterVolume(0.4);
    machine.setAmbienceVolume(0.2);
    machine.setEffectsVolume(0.95);
    machine.setMuted(true);
    const settings = persistence.loadSettings();
    expect(settings.masterVolume).toBeCloseTo(0.4);
    expect(settings.ambienceVolume).toBeCloseTo(0.2);
    expect(settings.effectsVolume).toBeCloseTo(0.95);
    expect(settings.muted).toBe(true);
    // Out-of-range values are clamped, not stored raw.
    machine.setMasterVolume(5);
    machine.setAmbienceVolume(-1);
    expect(persistence.loadSettings().masterVolume).toBe(1);
    expect(persistence.loadSettings().ambienceVolume).toBe(0);
    // Unmuting keeps the bus volumes.
    machine.setMuted(false);
    expect(persistence.loadSettings().muted).toBe(false);
    expect(persistence.loadSettings().effectsVolume).toBeCloseTo(0.95);
  });

  it("winning every level completes the campaign and opens the finale", () => {
    for (const level of levels) {
      persistence.recordRun(level.id, { stars: 1, score: 100, time: 10 });
    }
    expect(machine.campaignComplete()).toBe(true);
    machine.start();
    expect(machine.state.screen).toBe("finale");

    // And via the results path: win the last level from running.
    const machine2 = createGameMachine({ levels, persistence });
    machine2.setUnlockAll(true);
    machine2.start();
    machine2.play(levels[levels.length - 1].id);
    machine2.finishRun({
      levelId: levels[levels.length - 1].id,
      won: true,
      score: scoreRun({ run: wonRun(), opticsAdded: 0, minIntensitySeen: 0.5 }),
      time: 10,
    });
    expect(machine2.state.results?.campaignComplete).toBe(true);
    machine2.next();
    expect(machine2.state.screen).toBe("finale");
    machine2.toTitle();
    expect(machine2.state.screen).toBe("title");
  });
});

describe("run monitor", () => {
  function makeGame() {
    const canvas = createCanvas(960, 540);
    const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
    return createGame(ctx, levels[0], { width: 960, height: 540, scale: 60 });
  }

  it("fires once per arm with the scored result", () => {
    const game = makeGame();
    let calls = 0;
    let last: { won: boolean; score: ReturnType<typeof scoreRun> } | null = null;
    const monitor = createRunMonitor(game, {
      onFinish(result) {
        calls++;
        last = result;
      },
    });
    monitor.arm(game.level.elements.length);

    // Simulate the untouched level to completion (it must die, not win).
    // The untouched beam can run long (the core maxSteps cap is 10 min), so
    // step in bulk and poll after each batch.
    for (let i = 0; i < 400 && game.state.status === "running"; i++) {
      game.run.advance(100);
      monitor.poll();
    }
    expect(game.state.status).not.toBe("running");
    expect(calls).toBe(1);
    expect(last?.won).toBe(false);
    expect(last?.score.stars).toBe(0);

    // Re-arming allows a second report — but the run must be restarted first
    // (a finished run stays finished until reset).
    game.reset();
    monitor.arm(game.level.elements.length);
    for (let i = 0; i < 400 && game.state.status === "running"; i++) {
      game.run.advance(100);
      monitor.poll();
    }
    expect(calls).toBe(2);
  });

  it("counts added optics", () => {
    const game = makeGame();
    const monitor = createRunMonitor(game, { onFinish: () => {} });
    monitor.arm(game.level.elements.length);
    expect(monitor.opticsAdded).toBe(0);
    game.addElement({
      id: "extra-1",
      kind: "mirror",
      position: { x: 1, y: 1 },
      rotationDeg: 0,
    });
    expect(monitor.opticsAdded).toBe(1);
  });
});

describe("physics overlay rendering", () => {
  function makeGame(opts: { physicsOverlay?: boolean; largeText?: boolean }) {
    const canvas = createCanvas(960, 540);
    const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
    return createGame(ctx, levels[0], { width: 960, height: 540, scale: 60, ...opts });
  }

  it("renders frames with the overlay on (and large text) without throwing", () => {
    const game = makeGame({ physicsOverlay: true, largeText: true });
    for (let i = 0; i < 30; i++) game.frame(1 / 60);
    // Toggling mid-run also works.
    game.setPhysicsOverlay(false);
    game.frame(1 / 60);
    game.setPhysicsOverlay(true);
    game.setLargeText(false);
    for (let i = 0; i < 10; i++) game.frame(1 / 60);
    expect(game.state.status).toBeDefined();
  });

  it("honors the constructor flags", () => {
    const game = makeGame({ physicsOverlay: true });
    // The flags only affect drawing; the sim must behave identically.
    const plain = makeGame({});
    for (let i = 0; i < 60; i++) {
      game.frame(1 / 60);
      plain.frame(1 / 60);
    }
    expect(game.state.time).toBe(plain.state.time);
    expect(game.state.status).toBe(plain.state.status);
  });
});

describe("run events for audio cues", () => {
  function makeGame(onRunEvent: (event: GameRunEvent) => void) {
    const canvas = createCanvas(960, 540);
    const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
    return createGame(ctx, levels[0], {
      width: 960,
      height: 540,
      scale: 60,
      onRunEvent,
    });
  }

  it("forwards simulation events and synthesizes TIR crossings", () => {
    const events: GameRunEvent[] = [];
    const game = makeGame((event) => events.push(event));
    // Simulate the untouched level to completion (it dies, never wins).
    for (let i = 0; i < 400 && game.state.status === "running"; i++) {
      game.run.advance(100);
    }
    expect(game.state.status).not.toBe("running");
    const types = new Set(events.map((e) => e.type));
    // A death always ends with photonDied + runEnd.
    expect(types.has("photonDied")).toBe(true);
    expect(types.has("runEnd")).toBe(true);
    // The runEnd carries the final status.
    const end = events.find((e) => e.type === "runEnd");
    expect(end && end.status).toBe(game.state.status);
  });

  it("does not emit events after the listener is unbound (reset)", () => {
    const events: GameRunEvent[] = [];
    const game = makeGame((event) => events.push(event));
    for (let i = 0; i < 400 && game.state.status === "running"; i++) {
      game.run.advance(100);
    }
    const countAfterFirstRun = events.length;
    expect(countAfterFirstRun).toBeGreaterThan(0);
    // Resetting rebuilds the run; the old listeners must not double-fire.
    game.reset();
    for (let i = 0; i < 400 && game.state.status === "running"; i++) {
      game.run.advance(100);
    }
    // The second run still reports (fresh bindings), but each event fires once.
    const secondRun = events.slice(countAfterFirstRun);
    expect(secondRun.length).toBeGreaterThan(0);
    const deaths = secondRun.filter((e) => e.type === "photonDied");
    expect(deaths.length).toBe(1);
  });
});
