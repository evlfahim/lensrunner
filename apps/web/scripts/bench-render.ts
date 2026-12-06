/**
 * Frame-time benchmark for the Canvas 2D renderer (`npm run bench:render`).
 *
 * Drives the exact game loop the browser uses (createGame + frame) against a
 * node-canvas context, with a synthetic drag that moves an element every
 * frame so the beam re-traces continuously — the worst case the renderer
 * must survive at 60fps.
 *
 * Run with vite-node so the TypeScript core sources import directly:
 *   npm run bench:render
 *
 * Pass criteria: p95 frame time < 16.67 ms (60fps budget) and mean < 16.67 ms.
 */

import { createRequire } from "node:module";
import { LEVEL_FILES } from "@lensrunner/core";
import { createGame } from "../src/render/game.js";

const require = createRequire(import.meta.url);
const { createCanvas } = require("canvas") as {
  createCanvas(
    width: number,
    height: number,
  ): {
    getContext(kind: "2d"): CanvasRenderingContext2D | null;
  };
};

const WIDTH = 960;
const HEIGHT = 540;
const SCALE = 60;
const WARMUP_FRAMES = 120;
const MEASURED_FRAMES = 600;
const DT = 1 / 60;
const BUDGET_MS = 1000 / 60;

function percentile(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

function main() {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D context unavailable");

  const game = createGame(ctx, LEVEL_FILES[0], {
    width: WIDTH,
    height: HEIGHT,
    scale: SCALE,
  });

  const mirrorId = game.level.elements[0].id;
  const home = { ...game.level.elements[0].position };

  // --- Warmup: JIT + first traces. ---
  for (let i = 0; i < WARMUP_FRAMES; i++) {
    game.frame(DT);
  }

  // --- Measured run: synthetic drag every frame (continuous re-trace). ---
  const times = [];
  for (let i = 0; i < MEASURED_FRAMES; i++) {
    const t = i * DT;
    // Wiggle the mirror around its home position, like a player dragging.
    game.moveElement(mirrorId, {
      x: home.x + Math.sin(t * 2.1) * 1.2,
      y: home.y + Math.cos(t * 1.7) * 0.8,
    });
    game.setDragging(true);

    const t0 = performance.now();
    game.frame(DT);
    const t1 = performance.now();
    times.push(t1 - t0);

    // Restart the run periodically so the photon keeps moving (the run ends
    // quickly on this level; a dead photon would skip camera follow work).
    if (game.state.status !== "running") game.reset();
  }
  game.setDragging(false);
  game.moveElement(mirrorId, home);

  times.sort((a, b) => a - b);
  const mean = times.reduce((s, v) => s + v, 0) / times.length;
  const p50 = percentile(times, 50);
  const p95 = percentile(times, 95);
  const p99 = percentile(times, 99);
  const max = times[times.length - 1];

  // --- Second pass: physics overlay (teacher mode) on, large text on. ---
  const overlayGame = createGame(ctx, LEVEL_FILES[0], {
    width: WIDTH,
    height: HEIGHT,
    scale: SCALE,
    physicsOverlay: true,
    largeText: true,
  });
  for (let i = 0; i < WARMUP_FRAMES; i++) overlayGame.frame(DT);
  const overlayTimes = [];
  for (let i = 0; i < MEASURED_FRAMES; i++) {
    const t = i * DT;
    overlayGame.moveElement(mirrorId, {
      x: home.x + Math.sin(t * 2.1) * 1.2,
      y: home.y + Math.cos(t * 1.7) * 0.8,
    });
    overlayGame.setDragging(true);
    const t0 = performance.now();
    overlayGame.frame(DT);
    overlayTimes.push(performance.now() - t0);
    if (overlayGame.state.status !== "running") overlayGame.reset();
  }
  overlayGame.setDragging(false);
  overlayGame.moveElement(mirrorId, home);
  overlayTimes.sort((a, b) => a - b);
  const overlayMean = overlayTimes.reduce((s, v) => s + v, 0) / overlayTimes.length;
  const overlayP95 = percentile(overlayTimes, 95);
  const overlayP99 = percentile(overlayTimes, 99);

  const fmt = (v) => v.toFixed(3).padStart(8);
  console.log("LensRunner render benchmark (node-canvas, 960x540, continuous re-trace)");
  console.log(`  frames:  ${MEASURED_FRAMES} (after ${WARMUP_FRAMES} warmup)`);
  console.log(`  mean:    ${fmt(mean)} ms   (${(1000 / mean).toFixed(1)} fps)`);
  console.log(`  p50:     ${fmt(p50)} ms`);
  console.log(`  p95:     ${fmt(p95)} ms`);
  console.log(`  p99:     ${fmt(p99)} ms`);
  console.log(`  max:     ${fmt(max)} ms`);
  console.log("  physics overlay (large text):");
  console.log(
    `    mean:  ${fmt(overlayMean)} ms   p95: ${fmt(overlayP95)} ms   p99: ${fmt(overlayP99)} ms`,
  );
  console.log(`  budget:  ${BUDGET_MS.toFixed(3)} ms (60fps)`);

  const ok =
    p95 < BUDGET_MS && mean < BUDGET_MS && overlayP95 < BUDGET_MS && overlayMean < BUDGET_MS;
  if (ok) {
    console.log("PASS: renderer holds the 60fps frame budget.");
  } else {
    console.error("FAIL: renderer exceeds the 60fps frame budget.");
    process.exitCode = 1;
  }
}

main();
