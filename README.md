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

| Command             | What it does                    |
| ------------------- | ------------------------------- |
| `npm install`       | Install all workspaces          |
| `npm run dev`       | Vite dev server for `apps/web`  |
| `npm run build`     | Type-check + build core and web |
| `npm test`          | Run all Vitest suites           |
| `npm run lint`      | ESLint over the repo            |
| `npm run format`    | Prettier write                  |
| `npm run typecheck` | `tsc -b` across projects        |

## Status

Step 3 of the plan: the optical element model is defined in `packages/core`:

- `src/elements/common.ts` — shared types: `ElementKind`, `ElementData` (pure JSON
  data), `ValidatedElement`, `Surface`, `LensPlane`, `ElementGeometry`
- `src/elements/definitions.ts` — one definition per kind (emitter, finite
  double-sided mirror, thin convex/concave lens, convex-polygon prism, slit,
  splitter, absorber, color receiver, moving gate) with param validation,
  defaults, world-space geometry, and the `ELEMENT_REGISTRY`
  (`getDefinition` / `hasKind` / `validateElementData` / `computeGeometry`).
  `focusParallelRays()` implements the thin-lens model: parallel rays bend on
  the lens plane and converge at the computed focal point (concave lenses
  diverge from the virtual focus).
- `src/elements/schema.ts` — `validateLevel()` JSON-schema validation for level
  documents (unknown kinds, duplicate ids, misplaced emitter, malformed params
  are reported as issues, never thrown).

Covered by 20 unit tests including the required thin-lens focus proof (parallel
rays pass through the focal point to 1e-9), registry completeness, geometry of
mirrors/lenses/prisms/slits, and schema edge cases. Steps 1–2 (math/ray
primitives, 43 tests) remain green; the ray tracer, run simulation and renderer
land in later steps.
