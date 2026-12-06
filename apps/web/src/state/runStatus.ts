/**
 * ARIA live run status: announces run progress to screen readers through the
 * overlay's polite live region without spamming it.
 *
 * The announcer watches a run's state and emits short status strings only
 * when something meaningful changes:
 *  - the run starts ("Running: <level>."),
 *  - a receiver locks ("Receiver <id> locked. 2 of 3."),
 *  - the focus charge crosses a 25% step ("Focus charge 50%."),
 *  - the photon dies or the run is won (with the death reason).
 *
 * DOM-agnostic: it takes an `announce(text)` sink (the overlay writes it into
 * an `aria-live="polite"` region), so it is fully testable headlessly.
 */

import type { RunState } from "@lensrunner/core";

export interface RunStatusAnnouncerOptions {
  /** Sink for status strings (the overlay's live region writer). */
  announce(text: string): void;
  /** Level name shown in the start announcement. */
  levelName?: string;
  /**
   * Minimum seconds between two announcements (throttle). Default 0.5.
   * The run start/end announcements always bypass the throttle.
   */
  throttleSeconds?: number;
}

export interface RunStatusAnnouncer {
  /**
   * Poll a run state (call once per frame while running). Emits an
   * announcement when something meaningful changed.
   */
  poll(state: RunState): void;
  /** Reset the tracker for a fresh run (re-announces the run start). */
  reset(): void;
}

/** Create a run status announcer. */
export function createRunStatusAnnouncer(
  opts: RunStatusAnnouncerOptions,
): RunStatusAnnouncer {
  const throttle = opts.throttleSeconds ?? 0.5;
  let lastTime = -Infinity;
  let lastStatus: RunState["status"] | null = null;
  let lastChargeStep = -1;
  const lockedIds = new Set<string>();

  function announceThrottled(state: RunState, text: string): void {
    if (state.time - lastTime < throttle) return;
    lastTime = state.time;
    opts.announce(text);
  }

  function poll(state: RunState): void {
    // --- Terminal states: always announced, never throttled. ---
    if (state.status !== "running") {
      if (lastStatus !== state.status) {
        lastStatus = state.status;
        if (state.status === "won") {
          opts.announce("Run won. All receivers locked.");
        } else {
          const reason = state.deathReason ? ` (${state.deathReason})` : "";
          opts.announce(`Photon lost${reason}.`);
        }
      }
      return;
    }

    // --- Run start. ---
    if (lastStatus === null) {
      lastStatus = "running";
      lastTime = state.time;
      lastChargeStep = Math.floor(state.charge * 4);
      opts.announce(opts.levelName ? `Running: ${opts.levelName}.` : "Running.");
      return;
    }

    // --- Receiver locks. ---
    const total = Object.keys(state.receivers).length;
    let locked = 0;
    for (const [id, receiverState] of Object.entries(state.receivers)) {
      if (!receiverState.locked) continue;
      locked++;
      if (!lockedIds.has(id)) {
        lockedIds.add(id);
        lastTime = state.time;
        opts.announce(`Receiver ${id} locked. ${locked} of ${total}.`);
      }
    }

    // --- Focus charge: announce on each 25% step up. ---
    const step = Math.floor(state.charge * 4);
    if (step > lastChargeStep) {
      if (lastChargeStep >= 0 && step > 0) {
        announceThrottled(state, `Focus charge ${step * 25}%.`);
      }
    }
    lastChargeStep = step;
  }

  function reset(): void {
    lastTime = -Infinity;
    lastStatus = null;
    lastChargeStep = -1;
    lockedIds.clear();
  }

  return { poll, reset };
}