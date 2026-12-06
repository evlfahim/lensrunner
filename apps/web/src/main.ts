import {
  CORE_VERSION,
  LEVEL_FILES,
  parseLevelFile,
  type ElementKind,
  type LevelFile,
} from "@lensrunner/core";
import { startBridgeHostBridge } from "./plugin/bridgeHost.js";
import { createGame, type Game, type GameRunEvent } from "./render/game.js";
import {
  createAudioEngine,
  type AudioContextLike,
  type AudioEngine,
  type CueName,
} from "./audio/audio.js";
import {
  attachDom,
  createInputController,
  domInputTarget,
  type InputController,
} from "./input/input.js";
import {
  createGameMachine,
  createOverlay,
  createPersistence,
  createStorage,
  createRunMonitor,
  createRunStatusAnnouncer,
  type GameMachine,
  type Overlay,
  type RunMonitor,
  type RunStatusAnnouncer,
} from "./state/index.js";

/**
 * Thin Canvas 2D adapter. The engine (@lensrunner/core) stays authoritative;
 * this file only draws and forwards events.
 *
 * Boots the game-state machine (title → level select → running ⇄ paused →
 * results → finale), the DOM overlay screens and localStorage persistence,
 * then runs the fixed-timestep game loop only while the machine is in the
 * "running" screen. The run monitor scores each finished run and hands it to
 * the machine, which persists records and shows the results screen.
 */

const CANVAS_W = 960;
const CANVAS_H = 540;
const SCALE = 60; // pixels per world unit

/** Inventory kinds offered as placeable optics. */
const INVENTORY_KINDS: ElementKind[] = ["mirror", "lens", "prism", "slit", "splitter", "absorber"];

/** The live run: game + input + monitor, rebuilt for every level entry. */
interface LiveRun {
  game: Game;
  input: InputController;
  monitor: RunMonitor;
  announcer: RunStatusAnnouncer;
  detachDom: () => void;
}

/** Get a required element by id (throws when missing). */
function requireElement(id: string, label: string): HTMLElement {
  const el = document.getElementById(id);
  if (!(el instanceof HTMLElement)) {
    throw new Error(`LensRunner: #${label} element not found`);
  }
  return el;
}

/** Get an optional element by id (null when missing). */
function optionalElement(id: string): HTMLElement | null {
  const el = document.getElementById(id);
  return el instanceof HTMLElement ? el : null;
}

/**
 * Create the browser AudioContext, or null when WebAudio is unavailable
 * (the engine then stays silent instead of throwing).
 */
function createBrowserAudioContext(): AudioContextLike | null {
  try {
    const w = window as unknown as {
      AudioContext?: new () => AudioContextLike;
      webkitAudioContext?: new () => AudioContextLike;
    };
    const Ctor = w.AudioContext ?? w.webkitAudioContext;
    if (!Ctor) return null;
    return new Ctor();
  } catch {
    return null;
  }
}

/**
 * A tiny audio engine wrapper: forwards every call to the real engine when
 * one exists, and no-ops otherwise (WebAudio unavailable).
 */
interface AudioFacade {
  init(): void;
  resume(): void;
  setAmbience(active: boolean): void;
  playCue(name: CueName): void;
  setMix(mix: { master?: number; ambience?: number; effects?: number; muted?: boolean }): void;
}

function createAudioFacade(engine: AudioEngine | null): AudioFacade {
  if (!engine) {
    return {
      init: () => {},
      resume: () => {},
      setAmbience: () => {},
      playCue: () => {},
      setMix: () => {},
    };
  }
  return {
    init: () => engine.init(),
    resume: () => engine.resume(),
    setAmbience: (active) => engine.setAmbience(active),
    playCue: (name) => engine.playCue(name),
    setMix: (mix) => engine.setMix(mix),
  };
}

function boot(): void {
  // --- iframe/postMessage host bridge: `#bridge` hash boots the guest side. ---
  if (window.location.hash === "#bridge") {
    startBridgeHostBridge({ container: document.body });
    return;
  }

  const canvasEl = requireElement("bench", "bench");
  if (!(canvasEl instanceof HTMLCanvasElement)) {
    throw new Error("LensRunner: #bench is not a canvas");
  }
  const canvas: HTMLCanvasElement = canvasEl;
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  const maybeCtx = canvas.getContext("2d");
  if (!maybeCtx) {
    throw new Error("LensRunner: 2D context unavailable");
  }
  const ctx: CanvasRenderingContext2D = maybeCtx;

  const overlayRoot = requireElement("overlay", "overlay");
  const toolbar = optionalElement("inventory");
  const touchBar = optionalElement("touch-controls");
  const status = optionalElement("status");

  // --- State machine + persistence. ---
  const levels: LevelFile[] = LEVEL_FILES.map((doc) => parseLevelFile(doc));
  const persistence = createPersistence(createStorage());
  const machine: GameMachine = createGameMachine({ levels, persistence });

  let live: LiveRun | null = null;

  // --- Overlay screens (title, level select, pause, results, finale). ---
  const overlay: Overlay = createOverlay({
    nodes: { root: overlayRoot, canvas, toolbar, touchBar, status },
    machine,
    levels,
    onEnterRun: (level) => enterRun(level),
    onLeaveRun: () => leaveRun(),
  });

  // --- Audio: procedural WebAudio cues + ambience, independent mix. ---
  const audio: AudioFacade = createAudioFacade(
    (() => {
      const context = createBrowserAudioContext();
      return context
        ? createAudioEngine({
            context,
            mix: {
              master: machine.state.settings.masterVolume,
              ambience: machine.state.settings.ambienceVolume,
              effects: machine.state.settings.effectsVolume,
              muted: machine.state.settings.muted,
            },
          })
        : null;
    })(),
  );

  /** Apply the persisted audio settings to the engine. */
  function applyAudioSettings(): void {
    const s = machine.state.settings;
    audio.setMix({
      master: s.masterVolume,
      ambience: s.ambienceVolume,
      effects: s.effectsVolume,
      muted: s.muted,
    });
  }

  /** Map a run event to its cue (null = no sound). */
  function cueForEvent(event: GameRunEvent): CueName | null {
    switch (event.type) {
      case "focusCharged":
        return "focusLock";
      case "tir":
        return "tirPing";
      case "receiverLocked":
        return "receiverCharge";
      case "photonDied":
        return "photonDeath";
      case "runEnd":
        return event.status === "won" ? "runWon" : null;
      default:
        return null;
    }
  }

  /** Build a fresh game/input/monitor for a level and arm the monitor. */
  function enterRun(level: LevelFile): void {
    leaveRun();
    audio.init();
    audio.resume();
    applyAudioSettings();
    audio.setAmbience(true);
    const game = createGame(ctx, level, {
      width: CANVAS_W,
      height: CANVAS_H,
      scale: SCALE,
      physicsOverlay: machine.state.settings.physicsOverlay,
      largeText: machine.state.settings.largeText,
      reducedMotion: machine.state.settings.reducedMotion,
      palette: machine.state.settings.palette,
      onRunEvent(event) {
        const cue = cueForEvent(event);
        if (cue) audio.playCue(cue);
      },
    });
    const input = createInputController(game, domInputTarget(canvas, game.camera));
    const detachDom = attachDom(input, canvas);
    const monitor = createRunMonitor(game, {
      onFinish(result) {
        machine.finishRun({
          won: result.won,
          score: result.score,
          time: result.time,
          levelId: level.id,
        });
        overlay.refresh();
      },
    });
    monitor.arm(level.elements.length);
    const announcer = createRunStatusAnnouncer({
      announce: (text) => {
        if (status) status.textContent = text;
      },
      levelName: level.name,
    });
    live = { game, input, monitor, announcer, detachDom };
  }

  /** Tear down the live run (input listeners + game). */
  function leaveRun(): void {
    if (!live) return;
    live.detachDom();
    audio.setAmbience(false);
    live = null;
  }

  // --- Inventory toolbar: place optics at the camera center. ---
  if (toolbar) {
    for (const kind of INVENTORY_KINDS) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = `+ ${kind}`;
      button.setAttribute("aria-label", `Place a ${kind}`);
      button.addEventListener("click", () => {
        if (!live) return;
        // Place at the camera center so the new optic is always visible.
        live.input.place({
          kind,
          position: { x: live.game.camera.x, y: live.game.camera.y },
        });
      });
      toolbar.appendChild(button);
    }
  }

  // --- Touch controls: large buttons for rotate / reset / undo. ---
  if (touchBar) {
    const makeButton = (label: string, aria: string, action: () => void): void => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.setAttribute("aria-label", aria);
      button.addEventListener("click", () => {
        if (live) action();
      });
      touchBar.appendChild(button);
    };
    makeButton("⟲", "Rotate selected counter-clockwise", () => live!.input.keyDown("q", {}));
    makeButton("⟳", "Rotate selected clockwise", () => live!.input.keyDown("e", {}));
    makeButton("↺", "Undo", () => live!.input.undo());
    makeButton("↻", "Redo", () => live!.input.redo());
    makeButton("⏎", "Reset run", () => live!.input.resetRun());
    makeButton("⌂", "Restore level", () => live!.input.resetLevel());
  }

  // --- Author mode: in-browser level editor (title + level select entry). ---
  // The editor works on a session copy; exports can be copied into level JSON
  // files. Accidental-completion warnings surface inside the editor panel.

  // --- Pause keys: Escape / P toggle pause while a run is live. ---
  window.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (key === "f") {
      // Physics overlay toggle (teacher mode), persisted.
      const next = !machine.state.settings.physicsOverlay;
      machine.setPhysicsOverlay(next);
      if (live) live.game.setPhysicsOverlay(next);
      overlay.refresh();
      return;
    }
    if (key === "m") {
      // Audio mute toggle, persisted.
      const next = !machine.state.settings.muted;
      machine.setMuted(next);
      applyAudioSettings();
      overlay.refresh();
      return;
    }
    if (key === "r") {
      // Reduced-motion toggle, persisted (freezes shimmer/pulse effects).
      const next = !machine.state.settings.reducedMotion;
      machine.setReducedMotion(next);
      if (live) live.game.setReducedMotion(next);
      overlay.refresh();
      return;
    }
    if (key === "c") {
      // Colorblind-safe palette toggle, persisted.
      const next = machine.state.settings.palette === "colorblind" ? "default" : "colorblind";
      machine.setPalette(next);
      if (live) live.game.setPalette(next);
      overlay.refresh();
      return;
    }
    if (key !== "escape" && key !== "p") return;
    if (machine.state.screen === "running") {
      machine.pause();
      overlay.refresh();
    } else if (machine.state.screen === "paused") {
      machine.resume();
      overlay.refresh();
    }
  });

  // --- Frame loop: only simulates while the machine is in "running". ---
  let last = performance.now();
  const tick = (now: number): void => {
    const dt = (now - last) / 1000;
    last = now;
    if (live && machine.state.screen === "running") {
      live.game.frame(dt);
      live.monitor.poll();
      live.announcer.poll(live.game.state);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  if (status) {
    status.textContent = `@lensrunner/core v${CORE_VERSION} — drag optics, wheel/Q/E rotate, arrows nudge, Ctrl+Z undo, Esc/P pause, F physics overlay, M mute, R reduced motion, C colorblind palette.`;
  }

  overlay.refresh();
}

boot();
