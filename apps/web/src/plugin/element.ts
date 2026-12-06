/**
 * `<lens-runner>` custom element + programmatic mount API.
 *
 * This is the plugin packaging layer described in the README:
 *
 *  - `mountLensRunner(container, options)` instantiates the game inside any
 *    container element and returns `{ unmount() }`. It is DOM-only glue over
 *    the Canvas 2D adapter (`createGame`) and the input controller — the
 *    engine (`@lensrunner/core`) stays authoritative.
 *  - `LensRunnerElement` registers the `<lens-runner>` custom element:
 *
 *      <lens-runner level='{"version":1,...}' theme="colorblind" overlay="on"></lens-runner>
 *
 *    Attributes: `level` (inline level JSON or a shipped level id), `theme`
 *    (`default` | `colorblind`) and `overlay` (`on` | `off`). The element
 *    tears itself down in `disconnectedCallback`.
 *
 * The module is guarded so importing it in node (tests) never touches the
 * DOM: the custom element only registers when `customElements` exists.
 */

import { LEVEL_FILES, LEVEL_IDS, parseLevelFile } from "@lensrunner/core";
import { createGame, type Game, type GameRunEvent } from "../render/game.js";
import type { PaletteName } from "../render/palette.js";
import {
  attachDom,
  createInputController,
  domInputTarget,
  type InputController,
} from "../input/input.js";

/** Canvas size used inside the element (CSS scales it to the container). */
const CANVAS_W = 960;
const CANVAS_H = 540;
const SCALE = 60; // pixels per world unit

/** Options accepted by `mountLensRunner`. */
export interface MountOptions {
  /** Inline level JSON, a JSON string, or a shipped level id. */
  level: unknown;
  /** Run-event callback (focusCharged, receiverLocked, photonDied, runEnd, tir). */
  onEvent?: (event: GameRunEvent) => void;
  /** Color palette ("default" or "colorblind"). */
  theme?: PaletteName;
  /** Draw the physics overlay (teacher mode). */
  overlay?: boolean;
  /** Reduced motion: freeze shimmer/pulse effects. */
  reducedMotion?: boolean;
  /** Large-text projector mode. */
  largeText?: boolean;
}

/** The handle returned by `mountLensRunner`. */
export interface MountedGame {
  /** The underlying game (for hosts that want deeper control). */
  readonly game: Game;
  /** The input controller (drag/rotate/undo/redo). */
  readonly input: InputController;
  /** Tear everything down: frame loop, listeners, canvas. */
  unmount(): void;
}

/** Resolve a level payload (id string, JSON string or document) to a document. */
function resolveLevelDocument(payload: unknown): unknown {
  if (typeof payload === "string") {
    const trimmed = payload.trim();
    if (trimmed.startsWith("{")) return JSON.parse(trimmed) as unknown;
    // Shipped level id: resolve against the core registry so schema errors
    // surface here rather than deep inside the game.
    const index = LEVEL_IDS.indexOf(trimmed);
    if (index < 0) throw new Error(`LensRunner: unknown level id "${trimmed}"`);
    return LEVEL_FILES[index];
  }
  return payload;
}

/**
 * Mount a LensRunner game inside `container`.
 *
 * Creates a canvas sized to the container, wires pointer/keyboard input and
 * runs a requestAnimationFrame loop that advances the simulation and renders
 * every frame (beams re-trace continuously, including while dragging).
 */
export function mountLensRunner(container: HTMLElement, options: MountOptions): MountedGame {
  const levelDoc = resolveLevelDocument(options.level);
  // Validate up front so bad payloads throw here, not mid-frame.
  parseLevelFile(levelDoc);

  const canvas = document.createElement("canvas");
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  canvas.style.width = "100%";
  canvas.style.height = "auto";
  canvas.style.display = "block";
  canvas.style.touchAction = "none";
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "application");
  canvas.setAttribute(
    "aria-label",
    "LensRunner optical bench. Drag optics with the pointer; arrow keys nudge, Q and E rotate.",
  );
  container.appendChild(canvas);

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("LensRunner: 2D context unavailable");

  const game = createGame(ctx, levelDoc, {
    width: CANVAS_W,
    height: CANVAS_H,
    scale: SCALE,
    ...(options.theme !== undefined ? { palette: options.theme } : {}),
    ...(options.overlay !== undefined ? { physicsOverlay: options.overlay } : {}),
    ...(options.largeText !== undefined ? { largeText: options.largeText } : {}),
    ...(options.reducedMotion !== undefined ? { reducedMotion: options.reducedMotion } : {}),
    ...(options.onEvent !== undefined ? { onRunEvent: options.onEvent } : {}),
  });

  const input = createInputController(game, domInputTarget(canvas, game.camera));
  const detachDom = attachDom(input, canvas);

  let rafId = 0;
  let disposed = false;
  let last = performance.now();
  const tick = (now: number): void => {
    if (disposed) return;
    const dt = (now - last) / 1000;
    last = now;
    game.frame(dt);
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);

  return {
    game,
    input,
    unmount() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(rafId);
      detachDom();
      input.detach();
      canvas.remove();
    },
  };
}

/** Attribute names the `<lens-runner>` element understands. */
export const ELEMENT_TAG = "lens-runner";

/**
 * The `<lens-runner>` custom element. Registered automatically when the
 * module is loaded in a browser (guarded for node/test imports: the base
 * class falls back to a plain class so the module can be imported in node).
 */
const HTMLElementBase: new () => HTMLElement =
  typeof HTMLElement !== "undefined" ? HTMLElement : (class {} as unknown as new () => HTMLElement);

export class LensRunnerElement extends HTMLElementBase {
  private mounted: MountedGame | null = null;

  static get observedAttributes(): string[] {
    return ["level", "theme", "overlay"];
  }

  connectedCallback(): void {
    const level = this.getAttribute("level");
    if (level === null) {
      this.textContent = "LensRunner: <lens-runner> requires a level attribute";
      return;
    }
    this.unmountGame();
    try {
      this.mounted = mountLensRunner(this, {
        level,
        ...(this.getAttribute("theme") !== null
          ? { theme: this.getAttribute("theme") as PaletteName }
          : {}),
        overlay: this.getAttribute("overlay") === "on",
      });
    } catch (error) {
      this.textContent = `LensRunner: ${(error as Error).message}`;
    }
  }

  disconnectedCallback(): void {
    this.unmountGame();
  }

  attributeChangedCallback(_name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue) return;
    // Re-mount on level/theme/overlay changes while connected.
    if (this.isConnected) this.connectedCallback();
  }

  /** The mounted game handle (null before connect or on invalid levels). */
  get game(): MountedGame | null {
    return this.mounted;
  }

  private unmountGame(): void {
    if (this.mounted) {
      this.mounted.unmount();
      this.mounted = null;
    }
  }
}

/** Register the custom element (safe to call twice; no-op in node). */
export function defineLensRunnerElement(): void {
  if (typeof customElements === "undefined") return;
  if (!customElements.get(ELEMENT_TAG)) {
    customElements.define(ELEMENT_TAG, LensRunnerElement);
  }
}

defineLensRunnerElement();
