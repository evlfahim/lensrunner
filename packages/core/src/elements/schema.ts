/**
 * JSON schema validation for level documents.
 *
 * The schema (informally):
 *
 * {
 *   "version": 1,
 *   "id": "chapter/level",            // optional
 *   "name": "string",                 // optional
 *   "emitter": { "position": {x,y}, "directionDeg": number, ... },
 *   "elements": [ ElementData, ... ], // mirrors/lenses/prisms/...
 *   "receivers": [ ElementData, ... ] // color-keyed targets
 * }
 *
 * Validation is pure and returns a list of issues instead of throwing, so
 * the author-mode UI can surface them inline.
 */

import { hasKind, validateElementData } from "./definitions.js";
import type { ElementData, ElementKind } from "./common.js";
import type { SchemaIssue, SchemaResult } from "./common.js";

/** The level document shape accepted by `validateLevel`. */
export interface LevelDocument {
  version?: number;
  id?: string;
  name?: string;
  emitter?: ElementData;
  elements?: ElementData[];
  receivers?: ElementData[];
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

function isElementData(v: unknown): v is ElementData {
  return isRecord(v) && typeof v.id === "string" && typeof v.kind === "string";
}

/**
 * Validate a level document. Returns `{ ok, issues }`; never throws.
 * Unknown top-level keys are allowed (forward compatibility) but unknown
 * element kinds and malformed elements are reported.
 */
export function validateLevel(doc: unknown): SchemaResult {
  const issues: SchemaIssue[] = [];

  if (!isRecord(doc)) {
    return { ok: false, issues: [{ path: "", message: "level document must be an object" }] };
  }

  if (doc.version !== undefined && (typeof doc.version !== "number" || doc.version !== 1)) {
    issues.push({ path: "version", message: "version must be 1 when present" });
  }
  if (doc.id !== undefined && typeof doc.id !== "string") {
    issues.push({ path: "id", message: "id must be a string" });
  }
  if (doc.name !== undefined && typeof doc.name !== "string") {
    issues.push({ path: "name", message: "name must be a string" });
  }

  const seenIds = new Set<string>();

  const checkElement = (raw: unknown, path: string, allowedKinds: readonly ElementKind[]): void => {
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
  };

  if (doc.emitter !== undefined) {
    checkElement(doc.emitter, "emitter", ["emitter"]);
  }
  if (doc.elements !== undefined) {
    if (!Array.isArray(doc.elements)) {
      issues.push({ path: "elements", message: "elements must be an array" });
    } else {
      doc.elements.forEach((el, i) =>
        checkElement(el, `elements[${i}]`, KNOWN_KINDS_EXCEPT_EMITTER),
      );
    }
  }
  if (doc.receivers !== undefined) {
    if (!Array.isArray(doc.receivers)) {
      issues.push({ path: "receivers", message: "receivers must be an array" });
    } else {
      doc.receivers.forEach((el, i) => checkElement(el, `receivers[${i}]`, ["receiver"]));
    }
  }

  return { ok: issues.length === 0, issues };
}
