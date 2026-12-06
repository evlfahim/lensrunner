import { CORE_VERSION } from "@lensrunner/core";

/**
 * Thin Canvas 2D adapter. The engine (@lensrunner/core) stays authoritative;
 * this file only draws and forwards events. Full renderer arrives in step 8.
 */
function boot(): void {
  const canvas = document.getElementById("bench");
  if (!(canvas instanceof HTMLCanvasElement)) {
    throw new Error("LensRunner: #bench canvas not found");
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("LensRunner: 2D context unavailable");
  }

  ctx.fillStyle = "#0a0d18";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Placeholder beam: a straight white line until the tracer lands (step 4).
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(40, canvas.height / 2);
  ctx.lineTo(canvas.width - 40, canvas.height / 2);
  ctx.stroke();

  ctx.fillStyle = "#8ea0d0";
  ctx.font = "12px system-ui, sans-serif";
  ctx.fillText(`@lensrunner/core v${CORE_VERSION} — optics engine online`, 40, 24);
}

boot();
