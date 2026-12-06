/**
 * DOM overlay screens for the game-state machine: title, level select,
 * pause, results and the campaign finale.
 *
 * The overlay is a thin view: it renders buttons for the machine's legal
 * transitions and calls back into it. All state lives in `machine.ts`;
 * all persistence lives in `persistence.ts`. This file only touches the DOM.
 */

import type { LevelFile } from "@lensrunner/core";
import type { GameMachine } from "./machine.js";
import { createAuthorSession } from "./author.js";
import { createAuthorEditor } from "./authorEditor.js";

/** The DOM nodes the overlay drives. */
export interface OverlayNodes {
  /** Container the overlay panels are injected into. */
  root: HTMLElement;
  /** The canvas (hidden while a menu screen is up). */
  canvas: HTMLCanvasElement;
  /** The inventory toolbar (hidden while a menu screen is up). */
  toolbar: HTMLElement | null;
  /** The touch controls bar (hidden while a menu screen is up). */
  touchBar: HTMLElement | null;
  /** The status line (used as an ARIA live region for screen changes). */
  status: HTMLElement | null;
}

export interface OverlayOptions {
  nodes: OverlayNodes;
  machine: GameMachine;
  /** Campaign levels in order (same list the machine was built with). */
  levels: readonly LevelFile[];
  /** Called when the machine enters "running" (host resumes the sim). */
  onEnterRun?: (level: LevelFile) => void;
  /** Called when the machine leaves "running" (host pauses the sim). */
  onLeaveRun?: () => void;
}

export interface Overlay {
  /** Re-render the overlay for the machine's current screen. */
  refresh(): void;
}

function makeButton(
  label: string,
  aria: string,
  action: () => void,
  className = "overlay-btn",
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.setAttribute("aria-label", aria);
  button.className = className;
  button.addEventListener("click", action);
  return button;
}

function starString(stars: number): string {
  return "★".repeat(stars) + "☆".repeat(Math.max(0, 3 - stars));
}

/** Build the overlay controller bound to a machine and DOM nodes. */
export function createOverlay(opts: OverlayOptions): Overlay {
  const { nodes, machine, levels } = opts;
  let lastScreen: string | null = null;
  let lastUnlockAll: boolean | null = null;
  let lastOverlay: boolean | null = null;
  let lastLarge: boolean | null = null;
  let lastReducedMotion: boolean | null = null;
  let lastPalette: string | null = null;
  let lastMuted: boolean | null = null;

  function hideGameUi(): void {
    nodes.canvas.style.display = "none";
    if (nodes.toolbar) nodes.toolbar.style.display = "none";
    if (nodes.touchBar) nodes.touchBar.style.display = "none";
  }

  function showGameUi(): void {
    nodes.canvas.style.display = "";
    if (nodes.toolbar) nodes.toolbar.style.display = "";
    if (nodes.touchBar) nodes.touchBar.style.display = "";
  }

  function announce(text: string): void {
    if (nodes.status) nodes.status.textContent = text;
  }

  function panel(title: string): HTMLElement {
    const section = document.createElement("section");
    section.className = "overlay-panel";
    const h = document.createElement("h2");
    h.textContent = title;
    section.appendChild(h);
    return section;
  }

  function currentLevel(): LevelFile | undefined {
    const id = machine.state.currentLevelId;
    return id ? machine.levelById(id) : undefined;
  }

  function renderTitle(root: HTMLElement): void {
    const section = panel("LENSRUNNER");
    const blurb = document.createElement("p");
    blurb.textContent =
      "You are a live photon. Place and rotate optics in real time to bend your own beam to the color-keyed receivers.";
    section.appendChild(blurb);
    section.appendChild(
      makeButton("▶ Start", "Start the campaign", () => {
        machine.start();
        refresh();
      }),
    );
    const firstLevel = levels[0];
    if (firstLevel) {
      section.appendChild(
        makeButton("✎ Author mode", "Open the level editor", () => {
          if (machine.enterAuthor(firstLevel.id)) refresh();
        }),
      );
    }
    root.appendChild(section);
    announce("Title screen. Press Start to begin.");
  }

  function renderLevelSelect(root: HTMLElement): void {
    const section = panel("Select a level");
    const settings = machine.state.settings;
    const checkboxState = {
      unlocked: settings.unlockAll,
      overlay: settings.physicsOverlay,
      large: settings.largeText,
      reducedMotion: settings.reducedMotion,
      colorblind: settings.palette === "colorblind",
      muted: settings.muted,
    };
    /** Build a checkbox toggle row; `apply` receives the new checked state. */
    const makeToggle = (
      key: "unlocked" | "overlay" | "large" | "reducedMotion" | "colorblind" | "muted",
      label: string,
      aria: string,
      apply: (checked: boolean) => void,
    ): HTMLElement => {
      const toggle = document.createElement("label");
      toggle.className = "unlock-toggle";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = checkboxState[key];
      checkbox.addEventListener("change", () => {
        apply(checkbox.checked);
        refresh();
      });
      toggle.appendChild(checkbox);
      toggle.appendChild(document.createTextNode(` ${label}`));
      toggle.setAttribute("aria-label", aria);
      return toggle;
    };
    const list = document.createElement("div");
    list.className = "level-list";
    const progress = machine.state.progress;
    for (const level of levels) {
      const unlocked = machine.isUnlocked(level.id);
      const rec = progress[level.id];
      const row = document.createElement("div");
      row.className = "level-row";
      const label = unlocked
        ? `${level.name}${rec && rec.wins > 0 ? `  ${starString(rec.stars)}` : ""}`
        : `🔒 ${level.name}`;
      const button = makeButton(
        label,
        unlocked ? `Play ${level.name}` : `${level.name} (locked)`,
        () => {
          if (machine.play(level.id)) {
            opts.onEnterRun?.(level);
            refresh();
          }
        },
      );
      button.disabled = !unlocked;
      row.appendChild(button);
      const editButton = makeButton("✎", `Edit ${level.name} in author mode`, () => {
        if (machine.enterAuthor(level.id)) refresh();
      });
      editButton.className = "overlay-btn author-edit-btn";
      row.appendChild(editButton);
      if (rec && rec.bestTime !== null) {
        const meta = document.createElement("span");
        meta.className = "level-meta";
        meta.textContent = `best ${rec.bestTime.toFixed(1)}s · ${rec.bestScore} pts`;
        row.appendChild(meta);
      }
      list.appendChild(row);
    }
    section.appendChild(list);

    // --- Teacher-mode toggles: unlock-all, physics overlay, large text. ---
    section.appendChild(
      makeToggle(
        "unlocked",
        "Unlock all levels",
        "Unlock every level regardless of campaign order",
        (checked) => machine.setUnlockAll(checked),
      ),
    );
    section.appendChild(
      makeToggle(
        "overlay",
        "Physics overlay (F)",
        "Show ray vectors, focal points, per-channel n and intensity",
        (checked) => machine.setPhysicsOverlay(checked),
      ),
    );
    section.appendChild(
      makeToggle(
        "large",
        "Large text (projector)",
        "Larger overlay text for classroom projectors",
        (checked) => machine.setLargeText(checked),
      ),
    );
    section.appendChild(
      makeToggle(
        "reducedMotion",
        "Reduced motion",
        "Freeze shimmer and pulse effects for motion sensitivity",
        (checked) => machine.setReducedMotion(checked),
      ),
    );
    section.appendChild(
      makeToggle(
        "colorblind",
        "Colorblind-safe palette",
        "Use a colorblind-safe palette with shape markers on beams",
        (checked) => machine.setPalette(checked ? "colorblind" : "default"),
      ),
    );
    section.appendChild(
      makeToggle("muted", "Mute audio (M)", "Mute all audio (ambience and effects)", (checked) =>
        machine.setMuted(checked),
      ),
    );

    // --- Audio mix: independent master / ambience / effects volumes. ---
    const mixPanel = document.createElement("div");
    mixPanel.className = "audio-mix";
    const mixTitle = document.createElement("p");
    mixTitle.textContent = "Audio mix";
    mixPanel.appendChild(mixTitle);
    const sliders: Array<[string, number, (value: number) => void]> = [
      ["Master", settings.masterVolume, (v) => machine.setMasterVolume(v)],
      ["Ambience", settings.ambienceVolume, (v) => machine.setAmbienceVolume(v)],
      ["Effects", settings.effectsVolume, (v) => machine.setEffectsVolume(v)],
    ];
    for (const [label, value, apply] of sliders) {
      const row = document.createElement("label");
      row.className = "audio-row";
      const text = document.createTextNode(` ${label}`);
      const slider = document.createElement("input");
      slider.type = "range";
      slider.min = "0";
      slider.max = "1";
      slider.step = "0.05";
      slider.value = String(value);
      slider.setAttribute("aria-label", `${label} volume`);
      slider.addEventListener("change", () => {
        const next = Number(slider.value);
        if (Number.isFinite(next)) apply(next);
      });
      row.appendChild(slider);
      row.appendChild(text);
      mixPanel.appendChild(row);
    }
    section.appendChild(mixPanel);

    root.appendChild(section);
    announce("Level select. Choose a level to play.");
  }

  function renderPause(root: HTMLElement): void {
    const section = panel("Paused");
    section.appendChild(
      makeButton("▶ Resume", "Resume the run", () => {
        machine.resume();
        opts.onEnterRun?.(currentLevel() as LevelFile);
        refresh();
      }),
    );
    section.appendChild(
      makeButton("⏹ Quit to level select", "Abandon the run", () => {
        machine.quit();
        opts.onLeaveRun?.();
        refresh();
      }),
    );
    root.appendChild(section);
    announce("Paused. Resume or quit.");
  }

  function renderResults(root: HTMLElement): void {
    const results = machine.state.results;
    if (!results) return;
    const section = panel(results.won ? "Level complete!" : "Photon lost");
    if (results.won) {
      const stars = document.createElement("p");
      stars.className = "results-stars";
      stars.textContent = starString(results.stars);
      section.appendChild(stars);
    }
    const stats = document.createElement("p");
    stats.className = "results-stats";
    stats.textContent = `${results.levelName} — ${results.score} pts · ${results.time.toFixed(1)}s`;
    section.appendChild(stats);
    const criteria = document.createElement("ul");
    criteria.className = "results-criteria";
    const items: Array<[string, boolean]> = [
      ["All receivers locked", results.criteria.won],
      ["Under par time", results.criteria.underPar],
      ["Clean beam (no added optics)", results.criteria.cleanBeam],
    ];
    for (const [text, met] of items) {
      const li = document.createElement("li");
      li.textContent = `${met ? "✓" : "✗"} ${text}`;
      criteria.appendChild(li);
    }
    section.appendChild(criteria);

    if (results.campaignComplete) {
      section.appendChild(
        makeButton("🏁 Campaign complete — see finale", "Go to the campaign finale", () => {
          machine.next();
          refresh();
        }),
      );
    } else {
      section.appendChild(
        makeButton("→ Next level", "Play the next level", () => {
          machine.next();
          const nextLevel = currentLevel();
          if (nextLevel) opts.onEnterRun?.(nextLevel);
          refresh();
        }),
      );
    }
    section.appendChild(
      makeButton("↺ Retry", "Replay this level", () => {
        machine.retry();
        const level = machine.levelById(results.levelId);
        if (level) opts.onEnterRun?.(level);
        refresh();
      }),
    );
    section.appendChild(
      makeButton("☰ Level select", "Back to level select", () => {
        machine.toLevelSelect();
        opts.onLeaveRun?.();
        refresh();
      }),
    );
    root.appendChild(section);
    announce(
      results.won
        ? `Level complete with ${results.stars} stars.`
        : "The photon was lost. Retry or go back.",
    );
  }

  function renderFinale(root: HTMLElement): void {
    const section = panel("Campaign complete");
    const blurb = document.createElement("p");
    blurb.textContent =
      "Every receiver in the campaign is lit. You bent light through reflection, refraction, focus, dispersion and total internal reflection — you are the photon now.";
    section.appendChild(blurb);
    const progress = machine.state.progress;
    let totalStars = 0;
    for (const level of levels) {
      totalStars += progress[level.id]?.stars ?? 0;
    }
    const tally = document.createElement("p");
    tally.className = "results-stats";
    tally.textContent = `Total stars: ${totalStars} / ${levels.length * 3}`;
    section.appendChild(tally);
    section.appendChild(
      makeButton("☰ Back to title", "Return to the title screen", () => {
        machine.toTitle();
        refresh();
      }),
    );
    root.appendChild(section);
    announce(`Campaign complete. Total stars: ${totalStars}.`);
  }

  function renderAuthor(root: HTMLElement): void {
    const level = currentLevel();
    if (!level) {
      // No level selected: fall back to level select.
      machine.exitAuthor();
      refresh();
      return;
    }
    const section = panel("Author mode");
    const editorHost = document.createElement("div");
    editorHost.className = "author-editor";
    section.appendChild(editorHost);
    section.appendChild(
      makeButton("☰ Back to level select", "Leave author mode", () => {
        machine.exitAuthor();
        refresh();
      }),
    );
    root.appendChild(section);

    // The editor works on a private session copy so authoring never mutates
    // the campaign level documents.
    const session = createAuthorSession(level);
    const editor = createAuthorEditor({
      container: editorHost,
      session,
      announce,
    });
    editor.refresh();
  }

  function refresh(): void {
    const { screen } = machine.state;
    const {
      unlockAll,
      physicsOverlay,
      largeText,
      reducedMotion,
      palette,
      muted,
    } = machine.state.settings;
    // Only rebuild when the screen or a toggle setting changed
    // (cheap no-op refreshes otherwise).
    if (
      screen === lastScreen &&
      unlockAll === lastUnlockAll &&
      physicsOverlay === lastOverlay &&
      largeText === lastLarge &&
      reducedMotion === lastReducedMotion &&
      palette === lastPalette &&
      muted === lastMuted
    ) {
      return;
    }
    lastScreen = screen;
    lastUnlockAll = unlockAll;
    lastOverlay = physicsOverlay;
    lastLarge = largeText;
    lastReducedMotion = reducedMotion;
    lastPalette = palette;
    lastMuted = muted;

    nodes.root.innerHTML = "";
    nodes.root.hidden = false;

    if (screen === "running") {
      nodes.root.hidden = true;
      showGameUi();
      const level = currentLevel();
      announce(level ? `Running: ${level.name}. Press Escape or P to pause.` : "Running.");
      return;
    }

    hideGameUi();
    switch (screen) {
      case "title":
        renderTitle(nodes.root);
        break;
      case "levelSelect":
        renderLevelSelect(nodes.root);
        break;
      case "paused":
        renderPause(nodes.root);
        break;
      case "results":
        renderResults(nodes.root);
        break;
      case "finale":
        renderFinale(nodes.root);
        break;
      case "author":
        renderAuthor(nodes.root);
        break;
    }
  }

  return { refresh };
}
