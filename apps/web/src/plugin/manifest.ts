/**
 * Plugin manifest: the packaging contract hosts read to embed LensRunner.
 *
 * The shipped manifest lives at `apps/web/public/lensrunner.plugin.json`
 * (copied verbatim into the build output by Vite). This module defines its
 * shape and validates any manifest document without throwing, so hosts can
 * surface issues inline.
 */

/** The bridge protocol names used by the iframe host bridge. */
export interface LensRunnerBridgeManifest {
  /** Guest entry point (the app booted with this hash runs the bridge). */
  entry: string;
  /** Host → guest message type that loads a level. */
  inbound: string;
  /** Host → guest message type that unmounts the game. */
  inboundUnmount: string;
  /** Guest → host message type carrying run events. */
  outbound: string;
}

/** A validated LensRunner plugin manifest. */
export interface LensRunnerManifest {
  name: string;
  version: string;
  description?: string;
  /** The core package the engine lives in. */
  core: string;
  /** The custom element tag name (e.g. "lens-runner"). */
  element: string;
  /** Human-readable mount signature. */
  mount: string;
  /** Human-readable unmount signature. */
  unmount: string;
  bridge: LensRunnerBridgeManifest;
  /** Embeddable level ids (must match the shipped campaign). */
  levels: string[];
}

export type ManifestResult =
  { ok: true; manifest: LensRunnerManifest } | { ok: false; issues: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/** Validate a manifest document; returns issues instead of throwing. */
export function validateManifest(data: unknown): ManifestResult {
  const issues: string[] = [];
  if (!isRecord(data)) {
    return { ok: false, issues: ["manifest must be a JSON object"] };
  }
  if (!isNonEmptyString(data.name)) issues.push("name must be a non-empty string");
  if (!isNonEmptyString(data.version)) issues.push("version must be a non-empty string");
  if (data.description !== undefined && typeof data.description !== "string") {
    issues.push("description must be a string when present");
  }
  if (!isNonEmptyString(data.core)) issues.push("core must be a non-empty string");
  if (!isNonEmptyString(data.element)) issues.push("element must be a non-empty string");
  if (!isNonEmptyString(data.mount)) issues.push("mount must be a non-empty string");
  if (!isNonEmptyString(data.unmount)) issues.push("unmount must be a non-empty string");

  const bridge = data.bridge;
  if (!isRecord(bridge)) {
    issues.push("bridge must be an object");
  } else {
    for (const key of ["entry", "inbound", "inboundUnmount", "outbound"] as const) {
      if (!isNonEmptyString(bridge[key])) issues.push(`bridge.${key} must be a non-empty string`);
    }
  }

  const levels = data.levels;
  if (!Array.isArray(levels) || levels.length === 0) {
    issues.push("levels must be a non-empty array");
  } else if (!levels.every(isNonEmptyString)) {
    issues.push("levels must contain only non-empty strings");
  }

  if (issues.length > 0) return { ok: false, issues };
  const manifest: LensRunnerManifest = {
    name: data.name as string,
    version: data.version as string,
    ...(typeof data.description === "string" ? { description: data.description } : {}),
    core: data.core as string,
    element: data.element as string,
    mount: data.mount as string,
    unmount: data.unmount as string,
    bridge: {
      entry: (bridge as Record<string, string>).entry,
      inbound: (bridge as Record<string, string>).inbound,
      inboundUnmount: (bridge as Record<string, string>).inboundUnmount,
      outbound: (bridge as Record<string, string>).outbound,
    },
    levels: levels as string[],
  };
  return { ok: true, manifest };
}
