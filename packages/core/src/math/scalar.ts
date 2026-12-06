/**
 * Scalar helpers: clamping, interpolation, snapping and angle normalization.
 */

/** Clamp `v` into the closed interval [min, max]. Returns NaN if bounds are inverted. */
export function clamp(v: number, min: number, max: number): number {
  if (min > max) return NaN;
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

/** Clamp into [0, 1] — used constantly for beam intensity. */
export function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

/** Linear interpolation; t is not clamped (extrapolation allowed). */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Inverse of `lerp`: where does `v` sit between a and b? Unclamped. */
export function inverseLerp(a: number, b: number, v: number): number {
  if (a === b) return 0;
  return (v - a) / (b - a);
}

/** Map `v` from [inMin, inMax] to [outMin, outMax], clamped to the output range. */
export function remap(
  v: number,
  inMin: number,
  inMax: number,
  outMin: number,
  outMax: number,
): number {
  if (inMax === inMin) return outMin;
  const t = clamp01((v - inMin) / (inMax - inMin));
  return outMin + (outMax - outMin) * t;
}

/** Snap `v` to the nearest multiple of `step`. */
export function snap(v: number, step: number): number {
  if (step === 0) return v;
  return Math.round(v / step) * step;
}

/** Normalize an angle in radians to [0, 2PI). */
export function wrapAngle(rad: number): number {
  const twoPi = Math.PI * 2;
  let a = rad % twoPi;
  if (a < 0) a += twoPi;
  return a;
}

/** Normalize an angle in radians to (-PI, PI]. */
export function wrapAngleSigned(rad: number): number {
  return wrapAngle(rad + Math.PI) - Math.PI;
}

/** True when `a` and `b` are within `eps` (defaults to 1e-9). */
export function approxEqual(a: number, b: number, eps = 1e-9): boolean {
  return Math.abs(a - b) <= eps;
}
