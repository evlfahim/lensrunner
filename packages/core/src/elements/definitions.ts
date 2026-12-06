/**
 * Optical element definitions: one per kind. Each definition knows how to
 * validate/normalize its params, how to compute world-space geometry, and
 * (for lenses) how to focus parallel rays.
 */

import { add, scale, sub, type Vec2 } from "../math/vec2.js";
import {
  makeSurface,
  rotateDeg,
  type ElementData,
  type ElementGeometry,
  type ElementKind,
  type ElementValidation,
  type Surface,
  type ValidatedElement,
} from "./common.js";

/** Unit direction of an element's local +x axis after rotation. */
export function axisDir(rotationDeg: number): Vec2 {
  return rotateDeg({ x: 1, y: 0 }, rotationDeg);
}

/** Unit direction of an element's local +y axis after rotation. */
export function planeDir(rotationDeg: number): Vec2 {
  return rotateDeg({ x: 0, y: 1 }, rotationDeg);
}

/** A parameter validator: returns an error message or null when valid. */
type ParamCheck = (value: unknown, path: string) => string | null;

function num(): ParamCheck {
  return (value, p) => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return `${p} must be a finite number`;
    }
    return null;
  };
}

function positive(): ParamCheck {
  return (value, p) => {
    const err = num()(value, p);
    if (err) return err;
    if ((value as number) <= 0) return `${p} must be > 0`;
    return null;
  };
}

function nonNegative(): ParamCheck {
  return (value, p) => {
    const err = num()(value, p);
    if (err) return err;
    if ((value as number) < 0) return `${p} must be >= 0`;
    return null;
  };
}

function oneOf(allowed: readonly string[]): ParamCheck {
  return (value, p) => {
    if (typeof value !== "string" || !allowed.includes(value)) {
      return `${p} must be one of: ${allowed.join(", ")}`;
    }
    return null;
  };
}

const COLOR_CHANNELS = ["R", "G", "B"] as const;

/** Validate a channel-set string: non-empty, only R/G/B characters. */
function channelSet(): ParamCheck {
  return (value, p) => {
    if (typeof value !== "string" || value.length === 0) {
      return `${p} must be a non-empty string of R, G and/or B`;
    }
    for (const ch of value) {
      if (!COLOR_CHANNELS.includes(ch as (typeof COLOR_CHANNELS)[number])) {
        return `${p} must be a non-empty string of R, G and/or B`;
      }
    }
    return null;
  };
}

/** Validate a params object against a set of checks; returns normalized params. */
function validateParams(
  params: Record<string, unknown> | undefined,
  checks: Record<string, ParamCheck>,
  defaults: Record<string, unknown>,
): { params: Record<string, unknown>; errors: string[] } {
  const errors: string[] = [];
  const out: Record<string, unknown> = { ...defaults };
  const given = params ?? {};
  for (const key of Object.keys(given)) {
    if (!(key in checks)) errors.push(`unknown param "${key}"`);
  }
  for (const [key, check] of Object.entries(checks)) {
    if (given[key] !== undefined) {
      const err = check(given[key], `params.${key}`);
      if (err) errors.push(err);
      else out[key] = given[key];
    }
  }
  return { params: out, errors };
}

/** Validate the shared base fields of an element. */
function validateBase(data: ElementData): string[] {
  const errors: string[] = [];
  if (typeof data.id !== "string" || data.id.length === 0)
    errors.push("id must be a non-empty string");
  if (
    typeof data.position !== "object" ||
    data.position === null ||
    !Number.isFinite((data.position as Vec2).x) ||
    !Number.isFinite((data.position as Vec2).y)
  ) {
    errors.push("position must be a finite {x, y} vector");
  }
  if (typeof data.rotationDeg !== "number" || !Number.isFinite(data.rotationDeg)) {
    errors.push("rotationDeg must be a finite number");
  }
  return errors;
}

/**
 * Build a validated element from raw data using a definition.
 * Pure: no mutation of the input.
 */
export function validateElement(data: ElementData, def: ElementDefinition): ElementValidation {
  const errors = validateBase(data);
  const { params, errors: paramErrors } = validateParams(
    data.params,
    def.paramChecks,
    def.defaultParams,
  );
  errors.push(...paramErrors);
  if (errors.length > 0) return { ok: false, errors };
  const element: ValidatedElement = {
    id: data.id,
    kind: data.kind,
    position: { x: data.position.x, y: data.position.y },
    rotationDeg: data.rotationDeg,
    params,
  };
  return { ok: true, element };
}

/** Everything the registry needs to know about one element kind. */
export interface ElementDefinition {
  kind: ElementKind;
  /** Human-readable name (used in UI and error messages). */
  label: string;
  /** Param validators keyed by param name. */
  paramChecks: Record<string, ParamCheck>;
  /** Defaults applied when a param is omitted. */
  defaultParams: Record<string, unknown>;
  /** Compute world-space geometry from validated element data. */
  geometry(el: ValidatedElement): ElementGeometry;
}

/** Registry of element definitions keyed by kind. */
export type ElementRegistry = ReadonlyMap<ElementKind, ElementDefinition>;

// ---------------------------------------------------------------------------
// Emitter
// ---------------------------------------------------------------------------

const emitterDef: ElementDefinition = {
  kind: "emitter",
  label: "Emitter",
  paramChecks: {
    beamWidth: nonNegative(),
    intensity: positive(),
    channels: channelSet(),
  },
  defaultParams: { beamWidth: 1, intensity: 1, channels: "RGB" },
  geometry(_el) {
    // Emitters have no surfaces; the tracer spawns rays from `position`
    // along `axisDir(rotationDeg)` with the given width/intensity.
    return { surfaces: [], focalPoints: [] };
  },
};

// ---------------------------------------------------------------------------
// Mirror (finite, double-sided)
// ---------------------------------------------------------------------------

const mirrorDef: ElementDefinition = {
  kind: "mirror",
  label: "Mirror",
  paramChecks: {
    length: positive(),
    reflectivity: (value, p) => {
      const err = num()(value, p);
      if (err) return err;
      if ((value as number) < 0 || (value as number) > 1) return `${p} must be in [0, 1]`;
      return null;
    },
  },
  defaultParams: { length: 2, reflectivity: 0.95 },
  geometry(el) {
    const half = (el.params.length as number) / 2;
    const dir = axisDir(el.rotationDeg);
    const normal = planeDir(el.rotationDeg);
    const a = sub(el.position, scale(dir, half));
    const b = add(el.position, scale(dir, half));
    return {
      surfaces: [makeSurface(a, b, normal)],
      focalPoints: [],
    };
  },
};

// ---------------------------------------------------------------------------
// Lens (thin, convex or concave)
// ---------------------------------------------------------------------------

const lensDef: ElementDefinition = {
  kind: "lens",
  label: "Lens",
  paramChecks: {
    focalLength: positive(),
    aperture: positive(),
    shape: oneOf(["convex", "concave"]),
  },
  defaultParams: { focalLength: 2, aperture: 1.2, shape: "convex" },
  geometry(el) {
    const f = el.params.focalLength as number;
    const aperture = el.params.aperture as number;
    const shape = el.params.shape as string;
    const dir = planeDir(el.rotationDeg);
    const axis = axisDir(el.rotationDeg);
    // Convex: real foci at +/- f along the optical axis.
    // Concave: virtual foci at -/+ f (diverging).
    const sign = shape === "convex" ? 1 : -1;
    const focalPoints = [
      add(el.position, scale(axis, sign * f)),
      add(el.position, scale(axis, -sign * f)),
    ];
    return {
      surfaces: [],
      lens: { center: el.position, dir },
      focalPoints,
      apertureHalfWidth: aperture / 2,
    };
  },
};

/**
 * Focus a bundle of rays parallel to `axis` through a thin lens.
 *
 * Thin-lens model: each ray travels to the lens plane, then bends so it
 * passes through the image-side focal point. Returns the outgoing ray for
 * each incoming ray (same origin convention: the intersection point with
 * the lens plane).
 *
 * This is the pure behavior function the tracer (step 4) will use, and the
 * one the unit tests verify: parallel rays must converge at the focal point.
 */
export function focusParallelRays(
  el: ValidatedElement,
  rays: ReadonlyArray<{ origin: Vec2; direction: Vec2 }>,
): Array<{ origin: Vec2; direction: Vec2 }> {
  const geo = lensDef.geometry(el);
  const lens = geo.lens!;
  const shape = el.params.shape as string;
  const f = el.params.focalLength as number;
  const sign = shape === "convex" ? 1 : -1;
  const axis = axisDir(el.rotationDeg);
  const focal = add(el.position, scale(axis, sign * f));

  return rays.map((ray) => {
    // Intersect the ray with the lens plane (point `center`, direction `dir`).
    const denom = ray.direction.x * lens.dir.y - ray.direction.y * lens.dir.x;
    if (Math.abs(denom) < 1e-12) {
      // Ray parallel to the lens plane: it never crosses; pass through unchanged.
      return { origin: ray.origin, direction: ray.direction };
    }
    const diff = sub(lens.center, ray.origin);
    const t = (diff.x * lens.dir.y - diff.y * lens.dir.x) / denom;
    const hit = add(ray.origin, scale(ray.direction, t));
    // Convex: outgoing direction points toward the real focal point.
    // Concave: outgoing direction points away from the virtual focal point
    // (the backward extension of the outgoing ray passes through it).
    const away = sign === 1 ? sub(focal, hit) : sub(hit, focal);
    const len = Math.hypot(away.x, away.y);
    return { origin: hit, direction: { x: away.x / len, y: away.y / len } };
  });
}

// ---------------------------------------------------------------------------
// Prism (convex polygon)
// ---------------------------------------------------------------------------

const prismDef: ElementDefinition = {
  kind: "prism",
  label: "Prism",
  paramChecks: {
    vertices: (value, p) => {
      if (!Array.isArray(value) || value.length < 3)
        return `${p} must be an array of >= 3 vertices`;
      for (let i = 0; i < value.length; i++) {
        const v = value[i];
        if (
          typeof v !== "object" ||
          v === null ||
          !Number.isFinite((v as Vec2).x) ||
          !Number.isFinite((v as Vec2).y)
        ) {
          return `${p}[${i}] must be a finite {x, y} vector`;
        }
      }
      return null;
    },
    index: positive(),
  },
  defaultParams: { vertices: [], index: 1.5 },
  geometry(el) {
    const verts = el.params.vertices as Vec2[];
    if (verts.length < 3) return { surfaces: [], focalPoints: [] };
    const surfaces: Surface[] = [];
    for (let i = 0; i < verts.length; i++) {
      const a = add(el.position, rotateDeg(verts[i], el.rotationDeg));
      const b = add(el.position, rotateDeg(verts[(i + 1) % verts.length], el.rotationDeg));
      const edge = sub(b, a);
      // Outward normal for a CCW polygon in a y-up frame is (edge.y, -edge.x).
      const normal = { x: edge.y, y: -edge.x };
      surfaces.push(makeSurface(a, b, normal));
    }
    return { surfaces, focalPoints: [] };
  },
};

// ---------------------------------------------------------------------------
// Slit (finite aperture that clips the beam)
// ---------------------------------------------------------------------------

const slitDef: ElementDefinition = {
  kind: "slit",
  label: "Slit",
  paramChecks: {
    length: positive(),
    gap: positive(),
  },
  defaultParams: { length: 2, gap: 0.4 },
  geometry(el) {
    const half = (el.params.length as number) / 2;
    const gapHalf = (el.params.gap as number) / 2;
    const dir = axisDir(el.rotationDeg);
    const normal = planeDir(el.rotationDeg);
    // Two barrier segments flanking a central gap.
    const left = sub(el.position, scale(dir, half));
    const gapA = sub(el.position, scale(dir, gapHalf));
    const gapB = add(el.position, scale(dir, gapHalf));
    const right = add(el.position, scale(dir, half));
    return {
      surfaces: [makeSurface(left, gapA, normal), makeSurface(gapB, right, normal)],
      focalPoints: [],
      apertureHalfWidth: gapHalf,
    };
  },
};

// ---------------------------------------------------------------------------
// Splitter (beam splitter: passes and reflects)
// ---------------------------------------------------------------------------

const splitterDef: ElementDefinition = {
  kind: "splitter",
  label: "Splitter",
  paramChecks: {
    length: positive(),
    splitRatio: (value, p) => {
      const err = num()(value, p);
      if (err) return err;
      if ((value as number) < 0 || (value as number) > 1) return `${p} must be in [0, 1]`;
      return null;
    },
  },
  defaultParams: { length: 2, splitRatio: 0.5 },
  geometry(el) {
    const half = (el.params.length as number) / 2;
    const dir = axisDir(el.rotationDeg);
    const normal = planeDir(el.rotationDeg);
    return {
      surfaces: [
        makeSurface(sub(el.position, scale(dir, half)), add(el.position, scale(dir, half)), normal),
      ],
      focalPoints: [],
    };
  },
};

// ---------------------------------------------------------------------------
// Absorber (kills the beam)
// ---------------------------------------------------------------------------

const absorberDef: ElementDefinition = {
  kind: "absorber",
  label: "Absorber",
  paramChecks: {
    length: positive(),
  },
  defaultParams: { length: 2 },
  geometry(el) {
    const half = (el.params.length as number) / 2;
    const dir = axisDir(el.rotationDeg);
    const normal = planeDir(el.rotationDeg);
    return {
      surfaces: [
        makeSurface(sub(el.position, scale(dir, half)), add(el.position, scale(dir, half)), normal),
      ],
      focalPoints: [],
    };
  },
};

// ---------------------------------------------------------------------------
// Receiver (color-keyed target)
// ---------------------------------------------------------------------------

const receiverDef: ElementDefinition = {
  kind: "receiver",
  label: "Receiver",
  paramChecks: {
    radius: positive(),
    channels: channelSet(),
    minIntensity: nonNegative(),
  },
  defaultParams: { radius: 0.5, channels: "RGB", minIntensity: 0.1 },
  geometry(el) {
    // Receivers are point targets with a capture radius; no surfaces.
    return { surfaces: [], focalPoints: [], apertureHalfWidth: el.params.radius as number };
  },
};

// ---------------------------------------------------------------------------
// Gate (moving aperture the photon must pass through)
// ---------------------------------------------------------------------------

const gateDef: ElementDefinition = {
  kind: "gate",
  label: "Gate",
  paramChecks: {
    length: positive(),
    gap: positive(),
    speed: nonNegative(),
    phase: nonNegative(),
  },
  defaultParams: { length: 2, gap: 0.8, speed: 0, phase: 0 },
  geometry(el) {
    // Gates are slits that oscillate along their plane axis; geometry here
    // is the static shape (the run simulation offsets it over time).
    const half = (el.params.length as number) / 2;
    const gapHalf = (el.params.gap as number) / 2;
    const dir = axisDir(el.rotationDeg);
    const normal = planeDir(el.rotationDeg);
    const left = sub(el.position, scale(dir, half));
    const gapA = sub(el.position, scale(dir, gapHalf));
    const gapB = add(el.position, scale(dir, gapHalf));
    const right = add(el.position, scale(dir, half));
    return {
      surfaces: [makeSurface(left, gapA, normal), makeSurface(gapB, right, normal)],
      focalPoints: [],
      apertureHalfWidth: gapHalf,
    };
  },
};

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

const definitions: ElementDefinition[] = [
  emitterDef,
  mirrorDef,
  lensDef,
  prismDef,
  slitDef,
  splitterDef,
  absorberDef,
  receiverDef,
  gateDef,
];

/** The built-in element registry. */
export const ELEMENT_REGISTRY: ElementRegistry = new Map(definitions.map((def) => [def.kind, def]));

/** Look up a definition by kind; throws for unknown kinds. */
export function getDefinition(kind: ElementKind): ElementDefinition {
  const def = ELEMENT_REGISTRY.get(kind);
  if (!def) throw new Error(`unknown element kind: ${kind}`);
  return def;
}

/** True when the kind is registered. */
export function hasKind(kind: string): kind is ElementKind {
  return ELEMENT_REGISTRY.has(kind as ElementKind);
}

/**
 * Validate + normalize an element using the built-in registry.
 * Convenience wrapper around `validateElement` + `getDefinition`.
 */
export function validateElementData(data: ElementData): ElementValidation {
  if (!hasKind(data.kind)) {
    return { ok: false, errors: [`unknown element kind: ${String(data.kind)}`] };
  }
  return validateElement(data, getDefinition(data.kind));
}

/** Compute geometry for a validated element via its definition. */
export function computeGeometry(el: ValidatedElement): ElementGeometry {
  return getDefinition(el.kind).geometry(el);
}
