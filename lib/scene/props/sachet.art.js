// Everything on the sachet that is drawn rather than modelled: the kraft paper
// itself (a small repeating tile) and one large "detail" canvas that keeps the
// print and the relief in separate channels, so the shader can treat ink as ink
// (it soaks into the paper tile) and creases as creases (they bend the light).
// Also the cocoa seen through the mouth and the soft shade on the table.
//
//   detail.r  ink coverage of the front label (letterpress: a little uneven)
//   detail.g  relief that is always there: crimped seals, the folds of a full pouch
//   detail.b  relief that only shows once the pouch has been emptied (0.5 = flat)

import { makeCanvas, heightToNormal, scatter, fontFamilies } from '../core/textures.js';
import { PALETTE } from '../core/materials.js';
import { clamp, hash2, mulberry32, smoothstep } from '../core/math.js';
import { SACHET } from './dims.js';

const { width: W, height: H, seal: SEAL } = SACHET;

/** The label is printed in this ink. */
export const INK = PALETTE.walnut;

/** The paper tile's base tone (the stage is calibrated: this is the colour it reads as). */
export const PAPER = PALETTE.kraftPaper;

/** Spacing of the crimp ribs on the end seals: one rib per point of the pinked edge. */
export const CRIMP_PITCH = 0.025;

/** Pixel size of the detail canvas: 2048 tall at full quality, same proportions as the pouch. */
export function detailSize(textureScale = 1) {
  const h = Math.round(2048 * textureScale);
  return [Math.round((h * W) / H), h];
}

/**
 * Fold lines in pouch units (x from the centre, y up from the bottom edge).
 * full: how deep each face of the plump pouch dents along the line (negative = inward).
 * limp: how far the emptied, collapsed pouch is folded along +Z there.
 * The mesh bends along them and the detail map draws the same lines as a crisp
 * relief, so the two always agree.
 */
export const CREASES = [
  // a full pillow pulls a diagonal tuck out of each corner
  { pts: [[-0.48, 1.33], [-0.34, 1.19], [-0.14, 1.12]], width: 0.1, full: -0.0075, limp: -0.008 },
  { pts: [[0.48, 1.32], [0.4, 1.19], [0.35, 1.02]], width: 0.08, full: -0.005, limp: 0.006 },
  { pts: [[-0.48, 0.13], [-0.41, 0.27], [-0.37, 0.44]], width: 0.08, full: -0.005, limp: -0.006 },
  { pts: [[0.48, 0.14], [0.33, 0.26], [0.17, 0.3]], width: 0.1, full: -0.007, limp: -0.008 },
  // what is left once the powder has gone
  { pts: [[-0.47, 0.57], [-0.12, 0.7], [0.46, 0.88]], width: 0.12, full: 0, limp: 0.024 },
  { pts: [[-0.44, 0.3], [-0.06, 0.4], [0.28, 0.34], [0.47, 0.42]], width: 0.1, full: 0, limp: -0.018 },
  { pts: [[0.46, 1.18], [0.2, 1.07], [-0.12, 1.14]], width: 0.09, full: 0, limp: 0.013 },
  { pts: [[0.1, 0.17], [0.03, 0.48], [0.11, 0.8]], width: 0.08, full: 0, limp: -0.011 },
  { pts: [[-0.32, 0.84], [-0.17, 0.97], [-0.23, 1.13]], width: 0.07, full: 0, limp: 0.009 },
];

// --- Paper ---------------------------------------------------------------------

/**
 * Uncoated kraft: cloudy formation, loose fibres in every direction, bark specks.
 * Returns the colour tile and a matching normal-map tile (both wrap).
 */
export function paperTile(size) {
  const k = size / 512;
  const col = makeCanvas(size);
  const c = col.getContext('2d');
  c.fillStyle = PAPER;
  c.fillRect(0, 0, size, size);
  const hgt = makeCanvas(size);
  const h = hgt.getContext('2d', { willReadFrequently: true });
  h.fillStyle = '#7c7c7c';
  h.fillRect(0, 0, size, size);

  scatter(
    c,
    40,
    3,
    (g, x, y, r) => {
      const rad = (34 + r() * 86) * k;
      const tone = r() < 0.5 ? '144,110,74' : '222,198,160';
      const a = 0.05 + r() * 0.08;
      const grd = g.createRadialGradient(x, y, 0, x, y, rad);
      grd.addColorStop(0, `rgba(${tone},${a})`);
      grd.addColorStop(1, `rgba(${tone},0)`);
      g.fillStyle = grd;
      g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    },
    { margin: 130 * k },
  );

  // The same fibres go into both canvases (same seed, same number of random draws):
  // a pale fibre in the colour is a raised fibre in the relief.
  const fibre = (ink) => (g, x, y, r) => {
    const a = r() * Math.PI;
    const len = (4 + r() * r() * 24) * k;
    const bend = (r() - 0.5) * 0.6;
    const pale = r() < 0.56;
    const strength = r();
    const dx = Math.cos(a) * len * 0.5;
    const dy = Math.sin(a) * len * 0.5;
    g.beginPath();
    g.moveTo(x - dx, y - dy);
    g.quadraticCurveTo(x - dy * bend, y + dx * bend, x + dx, y + dy);
    g.lineWidth = (0.5 + strength * 0.8) * k;
    g.strokeStyle = ink(pale, strength);
    g.stroke();
  };
  const fibres = Math.round(3400 * k * k) + 600;
  scatter(c, fibres, 21, fibre((pale, s) => (pale ? `rgba(234,216,184,${0.07 + s * 0.15})` : `rgba(116,88,58,${0.07 + s * 0.15})`)), { margin: 24 * k });
  scatter(h, fibres, 21, fibre((pale, s) => (pale ? `rgba(255,255,255,${0.16 + s * 0.3})` : `rgba(0,0,0,${0.08 + s * 0.16})`)), { margin: 24 * k });

  const speck = (ink) => (g, x, y, r) => {
    const rad = (0.5 + r() * r() * 1.7) * k;
    g.fillStyle = ink(r());
    g.beginPath();
    g.ellipse(x, y, rad * (1 + r() * 1.4), rad, r() * Math.PI, 0, Math.PI * 2);
    g.fill();
  };
  scatter(c, Math.round(360 * k * k) + 40, 5, speck((s) => `rgba(80,58,36,${0.3 + s * 0.5})`), { margin: 8 });
  scatter(c, Math.round(180 * k * k) + 20, 6, speck((s) => `rgba(236,222,194,${0.22 + s * 0.36})`), { margin: 8 });

  // Tooth: fine grain in the relief only, so the surface never goes glassy-smooth.
  const img = h.getImageData(0, 0, size, size);
  const d = img.data;
  const rnd = mulberry32(99);
  for (let p = 0; p < d.length; p += 4) {
    const n = (rnd() - 0.5) * 34;
    d[p] += n;
    d[p + 1] += n;
    d[p + 2] += n;
  }
  h.putImageData(img, 0, 0);

  return { color: col, normal: heightToNormal(hgt, 2.4, { wrap: true }) };
}

/**
 * Loose cocoa powder, seen through the torn mouth. Nearly flat in colour (powder is one
 * tone; what reads is its relief): crumbly clumps of a few millimetres, finer grit between
 * them, a few pale and dark flecks. Returns the colour tile and a matching normal-map tile
 * (both wrap); one tile is about 2 cm of powder.
 */
export function powderTile(size) {
  const k = size / 256;
  const col = makeCanvas(size);
  const c = col.getContext('2d');
  c.fillStyle = PALETTE.cocoaPowder;
  c.fillRect(0, 0, size, size);
  const hgt = makeCanvas(size);
  const h = hgt.getContext('2d', { willReadFrequently: true });
  h.fillStyle = '#808080';
  h.fillRect(0, 0, size, size);

  // Same seeds in both canvases: a clump in the relief is a shade lighter in the colour.
  const lump = (ink) => (g, x, y, r) => {
    const rad = (1.5 + r() * r() * 22) * k;
    const raised = r() < 0.75;
    const a = 0.25 + r() * 0.4;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, ink(raised, a));
    grd.addColorStop(0.6, ink(raised, a * 0.5));
    grd.addColorStop(1, ink(raised, 0));
    g.fillStyle = grd;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  };
  scatter(c, 560, 14, lump((raised, a) => (raised ? `rgba(98,66,48,${a * 0.22})` : `rgba(26,15,9,${a * 0.22})`)), { margin: 24 * k });
  scatter(h, 560, 14, lump((raised, a) => (raised ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`)), { margin: 24 * k });

  const grain = (ink) => (g, x, y, r) => {
    g.fillStyle = ink(r(), 0.2 + r() * 0.45);
    g.beginPath();
    g.arc(x, y, (0.35 + r() * 0.6) * k, 0, Math.PI * 2);
    g.fill();
  };
  scatter(c, 900, 15, grain((t, a) => (t < 0.12 ? `rgba(140,108,84,${a * 0.6})` : t < 0.5 ? `rgba(20,12,8,${a * 0.5})` : `rgba(80,54,40,${a * 0.4})`)), { margin: 4 });
  scatter(h, 900, 15, grain((t, a) => (t >= 0.12 && t < 0.5 ? `rgba(0,0,0,${a * 0.6})` : `rgba(255,255,255,${a * 0.6})`)), { margin: 4 });

  // grit: white noise in the relief only, so no patch of powder is ever smooth
  const img = h.getImageData(0, 0, size, size);
  const d = img.data;
  const rnd = mulberry32(57);
  for (let p = 0; p < d.length; p += 4) {
    const n = (rnd() - 0.5) * 48;
    d[p] += n;
    d[p + 1] += n;
    d[p + 2] += n;
  }
  h.putImageData(img, 0, 0);

  return { color: col, normal: heightToNormal(hgt, 3, { wrap: true }) };
}

/** Size of the contact-shade quad in pouch units: x along the bottom edge, z through the pouch. */
export const CONTACT_W = 2.2;
export const CONTACT_D = 1.4;

/**
 * Soft shade on the table under the standing pouch, two profiles in one texture: green is the
 * tight line where the bottom seal meets the table, red the wide skirt of room light the
 * pillow's belly hides from it. Lifting off loses the line first, the skirt spreads and fades.
 */
export function contactTile(size) {
  const w = size;
  const h = Math.round((size * CONTACT_D) / CONTACT_W);
  const canvas = makeCanvas(w, h);
  const g = canvas.getContext('2d');
  const image = g.createImageData(w, h);
  let p = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = ((x + 0.5) / w - 0.5) * CONTACT_W;
      const v = ((y + 0.5) / h - 0.5) * CONTACT_D;
      const past = Math.max(0, Math.abs(u) - W / 2 + 0.06); // beyond the ends of the foot
      const edge = 1 - smoothstep(0.8, 0.98, Math.max(Math.abs(u) / (CONTACT_W / 2), Math.abs(v) / (CONTACT_D / 2)));
      const core = Math.exp(-((v / 0.03) ** 2) - (past / 0.035) ** 2) * edge;
      const skirt = Math.exp(-Math.pow(Math.hypot(past, v) / 0.2, 1.15)) * edge;
      // +-1.5/255 of noise so the long tails do not band in 8 bits
      const dither = (hash2(x, y, 913) - 0.5) * 3;
      image.data[p++] = clamp(skirt * 255 + dither, 0, 255);
      image.data[p++] = clamp(core * 255 + dither, 0, 255);
      image.data[p++] = 0;
      image.data[p++] = 255;
    }
  }
  g.putImageData(image, 0, 0);
  return canvas;
}

// --- Detail map ------------------------------------------------------------------

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Set a font, then shrink or grow it until `text` is `width` px wide. */
function fitFont(ctx, text, width, font) {
  ctx.font = font(100);
  ctx.font = font((100 * width) / Math.max(1, ctx.measureText(text).width));
}

/** Centred text with wide tracking, set glyph by glyph (canvas letterSpacing is not everywhere yet). */
function trackedText(ctx, text, cx, baseline, track) {
  let total = -track;
  const widths = [];
  for (const ch of text) {
    const w = ctx.measureText(ch).width;
    widths.push(w);
    total += w + track;
  }
  let x = cx - total / 2;
  ctx.textAlign = 'left';
  let i = 0;
  for (const ch of text) {
    ctx.fillText(ch, x, baseline);
    x += widths[i++] + track;
  }
  ctx.textAlign = 'center';
}

/**
 * A fold line as a height profile: a tent, faint and wide at the foot and crisp at the
 * ridge, built from stacked strokes (no canvas blur filter on iOS). `alpha` is the
 * coverage reached on the ridge.
 */
function foldStroke(ctx, pts, width, rgb, alpha) {
  const passes = 8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let p = 0; p < passes; p++) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    // round the corners of the polyline: curve through the midpoints, land on the last point
    for (let i = 1; i < pts.length - 1; i++) {
      const end = i === pts.length - 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], end ? pts[i + 1][0] : (pts[i][0] + pts[i + 1][0]) / 2, end ? pts[i + 1][1] : (pts[i][1] + pts[i + 1][1]) / 2);
    }
    if (pts.length === 2) ctx.lineTo(pts[1][0], pts[1][1]);
    ctx.lineWidth = width * (1 - p / passes);
    // the last, narrowest strokes carry more, so the ridge is sharper than the foot
    ctx.strokeStyle = `rgba(${rgb},${(alpha * (1 + p * 0.3)) / (passes * 2.05)})`;
    ctx.stroke();
  }
}

/** A drawn mug with a risen, domed top and three curls of steam. (cx, cy) = middle of the mug body, u = pixels per drawing unit. */
function drawMug(ctx, cx, cy, u) {
  const P = (x, y) => [cx + x * u, cy - y * u];
  ctx.lineWidth = 0.0092 * u;
  ctx.beginPath();
  ctx.moveTo(...P(-0.09, 0.062));
  ctx.lineTo(...P(-0.081, -0.052));
  ctx.quadraticCurveTo(...P(-0.079, -0.084), ...P(-0.046, -0.084));
  ctx.lineTo(...P(0.046, -0.084));
  ctx.quadraticCurveTo(...P(0.079, -0.084), ...P(0.081, -0.052));
  ctx.lineTo(...P(0.09, 0.062));
  ctx.stroke();
  // the rim, seen slightly from above
  ctx.beginPath();
  ctx.ellipse(cx, cy - 0.062 * u, 0.09 * u, 0.0145 * u, 0, 0, Math.PI * 2);
  ctx.stroke();
  // the cake, risen over the rim
  ctx.beginPath();
  ctx.moveTo(...P(-0.074, 0.071));
  ctx.bezierCurveTo(...P(-0.062, 0.124), ...P(0.062, 0.124), ...P(0.074, 0.071));
  ctx.stroke();
  // handle
  ctx.beginPath();
  ctx.moveTo(...P(0.088, 0.036));
  ctx.bezierCurveTo(...P(0.154, 0.047), ...P(0.15, -0.052), ...P(0.083, -0.041));
  ctx.stroke();
  // a soft highlight line down the side
  ctx.lineWidth = 0.0062 * u;
  ctx.beginPath();
  ctx.moveTo(...P(-0.058, 0.024));
  ctx.lineTo(...P(-0.054, -0.04));
  ctx.stroke();
  // steam
  ctx.lineWidth = 0.007 * u;
  for (const [sx, y0, len] of [[-0.043, 0.136, 0.058], [0, 0.148, 0.076], [0.043, 0.136, 0.058]]) {
    ctx.beginPath();
    ctx.moveTo(...P(sx, y0));
    ctx.bezierCurveTo(...P(sx + 0.028, y0 + len * 0.3), ...P(sx - 0.028, y0 + len * 0.7), ...P(sx, y0 + len));
    ctx.stroke();
  }
}

/** The front label, white on transparent: only the words the brief allows, a stitched frame and a drawn mug. */
function paintInk(ctx, S, fonts) {
  const X = (x) => (x + W / 2) * S;
  const Y = (y) => (H - y) * S;
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  // Stitched frame.
  roundRectPath(ctx, X(-0.405), Y(1.19), 0.81 * S, 1.02 * S, 0.05 * S);
  ctx.lineWidth = 0.006 * S;
  ctx.setLineDash([0.0185 * S, 0.0165 * S]);
  ctx.stroke();
  ctx.setLineDash([]);

  // A diamond between two short rules.
  const flourish = (y, half, gap, weight) => {
    ctx.lineWidth = weight * S;
    ctx.beginPath();
    ctx.moveTo(X(-half), Y(y));
    ctx.lineTo(X(-gap), Y(y));
    ctx.moveTo(X(gap), Y(y));
    ctx.lineTo(X(half), Y(y));
    ctx.stroke();
    const r = 0.011 * S;
    ctx.beginPath();
    ctx.moveTo(X(0), Y(y) - r);
    ctx.lineTo(X(0) + r, Y(y));
    ctx.lineTo(X(0), Y(y) + r);
    ctx.lineTo(X(0) - r, Y(y));
    ctx.closePath();
    ctx.fill();
  };

  // The hero.
  fitFont(ctx, 'BRUKN', 0.69 * S, (px) => `900 ${px}px ${fonts.serif}`);
  ctx.fillText('BRUKN', X(0), Y(0.955));
  flourish(0.893, 0.3, 0.032, 0.0044);

  fitFont(ctx, 'Chocolate fudge', 0.61 * S, (px) => `italic 700 ${px}px ${fonts.serifItalic}`);
  ctx.fillText('Chocolate fudge', X(0), Y(0.79));

  ctx.font = `600 ${0.041 * S}px ${fonts.sans}`;
  trackedText(ctx, 'MUG DESSERT PREMIX', X(0), Y(0.705), 0.0108 * S);

  drawMug(ctx, X(0), Y(0.4), 1.32 * S);

  for (const dx of [-0.045, 0, 0.045]) {
    ctx.beginPath();
    ctx.arc(X(dx), Y(0.222), 0.0054 * S, 0, Math.PI * 2);
    ctx.fill();
  }

  // Letterpress: the forme never lays ink down quite evenly on rough paper.
  const rnd = mulberry32(77);
  const px = S / 1412;
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 46; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const rad = (70 + rnd() * 190) * px;
    const grd = ctx.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, `rgba(0,0,0,${0.04 + rnd() * 0.1})`);
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  ctx.fillStyle = '#000';
  for (let i = 0; i < 7000; i++) {
    const x = rnd() * w;
    const y = (0.12 + rnd() * 0.76) * h;
    ctx.globalAlpha = 0.2 + rnd() * 0.6;
    ctx.beginPath();
    ctx.arc(x, y, (0.45 + rnd() * rnd() * 1.5) * px, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

/** Relief that is always present: the crimp of the two end seals and the folds a full pouch already has. */
function paintRelief(ctx, S) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const Y = (y) => (H - y) * S;
  ctx.fillStyle = 'rgb(128,128,128)';
  ctx.fillRect(0, 0, w, h);

  for (const c of CREASES) {
    if (!c.full) continue;
    foldStroke(ctx, c.pts.map(([x, y]) => [(x + W / 2) * S, Y(y)]), c.width * 0.4 * S, c.full > 0 ? '255,255,255' : '0,0,0', 0.34);
  }

  // Crimp: the sealing jaws press fine ribs across both end seals, crests on the points of the
  // pinked edge. A rounded profile, so the light rolls over them rather than striping them.
  const pitch = CRIMP_PITCH * S;
  const bands = [[Y(SEAL), Y(0)], [Y(H), Y(H - SEAL)]];
  for (let x = 0; x < w; x++) {
    const v = Math.round(128 + 54 * Math.cos((2 * Math.PI * (x + 0.5)) / pitch));
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    for (const [top, bottom] of bands) ctx.fillRect(x, top, 1, bottom - top);
  }
  // The ribs die out just inside the band, where the jaw's edge leaves a shallow groove.
  const inner = 0.012 * S;
  for (const [y, dir] of [[Y(SEAL), 1], [Y(H - SEAL), -1]]) {
    const fade = ctx.createLinearGradient(0, y, 0, y + dir * inner);
    fade.addColorStop(0, 'rgba(92,92,92,1)');
    fade.addColorStop(0.25, 'rgba(110,110,110,0.9)');
    fade.addColorStop(1, 'rgba(128,128,128,0)');
    ctx.fillStyle = fade;
    ctx.fillRect(0, Math.min(y, y + dir * inner), w, inner);
  }
}

/** Relief of the emptied pouch: sharp folds that appear as the powder leaves. 0.5 grey = flat. */
function paintLimpRelief(ctx, S) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.fillStyle = 'rgb(128,128,128)';
  ctx.fillRect(0, 0, w, h);
  const P = ([x, y]) => [(x + W / 2) * S, (H - y) * S];
  for (const c of CREASES) {
    if (!c.limp) continue;
    foldStroke(ctx, c.pts.map(P), c.width * 0.55 * S, c.limp > 0 ? '255,255,255' : '0,0,0', 0.8);
  }
  // Smaller crumples between the big folds.
  const rnd = mulberry32(31);
  for (let i = 0; i < 16; i++) {
    const x = (rnd() - 0.5) * 0.84;
    const y = 0.16 + rnd() * 1.02;
    const a = rnd() * Math.PI;
    const len = 0.05 + rnd() * 0.12;
    const bend = (rnd() - 0.5) * 0.07;
    const pts = [
      [x - Math.cos(a) * len, y - Math.sin(a) * len],
      [x - Math.sin(a) * bend, y + Math.cos(a) * bend],
      [x + Math.cos(a) * len, y + Math.sin(a) * len],
    ].map(P);
    foldStroke(ctx, pts, (0.016 + rnd() * 0.03) * S, rnd() < 0.5 ? '255,255,255' : '0,0,0', 0.3 + rnd() * 0.35);
  }
}

/**
 * Paint the three channels into `canvas` (sized with detailSize). Call again once
 * the brand fonts have loaded if they were not ready the first time.
 */
export function paintDetail(canvas) {
  const w = canvas.width;
  const h = canvas.height;
  const S = w / W;
  const out = canvas.getContext('2d');
  out.globalCompositeOperation = 'source-over';
  out.fillStyle = '#000';
  out.fillRect(0, 0, w, h);

  // One scratch canvas, reused per channel, keeps peak memory down on phones.
  const scratch = makeCanvas(w, h);
  const s = scratch.getContext('2d');
  const pack = (tint) => {
    s.globalCompositeOperation = 'destination-over';
    s.fillStyle = '#000';
    s.fillRect(0, 0, w, h);
    s.globalCompositeOperation = 'multiply';
    s.fillStyle = tint;
    s.fillRect(0, 0, w, h);
    s.globalCompositeOperation = 'source-over';
    out.globalCompositeOperation = 'lighter';
    out.drawImage(scratch, 0, 0);
    out.globalCompositeOperation = 'source-over';
    s.clearRect(0, 0, w, h);
  };

  paintInk(s, S, fontFamilies());
  pack('#ff0000');
  paintRelief(s, S);
  pack('#00ff00');
  paintLimpRelief(s, S);
  pack('#0000ff');

  scratch.width = 1;
  scratch.height = 1;
}
