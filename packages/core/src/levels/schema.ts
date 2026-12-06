/**
 * Level schema: the full, versioned shape of a LensRunner level file.
 *
 * A level file is a JSON document with:
 *
 * {
 *   "version": 1,
 *   "id": "chapter/level",
 *   "name": "First Light",
 *   "chapter": "reflection",
 *   "bounds": { "width": 20, "height": 12 },
 *   "emitter": { "id": "src", "kind": "emitter", "position": {...}, "rotationDeg": 0, "params": {...} },
 *   "elements": [ ... ],            // optics the player may place/rotate
 *   "receivers": [ ... ],           // color-keyed targets (kind must be "receiver")
 *   "hints": [ "hint 1", "hint 2", "hint 3" ],
 *   "solution": {                   // authored solution: proves the level is solvable
 *     "moves": [                    // applied in order to the untouched level
 *       { "op": "place", "id": "m1", "element": { ...ElementData } },
 *       { "op": "move",  "id": "m1", "position": { "x": 4, "y": 0 } },
 *       { "op": "rotate", "id": "m1", "rotationDeg": 45 },
 *       { "op": "remove", "id": "m1" }
 *     ]
 *   },
 *   "run": { "photonSpeed": 4, "maxSteps": 36000 }   // optional run tuning
 * }
 *
 * Validation is pure: it returns issues instead of throwing, so the author-mode
 * UI can surface them inline. Unknown top-level keys are allowed (forward
 * compatibility) but unknown element kinds, malformed elements, bad hints and
 * malformed solutions are reported.
 */

import { hasKind, validateElementData } from "../elements/definitions.js";
import type { ElementData, ElementKind } from "../elements/common.js";
import type { SchemaIssue, SchemaResult } from "../elements/common.js";

/** The current level schema version. */
export const LEVEL_SCHEMA_VERSION = 1;

/** A single authored move in a level solution. */
export type SolutionMove =
  | { op: "place"; id: string; element: ElementData }
  | { op: "move"; id: string; position: { x: number; y: number } }
  | { op: "rotate"; id: string; rotationDeg: number }
  | { op: "remove"; id: string };

/** Optional run tuning carried by a level. */
export interface LevelRunOptions {
  photonSpeed?: number;
  maxSteps?: number;
}

/** The full level document shape. */
export interface LevelFile {
  version: number;
  id: string;
  name: string;
  chapter?: string;
  bounds?: { width: number; height: number };
  emitter: ElementData;
  elements: ElementData[];
  receivers: ElementData[];
  hints: string[];
  solution: { moves: SolutionMove[] };
  run?: LevelRunOptions;
  [key: string]: unknown;
}

const KNOWN_KINDS_EXCEPT_EMITTER: ElementKind[] = [
  "mirror",
  "lens",
  "prism",
  "slit",
  "splitter",
  "absorber",
  "receiver",
  "gate",
];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function isElementData(v: unknown): v is ElementData {
  return isRecord(v) && typeof v.id === "string" && typeof v.kind === "string";
}

/** Validate one element at a given JSON path. */
function checkElement(
  raw: unknown,
  path: string,
  allowedKinds: readonly ElementKind[],
  seenIds: Set<string>,
  issues: SchemaIssue[],
): void {
  if (!isElementData(raw)) {
    issues.push({ path, message: "element must be an object with string id and kind" });
    return;
  }
  if (!hasKind(raw.kind)) {
    issues.push({ path: `${path}.kind`, message: `unknown element kind: ${raw.kind}` });
    return;
  }
  if (!allowedKinds.includes(raw.kind)) {
    issues.push({
      path: `${path}.kind`,
      message: `kind "${raw.kind}" is not allowed at ${path} (expected one of: ${allowedKinds.join(", ")})`,
    });
    return;
  }
  if (seenIds.has(raw.id)) {
    issues.push({ path: `${path}.id`, message: `duplicate element id: ${raw.id}` });
  }
  seenIds.add(raw.id);
  const result = validateElementData(raw);
  if (!result.ok) {
    for (const err of result.errors) {
      issues.push({ path, message: err });
    }
  }
}

/** Validate one authored solution move. */
function checkMove(raw: unknown, path: string, issues: SchemaIssue[]): void {
  if (!isRecord(raw)) {
    issues.push({ path, message: "solution move must be an object" });
    return;
  }
  if (typeof raw.op !== "string" || !["place", "move", "rotate", "remove"].includes(raw.op)) {
    issues.push({ path: `${path}.op`, message: `unknown solution op: ${String(raw.op)}` });
    return;
  }
  if (typeof raw.id !== "string" || raw.id.length === 0) {
    issues.push({ path: `${path}.id`, message: "solution move id must be a non-empty string" });
    return;
  }
  switch (raw.op) {
    case "place":
      if (!isElementData(raw.element)) {
        issues.push({
          path: `${path}.element`,
          message: "place move requires an element object",
        });
      } else {
        const result = validateElementData(raw.element);
        if (!result.ok) {
          for (const err of result.errors) {
            issues.push({ path: `${path}.element`, message: err });
          }
        }
      }
      break;
    case "move":
      if (
        !isRecord(raw.position) ||
        !isFiniteNumber(raw.position.x) ||
        !isFiniteNumber(raw.position.y)
      ) {
        issues.push({
          path: `${path}.position`,
          message: "move requires a finite {x, y} position",
        });
      }
      break;
    case "rotate":
      if (!isFiniteNumber(raw.rotationDeg)) {
        issues.push({
          path: `${path}.rotationDeg`,
          message: "rotate requires a finite rotationDeg",
        });
      }
      break;
    case "remove":
      break;
  }
}

/**
 * Validate a level file. Returns `{ ok, issues }`; never throws.
 *
 * Required: `version` (1), `id`, `name`, `emitter`, `elements` (array),
 * `receivers` (array), `hints` (array of strings), `solution.moves` (array).
 */
export function validateLevelFile(doc: unknown): SchemaResult {
  const issues: SchemaIssue[] = [];

  if (!isRecord(doc)) {
    return { ok: false, issues: [{ path: "", message: "level document must be an object" }] };
  }

  if (doc.version !== LEVEL_SCHEMA_VERSION) {
    issues.push({
      path: "version",
      message: `version must be ${LEVEL_SCHEMA_VERSION} (got ${JSON.stringify(doc.version)})`,
    });
  }
  if (typeof doc.id !== "string" || doc.id.length === 0) {
    issues.push({ path: "id", message: "id must be a non-empty string" });
  }
  if (typeof doc.name !== "string" || doc.name.length === 0) {
    issues.push({ path: "name", message: "name must be a non-empty string" });
  }
  if (doc.chapter !== undefined && typeof doc.chapter !== "string") {
    issues.push({ path: "chapter", message: "chapter must be a string when present" });
  }
  if (doc.bounds !== undefined) {
    if (
      !isRecord(doc.bounds) ||
      !isFiniteNumber(doc.bounds.width) ||
      !isFiniteNumber(doc.bounds.height)
    ) {
      issues.push({ path: "bounds", message: "bounds must be a finite {width, height} object" });
    }
  }

  const seenIds = new Set<string>();

  if (doc.emitter === undefined) {
    issues.push({ path: "emitter", message: "level must have an emitter" });
  } else {
    checkElement(doc.emitter, "emitter", ["emitter"], seenIds, issues);
  }

  if (!Array.isArray(doc.elements)) {
    issues.push({ path: "elements", message: "elements must be an array" });
  } else {
    doc.elements.forEach((el, i) =>
      checkElement(el, `elements[${i}]`, KNOWN_KINDS_EXCEPT_EMITTER, seenIds, issues),
    );
  }

  if (!Array.isArray(doc.receivers)) {
    issues.push({ path: "receivers", message: "receivers must be an array" });
  } else {
    doc.receivers.forEach((el, i) =>
      checkElement(el, `receivers[${i}]`, ["receiver"], seenIds, issues),
    );
  }

  if (!Array.isArray(doc.hints)) {
    issues.push({ path: "hints", message: "hints must be an array of strings" });
  } else {
    doc.hints.forEach((hint, i) => {
      if (typeof hint !== "string" || hint.length === 0) {
        issues.push({ path: `hints[${i}]`, message: "hint must be a non-empty string" });
      }
    });
  }

  if (!isRecord(doc.solution) || !Array.isArray(doc.solution.moves)) {
    issues.push({ path: "solution", message: "solution must be an object with a moves array" });
  } else {
    doc.solution.moves.forEach((move, i) => checkMove(move, `solution.moves[${i}]`, issues));
  }

  if (doc.run !== undefined) {
    if (!isRecord(doc.run)) {
      issues.push({ path: "run", message: "run must be an object when present" });
    } else {
      if (doc.run.photonSpeed !== undefined && !isFiniteNumber(doc.run.photonSpeed)) {
        issues.push({ path: "run.photonSpeed", message: "photonSpeed must be a finite number" });
      }
      if (doc.run.maxSteps !== undefined && !isFiniteNumber(doc.run.maxSteps)) {
        issues.push({ path: "run.maxSteps", message: "maxSteps must be a finite number" });
      }
    }
  }

  return { ok: issues.length === 0, issues };
}

/**
 * Parse and validate a level file, returning the typed document or throwing
 * with a readable message listing every issue. Used by loaders and the
 * solvability harness.
 */
export function parseLevelFile(doc: unknown): LevelFile {
  const result = validateLevelFile(doc);
  if (!result.ok) {
    const detail = result.issues.map((i) => `${i.path || "<root>"}: ${i.message}`).join("; ");
    throw new Error(`invalid level file: ${detail}`);
  }
  return doc as LevelFile;
}
