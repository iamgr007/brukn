// Procedural texture helpers. No image files: every surface detail in the
// scene is drawn to a 2D canvas (or computed per pixel) at load time.
//
// Rule of thumb for speed on phones: prefer canvas drawing calls (strokes,
// dots, gradients: fast) over per-pixel JS loops, and keep per-pixel work to
// 256px or below unless it really shows.

import * as THREE from '../three.js';
import { clamp, hash2, lerp, mulberry32 } from './math.js';

export function makeCanvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/**
 * Wrap a canvas as a Three texture with sane defaults.
 * srgb: true for colour (albedo/emissive) maps, false for data maps (normal, roughness, bump, alpha).
 */
export function canvasTexture(canvas, { srgb = true, repeat = null, wrap = false, anisotropy = 4, mipmaps = true } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (wrap || repeat) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = anisotropy;
  t.generateMipmaps = mipmaps;
  t.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// --- Tileable value noise (for wrap-around textures) --------------------------
const fade = (t) => t * t * (3 - 2 * t);
const wrapi = (i, p) => ((i % p) + p) % p;

/** Value noise that tiles with integer period (px, py). Returns [0,1]. */
export function tileNoise2(x, y, px, py, seed = 0) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = fade(x - xi);
  const yf = fade(y - yi);
  const x0 = wrapi(xi, px);
  const x1 = wrapi(xi + 1, px);
  const y0 = wrapi(yi, py);
  const y1 = wrapi(yi + 1, py);
  return lerp(
    lerp(hash2(x0, y0, seed), hash2(x1, y0, seed), xf),
    lerp(hash2(x0, y1, seed), hash2(x1, y1, seed), xf),
    yf,
  );
}

/** Tileable fractal noise over the unit square. u,v in [0,1]; baseFreq = lattice cells across. */
export function tileFbm2(u, v, baseFreq = 4, octaves = 4, seed = 0, gain = 0.5) {
  let amp = 0.5;
  let f = baseFreq;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * tileNoise2(u * f, v * f, f, f, seed + i * 31);
    norm += amp;
    amp *= gain;
    f *= 2;
  }
  return sum / norm;
}

/**
 * Build a greyscale height canvas from a function fn(u, v) -> 0..1 (per pixel: keep size small).
 */
export function heightCanvas(size, fn) {
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  let p = 0;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const h = clamp(fn(x / size, v)) * 255;
      d[p++] = h;
      d[p++] = h;
      d[p++] = h;
      d[p++] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * Convert a greyscale height canvas into a tangent-space normal-map canvas (Sobel).
 * strength ~1 subtle, ~4 strong. wrap=true makes it tile.
 * Use the result with canvasTexture(c, { srgb: false }).
 */
export function heightToNormal(height, strength = 2, { wrap = true } = {}) {
  const w = height.width;
  const h = height.height;
  const src = height.getContext('2d').getImageData(0, 0, w, h).data;
  const out = makeCanvas(w, h);
  const octx = out.getContext('2d');
  const img = octx.createImageData(w, h);
  const d = img.data;
  const H = (x, y) => {
    if (wrap) {
      x = (x + w) % w;
      y = (y + h) % h;
    } else {
      x = x < 0 ? 0 : x >= w ? w - 1 : x;
      y = y < 0 ? 0 : y >= h ? h - 1 : y;
    }
    return src[(y * w + x) * 4] / 255;
  };
  let p = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = H(x - 1, y - 1);
      const t = H(x, y - 1);
      const tr = H(x + 1, y - 1);
      const l = H(x - 1, y);
      const r = H(x + 1, y);
      const bl = H(x - 1, y + 1);
      const b = H(x, y + 1);
      const br = H(x + 1, y + 1);
      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      // canvas y points down, texture v points up: flip dy so bumps read correctly
      const dy = (tl + 2 * t + tr - (bl + 2 * b + br)) * strength;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      d[p++] = (-dx * inv * 0.5 + 0.5) * 255;
      d[p++] = (-dy * inv * 0.5 + 0.5) * 255;
      d[p++] = (inv * 0.5 + 0.5) * 255;
      d[p++] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

/** Soft round sprite (white, alpha falloff). hardness 0 = very soft, 1 = hard disc. */
export function softDotCanvas(size = 64, hardness = 0) {
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  const r = size / 2;
  const g = ctx.createRadialGradient(r, r, r * clamp(hardness, 0, 0.98), r, r, r);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return c;
}

/**
 * Radial blob used for baked contact shadows (alpha only, black).
 * Carries +-1.5/255 of noise in its alpha so the long soft tail does not band in 8 bits
 * (material.dithering only shifts RGB, never alpha).
 */
export function blobShadowCanvas(size = 128) {
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  const r = size / 2;
  const g = ctx.createRadialGradient(r, r, 0, r, r, r);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(0.35, 'rgba(0,0,0,0.62)');
  g.addColorStop(0.7, 'rgba(0,0,0,0.18)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  for (let i = 0, p = 3; p < d.length; i++, p += 4) {
    if (d[p] === 0) continue; // outside the blob stays fully clear
    d[p] = clamp(Math.round(d[p] + (hash2(i % c.width, (i / c.width) | 0, 733) - 0.5) * 3), 0, 255);
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * Scatter helper for drawing organic detail fast: calls draw(ctx, x, y, rand) n times
 * with a seeded generator, wrapping around the edges so the result tiles.
 */
export function scatter(ctx, n, seed, draw, { tile = true, margin = 48 } = {}) {
  const place = mulberry32(seed);
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  for (let i = 0; i < n; i++) {
    const x = place() * w;
    const y = place() * h;
    const shapeSeed = (Math.imul(seed, 7919) + Math.imul(i, 104729)) >>> 0;
    if (!tile) {
      draw(ctx, x, y, mulberry32(shapeSeed));
      continue;
    }
    // Draw wrapped copies near edges so the texture tiles seamlessly. Each copy
    // gets an identically seeded generator, so every copy is the same shape.
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const nx = x + ox * w;
        const ny = y + oy * h;
        if (nx < -margin || nx > w + margin || ny < -margin || ny > h + margin) continue;
        draw(ctx, nx, ny, mulberry32(shapeSeed));
      }
    }
  }
}

/**
 * The brand font families as usable CSS font-family strings, for drawing text on a canvas.
 * The page exposes them as the CSS variables --font-serif, --font-serif-italic and --font-sans on <html>
 * (next/font generates hashed family names, so they cannot be hard-coded here).
 */
export function fontFamilies() {
  let serif = '';
  let italic = '';
  let sans = '';
  if (typeof document !== 'undefined') {
    const cs = getComputedStyle(document.documentElement);
    serif = cs.getPropertyValue('--font-serif').trim();
    italic = cs.getPropertyValue('--font-serif-italic').trim();
    sans = cs.getPropertyValue('--font-sans').trim();
  }
  const serifStack = `${serif ? `${serif}, ` : ''}"Playfair Display", Georgia, serif`;
  return {
    serif: serifStack,
    // The italic cut is its own family on the page; draw with `italic 700 64px ${f.serifItalic}`.
    serifItalic: `${italic ? `${italic}, ` : ''}${serifStack}`,
    sans: `${sans ? `${sans}, ` : ''}"Figtree", system-ui, sans-serif`,
  };
}

/** Resolve once the brand fonts can be used for canvas text (label printing). Never rejects. */
export function fontsReady(timeoutMs = 2500) {
  if (typeof document === 'undefined' || !document.fonts || !document.fonts.load) return Promise.resolve(false);
  const f = fontFamilies();
  const loads = Promise.all([
    document.fonts.load(`900 64px ${f.serif}`),
    document.fonts.load(`italic 700 64px ${f.serifItalic}`),
    document.fonts.load(`600 32px ${f.sans}`),
  ]).then(
    () => true,
    () => false,
  );
  const timeout = new Promise((res) => setTimeout(() => res(false), timeoutMs));
  return Promise.race([loads, timeout]);
}
