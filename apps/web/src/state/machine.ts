/**
 * Game-state machine: title → level select → in-run (⇄ paused) → results,
 * plus the campaign finale.
 *
 * The machine is DOM-agnostic: it owns the transitions and the data each
 * screen needs (which level, which stars, what is unlocked), and exposes
 * `render()` for the host to paint. `main.ts` binds it to real DOM overlays;
 * tests drive it headlessly with synthetic transitions.
 *
 * Transitions:
 *   title      --start-->            levelSelect (or finale when campaign done)
 *   levelSelect --play(levelId)-->   running
 *   running    --pause-->            paused
 *   paused     --resume-->           running
 *   paused     --quit-->             levelSelect
 *   running    --runEnd(won)-->      results
 *   results    --next-->             running (next unlocked level) or finale
 *   results    --retry-->            running (same level)
 *   results    --menu-->             levelSelect
 *   finale     --menu-->             title
 *
 * Unlocking: level N is unlocked when level N-1 has been won (or the
 * `unlockAll` setting is on). Winning the last level opens the finale.
 */

import type { LevelFile } from "@lensrunner/core";
import type { ScoreResult } from "./scoring.js";
import type { Persistence, ProgressMap, Settings } from "./persistence.js";

/** The screens of the machine. */
export type GameStateName =
  "title" | "levelSelect" | "running" | "paused" | "results" | "finale" | "author";

/** What the results screen shows. */
export interface ResultsData {
  levelId: string;
  levelName: string;
  won: boolean;
  stars: number;
  score: number;
  time: number;
  criteria: ScoreResult["criteria"];
  /** Index of the level just played (campaign order). */
  levelIndex: number;
  /** True when this win completed the whole campaign. */
  campaignComplete: boolean;
}

/** The machine's observable state. */
export interface MachineState {
  screen: GameStateName;
  /** Level id currently being played (null on title/levelSelect/finale). */
  currentLevelId: string | null;
  /** Latest results (null until the first run ends). */
  results: ResultsData | null;
  /** Per-level records. */
  progress: ProgressMap;
  settings: Settings;
}

export interface GameMachineOptions {
  /** Campaign levels in order. */
  levels: readonly LevelFile[];
  persistence: Persistence;
}

export interface GameMachine {
  /** Current observable state (fresh snapshot). */
  readonly state: MachineState;
  /** The level document for an id (undefined when unknown). */
  levelById(id: string): LevelFile | undefined;
  /** True when a level is playable (unlocked). */
  isUnlocked(levelId: string): boolean;
  /** Title → level select (or straight to the finale when the campaign is done). */
  start(): void;
  /** Level select → running for an unlocked level. Returns false when locked. */
  play(levelId: string): boolean;
  /** Running → paused. */
  pause(): void;
  /** Paused → running. */
  resume(): void;
  /** Paused → level select (abandon the run). */
  quit(): void;
  /** Running → results with a scored run. */
  finishRun(result: { won: boolean; score: ScoreResult; time: number; levelId: string }): void;
  /** Results → running for the next level (or the finale when done). */
  next(): void;
  /** Results → running for the same level. */
  retry(): void;
  /** Results → level select. */
  toLevelSelect(): void;
  /** Finale → title. */
  toTitle(): void;
  /** Any menu screen → author mode for a level. Returns false when unknown. */
  enterAuthor(levelId: string): boolean;
  /** Author → level select. */
  exitAuthor(): void;
  /** Toggle the unlock-all setting (persisted). */
  setUnlockAll(value: boolean): void;
  /** Toggle the physics overlay setting (persisted). */
  setPhysicsOverlay(value: boolean): void;
  /** Toggle the large-text projector setting (persisted). */
  setLargeText(value: boolean): void;
  /** Toggle the reduced-motion setting (persisted). */
  setReducedMotion(value: boolean): void;
  /** Select the color palette (persisted). */
  setPalette(value: "default" | "colorblind"): void;
  /** Set the master audio volume (persisted, clamped 0..1). */
  setMasterVolume(value: number): void;
  /** Set the ambience audio volume (persisted, clamped 0..1). */
  setAmbienceVolume(value: number): void;
  /** Set the effects audio volume (persisted, clamped 0..1). */
  setEffectsVolume(value: number): void;
  /** Toggle the audio mute setting (persisted). */
  setMuted(value: boolean): void;
  /** True when every campaign level has at least one win. */
  campaignComplete(): boolean;
}

/** Create the game-state machine. */
export function createGameMachine(opts: GameMachineOptions): GameMachine {
  const { levels, persistence } = opts;
  const levelIds = levels.map((l) => l.id);

  let screen: GameStateName = "title";
  let currentLevelId: string | null = null;
  let results: ResultsData | null = null;

  function indexOf(id: string): number {
    return levelIds.indexOf(id);
  }

  function campaignComplete(): boolean {
    const progress = persistence.loadProgress();
    return levelIds.every((id) => (progress[id]?.wins ?? 0) > 0);
  }

  function isUnlocked(levelId: string): boolean {
    const idx = indexOf(levelId);
    if (idx < 0) return false;
    if (idx === 0) return true;
    if (persistence.loadSettings().unlockAll) return true;
    const progress = persistence.loadProgress();
    return (progress[levelIds[idx - 1]]?.wins ?? 0) > 0;
  }

  function play(levelId: string): boolean {
    if (!isUnlocked(levelId)) return false;
    const level = levels.find((l) => l.id === levelId);
    if (!level) return false;
    currentLevelId = levelId;
    screen = "running";
    return true;
  }

  const machine: GameMachine = {
    get state() {
      return {
        screen,
        currentLevelId,
        results,
        progress: persistence.loadProgress(),
        settings: persistence.loadSettings(),
      };
    },
    levelById(id) {
      return levels.find((l) => l.id === id);
    },
    isUnlocked,
    start() {
      if (screen !== "title") return;
      screen = campaignComplete() ? "finale" : "levelSelect";
    },
    play,
    pause() {
      if (screen !== "running") return;
      screen = "paused";
    },
    resume() {
      if (screen !== "paused") return;
      screen = "running";
    },
    quit() {
      if (screen !== "paused") return;
      currentLevelId = null;
      screen = "levelSelect";
    },
    finishRun(result) {
      if (screen !== "running") return;
      const idx = indexOf(result.levelId);
      if (idx < 0) return;
      const level = levels[idx];
      // Persist the record only for wins (a lost run changes nothing).
      if (result.won) {
        persistence.recordRun(result.levelId, {
          stars: result.score.stars,
          score: result.score.score,
          time: result.time,
        });
      }
      const campaignDone = result.won && campaignComplete();
      results = {
        levelId: result.levelId,
        levelName: level.name,
        won: result.won,
        stars: result.won ? result.score.stars : 0,
        score: result.score.score,
        time: result.time,
        criteria: result.score.criteria,
        levelIndex: idx,
        campaignComplete: campaignDone,
      };
      screen = "results";
    },
    next() {
      if (screen !== "results" || !results) return;
      if (results.campaignComplete) {
        currentLevelId = null;
        screen = "finale";
        return;
      }
      const nextId = levelIds[results.levelIndex + 1];
      if (nextId === undefined) {
        screen = "levelSelect";
        return;
      }
      // The level just won unlocks the next one.
      play(nextId);
    },
    retry() {
      if (screen !== "results" || !results) return;
      play(results.levelId);
    },
    toLevelSelect() {
      if (screen !== "results") return;
      currentLevelId = null;
      screen = "levelSelect";
    },
    toTitle() {
      if (screen !== "finale") return;
      currentLevelId = null;
      screen = "title";
    },
    enterAuthor(levelId) {
      if (!levels.some((l) => l.id === levelId)) return false;
      currentLevelId = levelId;
      screen = "author";
      return true;
    },
    exitAuthor() {
      if (screen !== "author") return;
      currentLevelId = null;
      screen = "levelSelect";
    },
    setUnlockAll(value) {
      persistence.saveSettings({ ...persistence.loadSettings(), unlockAll: value });
    },
    setPhysicsOverlay(value) {
      persistence.saveSettings({ ...persistence.loadSettings(), physicsOverlay: value });
    },
    setLargeText(value) {
      persistence.saveSettings({ ...persistence.loadSettings(), largeText: value });
    },
    setReducedMotion(value) {
      persistence.saveSettings({ ...persistence.loadSettings(), reducedMotion: value });
    },
    setPalette(value) {
      persistence.saveSettings({ ...persistence.loadSettings(), palette: value });
    },
    setMasterVolume(value) {
      const clamped = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
      persistence.saveSettings({ ...persistence.loadSettings(), masterVolume: clamped });
    },
    setAmbienceVolume(value) {
      const clamped = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
      persistence.saveSettings({ ...persistence.loadSettings(), ambienceVolume: clamped });
    },
    setEffectsVolume(value) {
      const clamped = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
      persistence.saveSettings({ ...persistence.loadSettings(), effectsVolume: clamped });
    },
    setMuted(value) {
      persistence.saveSettings({ ...persistence.loadSettings(), muted: value });
    },
    campaignComplete,
  };

  return machine;
}
