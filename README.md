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

Step 1 of the plan: workspace scaffolded with a passing smoke test. The core engine
(`packages/core/src/index.ts`) currently exposes a deterministic PRNG; the ray tracer,
run simulation and renderer land in later steps.
