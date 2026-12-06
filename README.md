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
- `physicsOverlay.ts` — the physics overlay (teacher mode): ray direction
  vectors per beam segment, lens focal points (F/F' crosshairs + focal-length
  readout), per-channel index of refraction for prisms (Cauchy model), beam
  intensity readouts at beam ends, and a channel legend. Screen-space drawing
  so text is never mirrored; `largeText` mode scales fonts/markers for
  classroom projectors.
- `input/history.ts` — undo/redo history controller: `begin/commit/cancel`
  edit handles, deep-copied before/after snapshots, stack limit.
- `input/input.ts` — DOM-agnostic input controller: drag to move (pointer
  events, whole drag = one undoable edit), wheel/Q/E to rotate by 5°, arrow
  keys to nudge, Delete to remove, Ctrl/Cmd+Z / Ctrl/Cmd+Shift+Z (or Ctrl+Y)
  for undo/redo, R to reset the run, Shift+R to restore the level, Escape to
  deselect, inventory placement, and a large grab radius (1.2 vs 0.6 world
  units) for touch. `attachDom` wires real DOM events; `domInputTarget`
  converts client coordinates to world space via the camera.
- `state/persistence.ts` — localStorage-backed progress, per-level records
  (stars/best score/best time/wins) and settings, with defensive reads and a
  `StorageLike` abstraction (in-memory fake for tests).
- `state/scoring.ts` — pure star scoring from time, added optics and beam
  energy (won / under-par / clean-beam criteria).
- `state/machine.ts` — the game-state machine: title → level select → running
  ⇄ paused → results → campaign finale, with sequential unlocking, an
  unlock-all setting and campaign-complete detection.
- `state/overlay.ts` — DOM overlay screens for every machine state (title,
  level select with lock icons plus the teacher-mode toggles — unlock-all,
  physics overlay and large-text projector — pause, results with stars and
  criteria, finale with the star tally), announced via the ARIA live status
  line.
- `state/runMonitor.ts` — watches a run, tracks min beam intensity and added
  optics, and hands one scored result to the machine per run.
- `audio/audio.ts` — procedural WebAudio engine, no asset downloads: a soft
  ambience drone (detuned sines + slow tremolo LFO) that fades in/out with the
  run, and five synthesized cues (focus lock arpeggio, TIR ping bell, receiver
  charge chime, photon death fall + noise burst, run-won arpeggio). Three
  independent gain buses (master / ambience / effects) with clamped volume
  setters and mute; DOM-agnostic via an `AudioContextLike` interface so tests
  inject a fake context and the headless benchmark never touches WebAudio.
- `state/author.ts` — the pure author-mode session: `createAuthorSession`
  deep-copies a level document and supports place/move/rotate/remove edits,
  applying the authored solution, pretty-JSON export/import (schema-checked,
  never throws), quick draft checks and full solvability checks. `checkDraft`
  detects accidental completion — a draft that wins with zero moves — and
  returns human-readable warnings.
- `state/authorEditor.ts` — the DOM level editor: one row per element with
  rotate/remove buttons, a placement form, apply-solution and solvability
  buttons, a JSON export/import textarea, and warning banners (including the
  accidental-completion warning) announced through the ARIA live region.
  Reached from the title screen ("Author mode") or the ✎ edit button on each
  level-select row; the editor works on a private session copy so campaign
  levels are never mutated.
- `main.ts` wires it all together: the frame loop only simulates while the
  machine is in "running", Escape/P toggles pause, F toggles the physics
  overlay (persisted), M toggles audio mute (persisted), run events (focus
  charge, TIR crossings, receiver locks, photon death, run end) trigger the
  matching audio cues, and finished runs are scored, persisted and shown on
  the results screen.

`npm run bench:render` runs 600 measured frames (after 120 warmup) against a
node-canvas context while wiggling a mirror every frame (continuous re-trace
worst case) — twice, once plain and once with the physics overlay in large
text — and fails if the p95 or mean frame time exceeds the 16.67 ms 60fps
budget.

## Status

Steps 1–17 of the plan are complete:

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
- Full input handling is implemented: drag to move, wheel/Q/E rotate, keyboard
  nudging, inventory placement, reset, undo/redo, and touch controls with
  large hit targets (on-screen rotate/undo/redo/reset buttons plus a widened
  touch grab radius).
- The game-state machine is wired into the app: title, level select (with
  sequential unlocks and an unlock-all toggle), in-run pause (Escape/P),
  results with stars and criteria, and the campaign finale — with
  localStorage persistence of progress, records and settings.
- The physics overlay (teacher mode) is implemented: ray vectors, focal
  points, per-channel index of refraction, intensity readouts, a large-text
  projector setting and the unlock-all toggle — all persisted, toggled with
  F or from the level-select panel, and benchmarked inside the 60fps budget.
- Procedural WebAudio is implemented: ambience drone plus focus-lock, TIR
  ping, receiver-charge, photon-death and run-won cues, with independent
  master/ambience/effects volumes and a mute setting (M key or the level-
  select panel), all persisted.
- Author mode is implemented: in-browser level editor with element rows,
  placement form, apply-authored-solution, JSON export/import, and
  accidental-completion warnings surfaced inline; campaign levels are never
  mutated by authoring.
- Accessibility and performance hardening is implemented: reduced-motion
  setting (R key, persisted, freezes pulse effects and honors
  `prefers-reduced-motion`), colorblind-safe palette with shape markers (C
  key, persisted), visible focus rings, an ARIA live run-status announcer
  (throttled, no spam), a ray-budget cap on rendered beams
  (`maxRenderBeams`, default 256), and a headless full-campaign test
  (`apps/web/test/campaign.test.ts`) asserting no crashes across every level.
