/**
 * Camera: maps world space (y-up, meters) to canvas space (y-down, pixels).
 * Follows the photon with exponential smoothing and clamps to level bounds
 * when the viewport is smaller than the level.
 */

export interface CameraOptions {
  /** Pixels per world unit. */
  scale: number;
  /** Viewport size in CSS pixels. */
  width: number;
  height: number;
  /** Level bounds in world units (camera clamps to these). */
  boundsWidth: number;
  boundsHeight: number;
  /** Smoothing time constant in seconds (0 = snap). */
  smoothing?: number;
}

export class Camera {
  scale: number;
  width: number;
  height: number;
  boundsWidth: number;
  boundsHeight: number;
  /** Camera center in world space. */
  x = 0;
  y = 0;
  private smoothing: number;

  constructor(opts: CameraOptions) {
    this.scale = opts.scale;
    this.width = opts.width;
    this.height = opts.height;
    this.boundsWidth = opts.boundsWidth;
    this.boundsHeight = opts.boundsHeight;
    this.smoothing = opts.smoothing ?? 0.12;
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }

  /** Visible world-space half-extents. */
  get halfWorldW(): number {
    return this.width / 2 / this.scale;
  }

  get halfWorldH(): number {
    return this.height / 2 / this.scale;
  }

  /** Clamp the camera center so the viewport stays inside the level bounds. */
  private clamp(): void {
    const hw = this.halfWorldW;
    const hh = this.halfWorldH;
    const minX = hw;
    const maxX = this.boundsWidth - hw;
    const minY = hh;
    const maxY = this.boundsHeight - hh;
    this.x = minX > maxX ? this.boundsWidth / 2 : Math.min(Math.max(this.x, minX), maxX);
    this.y = minY > maxY ? this.boundsHeight / 2 : Math.min(Math.max(this.y, minY), maxY);
  }

  /** Snap the camera to a world position (no smoothing). */
  snapTo(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.clamp();
  }

  /** Smoothly follow a world position; call once per frame with dt seconds. */
  follow(x: number, y: number, dt: number): void {
    if (this.smoothing <= 0) {
      this.snapTo(x, y);
      return;
    }
    const k = 1 - Math.exp(-dt / this.smoothing);
    this.x += (x - this.x) * k;
    this.y += (y - this.y) * k;
    this.clamp();
  }

  /** World -> canvas pixel x. */
  px(worldX: number): number {
    return (worldX - this.x) * this.scale + this.width / 2;
  }

  /** World -> canvas pixel y (flipped: world y-up, canvas y-down). */
  py(worldY: number): number {
    return this.height / 2 - (worldY - this.y) * this.scale;
  }

  /** Canvas pixel -> world x. */
  wx(px: number): number {
    return (px - this.width / 2) / this.scale + this.x;
  }

  /** Canvas pixel -> world y. */
  wy(py: number): number {
    return this.y - (py - this.height / 2) / this.scale;
  }

  /** Apply the camera transform to a 2D context (call inside save/restore). */
  apply(ctx: CanvasRenderingContext2D): void {
    ctx.translate(this.width / 2, this.height / 2);
    ctx.scale(this.scale, -this.scale);
    ctx.translate(-this.x, -this.y);
  }
}
