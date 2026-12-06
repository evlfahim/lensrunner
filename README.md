# LensRunner

A browser runner where you are a live photon: place and rotate lenses, mirrors and prisms in real time to bend your own beam through focusing, dispersion and total internal reflection before the beam breaks, dims, or misses the color-keyed receiver ahead of you.

## Why optics is the runner mechanic

Most runner games give you jump and slide; LensRunner gives you **Snell's law**.

- **You are the beam.** The photon advances along the traced polyline at a fixed timestep while the beam is re-traced _every frame_ — every drag, rotation and swap happens mid-run, so each placement is simultaneously a puzzle answer and a timing decision.
- **Real optics, real stakes.** Fresnel-weighted reflection, Snell refraction with total internal reflection, thin-lens focusing, convex-polygon prisms with per-channel (R/G/B) wavelength-dependent index of refraction, aperture clipping, inverse-square falloff and reflectivity loss. The beam has an **energy budget**: if the intensity reaching the photon drops below threshold, the photon dies. Physics is the fail state.
- **Focus is movement.** Passing near a lens focal point "charges" the photon — the thin-lens equation is how you earn score, not trivia.
- **Dispersion is a key.** White light genuinely separates into R/G/B through prisms; color-keyed receivers only lock the channel they're keyed to, so chromatic separation is a travel mechanic, not a lesson.
- **TIR is a shortcut.** Hitting a boundary above the critical angle reflects with (near) full intensity — total internal reflection is the efficient route, and the physics overlay shows you the critical angle.

The engine is headless and deterministic: same scene + same options + same step sequence ⇒ byte-identical run states, which is what makes authored solutions verifiable and replays hashable.

The differentiator itself is proven in-repo by `packages/core/test/midrun.test.ts`: it re-traces mid-run while an optic is dragged/rotated (the game's exact loop — mutate the level, `run.setScene(buildScene(doc))`, keep stepping) and asserts the photon path changes at the same elapsed time, and that replaying the identical drag/rotate script twice produces byte-identical state snapshots and event streams.

### Frame-time benchmark (committed result)

`npm run bench:render` drives the exact browser game loop (`createGame` + `frame`) against a node-canvas context for 600 measured frames (after 120 warmup) while wiggling a mirror every frame — the continuous re-trace worst case. Result on the reference machine (node-canvas, 960×540):

| Pass                        | Mean              | p50     | p95     | p99     | Max     |
| --------------------------- | ----------------- | ------- | ------- | ------- | ------- |
| Plain renderer              | 1.19 ms (844 fps) | 1.09 ms | 1.77 ms | 2.33 ms | 3.87 ms |
| Physics overlay, large text | 1.87 ms           | —       | 3.04 ms | 3.63 ms | —       |

Both passes are far inside the 16.67 ms (60fps) budget, and the script fails (exit 1) if p95 or mean exceeds it — so the 60fps claim is enforced, not just asserted.

## Workspace layout

```
packages/core   @lensrunner/core — headless, deterministic optics engine (no DOM)
apps/web        @lensrunner/web  — Canvas 2D renderer, input and game states (Vite)
```

- **TypeScript (strict)** everywhere, project references via `tsc -b`
- **Vitest** for engine/unit/solvability tests (root config: `vitest.config.ts`)
- **ESLint** (flat config, `eslint.config.mjs`) + **Prettier**
- Zero backend; static build deployable to GitHub Pages

## Running it

```bash
npm install        # install all workspaces
npm run dev        # Vite dev server for apps/web (http://localhost:5173)
npm run build      # type-check + build core and web (output: apps/web/dist)
npm test           # run all Vitest suites
```

| Command                   | What it does                      |
| ------------------------- | --------------------------------- |
| `npm run dev`             | Vite dev server for `apps/web`    |
| `npm run build`           | Type-check + build core and web   |
| `npm test`                | Run all Vitest suites             |
| `npm test -- solvability` | Run the level solvability harness |
| `npm test -- campaign`    | Headless full-campaign run        |
| `npm test -- author`      | Author-mode tests                 |
| `npm run lint`            | ESLint over the repo              |
| `npm run format`          | Prettier write                    |
| `npm run typecheck`       | `tsc -b` across projects          |
| `npm run bench:render`    | Frame-time benchmark (60fps gate) |

In-game keys: **drag** to move optics, **wheel / Q / E** to rotate, **arrow keys** to nudge, **Delete** to remove, **Ctrl/Cmd+Z** / **Ctrl/Cmd+Shift+Z** undo/redo, **R** reset run, **Shift+R** restore level, **Escape/P** pause, **F** physics overlay, **M** mute, **C** colorblind palette. Touch controls with large hit targets are on-screen.

## Deploying to GitHub Pages

The web app is a fully static build with relative asset paths (`base: "./"` in `apps/web/vite.config.ts`), so it works from any subpath:

1. Push the repo to GitHub.
2. Build: `npm run build` — the site lands in `apps/web/dist`.
3. Either:
   - **GitHub Actions (shipped):** `.github/workflows/ci.yml` runs `npm ci`, type-check, lint, format check, the full test suite (including the solvability harness), and the build on every push and pull request; on pushes to `main` it uploads `apps/web/dist` with `actions/upload-pages-artifact` and publishes with `actions/deploy-pages`. One-time setup: Settings → Pages → Source: **GitHub Actions**.
   - **gh-pages branch:** `npx gh-pages -d apps/web/dist` and set Settings → Pages → Source to that branch.
4. Open `https://<user>.github.io/<repo>/`. No server, no keys, no backend.

## Level JSON format

Level files live in `packages/core/src/levels/*.json` and are registered in campaign order by `LEVEL_FILES` / `LEVEL_IDS` (`levels.ts`). The schema (`levels/schema.ts`) validates every document and never throws — it returns issues so the author UI can surface them inline.

```jsonc
{
  "version": 1, // required, must be 1
  "id": "tutorial/reflection", // required, unique
  "name": "First Light", // required
  "chapter": "reflection", // optional
  "bounds": { "width": 12, "height": 8 }, // optional world bounds
  "emitter": {
    // required, kind must be "emitter"
    "id": "src",
    "kind": "emitter",
    "position": { "x": 0, "y": 0 },
    "rotationDeg": 0,
    "params": { "beamWidth": 0, "intensity": 1, "channels": "R" },
  },
  "elements": [
    // optics the player may place/rotate
    {
      "id": "m1",
      "kind": "mirror", // mirror | lens | prism | slit |
      "position": { "x": 2, "y": 3 }, // splitter | absorber | receiver | gate
      "rotationDeg": 0,
      "params": { "length": 3, "reflectivity": 0.95 },
    },
  ],
  "receivers": [
    // color-keyed targets, kind "receiver"
    {
      "id": "rx1",
      "kind": "receiver",
      "position": { "x": 4, "y": 4 },
      "rotationDeg": 0,
      "params": { "radius": 0.6, "channels": "R", "minIntensity": 0.1 },
    },
  ],
  "hints": ["hint 1", "hint 2", "hint 3"], // required, exactly the teaching hints
  "solution": {
    // authored solution — proves solvability
    "moves": [
      { "op": "move", "id": "m1", "position": { "x": 4, "y": 0 } },
      { "op": "rotate", "id": "m1", "rotationDeg": 45 },
      // ops: place {element} | move {position} | rotate {rotationDeg} | remove
    ],
  },
  "run": { "photonSpeed": 4, "maxSteps": 36000 }, // optional run tuning
}
```

Unknown top-level keys are allowed (forward compatibility); unknown element kinds, malformed elements, bad hints and malformed solutions are reported as issues.

### Solvability harness

`packages/core/src/levels/solvability.ts` proves each level is a real puzzle:

1. `applySolution(doc, moves)` deep-copies the level and applies the authored moves (throws on unknown element ids).
2. `checkLevelSolvability(doc)` runs the schema gate, simulates the solved level (every receiver must lock → status `won`) and the untouched level (it must NOT accidentally complete), returning a report with human-readable issues instead of throwing.

`packages/core/test/solvability.test.ts` runs the harness over every level file on disk plus unit tests for the harness itself. The in-browser author mode (`apps/web/src/state/author.ts`, `authorEditor.ts`) uses the same machinery: apply-authored-solution, JSON export/import, and accidental-completion warnings (a draft that wins with zero moves).

## Renderer (`apps/web`)

The Canvas 2D renderer lives in `apps/web/src/render`:

- `renderer.ts` — pure frame drawing: additive-glow beams (wide dim pass + bright core pass with `globalCompositeOperation = "lighter"` so overlapping channels add toward white), element glyphs (mirrors, lenses, prisms, slits, splitters, absorbers, gates), color-keyed receivers with lock glow, the photon with a radial glow, and a screen-space HUD (time, score, beam intensity, charge, receiver tally).
- `camera.ts` — world↔pixel mapping (y-up world, y-down canvas), exponential smoothing follow of the photon, clamped to level bounds.
- `game.ts` — the frame loop: fixed-timestep run simulation, continuous re-trace every frame (including while dragging — element edits swap the scene into the live run controller via `setScene`, so the photon keeps its progress while the beam changes under the player), camera follow, render. `createGame(ctx, levelDoc, opts)` takes any 2D context, so the headless benchmark drives the exact browser code path.
- `palette.ts` — channel/glyph/HUD colors plus the colorblind-safe `PaletteSet` with shape markers.
- `physicsOverlay.ts` — the physics overlay (teacher mode): ray direction vectors per beam segment, lens focal points (F/F' crosshairs + focal-length readout), per-channel index of refraction for prisms (Cauchy model), beam intensity readouts at beam ends, and a channel legend. Screen-space drawing so text is never mirrored; `largeText` mode scales fonts/markers for classroom projectors.
- `input/history.ts` — undo/redo history controller: `begin/commit/cancel` edit handles, deep-copied before/after snapshots, stack limit.
- `input/input.ts` — DOM-agnostic input controller: drag to move (pointer events, whole drag = one undoable edit), wheel/Q/E to rotate by 5°, arrow keys to nudge, Delete to remove, Ctrl/Cmd+Z / Ctrl/Cmd+Shift+Z (or Ctrl+Y) for undo/redo, R to reset the run, Shift+R to restore the level, Escape to deselect, inventory placement, and a large grab radius (1.2 vs 0.6 world units) for touch. `attachDom` wires real DOM events; `domInputTarget` converts client coordinates to world space via the camera.
- `state/persistence.ts` — localStorage-backed progress, per-level records (stars/best score/best time/wins) and settings, with defensive reads and a `StorageLike` abstraction (in-memory fake for tests).
- `state/scoring.ts` — pure star scoring from time, added optics and beam energy (won / under-par / clean-beam criteria).
- `state/machine.ts` — the game-state machine: title → level select → running ⇄ paused → results → campaign finale, with sequential unlocking, an unlock-all setting and campaign-complete detection.
- `state/overlay.ts` — DOM overlay screens for every machine state (title, level select with lock icons plus the teacher-mode toggles — unlock-all, physics overlay and large-text projector — pause, results with stars and criteria, finale with the star tally), announced via the ARIA live status line.
- `state/runMonitor.ts` — watches a run, tracks min beam intensity and added optics, and hands one scored result to the machine per run.
- `state/runStatus.ts` — throttled ARIA live run-status announcer (start/locks/charge/outcome).
- `audio/audio.ts` — procedural WebAudio engine, no asset downloads: a soft ambience drone (detuned sines + slow tremolo LFO) that fades in/out with the run, and five synthesized cues (focus lock arpeggio, TIR ping bell, receiver charge chime, photon death fall + noise burst, run-won arpeggio). Three independent gain buses (master / ambience / effects) with clamped volume setters and mute; DOM-agnostic via an `AudioContextLike` interface so tests inject a fake context and the headless benchmark never touches WebAudio.
- `main.ts` wires it all together: the frame loop only simulates while the machine is in "running", Escape/P toggles pause, F toggles the physics overlay (persisted), M toggles audio mute (persisted), C toggles the colorblind palette, run events (focus charge, TIR crossings, receiver locks, photon death, run end) trigger the matching audio cues, and finished runs are scored, persisted and shown on the results screen.

`npm run bench:render` runs 600 measured frames (after 120 warmup) against a node-canvas context while wiggling a mirror every frame (continuous re-trace worst case) — twice, once plain and once with the physics overlay in large text — and fails if the p95 or mean frame time exceeds the 16.67 ms 60fps budget.

## Plugin embedding

All game logic lives in `@lensrunner/core` (`packages/core`), which never touches the DOM. `apps/web` is only a thin Canvas 2D adapter that consumes the tracer output and forwards pointer/keyboard events. That split is the plugin story: the core API, the `lensrunner.plugin.json` manifest, the `<lens-runner>` custom element and the iframe/postMessage bridge are all implemented in-repo (`apps/web/src/plugin`, `apps/web/public/lensrunner.plugin.json`, `apps/web/test/plugin.test.ts`) — the engine stays authoritative and testable either way, and hosts may even skip the built-in renderer by subscribing to `trace()` beams directly.

### `@lensrunner/core` (implemented)

The package is pure ESM TypeScript with zero dependencies. Its public surface (`packages/core/src/index.ts`):

- **Math** — `Vec2` ops, `Ray`, segment/ray intersection, `reflect`, Snell `refract` with TIR detection, clamp helpers.
- **Elements** — the element model (emitter, finite double-sided mirror, thin convex/concave lens, convex-polygon prism, slit, splitter, absorber, receiver, gate) with a registry and JSON validation (`validateElementData`, `computeGeometry`).
- **Tracer** — `buildScene(levelDoc)` turns a validated level into the flat scene; `trace(scene, opts)` returns a deterministically sorted `Beam[]` with per-channel intensity, endpoints and reflection/refraction events.
- **Run simulation** — `createRun(scene, opts)` returns a controller: `state`, `beams`, `reset()`, `retarget()`, `setScene(scene)`, `step(dt)`, `advance(steps)` and `on(event, listener)` emitting `photonDied`, `receiverLocked`, `focusCharged` and `runEnd`. Fixed timestep, no wall-clock reads, no RNG — two controllers stepped in lockstep produce byte-identical snapshots. `setScene` swaps the scene mid-run while keeping the photon's progress: that is the drag/rotate-while-running mechanic, and `packages/core/test/midrun.test.ts` proves the path changes deterministically under it.
- **Levels** — `validateLevelFile` / `parseLevelFile`, `applySolution`, `checkLevelSolvability`, and the six shipped campaign levels.

To consume it from any app:

```ts
import { parseLevelFile, buildScene, trace, createRun } from "@lensrunner/core";

const level = parseLevelFile(JSON.parse(levelJson));
const scene = buildScene(level);
const beams = trace(scene); // draw these however you like
const run = createRun(scene, { photonSpeed: 4 });
run.on("receiverLocked", (e) => console.log("locked", e));
```

### `lensrunner.plugin.json` manifest

The shipped manifest lives at `apps/web/public/lensrunner.plugin.json` (Vite copies it verbatim into the build output, so hosts can fetch it from the deployed site). Its shape is validated by `validateManifest` in `apps/web/src/plugin/manifest.ts`, which returns issues instead of throwing:

```json
{
  "name": "lensrunner",
  "version": "0.1.0",
  "core": "@lensrunner/core",
  "element": "lens-runner",
  "mount": "mount(container, { level, onEvent, theme, overlay })",
  "unmount": "unmount()",
  "bridge": {
    "entry": "index.html#bridge",
    "inbound": "lensrunner:load",
    "inboundUnmount": "lensrunner:unmount",
    "outbound": "lensrunner:event"
  },
  "levels": [
    "tutorial/reflection",
    "tutorial/refraction",
    "tutorial/focus",
    "tutorial/dispersion",
    "tutorial/tir",
    "tutorial/mixed"
  ]
}
```

`mount` instantiates the game inside the host's container element, `unmount` tears it down (frame loop, listeners, canvas), `levels` lists the embeddable level ids, and `theme` lets the host pass a palette (including the colorblind `PaletteSet`).

### `<lens-runner>` custom element

`apps/web/src/plugin/element.ts` ships a `<lens-runner>` custom element wrapping the Canvas adapter, plus a programmatic `mountLensRunner(container, options)` API:

```html
<lens-runner
  level='{"version":1,"id":"tutorial/reflection", ...}'
  theme="colorblind"
  overlay="on"
></lens-runner>
<!-- or by shipped level id: -->
<lens-runner level="tutorial/reflection"></lens-runner>
```

Attributes: `level` (inline level JSON, a JSON string, or a shipped level id), `theme` (`default` | `colorblind`) and `overlay` (`on` | `off` for the physics overlay). The element registers itself with `customElements.define("lens-runner", LensRunnerElement)` (guarded so importing the module in node never touches the DOM), re-mounts on attribute changes and cleans up in `disconnectedCallback`. `mountLensRunner` returns `{ game, input, unmount() }` for hosts that want deeper control.

### iframe / postMessage bridge

For hosts that prefer isolation (LMS pages, docs sites, note plugins), the built app doubles as the bridge guest: opened with `#bridge` in the URL hash, `apps/web/src/plugin/bridgeHost.ts` skips the full game UI, announces readiness and speaks a tiny protocol (`apps/web/src/plugin/bridge.ts`):

```ts
// Host side
const frame = document.createElement("iframe");
frame.src = "lensrunner/index.html#bridge";
document.body.appendChild(frame);
frame.contentWindow.postMessage(
  { type: "lensrunner:load", level: "tutorial/reflection" }, // id, JSON string or document
  "*",
);
window.addEventListener("message", (e) => {
  if (e.data?.type === "lensrunner:ready") console.log("embeddable levels:", e.data.levels);
  if (e.data?.type === "lensrunner:event") handle(e.data.event); // photonDied, receiverLocked, runEnd, ...
  if (e.data?.type === "lensrunner:error") console.warn(e.data.message);
});
// ...later: frame.contentWindow.postMessage({ type: "lensrunner:unmount" }, "*");
```

The guest parses the level, mounts the game via `mountLensRunner`, and forwards every run event back with `parent.postMessage({ type: "lensrunner:event", event }, "*")`. Bad levels produce a `lensrunner:error` message instead of crashing the guest. The whole protocol is unit-tested in node (`apps/web/test/plugin.test.ts`) with faked DOM globals.

Because the engine is authoritative and UI-independent, hosts may also skip the built-in renderer entirely: subscribe to `trace()` beams and draw them with your own renderer — the physics stays identical and testable either way.

## Status

Steps 1–22 of the plan are complete:

- Math/ray primitives (`src/math`), the element model (`src/elements`), the deterministic per-channel ray tracer (`src/tracer`), and the run simulation (`src/run/simulate.ts` — photon advancing along the traced polyline, dying on beam-break/sub-threshold energy, charging at focal points, locking color-keyed receivers from any captured beam) are all implemented and tested.
- The level schema, six tutorial levels (Reflection, Refraction, Focus, Dispersion, TIR, Mixed) and the solvability harness are in place; every shipped level is proven solvable by its authored solution and proven not to complete untouched.
- The Canvas 2D renderer (additive-glow beams, element glyphs, receivers, HUD, camera follow, continuous re-trace while dragging) is implemented and benchmarked at 60fps (`npm run bench:render`).
- Full input handling is implemented: drag to move, wheel/Q/E rotate, keyboard nudging, inventory placement, reset, undo/redo, and touch controls with large hit targets (on-screen rotate/undo/redo/reset buttons plus a widened touch grab radius).
- The game-state machine is wired into the app: title, level select (with sequential unlocks and an unlock-all toggle), in-run pause (Escape/P), results with stars and criteria, and the campaign finale — with localStorage persistence of progress, records and settings.
- The physics overlay (teacher mode) is implemented: ray vectors, focal points, per-channel index of refraction, intensity readouts, a large-text projector setting and the unlock-all toggle — all persisted, toggled with F or from the level-select panel, and benchmarked inside the 60fps budget.
- Procedural WebAudio is implemented: ambience drone plus focus-lock, TIR ping, receiver-charge, photon-death and run-won cues, with independent master/ambience/effects volumes and a mute setting (M key or the level-select panel), all persisted.
- Author mode is implemented: in-browser level editor with element rows, placement form, apply-authored-solution, JSON export/import, and accidental-completion warnings surfaced inline; campaign levels are never mutated by authoring.
- Accessibility and performance hardening is implemented: reduced-motion setting (R key, persisted, freezes pulse effects and honors `prefers-reduced-motion`), colorblind-safe palette with shape markers (C key, persisted), visible focus rings, an ARIA live run-status announcer (throttled, no spam), a ray-budget cap on rendered beams (`maxRenderBeams`, default 256), and a headless full-campaign test (`apps/web/test/campaign.test.ts`) asserting no crashes across every level.
- This README documents the optics-as-runner-mechanic design, dev/build/test workflow, the level JSON format, GitHub Pages deployment, and the plugin story.
- The plugin packaging layer is implemented: the `lensrunner.plugin.json` manifest (shipped in the build output and validated by `validateManifest`), the `<lens-runner>` custom element plus `mountLensRunner(container, options)` programmatic API, and the iframe/postMessage bridge guest (`#bridge` hash) — all covered by `apps/web/test/plugin.test.ts`.
- The core differentiator is proven in-repo: `packages/core/test/midrun.test.ts` re-traces mid-run while an optic is dragged/rotated and asserts the photon path changes deterministically (byte-identical replays of identical edit scripts), and the frame-time benchmark result is committed above.
