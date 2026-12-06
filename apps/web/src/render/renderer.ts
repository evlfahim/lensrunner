/**
 * Canvas 2D renderer for LensRunner.
 *
 * Pure drawing: consumes a scene, the traced beams, run state and a camera,
 * and paints one frame. No input handling, no game state — those live in
 * `main.ts` / later steps. The renderer is deterministic given its inputs,
 * which is what the frame-time benchmark measures.
 *
 * Beam rendering uses additive blending (`globalCompositeOperation = "lighter"`)
 * with a wide dim glow pass plus a narrow bright core pass, so overlapping
 * channels genuinely add up toward white.
 *
 * Accessibility:
 *  - `reducedMotion` freezes time-driven shimmer/pulse effects (the receiver
 *    lock pulse and photon glow breathing) so motion-sensitive players see a
 *    steady image.
 *  - `palette` selects the color set; the colorblind palette additionally
 *    draws per-channel shape markers (R = circle, G = triangle, B = square)
 *    on beams and receiver keys so channels never rely on hue alone.
 */

import type {
  Beam,
  Channel,
  LevelFile,
  RunState,
  Scene,
  SceneLens,
  ScenePrism,
  SceneReceiver,
  Vec2,
} from "@lensrunner/core";
import { getPalette, type PaletteName, type PaletteSet } from "./palette.js";
import { drawPhysicsOverlay } from "./physicsOverlay.js";
import type { Camera } from "./camera.js";

/** Everything one frame needs. */
export interface Frame {
  level: LevelFile;
  scene: Scene;
  beams: readonly Beam[];
  run: RunState;
  camera: Camera;
  /** Seconds since the frame loop started (for shimmer/pulse effects). */
  time: number;
  /** Selected element id (drawn with a highlight ring), or null. */
  selectedId?: string | null;
  /** Draw the physics overlay (ray vectors, focal points, n, intensity). */
  physicsOverlay?: boolean;
  /** Large-text projector mode (bigger overlay fonts/markers). */
  largeText?: boolean;
  /** Reduced motion: freeze time-driven shimmer/pulse effects. */
  reducedMotion?: boolean;
  /** Color palette ("default" or "colorblind"). */
  palette?: PaletteName;
}

/** Draw one full frame: background, grid, elements, beams, photon, HUD. */
export function renderFrame(ctx: CanvasRenderingContext2D, frame: Frame): void {
  const { camera } = frame;
  const palette = getPalette(frame.palette);
  ctx.save();
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, camera.width, camera.height);

  drawGrid(ctx, frame, palette);
  drawBounds(ctx, frame, palette);

  // World-space pass: elements + beams + photon share the camera transform.
  ctx.save();
  camera.apply(ctx);
  drawElements(ctx, frame, palette);
  drawSelection(ctx, frame, palette);
  drawBeams(ctx, frame, palette);
  drawPhoton(ctx, frame, palette);
  ctx.restore();

  // Physics overlay (screen space, on top of the world pass).
  if (frame.physicsOverlay) {
    drawPhysicsOverlay(ctx, {
      scene: frame.scene,
      beams: frame.beams,
      camera: frame.camera,
      largeText: frame.largeText,
      palette,
    });
  }

  // Screen-space pass: HUD.
  drawHud(ctx, frame, palette);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Background
// ---------------------------------------------------------------------------

function drawGrid(ctx: CanvasRenderingContext2D, frame: Frame, palette: PaletteSet): void {
  const { camera, scene } = frame;
  const bounds = frame.level.bounds ?? { width: 12, height: 8 };
  void scene;

  ctx.strokeStyle = palette.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  // Vertical lines at integer world x.
  const startX = Math.floor(camera.wx(0));
  const endX = Math.ceil(camera.wx(camera.width));
  for (let x = startX; x <= endX; x++) {
    const px = Math.round(camera.px(x)) + 0.5;
    ctx.moveTo(px, 0);
    ctx.lineTo(px, camera.height);
  }
  const startY = Math.floor(camera.wy(camera.height));
  const endY = Math.ceil(camera.wy(0));
  for (let y = startY; y <= endY; y++) {
    const py = Math.round(camera.py(y)) + 0.5;
    ctx.moveTo(0, py);
    ctx.lineTo(camera.width, py);
  }
  ctx.stroke();
  void bounds;
}

function drawBounds(ctx: CanvasRenderingContext2D, frame: Frame, palette: PaletteSet): void {
  const { camera, level } = frame;
  const bounds = level.bounds ?? { width: 12, height: 8 };
  ctx.strokeStyle = palette.bounds;
  ctx.lineWidth = 2;
  ctx.strokeRect(
    camera.px(0),
    camera.py(bounds.height),
    bounds.width * camera.scale,
    bounds.height * camera.scale,
  );
}

// ---------------------------------------------------------------------------
// Elements
// ---------------------------------------------------------------------------

function drawElements(ctx: CanvasRenderingContext2D, frame: Frame, palette: PaletteSet): void {
  const { scene, run } = frame;

  for (const surface of scene.surfaces) {
    const { a, b } = surface.surface;
    ctx.lineCap = "round";
    switch (surface.role) {
      case "mirror": {
        // Backing (thick, dim) + reflective face (thin, bright).
        ctx.strokeStyle = palette.mirrorBack;
        ctx.lineWidth = 0.14;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.strokeStyle = palette.mirror;
        ctx.lineWidth = 0.05;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        break;
      }
      case "slit":
      case "gate": {
        ctx.strokeStyle = surface.role === "gate" ? palette.gate : palette.slit;
        ctx.lineWidth = 0.1;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        break;
      }
      case "splitter": {
        ctx.strokeStyle = palette.splitter;
        ctx.lineWidth = 0.08;
        ctx.setLineDash([0.12, 0.08]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.setLineDash([]);
        break;
      }
      case "absorber": {
        ctx.strokeStyle = palette.absorber;
        ctx.lineWidth = 0.16;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        break;
      }
      case "prism":
        break; // prisms are drawn from scene.prisms below
    }
  }

  for (const lens of scene.lenses) {
    drawLens(ctx, lens, palette);
  }

  for (const prism of scene.prisms) {
    drawPrism(ctx, prism, palette);
  }

  for (const receiver of scene.receivers) {
    const state = run.receivers[receiver.elementId];
    drawReceiver(ctx, receiver, state?.locked ?? false, frame.time, frame.reducedMotion ?? false, palette);
  }

  drawEmitter(ctx, frame, palette);
}

function drawSelection(ctx: CanvasRenderingContext2D, frame: Frame, palette: PaletteSet): void {
  const id = frame.selectedId;
  if (!id) return;
  const el = frame.level.elements.find((e) => e.id === id);
  if (!el) return;
  ctx.save();
  ctx.strokeStyle = palette.hudText;
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = 0.03;
  ctx.setLineDash([0.12, 0.08]);
  ctx.beginPath();
  ctx.arc(el.position.x, el.position.y, 0.45, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawEmitter(ctx: CanvasRenderingContext2D, frame: Frame, palette: PaletteSet): void {
  const { emitter } = frame.scene;
  const r = 0.22;
  ctx.save();
  ctx.translate(emitter.origin.x, emitter.origin.y);
  ctx.rotate(Math.atan2(emitter.direction.y, emitter.direction.x));
  // Body.
  ctx.fillStyle = "#232c4a";
  ctx.strokeStyle = palette.hudDim;
  ctx.lineWidth = 0.04;
  ctx.beginPath();
  ctx.moveTo(-r, -r * 0.8);
  ctx.lineTo(r * 0.4, -r * 0.8);
  ctx.lineTo(r, 0);
  ctx.lineTo(r * 0.4, r * 0.8);
  ctx.lineTo(-r, r * 0.8);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Aperture glow in the emitter's channels.
  ctx.fillStyle =
    emitter.channels.length === 3
      ? "#ffffff"
      : (palette.channelColors[emitter.channels[0] as Channel] ?? "#ffffff");
  ctx.beginPath();
  ctx.arc(r * 0.55, 0, 0.07, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawLens(ctx: CanvasRenderingContext2D, lens: SceneLens, palette: PaletteSet): void {
  const convex = lens.focalLength > 0;
  const color = convex ? palette.lens : palette.lensConcave;
  const hw = lens.halfWidth;
  const a = {
    x: lens.center.x + lens.dir.x * hw,
    y: lens.center.y + lens.dir.y * hw,
  };
  const b = {
    x: lens.center.x - lens.dir.x * hw,
    y: lens.center.y - lens.dir.y * hw,
  };
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.09;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  // Convex: outward bulges; concave: inward dents.
  const bulge = convex ? 0.16 : -0.16;
  const mid = lens.center;
  const nx = lens.axis.x * bulge;
  const ny = lens.axis.y * bulge;
  ctx.lineWidth = 0.05;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.quadraticCurveTo(mid.x + nx * 2, mid.y + ny * 2, b.x, b.y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.quadraticCurveTo(mid.x - nx * 2, mid.y - ny * 2, b.x, b.y);
  ctx.stroke();
}

function drawPrism(ctx: CanvasRenderingContext2D, prism: ScenePrism, palette: PaletteSet): void {
  if (prism.surfaces.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(prism.surfaces[0].a.x, prism.surfaces[0].a.y);
  for (const surface of prism.surfaces) {
    ctx.lineTo(surface.b.x, surface.b.y);
  }
  ctx.closePath();
  ctx.fillStyle = palette.prismFill;
  ctx.fill();
  ctx.strokeStyle = palette.prism;
  ctx.lineWidth = 0.06;
  ctx.lineJoin = "round";
  ctx.stroke();
}

function drawReceiver(
  ctx: CanvasRenderingContext2D,
  receiver: SceneReceiver,
  locked: boolean,
  time: number,
  reducedMotion: boolean,
  palette: PaletteSet,
): void {
  const { center, radius, channels } = receiver;
  // Capture ring.
  ctx.strokeStyle = locked ? palette.receiverLocked : palette.receiverRing;
  ctx.lineWidth = locked ? 0.08 : 0.05;
  ctx.beginPath();
  ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
  ctx.stroke();
  // Channel key dots around the ring (shape-marked when the palette asks).
  const dotR = 0.06;
  channels.forEach((ch, i) => {
    const angle = Math.PI / 2 + (i - (channels.length - 1) / 2) * 0.5;
    const dx = center.x + Math.cos(angle) * (radius + 0.16);
    const dy = center.y + Math.sin(angle) * (radius + 0.16);
    ctx.fillStyle = palette.channelColors[ch];
    drawChannelMarker(ctx, ch, dx, dy, dotR, palette);
  });
  // Locked: pulsing inner glow (steady when reduced motion is on).
  if (locked) {
    const pulse = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(time * 6);
    ctx.fillStyle = `rgba(255, 224, 102, ${0.25 + 0.35 * pulse})`;
    ctx.beginPath();
    ctx.arc(center.x, center.y, radius * 0.55, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ---------------------------------------------------------------------------
// Beams (additive glow)
// ---------------------------------------------------------------------------

function drawBeams(ctx: CanvasRenderingContext2D, frame: Frame, palette: PaletteSet): void {
  const { beams, camera } = frame;
  if (beams.length === 0) return;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const beam of beams) {
    if (beam.points.length < 2) continue;
    const color = palette.channelColors[beam.channel];
    const core = palette.channelCoreColors[beam.channel];
    const intensity = Math.min(1, Math.max(0, beam.intensity));
    if (intensity <= 0) continue;

    // Cull beams fully outside the viewport (cheap bounding check).
    if (!beamOnScreen(beam, camera)) continue;

    // Wide dim glow pass.
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.16 * intensity;
    ctx.lineWidth = 0.22;
    strokePolyline(ctx, beam.points);

    // Mid pass.
    ctx.globalAlpha = 0.45 * intensity;
    ctx.lineWidth = 0.09;
    strokePolyline(ctx, beam.points);

    // Bright core pass.
    ctx.strokeStyle = core;
    ctx.globalAlpha = 0.9 * intensity;
    ctx.lineWidth = 0.03;
    strokePolyline(ctx, beam.points);

    // Colorblind-safe shape markers along the beam (one per segment midpoint).
    if (palette.channelMarkers) {
      ctx.globalAlpha = 0.9 * intensity;
      ctx.fillStyle = core;
      for (let i = 1; i < beam.points.length; i++) {
        const a = beam.points[i - 1];
        const b = beam.points[i];
        drawChannelMarker(
          ctx,
          beam.channel,
          (a.x + b.x) / 2,
          (a.y + b.y) / 2,
          0.05,
          palette,
        );
      }
    }
  }

  ctx.restore();
}

function strokePolyline(ctx: CanvasRenderingContext2D, points: readonly Vec2[]): void {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.stroke();
}

/**
 * Draw a channel's shape marker: R = circle, G = triangle, B = square.
 * Used by the colorblind palette so channels never rely on hue alone.
 */
export function drawChannelMarker(
  ctx: CanvasRenderingContext2D,
  channel: Channel,
  x: number,
  y: number,
  r: number,
  palette: PaletteSet,
): void {
  if (!palette.channelMarkers) return;
  ctx.beginPath();
  switch (channel) {
    case "R":
      ctx.arc(x, y, r, 0, Math.PI * 2);
      break;
    case "G":
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r * 0.9, y + r * 0.7);
      ctx.lineTo(x - r * 0.9, y + r * 0.7);
      ctx.closePath();
      break;
    case "B":
      ctx.rect(x - r * 0.85, y - r * 0.85, r * 1.7, r * 1.7);
      break;
  }
  ctx.fill();
}

function beamOnScreen(beam: Beam, camera: Camera): boolean {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of beam.points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const left = camera.wx(0);
  const right = camera.wx(camera.width);
  const bottom = camera.wy(camera.height);
  const top = camera.wy(0);
  return !(maxX < left || minX > right || maxY < bottom || minY > top);
}

// ---------------------------------------------------------------------------
// Photon
// ---------------------------------------------------------------------------

function drawPhoton(
  ctx: CanvasRenderingContext2D,
  frame: Frame,
  palette: PaletteSet,
): void {
  const photon = frame.run.photon;
  if (!photon) return;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  // Outer glow (steady when reduced motion is on).
  const glow = ctx.createRadialGradient(photon.x, photon.y, 0, photon.x, photon.y, 0.35);
  glow.addColorStop(0, "rgba(159, 208, 255, 0.8)");
  glow.addColorStop(1, "rgba(159, 208, 255, 0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(photon.x, photon.y, 0.35, 0, Math.PI * 2);
  ctx.fill();
  // Core.
  ctx.fillStyle = palette.photon;
  ctx.beginPath();
  ctx.arc(photon.x, photon.y, 0.07, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ---------------------------------------------------------------------------
// HUD (screen space)
// ---------------------------------------------------------------------------

function drawHud(ctx: CanvasRenderingContext2D, frame: Frame, palette: PaletteSet): void {
  const { level, run, camera } = frame;
  const pad = 12;
  const lineH = 18;

  ctx.save();
  ctx.font = "13px system-ui, sans-serif";
  ctx.textBaseline = "top";

  // Panel.
  const lines = [
    `${level.name}  (${level.id})`,
    `time ${run.time.toFixed(1)}s   score ${run.score}`,
    `beam I ${run.beamIntensity.toFixed(3)}   charge ${(run.charge * 100).toFixed(0)}%`,
    `status ${run.status}${run.deathReason ? ` (${run.deathReason})` : ""}`,
  ];
  const panelW = 260;
  const panelH = pad * 2 + lines.length * lineH;
  ctx.fillStyle = palette.hudPanel;
  ctx.fillRect(pad, pad, panelW, panelH);
  ctx.strokeStyle = palette.bounds;
  ctx.lineWidth = 1;
  ctx.strokeRect(pad + 0.5, pad + 0.5, panelW - 1, panelH - 1);

  ctx.fillStyle = palette.hudText;
  lines.forEach((line, i) => {
    ctx.fillText(line, pad + 10, pad + 8 + i * lineH);
  });

  // Receiver lock tally, bottom-left.
  const ids = Object.keys(run.receivers);
  const locked = ids.filter((id) => run.receivers[id].locked).length;
  ctx.fillStyle = palette.hudDim;
  ctx.fillText(`receivers ${locked}/${ids.length}`, pad, camera.height - pad - lineH);

  // Charge bar, bottom-right.
  const barW = 120;
  const barH = 8;
  const bx = camera.width - pad - barW;
  const by = camera.height - pad - barH;
  ctx.strokeStyle = palette.bounds;
  ctx.strokeRect(bx + 0.5, by + 0.5, barW, barH);
  ctx.fillStyle = palette.charge;
  ctx.fillRect(bx + 1, by + 1, (barW - 2) * run.charge, barH - 2);
  ctx.restore();
}