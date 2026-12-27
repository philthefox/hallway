/**
 * A canvas without a browser: the handful of 2D calls the painters of the world use, on a plain
 * array of pixels. The unit tests paint with it (they run in node, where there is no canvas), and a
 * script can render the preview sheet to a file with it. The app never loads this file.
 *
 * Only whole pixels and colours written as #rrggbb, which is all a painter may use.
 */
type Data = { data: Uint8ClampedArray; width: number; height: number };

class SoftContext {
  fillStyle = '#000000';
  globalAlpha = 1;
  imageSmoothingEnabled = false;
  constructor(readonly canvas: SoftCanvas) {}

  private blend(i: number, r: number, g: number, b: number, a: number): void {
    const d = this.canvas.pixels;
    if (a >= 255) { d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255; return; }
    if (a <= 0) return;
    const sa = a / 255, da = d[i + 3] / 255, oa = sa + da * (1 - sa);
    d[i] = Math.round((r * sa + d[i] * da * (1 - sa)) / oa);
    d[i + 1] = Math.round((g * sa + d[i + 1] * da * (1 - sa)) / oa);
    d[i + 2] = Math.round((b * sa + d[i + 2] * da * (1 - sa)) / oa);
    d[i + 3] = Math.round(oa * 255);
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    const n = parseInt(this.fillStyle.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255, a = Math.round(this.globalAlpha * 255);
    const W = this.canvas.width, H = this.canvas.height;
    const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y)), x1 = Math.min(W, Math.round(x + w)), y1 = Math.min(H, Math.round(y + h));
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) this.blend((yy * W + xx) * 4, r, g, b, a);
  }
  clearRect(x: number, y: number, w: number, h: number): void {
    const W = this.canvas.width, H = this.canvas.height, d = this.canvas.pixels;
    for (let yy = Math.max(0, y); yy < Math.min(H, y + h); yy++) for (let xx = Math.max(0, x); xx < Math.min(W, x + w); xx++) d.fill(0, (yy * W + xx) * 4, (yy * W + xx) * 4 + 4);
  }
  createImageData(w: number, h: number): Data { return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; }
  getImageData(x: number, y: number, w: number, h: number): Data {
    const out = this.createImageData(w, h), W = this.canvas.width, H = this.canvas.height, d = this.canvas.pixels;
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
      const sx = x + xx, sy = y + yy;
      if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
      const a = (sy * W + sx) * 4, b = (yy * w + xx) * 4;
      out.data[b] = d[a]; out.data[b + 1] = d[a + 1]; out.data[b + 2] = d[a + 2]; out.data[b + 3] = d[a + 3];
    }
    return out;
  }
  putImageData(img: Data, x: number, y: number): void {
    const W = this.canvas.width, H = this.canvas.height, d = this.canvas.pixels;
    for (let yy = 0; yy < img.height; yy++) for (let xx = 0; xx < img.width; xx++) {
      const dx = x + xx, dy = y + yy;
      if (dx < 0 || dy < 0 || dx >= W || dy >= H) continue;
      const a = (yy * img.width + xx) * 4, b = (dy * W + dx) * 4;
      d[b] = img.data[a]; d[b + 1] = img.data[a + 1]; d[b + 2] = img.data[a + 2]; d[b + 3] = img.data[a + 3];
    }
  }
  /** `drawImage(src, dx, dy)` or `drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh)`, the nearest pixel when the sizes differ. */
  drawImage(src: SoftCanvas, ...n: number[]): void {
    const [sx, sy, sw, sh, dx, dy, dw, dh] = n.length >= 8 ? n : [0, 0, src.width, src.height, n[0], n[1], n[2] ?? src.width, n[3] ?? src.height];
    const W = this.canvas.width, H = this.canvas.height, s = src.pixels, alpha = this.globalAlpha;
    for (let yy = 0; yy < dh; yy++) for (let xx = 0; xx < dw; xx++) {
      const tx = Math.round(dx) + xx, ty = Math.round(dy) + yy;
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
      const fx = sx + Math.floor(xx * sw / dw), fy = sy + Math.floor(yy * sh / dh);
      if (fx < 0 || fy < 0 || fx >= src.width || fy >= src.height) continue;
      const a = (fy * src.width + fx) * 4;
      this.blend((ty * W + tx) * 4, s[a], s[a + 1], s[a + 2], Math.round(s[a + 3] * alpha));
    }
  }
}

export class SoftCanvas {
  private w = 1; private h = 1;
  pixels = new Uint8ClampedArray(4);
  private context = new SoftContext(this);
  get width(): number { return this.w; }
  set width(v: number) { this.w = v; this.pixels = new Uint8ClampedArray(this.w * this.h * 4); }
  get height(): number { return this.h; }
  set height(v: number) { this.h = v; this.pixels = new Uint8ClampedArray(this.w * this.h * 4); }
  getContext(): SoftContext { return this.context; }
}

/** Makes `document.createElement('canvas')` answer with a software canvas, where there is no document. Returns the way back. */
export function installSoftCanvas(): () => void {
  const g = globalThis as { document?: unknown };
  if (g.document) return () => {};
  g.document = { createElement: () => new SoftCanvas() };
  return () => { delete g.document; };
}

/** The pixels of a canvas, for a test or a file. */
export function pixelsOf(canvas: HTMLCanvasElement): Data {
  return canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
}
