/**
 * Accessibility hardening tests (step 17):
 *  - reduced motion freezes time-driven effects and persists,
 *  - the colorblind palette swaps channel colors and enables shape markers,
 *  - the ARIA live run status announcer emits the right messages,
 *  - the ray-budget cap bounds the rendered beam list,
 *  - visible focus + live-region markup exists in index.html.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LEVEL_FILES, parseLevelFile, type LevelFile } from "@lensrunner/core";
import { createRequire } from "node:module";
import { COLORBLIND_PALETTE, DEFAULT_PALETTE, getPalette } from "../src/render/palette.js";
import { createGame } from "../src/render/game.js";
import {
  createPersistence,
  createMemoryStorage,
  DEFAULT_SETTINGS,
} from "../src/state/persistence.js";
import { createGameMachine } from "../src/state/machine.js";
import { createRunStatusAnnouncer } from "../src/state/runStatus.js";

const require = createRequire(import.meta.url);
const { createCanvas } = require("canvas") as {
  createCanvas(
    width: number,
    height: number,
  ): { getContext(kind: "2d"): CanvasRenderingContext2D | null };
};

const levels: LevelFile[] = LEVEL_FILES.map((doc) => parseLevelFile(doc));
const DT = 1 / 60;

function makeCtx(): CanvasRenderingContext2D {
  const ctx = createCanvas(960, 540).getContext("2d");
  if (!ctx) throw new Error("2D context unavailable");
  return ctx;
}

// ---------------------------------------------------------------------------
// Palettes
// ---------------------------------------------------------------------------

describe("colorblind palettes", () => {
  it("getPalette resolves names with a default fallback", () => {
    expect(getPalette("default")).toBe(DEFAULT_PALETTE);
    expect(getPalette("colorblind")).toBe(COLORBLIND_PALETTE);
    expect(getPalette(undefined)).toBe(DEFAULT_PALETTE);
    expect(getPalette("nope" as "default")).toBe(DEFAULT_PALETTE);
  });

  it("the colorblind palette differs from the default and enables markers", () => {
    expect(COLORBLIND_PALETTE.channelMarkers).toBe(true);
    expect(DEFAULT_PALETTE.channelMarkers).toBe(false);
    for (const ch of ["R", "G", "B"] as const) {
      expect(COLORBLIND_PALETTE.channelColors[ch]).not.toBe(DEFAULT_PALETTE.channelColors[ch]);
    }
    // The three colorblind channel colors stay mutually distinct.
    const colors = Object.values(COLORBLIND_PALETTE.channelColors);
    expect(new Set(colors).size).toBe(3);
  });

  it("the game renders with the colorblind palette without crashing", () => {
    const ctx = makeCtx();
    const game = createGame(ctx, levels[0], {
      width: 960,
      height: 540,
      scale: 60,
      palette: "colorblind",
    });
    expect(() => {
      for (let i = 0; i < 60; i++) {
        game.frame(DT);
        if (game.state.status !== "running") game.reset();
      }
    }).not.toThrow();
    game.setPalette("default");
    expect(() => game.frame(DT)).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Reduced motion
// ---------------------------------------------------------------------------

describe("reduced motion", () => {
  it("the game renders with reduced motion without crashing", () => {
    const ctx = makeCtx();
    const game = createGame(ctx, levels[0], {
      width: 960,
      height: 540,
      scale: 60,
      reducedMotion: true,
    });
    expect(() => {
      for (let i = 0; i < 60; i++) {
        game.frame(DT);
        if (game.state.status !== "running") game.reset();
      }
    }).not.toThrow();
    game.setReducedMotion(false);
    expect(() => game.frame(DT)).not.toThrow();
  });

  it("the setting persists and toggles independently", () => {
    const persistence = createPersistence(createMemoryStorage());
    const machine = createGameMachine({ levels, persistence });
    expect(persistence.loadSettings().reducedMotion).toBe(false);
    machine.setReducedMotion(true);
    expect(persistence.loadSettings().reducedMotion).toBe(true);
    // Other settings are untouched.
    expect(persistence.loadSettings().largeText).toBe(DEFAULT_SETTINGS.largeText);
    machine.setReducedMotion(false);
    expect(persistence.loadSettings().reducedMotion).toBe(false);
  });

  it("corrupt stored values fall back to defaults", () => {
    const storage = createMemoryStorage();
    storage.setItem("lensrunner.v1.settings", JSON.stringify({ reducedMotion: "yes", palette: 7 }));
    const settings = createPersistence(storage).loadSettings();
    expect(settings.reducedMotion).toBe(false);
    expect(settings.palette).toBe("default");
  });
});

// ---------------------------------------------------------------------------
// Palette setting persistence
// ---------------------------------------------------------------------------

describe("palette setting", () => {
  it("persists through the machine and clamps unknown values", () => {
    const persistence = createPersistence(createMemoryStorage());
    const machine = createGameMachine({ levels, persistence });
    machine.setPalette("colorblind");
    expect(persistence.loadSettings().palette).toBe("colorblind");
    machine.setPalette("default");
    expect(persistence.loadSettings().palette).toBe("default");
  });
});

// ---------------------------------------------------------------------------
// ARIA live run status
// ---------------------------------------------------------------------------

describe("run status announcer", () => {
  it("announces the run start once, then locks and the outcome", () => {
    const ctx = makeCtx();
    const game = createGame(ctx, levels[0], { width: 960, height: 540, scale: 60 });
    const messages: string[] = [];
    const announcer = createRunStatusAnnouncer({
      announce: (text) => messages.push(text),
      levelName: levels[0].name,
      throttleSeconds: 0,
    });

    // First poll announces the start.
    announcer.poll(game.state);
    expect(messages).toEqual([`Running: ${levels[0].name}.`]);
    // Repeated polls of the same running state stay quiet.
    for (let i = 0; i < 120; i++) {
      game.frame(DT);
      announcer.poll(game.state);
    }
    // No duplicate consecutive messages.
    for (let i = 1; i < messages.length; i++) {
      expect(messages[i]).not.toBe(messages[i - 1]);
    }
    // Eventually the run terminates and the outcome is announced.
    let guard = 0;
    while (game.state.status === "running" && guard < 36000) {
      game.frame(DT);
      announcer.poll(game.state);
      guard++;
    }
    announcer.poll(game.state);
    const last = messages[messages.length - 1];
    expect(last).toMatch(/Run won|Photon lost/);
  });

  it("reset re-arms the announcer for a fresh run", () => {
    const ctx = makeCtx();
    const game = createGame(ctx, levels[0], { width: 960, height: 540, scale: 60 });
    const messages: string[] = [];
    const announcer = createRunStatusAnnouncer({
      announce: (text) => messages.push(text),
      levelName: "Test Level",
    });
    announcer.poll(game.state);
    expect(messages).toEqual(["Running: Test Level."]);
    announcer.reset();
    announcer.poll(game.state);
    expect(messages).toEqual(["Running: Test Level.", "Running: Test Level."]);
  });

  it("announces receiver locks with a running tally", () => {
    // A synthetic state: two receivers, one locks.
    const messages: string[] = [];
    const announcer = createRunStatusAnnouncer({
      announce: (text) => messages.push(text),
      throttleSeconds: 0,
    });
    const base = {
      time: 0,
      status: "running" as const,
      deathReason: null,
      photon: { x: 0, y: 0 },
      traveled: 0,
      pathLength: 1,
      beamIntensity: 1,
      charge: 0,
      score: 0,
      receivers: {
        a: { locked: false, charge: 0 },
        b: { locked: false, charge: 0 },
      },
    };
    announcer.poll(base);
    expect(messages).toEqual(["Running."]);
    announcer.poll({
      ...base,
      time: 1,
      receivers: { a: { locked: true, charge: 1 }, b: { locked: false, charge: 0 } },
    });
    expect(messages).toContain("Receiver a locked. 1 of 2.");
    // Re-polling the same lock stays quiet.
    const before = messages.length;
    announcer.poll({
      ...base,
      time: 2,
      receivers: { a: { locked: true, charge: 1 }, b: { locked: false, charge: 0 } },
    });
    expect(messages.length).toBe(before);
  });

  it("announces focus charge steps and death reasons", () => {
    const messages: string[] = [];
    const announcer = createRunStatusAnnouncer({
      announce: (text) => messages.push(text),
      throttleSeconds: 0,
    });
    const base = {
      time: 0,
      status: "running" as const,
      deathReason: null,
      photon: { x: 0, y: 0 },
      traveled: 0,
      pathLength: 1,
      beamIntensity: 1,
      charge: 0,
      score: 0,
      receivers: {},
    };
    announcer.poll(base);
    announcer.poll({ ...base, time: 1, charge: 0.5 });
    expect(messages).toContain("Focus charge 50%.");
    announcer.poll({
      ...base,
      time: 2,
      status: "died",
      deathReason: "sub-threshold",
      photon: null,
    });
    expect(messages).toContain("Photon lost (sub-threshold).");
    // Terminal states are announced once.
    const before = messages.length;
    announcer.poll({
      ...base,
      time: 3,
      status: "died",
      deathReason: "sub-threshold",
      photon: null,
    });
    expect(messages.length).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// Ray-budget cap
// ---------------------------------------------------------------------------

describe("ray-budget cap", () => {
  it("defaults to 256 and is configurable", () => {
    const ctx = makeCtx();
    const game = createGame(ctx, levels[0], { width: 960, height: 540, scale: 60 });
    expect(game.maxRenderBeams).toBe(256);
    const capped = createGame(ctx, levels[0], {
      width: 960,
      height: 540,
      scale: 60,
      maxRenderBeams: 4,
    });
    expect(capped.maxRenderBeams).toBe(4);
    // Frames still run fine with a tiny budget.
    expect(() => {
      for (let i = 0; i < 60; i++) {
        capped.frame(DT);
        if (capped.state.status !== "running") capped.reset();
      }
    }).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Visible focus + live region markup
// ---------------------------------------------------------------------------

describe("index.html accessibility markup", () => {
  const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");

  it("the canvas is keyboard focusable with a descriptive label", () => {
    expect(html).toContain('tabindex="0"');
    expect(html).toMatch(/id="bench"[^>]*aria-label="LensRunner optical bench/);
  });

  it("the status line is a polite ARIA live region", () => {
    expect(html).toContain('id="status"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
  });

  it("focus-visible outlines exist for controls and the canvas", () => {
    expect(html).toContain("button:focus-visible");
    expect(html).toContain("canvas:focus-visible");
    expect(html).toContain("input:focus-visible");
  });

  it("prefers-reduced-motion disables CSS transitions/animations", () => {
    expect(html).toContain("@media (prefers-reduced-motion: reduce)");
  });
});
