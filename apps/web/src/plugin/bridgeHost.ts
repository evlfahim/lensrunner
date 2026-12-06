/**
 * Guest-side bridge boot: when the app is opened with `#bridge` in the URL
 * hash, the full game UI is skipped and this module takes over instead:
 *
 *  1. announce readiness (`lensrunner:ready` with the embeddable level ids),
 *  2. wait for `lensrunner:load` messages carrying a level,
 *  3. mount the game into the document body via `mountLensRunner`,
 *  4. forward every run event back to the host with `lensrunner:event`,
 *  5. tear down on `lensrunner:unmount`.
 *
 * The host side lives in any page embedding the built app in an iframe:
 *
 *   const frame = document.createElement("iframe");
 *   frame.src = "lensrunner/index.html#bridge";
 *   frame.contentWindow.postMessage({ type: "lensrunner:load", level }, "*");
 *   window.addEventListener("message", (e) => {
 *     if (e.data?.type === "lensrunner:event") handle(e.data.event);
 *   });
 */

import { mountLensRunner, type MountedGame } from "./element.js";
import {
  MSG_UNMOUNT,
  makeErrorMessage,
  makeEventMessage,
  makeReadyMessage,
  parseInboundMessage,
} from "./bridge.js";

/** Minimal window surface the bridge needs (injectable for tests). */
export interface BridgeWindow {
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  removeEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  postMessage(message: unknown, targetOrigin: string): void;
}

/**
 * Adapt a real `window` to `BridgeWindow`: the DOM lib types
 * `addEventListener` as taking a generic `EventListener`, so the listener is
 * cast at the boundary.
 */
export function asBridgeWindow(win: Window = window): BridgeWindow {
  return {
    addEventListener(type, listener) {
      win.addEventListener(type, listener as EventListener);
    },
    removeEventListener(type, listener) {
      win.removeEventListener(type, listener as EventListener);
    },
    postMessage(message, targetOrigin) {
      win.postMessage(message, targetOrigin);
    },
  };
}

export interface BridgeHost {
  /** The container the game is mounted into. */
  container: HTMLElement;
  /** The window whose messages are consumed (usually `window` itself). */
  window?: BridgeWindow;
}

export interface BridgeSession {
  /** The mounted game (null until a level loads). */
  readonly mounted: MountedGame | null;
  /** Tear down the game and stop listening for messages. */
  dispose(): void;
}

/**
 * Start the guest bridge. Returns a session handle so tests (and hosts that
 * want manual control) can dispose it.
 */
export function startBridgeHostBridge(host: BridgeHost): BridgeSession {
  const target = host.window ?? asBridgeWindow();
  let mounted: MountedGame | null = null;

  const post = (message: unknown): void => {
    target.postMessage(message, "*");
  };

  const onMessage = (event: MessageEvent): void => {
    const parsed = parseInboundMessage(event.data);
    if (!parsed.ok) {
      post(makeErrorMessage(parsed.issues.join("; ")));
      return;
    }
    if (parsed.message.type === MSG_UNMOUNT) {
      mounted?.unmount();
      mounted = null;
      return;
    }
    // MSG_LOAD
    try {
      mounted?.unmount();
      mounted = mountLensRunner(host.container, {
        level: parsed.message.level,
        onEvent: (runEvent) => post(makeEventMessage(runEvent)),
      });
    } catch (error) {
      post(makeErrorMessage((error as Error).message));
    }
  };

  target.addEventListener("message", onMessage);
  post(makeReadyMessage());

  return {
    get mounted() {
      return mounted;
    },
    dispose() {
      target.removeEventListener("message", onMessage);
      mounted?.unmount();
      mounted = null;
    },
  };
}
