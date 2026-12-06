# LensRunner

> A browser runner where you are a live photon: place and rotate lenses, mirrors and prisms in real time to bend your own beam through focusing, dispersion and total internal reflection before the beam breaks, dims, or misses the color-keyed receiver ahead of you.

Task: LensRunner: browser runner where lenses bend light to reach targets; better than generic runners by making optics the mechanic #game #web _(idea from Jarvis)_

## Why it is better than what exists
- Optics2026 is a static drag-and-drop optics lesson with no stakes in time — LensRunner keeps the teaching overlay and chapter structure but adds a real-time photon run, so every placement is simultaneously a puzzle answer and a timing decision.
- photon-maze is a polished but fully static puzzle (place, then evaluate) — LensRunner re-traces the beam continuously while the photon is already moving, turning 'finite aperture, reflectivity loss, Snell's law' into pressure rather than a post-hoc check.
- Both repos treat optics as a solved-state gate: receivers light up and the level ends. LensRunner makes optics the movement mechanic itself — beam energy budget, focal-point passage, chromatic separation and TIR are how you travel, not how you win a screen.
- Neither has a level editor or shareable runs; LensRunner ships an author mode with JSON export plus a deterministic replay/solution hash so levels are verifiable and community-shareable.
- Both are 3D or heavy-canvas builds where precise ray geometry is hard to read; LensRunner uses a crisp 2D optical-bench presentation with an optional physics overlay showing ray vectors, focal lengths, intensity and index of refraction per channel.

## Features
- Headless, deterministic, UI-independent optics core: Vec2/Ray math, segment intersection, Fresnel-weighted reflection, Snell refraction with total internal reflection, thin-lens focusing, convex-polygon prisms
- Per-channel (R/G/B) wavelength-dependent index of refraction so white light genuinely disperses and color-keyed gates become a real mechanic
- Beam energy model: aperture clipping, inverse-square falloff, reflectivity loss and absorbers — a photon dies if the beam reaching it is too dim or too wide/narrow for the receiver
- Real-time runner loop: the photon advances along the traced polyline at fixed timestep while the player keeps dragging, rotating and swapping optics; the beam re-traces every frame
- Focus mechanic: the photon must pass near the focal point of a converging lens to 'charge' — teaches the thin-lens equation as gameplay
- Live optical bench: emitters, finite double-sided mirrors, thin convex/concave lenses, prisms, slits, splitters, absorbers, color receivers and moving gates
- Run scoring and stars from time, optics used, beam energy remaining and targets hit; persistent local records and best-run replay hashes
- Chaptered campaign (Reflection, Refraction, Focus, Dispersion, TIR, Mixed Runs) with three progressive hints per level and an unlock-all setting
- Physics overlay (F key) drawing ray vectors, focal points, intensity and n per channel — classroom/teacher mode with large-text projector setting
- Author mode: in-browser level editor, authored-solution application, accidental-completion detection, and JSON level export/import
- CI-grade solvability test: every shipped level is proven solvable by its authored solution and proven unsolvable when untouched
- Full accessibility: reduced motion, colorblind-safe palettes, keyboard-only placement and rotation, visible focus, large touch controls, independent audio mix
- Procedural WebAudio cues (focus lock, TIR ping, receiver charge, photon death) with no asset downloads
- Zero backend, zero paid services, static build deployable to GitHub Pages

## Stack
TypeScript (strict) + Vite + Canvas 2D; npm workspaces with `packages/core` (pure optics engine, no DOM) and `apps/web` (renderer + input + game states); Vitest for engine/unit/solvability tests; optional Playwright-free headless smoke via node; GitHub Pages deploy

## Becoming a plugin
Core logic lives entirely in `packages/core` and never touches the DOM: it exposes `createLensRunner(levelJSON, opts)` returning a controller with `trace(state) -> Beam[]`, `step(dt) -> RunState`, `place(id, element)`, `rotate(id, deg)`, `undo()`, `serialize()` and an event emitter (`onPhotonDied`, `onReceiverLocked`, `onRunEnd`). `apps/web` is only a thin Canvas 2D adapter that consumes `trace()` output and forwards pointer/keyboard events. To wrap as a plugin: (1) publish `@lensrunner/core` as an ESM package; (2) add a `lensrunner.plugin.json` manifest declaring `{ mount(container, {level, onEvent, theme}), unmount(), levels[], version }`; (3) ship a `<lens-runner>` custom element and an iframe/postMessage host bridge so any app (LMS, docs site, Obsidian-style note plugin, game hub) can embed a level by passing its JSON; (4) hosts may supply their own renderer by subscribing to `trace()` beams instead of using the built-in canvas — the engine stays authoritative and testable either way.

## Steps
- [x] 1. Scaffold the npm workspace: `packages/core` + `apps/web`, strict TypeScript, Vite, Vitest, ESLint, Prettier, and a root `npm test` / `npm run dev` / `npm run build` script set; add one passing smoke test and commit. (verify: `npm test`)
- [x] 2. Implement pure 2D math and ray primitives in `packages/core`: Vec2 ops, Ray, segment/ray intersection, reflect, Snell refract with TIR detection, and clamp helpers; cover each with unit tests including edge cases. (verify: `npm test`)
- [x] 3. Define the optical element model as pure data + behavior interfaces (emitter, finite mirror, thin convex/concave lens, convex-polygon prism, slit, splitter, absorber, receiver, gate) with a registry and JSON schema; test that thin lenses focus parallel rays to the computed focal point. (verify: `npm test`)
- [x] 4. Fix the mirror reflection test expectation (change expected reflection direction from (0,-10000) to (0,+10000) or adjust mirror angle/normal so the test matches the physically correct reflect() output), then verify all existing tracer tests pass with `npm test` and commit the fix.
- [x] 5. Verify and finalize the lens and prism golden-trace snapshot tests: confirm the lens focuses parallel rays to the correct focal point in the tracer output, confirm the prism produces per-channel RGB dispersion with correct angular separation, and confirm intensity attenuation values are reasonable — fix any mismatches and verify with `npm test`.
- [x] 6. Verify and finalize the TIR (total internal reflection) golden-trace snapshot test: confirm that a ray hitting a boundary above the critical angle produces a reflected ray (not refracted), that the reflected ray direction is correct, and that intensity is preserved on TIR; fix any mismatches and verify with `npm test`.
- [x] 7. Run full quality checks (`npm test`, lint, format:check, build), ensure all tracer exports are clean from `index.ts`, confirm stable sorted beam output is deterministic across two identical runs, and commit the completed step.
- [x] 8. Add the run simulation: photon advances along the traced polyline at fixed timestep, dies on beam break or sub-threshold energy, charges at focal points and locks receivers; test determinism by replaying the same seed twice. (verify: `npm test`)
- [x] 9. Write the level schema plus a solvability harness that applies an authored solution, asserts all receivers lock, and asserts untouched levels do not accidentally complete; wire it to run over every level file. (verify: `npm test -- solvability`)
- [x] 10. Author six tutorial levels (Reflection, Refraction, Focus, Dispersion, TIR, Mixed) as JSON with three hints each and prove each passes the solvability harness. (verify: `npm test -- solvability`)
- [x] 11. Build the Canvas 2D renderer in `apps/web`: additive-glow beams, element glyphs, receivers, HUD, camera follow, and continuous re-trace while dragging; confirm 60fps with a frame-time benchmark script. (verify: `npm run bench:render`)
- [x] 12. Implement input and interaction: drag to move, wheel/Q/E to rotate, keyboard nudging, inventory placement, reset, undo/redo, and touch controls with large hit targets. (verify: `npm run build && npm test`)
- [x] 13. Wire the game-state machine: title, level select, in-run pause, results with stars, campaign finale, plus localStorage persistence of progress, records and settings. (verify: `npm run build`)
- [x] 14. Add the physics overlay and teacher mode: ray vectors, focal points, per-channel index of refraction, intensity readouts, large-text projector setting and unlock-all toggle. (verify: `npm run build`)
- [x] 15. Add procedural WebAudio ambience and cues (focus lock, TIR ping, receiver charge, photon death) with independent master/ambience/effects volumes and a mute setting. (verify: `npm run build`)
- [x] 16. Ship author mode: in-browser level editor, authored-solution application, current-state JSON export/import, and accidental-completion warnings surfaced in the UI. (verify: `npm test -- author`)
- [x] 17. Harden accessibility and performance: reduced motion, colorblind palettes, visible focus, ARIA live run status, ray-budget cap, and a headless run of the full campaign asserting no crashes. (verify: `npm test -- campaign`)
- [x] 18. Write the README: what makes optics the runner mechanic, how to run dev/build/test, level JSON format, GitHub Pages deploy, and the plugin section explaining `@lensrunner/core`, the manifest, the `<lens-runner>` element and the iframe bridge. (verify: `npm run build && npm test`)
- [x] 19. Delete scratch-probe.ts/scratch-probe2.ts and run `npm test`, `npm run lint`, `npm run typecheck`, `npm run build` end-to-end, fixing every failure so the claimed green state is real.
- [x] 20. Finish the truncated README (GitHub Pages steps, level JSON format, plugin section) and add the promised `lensrunner.plugin.json` manifest plus a `<lens-runner>` custom element and postMessage host bridge in apps/web.
- [x] 21. Add a GitHub Actions workflow that installs, type-checks, lints, tests and deploys apps/web to Pages so the 'CI-grade solvability' claim is enforced by CI, not just locally.
- [ ] 22. Prove the core differentiator in-repo: a test that re-traces mid-run while an optic is dragged/rotated and asserts the photon path changes deterministically, plus a frame-time benchmark result committed to the README.
