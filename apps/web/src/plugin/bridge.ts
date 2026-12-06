/**
 * iframe / postMessage host bridge protocol.
 *
 * The protocol is intentionally tiny and DOM-free so both sides can be unit
 * tested in node:
 *
 *  Host → guest:
 *    { type: "lensrunner:load",   level: <level JSON string or object> }
 *    { type: "lensrunner:unmount" }
 *
 *  Guest → host:
 *    { type: "lensrunner:event", event: <run event> }
 *    { type: "lensrunner:ready", levels: string[] }
 *    { type: "lensrunner:error", message: string }
 *
 * The guest side (the app booted with `#bridge` in the URL hash) parses the
 * level, mounts the game via `mountLensRunner`, and forwards every run event
 * back with `parent.postMessage`.
 */

import { LEVEL_FILES, LEVEL_IDS } from "@lensrunner/core";
import { validateManifest, type LensRunnerManifest } from "./manifest.js";

/** Message type names (kept in sync with the shipped manifest). */
export const MSG_LOAD = "lensrunner:load";
export const MSG_UNMOUNT = "lensrunner:unmount";
export const MSG_EVENT = "lensrunner:event";
export const MSG_READY = "lensrunner:ready";
export const MSG_ERROR = "lensrunner:error";

/** A run event forwarded to the host (mirrors the game's event surface). */
export interface BridgeEvent {
  type: string;
  [key: string]: unknown;
}

/** An inbound message the guest understands. */
export type InboundMessage =
  { type: typeof MSG_LOAD; level: unknown } | { type: typeof MSG_UNMOUNT };

export type ParseResult = { ok: true; message: InboundMessage } | { ok: false; issues: string[] };

/** Parse an unknown postMessage payload into an inbound message. */
export function parseInboundMessage(data: unknown): ParseResult {
  if (typeof data !== "object" || data === null) {
    return { ok: false, issues: ["message must be an object"] };
  }
  const record = data as Record<string, unknown>;
  if (record.type === MSG_UNMOUNT) {
    return { ok: true, message: { type: MSG_UNMOUNT } };
  }
  if (record.type === MSG_LOAD) {
    if (record.level === undefined) {
      return { ok: false, issues: ["lensrunner:load requires a level"] };
    }
    return { ok: true, message: { type: MSG_LOAD, level: record.level } };
  }
  return { ok: false, issues: [`unknown message type: ${String(record.type)}`] };
}

/** Build the outbound event message. */
export function makeEventMessage(event: BridgeEvent): { type: string; event: BridgeEvent } {
  return { type: MSG_EVENT, event };
}

/** Build the ready message announcing embeddable level ids. */
export function makeReadyMessage(levels: readonly string[] = LEVEL_IDS): {
  type: string;
  levels: string[];
} {
  return { type: MSG_READY, levels: [...levels] };
}

/** Build an error message. */
export function makeErrorMessage(message: string): { type: string; message: string } {
  return { type: MSG_ERROR, message };
}

/**
 * Resolve a level payload into a level document. Accepts:
 *  - a level id string (e.g. "tutorial/reflection") — resolved against the
 *    shipped campaign,
 *  - a JSON string containing a level document,
 *  - a level document object.
 * Throws when the level cannot be resolved or fails the schema gate.
 */
export function resolveLevelPayload(payload: unknown): unknown {
  if (typeof payload === "string") {
    const trimmed = payload.trim();
    if (trimmed.startsWith("{")) return JSON.parse(trimmed) as unknown;
    const index = LEVEL_IDS.indexOf(trimmed);
    if (index < 0) throw new Error(`unknown level id: ${trimmed}`);
    return LEVEL_FILES[index];
  }
  return payload;
}

/** Validate the shipped manifest document (used by tests and the guest boot). */
export function validateShippedManifest(data: unknown): LensRunnerManifest {
  const result = validateManifest(data);
  if (!result.ok) {
    throw new Error(`invalid lensrunner manifest: ${result.issues.join("; ")}`);
  }
  return result.manifest;
}
