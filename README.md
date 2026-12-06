# LensRunner

**A browser runner where you _are_ the photon: bend your own beam in real time with lenses, mirrors and prisms — focusing, dispersion and total internal reflection are how you move.**

![LensRunner on desktop](docs/screenshots/desktop.png)
![LensRunner on mobile](docs/screenshots/mobile.png)

Zero backend, zero asset downloads, static build deployable to GitHub Pages. TypeScript (strict) + Vite + Canvas 2D, with a headless deterministic optics engine in `packages/core`.

## Why it's better than the alternatives

Most runner games give you jump and slide; LensRunner gives you **Snell's law**. Compared to the existing optics projects it improves on:

| Project                 | What it does well                                    | What LensRunner adds                                                                                                                                           |
| ----------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Optics2026**          | Static drag-and-drop optics lesson, teaching overlay | Real-time photon run — every placement is simultaneously a puzzle answer _and_ a timing decision                                                               |
| **photon-maze**         | Polished static puzzle (place, then evaluate)        | The beam re-traces _every frame_ while the photon is already moving — finite aperture, reflectivity loss and Snell's law become pressure, not a post-hoc check |
| **3D optics sandboxes** | Rich visuals                                         | Crisp 2D optical-bench presentation with a physics overlay (ray vectors, focal lengths, intensity, n per channel) that's easy to read                          |
| **Solved-state gates**  | Receivers light up, level ends                       | Optics _is_ the movement mechanic: beam energy budget, focal-point passage, chromatic separation and TIR are how you travel, not how you win a screen          |
| **No authoring tools**  | —                                                    | In-browser level editor, JSON export/import, and a deterministic replay/solution hash so levels are verifiable and shareable                                   |

The differentiator is proven in-repo by `packages/core/test/midrun.test.ts`: it re-traces mid-run while an optic is dragged/rotated and asserts the photon path changes at the same elapsed time — and that replaying the identical drag/rotate script twice produces byte-identical state snapshots and event streams.

## Features

- **Headless, deterministic optics core** — Vec2/Ray math, segment intersection, Fresnel-weighted reflection, Snell refraction with total internal reflection, thin-lens focusing, convex-polygon prisms. Same scene + same options + same step sequence ⇒ byte-identical run states.
- **Per-channel (R/G/B) dispersion** — wavelength-dependent index of refraction (Cauchy model), so white light genuinely separates through prisms and color-keyed gates become a real mechanic.
- **Beam energy model** — aperture clipping, inverse-square falloff, reflectivity loss and absorbers. The photon dies if the beam reaching it is too dim or too wide/narrow for the receiver. Physics is the fail state.
- **Real-time runner loop** — the photon advances along the traced polyline at a fixed timestep while the player keeps dragging, rotating and swapping optics; the beam re-traces every frame.
- **Focus mechanic** — passing near a lens focal point "charges" the photon; the thin-lens equation is how you earn score.
- **Full optical bench** — emitters, finite double-sided mirrors, thin convex/concave lenses, prisms, slits, splitters, absorbers, color receivers and moving gates.
- **Scoring & stars** — from time, optics used, beam energy remaining and targets hit; persistent local records and best-run replay hashes.
- **Six-level campaign** — Reflection, Refraction, Focus, Dispersion, TIR, Mixed Runs, each with three progressive hints; sequential unlocks plus an unlock-all setting.
- **Physics overlay (F key)** — ray vectors, focal points, per-channel index of refraction, intensity readouts; large-text projector mode for classrooms.
- **Author mode** — in-browser level editor, authored-solution application, accidental-completion detection, JSON level export/import.
- **CI-grade solvability** — every shipped level is proven solvable by its authored solution _and_ proven unsolvable when untouched.
- **Accessibility** — reduced motion, colorblind-safe palettes with shape markers, keyboard-only placement and rotation, visible focus, ARIA live run status, large touch controls, independent audio mix.
- **Procedural WebAudio** — focus lock, TIR ping, receiver charge, photon death and run-won cues, plus an ambience drone. No asset downloads.
- **60fps, enforced** — `npm run bench:render` drives the exact browser game loop against a headless canvas and fails if p95 or mean frame time exceeds the 16.67 ms budget (committed result: plain mean 1.19 ms / p95 1.77 ms; overlay large-text mean 1.87 ms / p95 3.04 ms).

## Install and run

Requires Node 18+ and npm (workspaces).

```bash
npm install        # install all workspaces
npm run dev        # Vite dev server for apps/web → http://localhost:5173
npm run build      # type-check + build core and web (output: apps/web/dist)
```

In-game keys: **drag** to move optics, **wheel / Q / E** to rotate, **arrow keys** to nudge, **Delete** to remove, **Ctrl/Cmd+Z** / **Ctrl/Cmd+Shift+Z** undo/redo, **R** reset run, **Shift+R** restore level, **Escape/P** pause, **F** physics overlay, **M** mute, **C** colorblind palette. Touch controls with large hit targets are on-screen.

### Deploying to GitHub Pages

The web app is a fully static build with relative asset paths, so it works from any subpath. The shipped workflow `.github/workflows/ci.yml` runs type-check, lint, format check, the full test suite (including the solvability harness) and the build on every push and PR, and publishes `apps/web/dist` to Pages on pushes to `main`. One-time setup: **Settings → Pages → Source: GitHub Actions**. Alternatively, `npx gh-pages -d apps/web/dist` and point Pages at that branch.

## Tests

```bash
npm test                   # all Vitest suites (engine, tracer, run, solvability, web, plugin)
npm test -- solvability    # level solvability harness over every shipped level
npm test -- campaign       # headless full-campaign run, asserting no crashes
npm test -- author         # author-mode tests
npm run lint               # ESLint
npm run typecheck          # tsc -b across projects
npm run bench:render       # frame-time benchmark (60fps gate, exits 1 on failure)
```

The engine is UI-independent, so the whole campaign — including every level's authored solution — is verified headlessly in CI, not just by hand.

## Workspace layout

```
packages/core   @lensrunner/core — headless, deterministic optics engine (no DOM)
apps/web        @lensrunner/web  — Canvas 2D renderer, input and game states (Vite)
```

- **TypeScript (strict)** everywhere, project references via `tsc -b`
- **Vitest** for engine/unit/solvability tests (root config: `vitest.config.ts`)
- **ESLint** (flat config) + **Prettier**
- Zero backend; static build deployable to GitHub Pages

## Level JSON format

Level files live in `packages/core/src/levels/*.json` and are registered in campaign order by `LEVEL_FILES` / `LEVEL_IDS`. The schema (`levels/schema.ts`) validates every document and never throws — it returns issues so the author UI can surface them inline.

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

`packages/core/test/solvability.test.ts` runs the harness over every level file on disk plus unit tests for the harness itself. The in-browser author mode uses the same machinery: apply-authored-solution, JSON export/import, and accidental-completion warnings (a draft that wins with zero moves).

## Plugin embedding

All game logic lives in `@lensrunner/core` (`packages/core`), which never touches the DOM. `apps/web` is only a thin Canvas 2D adapter that consumes the tracer output and forwards pointer/keyboard events. That split is the plugin story: the core API, the `lensrunner.plugin.json` manifest, the `<lens-runner>` custom element and the iframe/postMessage bridge are all implemented in-repo (`apps/web/src/plugin`, `apps/web/public/lensrunner.plugin.json`, `apps/web/test/plugin.test.ts`).

### `@lensrunner/core`

Pure ESM TypeScript with zero dependencies. Public surface (`packages/core/src/index.ts`):

- **Math** — `Vec2` ops, `Ray`, segment/ray intersection, `reflect`, Snell `refract` with TIR detection, clamp helpers.
- **Elements** — the element model (emitter, finite double-sided mirror, thin convex/concave lens, convex-polygon prism, slit, splitter, absorber, receiver, gate) with a registry and JSON validation (`validateElementData`, `computeGeometry`).
- **Tracer** — `buildScene(levelDoc)` turns a validated level into the flat scene; `trace(scene, opts)` returns a deterministically sorted `Beam[]` with per-channel intensity, endpoints and reflection/refraction events.
- **Run simulation** — `createRun(scene, opts)` returns a controller: `state`, `beams`, `reset()`, `retarget()`, `setScene(scene)`, `step(dt)`, `advance(steps)` and `on(event, listener)` emitting `photonDied`, `receiverLocked`, `focusCharged` and `runEnd`. Fixed timestep, no wall-clock reads, no RNG — two controllers stepped in lockstep produce byte-identical snapshots. `setScene` swaps the scene mid-run while keeping the photon's progress: that is the drag/rotate-while-running mechanic.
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
