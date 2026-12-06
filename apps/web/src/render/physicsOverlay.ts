/**
 * Physics overlay (teacher mode): draws the classroom annotations on top of a
 * frame — ray direction vectors, lens focal points, per-channel index of
 * refraction for prisms, and beam intensity readouts.
 *
 * Everything is drawn in SCREEN space (positions converted through the
 * camera), so text is never mirrored by the world transform's y-flip and
 * labels stay crisp at any zoom. The overlay is deterministic given its
 * inputs and costs a handful of strokes per frame — well inside the 60fps
 * budget (verified by `npm run bench:render`).
 */

import { CHANNELS, channelIndexOf, type Beam, type Channel, type Vec2 } from "@lensrunner/core";
import type { Camera } from "./camera.js";
import { DEFAULT_PALETTE, type PaletteSet } from "./palette.js";
import { drawChannelMarker } from "./renderer.js";

/** What the overlay needs to draw one frame. */
export interface PhysicsOverlayFrame {
  scene: import("@lensrunner/core").Scene;
  beams: readonly Beam[];
  camera: Camera;
  /** Large-text projector mode: bigger fonts and markers. */
  largeText?: boolean | undefined;
  /** Color set matching the main render pass (defaults to the default palette). */
  palette?: PaletteSet;
}

/** Arrow length in pixels for ray direction vectors. */
const ARROW_PX = 14;
/** Marker radius (px) for focal points. */
const FOCAL_PX = 7;

/** Draw the physics overlay for one frame (call after the world pass). */
export function drawPhysicsOverlay(
  ctx: CanvasRenderingContext2D,
  frame: PhysicsOverlayFrame,
): void {
  const { camera, beams, scene } = frame;
  const palette = frame.palette ?? DEFAULT_PALETTE;
  const fontPx = frame.largeText ? 18 : 12;
  const arrowPx = frame.largeText ? ARROW_PX * 1.5 : ARROW_PX;
  const focalPx = frame.largeText ? FOCAL_PX * 1.5 : FOCAL_PX;

  ctx.save();
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";

  // --- Ray direction vectors: one arrow per beam segment midpoint. ---
  for (const beam of beams) {
    if (beam.intensity <= 0) continue;
    drawRayVectors(ctx, beam, camera, arrowPx, palette);
  }

  // --- Focal points for every lens (both sides of the lens plane). ---
  for (const lens of scene.lenses) {
    drawFocalPoints(ctx, lens, camera, focalPx, fontPx, palette);
  }

  // --- Per-channel index of refraction for every prism. ---
  for (const prism of scene.prisms) {
    drawPrismIndices(ctx, prism, camera, fontPx, palette);
  }

  // --- Intensity readouts at beam ends. ---
  for (const beam of beams) {
    drawIntensityReadout(ctx, beam, camera, fontPx, palette);
  }

  // --- Legend: per-channel n at the reference wavelength. ---
  drawLegend(ctx, camera, fontPx, palette);

  ctx.restore();
}

// ---------------------------------------------------------------------------
// Ray vectors
// ---------------------------------------------------------------------------

function drawRayVectors(
  ctx: CanvasRenderingContext2D,
  beam: Beam,
  camera: Camera,
  arrowPx: number,
  palette: PaletteSet,
): void {
  const color = palette.channelColors[beam.channel];
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.5;
  ctx.globalAlpha = 0.9;

  for (let i = 0; i + 1 < beam.points.length; i++) {
    const a = beam.points[i];
    const b = beam.points[i + 1];
    const mid = midpoint(a, b);
    const dir = normalize(sub(b, a));
    if (!dir) continue;
    // Convert the world-space midpoint + direction to screen space.
    const mx = camera.px(mid.x);
    const my = camera.py(mid.y);
    // Screen y is flipped, so the direction's y component negates.
    const dx = dir.x;
    const dy = -dir.y;
    drawArrow(ctx, mx, my, dx, dy, arrowPx);
    // Colorblind-safe shape marker at the midpoint (hue-independent cue).
    drawChannelMarker(ctx, beam.channel, mx, my, arrowPx * 0.35, palette);
  }
  ctx.globalAlpha = 1;
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  dx: number,
  dy: number,
  len: number,
): void {
  const hx = x + dx * len * 0.5;
  const hy = y + dy * len * 0.5;
  const tx = x - dx * len * 0.5;
  const ty = y - dy * len * 0.5;
  ctx.beginPath();
  ctx.moveTo(tx, ty);
  ctx.lineTo(hx, hy);
  ctx.stroke();
  // Arrowhead: two short strokes angled back from the tip.
  const head = len * 0.35;
  const angle = Math.atan2(dy, dx);
  ctx.beginPath();
  ctx.moveTo(hx, hy);
  ctx.lineTo(hx - head * Math.cos(angle - 0.45), hy - head * Math.sin(angle - 0.45));
  ctx.moveTo(hx, hy);
  ctx.lineTo(hx - head * Math.cos(angle + 0.45), hy - head * Math.sin(angle + 0.45));
  ctx.stroke();
}

// ---------------------------------------------------------------------------
// Focal points
// ---------------------------------------------------------------------------

function drawFocalPoints(
  ctx: CanvasRenderingContext2D,
  lens: import("@lensrunner/core").SceneLens,
  camera: Camera,
  focalPx: number,
  fontPx: number,
  palette: PaletteSet,
): void {
  // Focal points sit at center ± axis * |f| along the optical axis.
  const f = Math.abs(lens.focalLength);
  const points: Array<{ pos: Vec2; label: string }> = [
    { pos: { x: lens.center.x + lens.axis.x * f, y: lens.center.y + lens.axis.y * f }, label: "F" },
    {
      pos: { x: lens.center.x - lens.axis.x * f, y: lens.center.y - lens.axis.y * f },
      label: "F'",
    },
  ];
  ctx.strokeStyle = palette.charge;
  ctx.fillStyle = palette.charge;
  ctx.lineWidth = 1.5;
  ctx.font = `${fontPx}px system-ui, sans-serif`;
  for (const { pos, label } of points) {
    const px = camera.px(pos.x);
    const py = camera.py(pos.y);
    // Crosshair marker.
    ctx.beginPath();
    ctx.moveTo(px - focalPx, py);
    ctx.lineTo(px + focalPx, py);
    ctx.moveTo(px, py - focalPx);
    ctx.lineTo(px, py + focalPx);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(px, py, focalPx * 0.55, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillText(label, px + focalPx + 2, py - focalPx);
  }
  // Focal length readout next to the lens center.
  ctx.fillText(
    `f=${lens.focalLength.toFixed(2)}m`,
    camera.px(lens.center.x) + 8,
    camera.py(lens.center.y) + fontPx,
  );
}

// ---------------------------------------------------------------------------
// Prism per-channel indices
// ---------------------------------------------------------------------------

function drawPrismIndices(
  ctx: CanvasRenderingContext2D,
  prism: import("@lensrunner/core").ScenePrism,
  camera: Camera,
  fontPx: number,
  palette: PaletteSet,
): void {
  const centroid = prismCentroid(prism);
  if (!centroid) return;
  ctx.font = `${fontPx}px system-ui, sans-serif`;
  const lines = CHANNELS.map((ch) => ({
    ch,
    n: channelIndexOf(prism.index, ch),
  }));
  const baseX = camera.px(centroid.x) + 10;
  const baseY = camera.py(centroid.y);
  lines.forEach((line, i) => {
    ctx.fillStyle = palette.channelColors[line.ch];
    ctx.fillText(`${line.ch}: n=${line.n.toFixed(4)}`, baseX, baseY + i * (fontPx + 2));
  });
}

function prismCentroid(prism: import("@lensrunner/core").ScenePrism): Vec2 | null {
  if (prism.surfaces.length === 0) return null;
  let x = 0;
  let y = 0;
  let n = 0;
  for (const surface of prism.surfaces) {
    x += (surface.a.x + surface.b.x) / 2;
    y += (surface.a.y + surface.b.y) / 2;
    n++;
  }
  return { x: x / n, y: y / n };
}

// ---------------------------------------------------------------------------
// Intensity readouts
// ---------------------------------------------------------------------------

function drawIntensityReadout(
  ctx: CanvasRenderingContext2D,
  beam: Beam,
  camera: Camera,
  fontPx: number,
  palette: PaletteSet,
): void {
  if (beam.points.length < 2) return;
  const end = beam.points[beam.points.length - 1];
  const px = camera.px(end.x);
  const py = camera.py(end.y);
  ctx.font = `${fontPx}px system-ui, sans-serif`;
  ctx.fillStyle = palette.channelColors[beam.channel];
  ctx.globalAlpha = 0.85;
  ctx.fillText(`I=${beam.intensity.toFixed(2)}`, px + 6, py - 8);
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// Legend
// ---------------------------------------------------------------------------

function drawLegend(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  fontPx: number,
  palette: PaletteSet,
): void {
  ctx.font = `${fontPx}px system-ui, sans-serif`;
  const x = camera.width - 190;
  const y = 14;
  ctx.fillStyle = palette.hudPanel;
  ctx.fillRect(x - 8, y - 6, 186, fontPx * 4 + 14);
  ctx.strokeStyle = palette.bounds;
  ctx.lineWidth = 1;
  ctx.strokeRect(x - 7.5, y - 5.5, 185, fontPx * 4 + 13);
  ctx.fillStyle = palette.hudText;
  ctx.fillText("physics overlay (F)", x, y + fontPx * 0.5);
  CHANNELS.forEach((ch, i) => {
    ctx.fillStyle = palette.channelColors[ch];
    ctx.fillText(`${ch}  λ=${channelWavelength(ch).toFixed(3)}µm`, x, y + (i + 1.5) * fontPx + 4);
  });
}

function channelWavelength(ch: Channel): number {
  // Re-exported here to keep the overlay self-contained per channel.
  const table: Record<Channel, number> = { R: 0.6563, G: 0.5461, B: 0.4861 };
  return table[ch];
}

// ---------------------------------------------------------------------------
// Small vector helpers (screen-space math only)
// ---------------------------------------------------------------------------

function sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

function midpoint(a: Vec2, b: Vec2): Vec2 {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function normalize(v: Vec2): Vec2 | null {
  const len = Math.hypot(v.x, v.y);
  if (len === 0) return null;
  return { x: v.x / len, y: v.y / len };
}
