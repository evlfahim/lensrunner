/**
 * Renderer palette: channel colors, element glyph colors and HUD colors.
 *
 * Two palettes ship:
 *  - `default` — saturated red/green/blue beams (the classic optics bench).
 *  - `colorblind` — an Okabe-Ito derived set (orange/sky-blue/vermillion)
 *    that stays distinguishable under deuteranopia, protanopia and tritanopia.
 *
 * The renderer reads the palette through `getPalette(name)` per frame, so the
 * host can swap palettes at runtime without rebuilding anything.
 */

import type { Channel } from "@lensrunner/core";

/** A complete color set the renderer can draw with. */
export interface PaletteSet {
  /** Additive beam colors per channel (used with `globalCompositeOperation = "lighter"`). */
  channelColors: Record<Channel, string>;
  /** Brighter core color per channel for the inner beam stroke. */
  channelCoreColors: Record<Channel, string>;
  /**
   * When true, the renderer draws a per-channel shape marker on beams and
   * receiver keys (R = circle, G = triangle, B = square) so channels stay
   * readable without relying on hue at all.
   */
  channelMarkers: boolean;
  background: string;
  grid: string;
  bounds: string;
  mirror: string;
  mirrorBack: string;
  lens: string;
  lensConcave: string;
  prism: string;
  prismFill: string;
  slit: string;
  splitter: string;
  absorber: string;
  gate: string;
  receiverRing: string;
  receiverLocked: string;
  photon: string;
  photonGlow: string;
  hudText: string;
  hudDim: string;
  hudPanel: string;
  charge: string;
}

/** The classic saturated palette (default). */
export const DEFAULT_PALETTE: PaletteSet = {
  channelColors: { R: "#ff3b30", G: "#34e07a", B: "#4f8dff" },
  channelCoreColors: { R: "#ffb3ad", G: "#c2ffd9", B: "#c4d9ff" },
  channelMarkers: false,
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
};

/**
 * Colorblind-safe palette: Okabe-Ito orange (#E69F00) for R, sky blue
 * (#56B4E9) for G and vermillion (#D55E00) for B — all three stay distinct
 * under the common dichromacies, and shape markers are enabled on top.
 */
export const COLORBLIND_PALETTE: PaletteSet = {
  channelColors: { R: "#e69f00", G: "#56b4e9", B: "#d55e00" },
  channelCoreColors: { R: "#ffd9a0", G: "#c9e8fb", B: "#ffb08a" },
  channelMarkers: true,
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
};

/** The palette names the host can select. */
export type PaletteName = "default" | "colorblind";

/** Look up a palette by name (unknown names fall back to the default). */
export function getPalette(name: PaletteName | undefined): PaletteSet {
  return name === "colorblind" ? COLORBLIND_PALETTE : DEFAULT_PALETTE;
}

/**
 * @deprecated Back-compat alias: the default palette's channel colors.
 * Prefer `getPalette(name).channelColors` in new code.
 */
export const CHANNEL_COLORS: Record<Channel, string> = DEFAULT_PALETTE.channelColors;

/**
 * @deprecated Back-compat alias: the default palette's channel core colors.
 * Prefer `getPalette(name).channelCoreColors` in new code.
 */
export const CHANNEL_CORE_COLORS: Record<Channel, string> = DEFAULT_PALETTE.channelCoreColors;

/**
 * @deprecated Back-compat alias: the default palette as a flat object.
 * Prefer `getPalette(name)` in new code.
 */
export const PALETTE = DEFAULT_PALETTE;
