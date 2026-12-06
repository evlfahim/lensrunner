/**
 * @lensrunner/core — headless, deterministic optics engine.
 * This package must never touch the DOM.
 */

export const CORE_VERSION = "0.1.0";

export * from "./math/vec2.js";
export * from "./math/scalar.js";
export * from "./math/ray.js";
export * from "./elements/common.js";
export * from "./elements/definitions.js";
export * from "./elements/schema.js";
export * from "./tracer/channels.js";
export * from "./tracer/scene.js";
export * from "./tracer/trace.js";
export * from "./run/simulate.js";
export * from "./levels/index.js";

/** A minimal deterministic PRNG (mulberry32) used by future run simulation. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
