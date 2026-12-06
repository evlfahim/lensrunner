/**
 * Persistence: localStorage-backed progress, records and settings.
 *
 * The module is DOM-agnostic: it takes a minimal `StorageLike` (the browser
 * `localStorage` satisfies it), so tests can pass an in-memory fake and the
 * headless benchmark never touches localStorage.
 *
 * Stored shapes (all under one versioned key):
 *
 *   lensrunner.v1.progress  — per-level: { stars, bestScore, bestTime, wins }
 *   lensrunner.v1.settings  — { unlockAll, ... }
 *
 * Every read is defensive: corrupt JSON, missing keys and unavailable storage
 * all fall back to defaults instead of throwing.
 */

/** Storage version key. Bump when the stored shape changes. */
export const STORAGE_VERSION = 1;

const KEY_PREFIX = `lensrunner.v${STORAGE_VERSION}`;
const PROGRESS_KEY = `${KEY_PREFIX}.progress`;
const SETTINGS_KEY = `${KEY_PREFIX}.settings`;

/** The minimal storage surface used here (localStorage satisfies it). */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Per-level persisted record. */
export interface LevelRecord {
  /** Stars earned on the best run (0..3). */
  stars: number;
  /** Best deterministic score. */
  bestScore: number;
  /** Best (fastest) winning time in seconds; null when never won. */
  bestTime: number | null;
  /** Number of winning runs. */
  wins: number;
}

/** Persisted settings. */
export interface Settings {
  /** Unlock every level regardless of campaign order. */
  unlockAll: boolean;
  /** Physics overlay: ray vectors, focal points, per-channel n, intensity readouts. */
  physicsOverlay: boolean;
  /** Large-text projector mode for classroom use. */
  largeText: boolean;
  /** Reduced motion: freeze shimmer/pulse effects and camera easing. */
  reducedMotion: boolean;
  /** Color palette: "default" or the colorblind-safe "colorblind". */
  palette: "default" | "colorblind";
  /** Audio: master volume 0..1. */
  masterVolume: number;
  /** Audio: ambience bus volume 0..1. */
  ambienceVolume: number;
  /** Audio: effects bus volume 0..1. */
  effectsVolume: number;
  /** Audio: mute everything. */
  muted: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  unlockAll: false,
  physicsOverlay: false,
  largeText: false,
  reducedMotion: false,
  palette: "default",
  masterVolume: 0.8,
  ambienceVolume: 0.5,
  effectsVolume: 0.9,
  muted: false,
};

/** An empty progress map. */
export type ProgressMap = Record<string, LevelRecord>;

/** Wrap localStorage, degrading to an in-memory map when unavailable. */
export function createStorage(): StorageLike {
  try {
    const ls = globalThis.localStorage;
    if (ls) return ls;
  } catch {
    // Storage access can throw (sandboxed iframes, privacy modes).
  }
  const memory = new Map<string, string>();
  return {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => {
      memory.set(key, value);
    },
    removeItem: (key) => {
      memory.delete(key);
    },
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function sanitizeRecord(raw: unknown): LevelRecord | null {
  if (!isRecord(raw)) return null;
  const stars = typeof raw.stars === "number" ? Math.max(0, Math.min(3, raw.stars)) : 0;
  const bestScore =
    typeof raw.bestScore === "number" && Number.isFinite(raw.bestScore) ? raw.bestScore : 0;
  const bestTime =
    typeof raw.bestTime === "number" && Number.isFinite(raw.bestTime) ? raw.bestTime : null;
  const wins = typeof raw.wins === "number" && Number.isFinite(raw.wins) ? raw.wins : 0;
  return { stars, bestScore, bestTime, wins };
}

/** The persistence facade over one storage backend. */
export interface Persistence {
  /** All per-level records (empty map when nothing stored). */
  loadProgress(): ProgressMap;
  /** Replace the whole progress map. */
  saveProgress(progress: ProgressMap): void;
  /** The record for one level (zeroed defaults when absent). */
  getRecord(levelId: string): LevelRecord;
  /**
   * Merge a finished run into the level's record. Returns the updated record.
   * `stars`/`score`/`time` only ever improve the stored bests; `wins` counts.
   */
  recordRun(levelId: string, result: { stars: number; score: number; time: number }): LevelRecord;
  /** Current settings (defaults when absent). */
  loadSettings(): Settings;
  /** Replace the settings. */
  saveSettings(settings: Settings): void;
  /** Wipe everything this module stores. */
  clear(): void;
}

/** Create a persistence facade over a storage backend. */
export function createPersistence(storage: StorageLike = createStorage()): Persistence {
  function loadProgress(): ProgressMap {
    let raw: string | null = null;
    try {
      raw = storage.getItem(PROGRESS_KEY);
    } catch {
      raw = null;
    }
    if (raw === null) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {};
    }
    if (!isRecord(parsed)) return {};
    const out: ProgressMap = {};
    for (const [id, value] of Object.entries(parsed)) {
      const rec = sanitizeRecord(value);
      if (rec) out[id] = rec;
    }
    return out;
  }

  function saveProgress(progress: ProgressMap): void {
    try {
      storage.setItem(PROGRESS_KEY, JSON.stringify(progress));
    } catch {
      // Storage full/unavailable: progress is best-effort.
    }
  }

  function getRecord(levelId: string): LevelRecord {
    const rec = loadProgress()[levelId];
    return rec ?? { stars: 0, bestScore: 0, bestTime: null, wins: 0 };
  }

  function recordRun(
    levelId: string,
    result: { stars: number; score: number; time: number },
  ): LevelRecord {
    const progress = loadProgress();
    const prev = progress[levelId] ?? { stars: 0, bestScore: 0, bestTime: null, wins: 0 };
    const next: LevelRecord = {
      stars: Math.max(prev.stars, result.stars),
      bestScore: Math.max(prev.bestScore, result.score),
      bestTime: prev.bestTime === null ? result.time : Math.min(prev.bestTime, result.time),
      wins: prev.wins + 1,
    };
    progress[levelId] = next;
    saveProgress(progress);
    return next;
  }

  function loadSettings(): Settings {
    let raw: string | null = null;
    try {
      raw = storage.getItem(SETTINGS_KEY);
    } catch {
      raw = null;
    }
    if (raw === null) return { ...DEFAULT_SETTINGS };
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isRecord(parsed)) {
        const volume = (value: unknown, fallback: number): number =>
          typeof value === "number" && Number.isFinite(value)
            ? Math.max(0, Math.min(1, value))
            : fallback;
        return {
          unlockAll: parsed.unlockAll === true,
          physicsOverlay: parsed.physicsOverlay === true,
          largeText: parsed.largeText === true,
          reducedMotion: parsed.reducedMotion === true,
          palette: parsed.palette === "colorblind" ? "colorblind" : "default",
          masterVolume: volume(parsed.masterVolume, DEFAULT_SETTINGS.masterVolume),
          ambienceVolume: volume(parsed.ambienceVolume, DEFAULT_SETTINGS.ambienceVolume),
          effectsVolume: volume(parsed.effectsVolume, DEFAULT_SETTINGS.effectsVolume),
          muted: parsed.muted === true,
        };
      }
    } catch {
      // fall through to defaults
    }
    return { ...DEFAULT_SETTINGS };
  }

  function saveSettings(settings: Settings): void {
    try {
      storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // best-effort
    }
  }

  function clear(): void {
    try {
      storage.removeItem(PROGRESS_KEY);
      storage.removeItem(SETTINGS_KEY);
    } catch {
      // best-effort
    }
  }

  return { loadProgress, saveProgress, getRecord, recordRun, loadSettings, saveSettings, clear };
}

/** An in-memory storage backend (tests, headless runs). */
export function createMemoryStorage(): StorageLike & { dump(): Record<string, string> } {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map);
    },
  };
}
