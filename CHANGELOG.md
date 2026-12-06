# Changelog

All notable changes to this project are documented in this file.

## [0.1.0]

First release: a complete, tested, deployable LensRunner.

### Core engine (`@lensrunner/core`)

- Headless, deterministic, UI-independent optics engine — no DOM, no wall-clock reads, no RNG; identical inputs produce byte-identical run states.
- Pure 2D math: `Vec2` ops, `Ray`, segment/ray intersection, `reflect`, Snell `refract` with total-internal-reflection detection, clamp helpers.
- Optical element model with registry and JSON validation: emitter, finite double-sided mirror, thin convex/concave lens, convex-polygon prism, slit, splitter, absorber, color receiver, moving gate.
- Per-channel (R/G/B) ray tracer with wavelength-dependent index of refraction (Cauchy model) — white light genuinely disperses through prisms.
- Beam energy model: aperture clipping, inverse-square falloff, Fresnel-weighted reflection, reflectivity loss and absorbers.
- Run simulation: photon advances along the traced polyline at a fixed timestep, dies on beam break or sub-threshold energy, charges at focal points, locks color-keyed receivers; events `photonDied`, `receiverLocked`, `focusCharged`, `runEnd`.
- `setScene(scene)` swaps the scene mid-run while preserving photon progress — the drag/rotate-while-running mechanic, proven deterministic by the mid-run re-trace test suite.
- Level schema (never throws; returns issues), `applySolution`, and a solvability harness proving every shipped level is solvable by its authored solution and does not complete untouched.
- Six tutorial campaign levels: Reflection, Refraction, Focus, Dispersion, TIR, Mixed — each with three progressive hints.

### Web app (`@lensrunner/web`)

- Canvas 2D renderer: additive-glow beams, element glyphs, color-keyed receivers with lock glow, photon glow, screen-space HUD, smoothed camera follow.
- Continuous re-trace every frame, including while dragging — element edits swap into the live run controller so the photon keeps its progress while the beam changes.
- Full input: drag to move, wheel/Q/E rotate, keyboard nudging, inventory placement, reset, undo/redo, and touch controls with large hit targets.
- Game-state machine: title, level select (sequential unlocks + unlock-all), in-run pause, results with stars and criteria, campaign finale; localStorage persistence of progress, records and settings.
- Physics overlay (teacher mode): ray vectors, focal points, per-channel index of refraction, intensity readouts, large-text projector setting.
- Procedural WebAudio: ambience drone plus focus-lock, TIR ping, receiver-charge, photon-death and run-won cues; independent master/ambience/effects volumes and mute.
- Author mode: in-browser level editor, apply-authored-solution, JSON export/import, accidental-completion warnings.
- Accessibility: reduced motion, colorblind-safe palette with shape markers, visible focus rings, ARIA live run status, ray-budget cap on rendered beams.
- Plugin packaging: `lensrunner.plugin.json` manifest, `<lens-runner>` custom element with `mountLensRunner(container, options)` API, and an iframe/postMessage bridge guest (`#bridge` hash).

### Quality & tooling

- npm workspaces, strict TypeScript with project references, Vite, Vitest, ESLint (flat config), Prettier.
- 291 tests: math, elements, tracer golden traces (lens focus, prism dispersion, TIR), run simulation, determinism, mid-run re-trace, solvability, campaign headless run, author mode, plugin protocol, accessibility.
- Frame-time benchmark (`npm run bench:render`) enforcing the 60fps budget: plain mean 1.19 ms / p95 1.77 ms; overlay large-text mean 1.87 ms / p95 3.04 ms.
- GitHub Actions CI: type-check, lint, format check, full test suite and build on every push/PR; deploys `apps/web/dist` to GitHub Pages on pushes to `main`.
