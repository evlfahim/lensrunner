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

Step 2 of the plan: pure 2D math and ray primitives implemented in `packages/core`:

- `src/math/vec2.ts` — Vec2 ops (add/sub/scale/dot/cross/length/normalize/rotate/perp/lerp/equals)
- `src/math/scalar.ts` — clamp/clamp01/lerp/inverseLerp/remap/snap/angle wrapping
- `src/math/ray.ts` — Ray & Segment primitives, ray–segment / segment–segment / ray–line
  intersection (discriminated-union results, no exceptions in the hot path), closest-point-on-
  segment, Fresnel-style `reflect`, Snell `refract` with total-internal-reflection detection,
  and `criticalAngle`

Covered by 41 unit tests including edge cases (parallel/degenerate segments, behind-the-ray
misses, endpoint hits, grazing incidence at the critical angle, dense→rare vs rare→dense
refraction). The deterministic PRNG from step 1 remains exported. The ray tracer, run
simulation and renderer land in later steps.
