# LensRunner

A browser runner where you are a live photon: place and rotate lenses, mirrors and prisms in real time to bend your own beam through focusing, dispersion and total internal reflection before the beam breaks, dims, or misses the color-keyed receiver ahead of you.

## Workspace layout

```
packages/core   @lensrunner/core — headless, deterministic optics engine (no DOM)
apps/web        @lensrunner/web  — Canvas 2D renderer, input and game states (Vite)
```

- **TypeScript (strict)** everywhere, project references via `tsc -b`
- **Vitest** for engine/unit/solvability tests (root config: `vitest.config.ts`)
- **ESLint** (flat config, `eslint.config.mjs`) + **Prettier**
- Zero backend; static build deployable to GitHub Pages

## Commands

| Command                   | What it does                      |
| ------------------------- | --------------------------------- |
| `npm install`             | Install all workspaces            |
| `npm run dev`             | Vite dev server for `apps/web`    |
| `npm run build`           | Type-check + build core and web   |
| `npm test`                | Run all Vitest suites             |
| `npm test -- solvability` | Run the level solvability harness |
| `npm run lint`            | ESLint over the repo              |
| `npm run format`          | Prettier write                    |
| `npm run typecheck`       | `tsc -b` across projects          |
| `npm run bench:render`    | Frame-time benchmark (60fps gate) |

## Levels and solvability

Level files live in `packages/core/src/levels/*.json` and are registered in
campaign order by `LEVEL_FILES` / `LEVEL_IDS` (`levels.ts`). The schema
(`schema.ts`) validates every document: version, emitter, elements, receivers,
three hints, and an authored `solution.moves` list (`place` / `move` / `rotate`
/ `remove`).

The solvability harness (`solvability.ts`) proves each level is a real puzzle:

1. `applySolution(doc, moves)` deep-copies the level and applies the authored
   moves (throws on unknown element ids).
2. `checkLevelSolvability(doc)` runs the schema gate, simulates the solved
   level (every receiver must lock → status `won`) and the untouched level
   (it must NOT accidentally complete), returning a report with human-readable
   issues instead of throwing.

`packages/core/test/solvability.test.ts` runs the harness over every level file
on disk plus unit tests for the harness itself.

## Renderer (`apps/web`)

The Canvas 2D renderer lives in `apps/web/src/render`:

- `renderer.ts` — pure frame drawing: additive-glow beams (wide dim pass +
  bright core pass with `globalCompositeOperation = "lighter"` so overlapping
  channels add toward white), element glyphs (mirrors, lenses, prisms, slits,
  splitters, absorbers, gates), color-keyed receivers with lock glow, the
  photon with a radial glow, and a screen-space HUD (time, score, beam
  intensity, charge, receiver tally).
- `camera.ts` — world↔pixel mapping (y-up world, y-down canvas), exponential
  smoothing follow of the photon, clamped to level bounds.
- `game.ts` — the frame loop: fixed-timestep run simulation, continuous
  re-trace every frame (including while dragging), camera follow, render.
  `createGame(ctx, levelDoc, opts)` takes any 2D context, so the headless
  benchmark drives the exact browser code path.
- `palette.ts` — channel/glyph/HUD colors, isolated for a future colorblind
  palette swap.

`npm run bench:render` runs 600 measured frames (after 120 warmup) against a
node-canvas context while wiggling a mirror every frame (continuous re-trace
worst case) and fails if the p95 or mean frame time exceeds the 16.67 ms
60fps budget.

## Status

Steps 1–11 of the plan are complete:

- Math/ray primitives (`src/math`), the element model (`src/elements`), the
  deterministic per-channel ray tracer (`src/tracer`), and the run simulation
  (`src/run/simulate.ts` — photon advancing along the traced polyline, dying on
  beam-break/sub-threshold energy, charging at focal points, locking
  color-keyed receivers from any captured beam) are all implemented and tested.
- The level schema, six tutorial levels (Reflection, Refraction, Focus,
  Dispersion, TIR, Mixed) and the solvability harness are in place; every
  shipped level is proven solvable by its authored solution and proven not to
  complete untouched.
- The Canvas 2D renderer (additive-glow beams, element glyphs, receivers, HUD,
  camera follow, continuous re-trace while dragging) is implemented and
  benchmarked at 60fps (`npm run bench:render`).
- Full input handling, game states, audio and author mode land in later steps.
