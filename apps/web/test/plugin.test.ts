/**
 * Plugin packaging tests (step 20):
 *  - the shipped `lensrunner.plugin.json` manifest validates and lists every
 *    shipped campaign level,
 *  - manifest validation reports issues instead of throwing,
 *  - the postMessage bridge protocol parses inbound messages and builds
 *    outbound ones,
 *  - level payloads (id string, JSON string, document) resolve,
 *  - the guest bridge session mounts on `lensrunner:load`, forwards run
 *    events to the host and tears down on `lensrunner:unmount`
 *    (DOM faked with minimal stubs),
 *  - the `<lens-runner>` custom element class exists and registers itself in
 *    a browser-like environment.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { LEVEL_IDS } from "@lensrunner/core";
import {
  MSG_ERROR,
  MSG_EVENT,
  MSG_LOAD,
  MSG_READY,
  MSG_UNMOUNT,
  makeErrorMessage,
  makeEventMessage,
  makeReadyMessage,
  parseInboundMessage,
  resolveLevelPayload,
  validateShippedManifest,
} from "../src/plugin/bridge.js";
import { validateManifest } from "../src/plugin/manifest.js";
import { startBridgeHostBridge, type BridgeWindow } from "../src/plugin/bridgeHost.js";

const manifestPath = fileURLToPath(new URL("../public/lensrunner.plugin.json", import.meta.url));
const shippedManifest: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));

const require = createRequire(import.meta.url);
const { createCanvas } = require("canvas") as {
  createCanvas(
    width: number,
    height: number,
  ): { getContext(kind: "2d"): CanvasRenderingContext2D | null };
};

function makeCtx(): CanvasRenderingContext2D {
  const ctx = createCanvas(960, 540).getContext("2d");
  if (!ctx) throw new Error("2D context unavailable");
  return ctx;
}

describe("lensrunner.plugin.json manifest", () => {
  it("validates as a LensRunner manifest", () => {
    const manifest = validateShippedManifest(shippedManifest);
    expect(manifest.name).toBe("lensrunner");
    expect(manifest.core).toBe("@lensrunner/core");
    expect(manifest.element).toBe("lens-runner");
    expect(manifest.bridge.entry).toBe("index.html#bridge");
  });

  it("lists every shipped campaign level", () => {
    const manifest = validateShippedManifest(shippedManifest);
    expect(manifest.levels).toEqual([...LEVEL_IDS]);
  });

  it("reports issues instead of throwing on bad documents", () => {
    const result = validateManifest({ name: "", bridge: {}, levels: [] });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.length).toBeGreaterThan(3);
    }
    expect(validateManifest("nope").ok).toBe(false);
    expect(validateManifest(null).ok).toBe(false);
  });
});

describe("postMessage bridge protocol", () => {
  it("parses load and unmount messages", () => {
    const load = parseInboundMessage({ type: MSG_LOAD, level: '{"version":1}' });
    expect(load.ok).toBe(true);
    const unmount = parseInboundMessage({ type: MSG_UNMOUNT });
    expect(unmount.ok).toBe(true);
  });

  it("rejects malformed messages with issues", () => {
    expect(parseInboundMessage("string").ok).toBe(false);
    expect(parseInboundMessage({ type: "other" }).ok).toBe(false);
    expect(parseInboundMessage({ type: MSG_LOAD }).ok).toBe(false);
  });

  it("builds outbound messages", () => {
    expect(makeEventMessage({ type: "receiverLocked", receiverId: "rx1" })).toEqual({
      type: MSG_EVENT,
      event: { type: "receiverLocked", receiverId: "rx1" },
    });
    expect(makeReadyMessage(["a", "b"])).toEqual({ type: MSG_READY, levels: ["a", "b"] });
    expect(makeErrorMessage("boom")).toEqual({ type: MSG_ERROR, message: "boom" });
  });

  it("resolves level payloads: id, JSON string and document", () => {
    const byId = resolveLevelPayload("tutorial/reflection");
    expect((byId as { id: string }).id).toBe("tutorial/reflection");
    const byJson = resolveLevelPayload(JSON.stringify(byId));
    expect((byJson as { id: string }).id).toBe("tutorial/reflection");
    const byDoc = resolveLevelPayload(byId);
    expect(byDoc).toBe(byId);
    expect(() => resolveLevelPayload("nope/not-a-level")).toThrow(/unknown level id/);
  });
});

describe("guest bridge session", () => {
  /**
   * Minimal DOM stubs: a container element, a fake window and the browser
   * globals `mountLensRunner` needs (document.createElement, requestAnimationFrame).
   */
  function makeStubs() {
    const listeners = new Map<string, (event: MessageEvent) => void>();
    const posted: unknown[] = [];
    const fakeWindow: BridgeWindow = {
      addEventListener(type, listener) {
        listeners.set(type, listener);
      },
      removeEventListener(type) {
        listeners.delete(type);
      },
      postMessage(message) {
        posted.push(message);
      },
    };

    const makeFakeCanvas = (): Record<string, unknown> => {
      const canvas: Record<string, unknown> = {
        width: 0,
        height: 0,
        style: {},
        tabIndex: 0,
        setAttribute() {},
        addEventListener() {},
        removeEventListener() {},
        remove() {},
        getContext() {
          return null; // replaced below with a node-canvas context
        },
      };
      return canvas;
    };

    const fakeDocument = {
      createElement(tag: string) {
        if (tag !== "canvas") throw new Error(`unexpected element: ${tag}`);
        const canvas = makeFakeCanvas();
        const ctx = makeCtx();
        canvas.getContext = () => ctx;
        return canvas;
      },
    };

    const globals = {
      document: fakeDocument,
      window: { addEventListener() {}, removeEventListener() {} },
      requestAnimationFrame: () => 0,
      cancelAnimationFrame: () => {},
      performance: { now: () => 0 },
    };
    const saved: Record<string, unknown> = {};
    for (const key of Object.keys(globals)) {
      saved[key] = (globalThis as Record<string, unknown>)[key];
      (globalThis as Record<string, unknown>)[key] = globals[key as keyof typeof globals];
    }

    const container = {
      appendChild() {},
    } as unknown as HTMLElement;

    const restore = (): void => {
      for (const key of Object.keys(saved)) {
        (globalThis as Record<string, unknown>)[key] = saved[key];
      }
    };

    return { listeners, posted, fakeWindow, container, restore };
  }

  it("announces readiness, mounts on load, forwards events, unmounts", () => {
    const { listeners, posted, fakeWindow, container, restore } = makeStubs();
    const session = startBridgeHostBridge({ container, window: fakeWindow });
    try {
      // Ready announcement on start.
      expect(posted[0]).toEqual({ type: MSG_READY, levels: [...LEVEL_IDS] });

      // Load a shipped level by id.
      const onMessage = listeners.get("message");
      expect(onMessage).toBeDefined();
      onMessage?.({ data: { type: MSG_LOAD, level: "tutorial/reflection" } } as MessageEvent);
      expect(session.mounted).not.toBeNull();

      // The mounted game emits run events; the bridge forwards them to the host.
      // The untouched tutorial level cannot complete, so the photon dies —
      // that event must reach the host through the bridge.
      const game = session.mounted!.game;
      game.run.advance(60 * 60 * 600); // 600 simulated seconds (maxSteps bound)
      const events = posted.filter(
        (m) => typeof m === "object" && m !== null && (m as { type?: string }).type === MSG_EVENT,
      );
      expect(events.length).toBeGreaterThan(0);
      const types = events.map((m) => (m as { event: { type: string } }).event.type);
      expect(types).toContain("photonDied");

      // Unmount tears the game down.
      onMessage?.({ data: { type: MSG_UNMOUNT } } as MessageEvent);
      expect(session.mounted).toBeNull();
    } finally {
      session.dispose();
      restore();
    }
    expect(listeners.has("message")).toBe(false);
  });

  it("reports errors for bad levels instead of crashing", () => {
    const { listeners, posted, fakeWindow, container, restore } = makeStubs();
    const session = startBridgeHostBridge({ container, window: fakeWindow });
    try {
      listeners.get("message")?.({
        data: { type: MSG_LOAD, level: "not/a/level" },
      } as MessageEvent);
      expect(session.mounted).toBeNull();
      const errors = posted.filter(
        (m) => typeof m === "object" && m !== null && (m as { type?: string }).type === MSG_ERROR,
      );
      expect(errors.length).toBe(1);
    } finally {
      session.dispose();
      restore();
    }
  });
});

describe("<lens-runner> custom element", () => {
  it("imports safely in node and exposes the element class", async () => {
    const mod = await import("../src/plugin/element.js");
    expect(mod.ELEMENT_TAG).toBe("lens-runner");
    expect(typeof mod.LensRunnerElement).toBe("function");
    // Registration is a no-op in node (no customElements global).
    expect(() => mod.defineLensRunnerElement()).not.toThrow();
    expect(typeof mod.mountLensRunner).toBe("function");
  });
});
