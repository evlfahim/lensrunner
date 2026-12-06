/**
 * Renderer palette: channel colors, element glyph colors and HUD colors.
 * Kept separate from drawing code so a colorblind-safe palette can be
 * swapped in later without touching the renderer.
 */

import type { Channel } from "@lensrunner/core";

/** Additive beam colors per channel (used with `globalCompositeOperation = "lighter"`). */
export const CHANNEL_COLORS: Record<Channel, string> = {
  R: "#ff3b30",
  G: "#34e07a",
  B: "#4f8dff",
};

/** Brighter core color per channel for the inner beam stroke. */
export const CHANNEL_CORE_COLORS: Record<Channel, string> = {
  R: "#ffb3ad",
  G: "#c2ffd9",
  B: "#c4d9ff",
};

export const PALETTE = {
  background: "#0a0d18",
  grid: "#141a2e",
  bounds: "#2a3050",
  mirror: "#c8d4f0",
  mirrorBack: "#3a4468",
  lens: "#7fd4ff",
  lensConcave: "#b48fff",
  prism: "#9fb4ff",
  prismFill: "rgba(120, 140, 255, 0.10)",
  slit: "#8a93b8",
  splitter: "#ffd479",
  absorber: "#5a6178",
  gate: "#ff9d5c",
  receiverRing: "#8ea0d0",
  receiverLocked: "#ffe066",
  photon: "#ffffff",
  photonGlow: "#9fd0ff",
  hudText: "#e8ecf8",
  hudDim: "#8ea0d0",
  hudPanel: "rgba(10, 13, 24, 0.72)",
  charge: "#ffe066",
} as const;
