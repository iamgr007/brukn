// Geometry for the dinner fork.
//
// A fork is a stamped plate: an outline (four tines with U-bottomed slots, a waisted neck, a handle
// that widens to a rounded end), a thickness that changes along it and edges rounded all the way
// round, then bent into the side S and cupped across the head. Here its front and back are height
// fields over one grid whose columns follow that outline, so edges, slot bottoms and tips all belong
// to one closed, smooth surface with exact normals: a mirror finish shows any wobble.
//
// Fork space: origin at the centre of the four tine tips, handle along +Y, food side +Z.

import * as THREE from '../three.js';
import { smoothstep, noise3 } from '../core/math.js';
import { FORK } from './dims.js';

const L = FORK.length;
const YS = FORK.tineLength; // the slot bottoms, where the tines begin
const HALF = FORK.headWidth / 2;
const SLOTS = [-0.06, 0, 0.06]; // slot centre lines: the tines centre on ±0.03 and ±0.09, where the cake digs with them
const TIP = 0.036; // length of each tine's rounded point
const G_ROOT = 0.012; // slot half-width at the root: the radius of its U
const G_TIP = 0.0185; // slot half-width near the tips: the tines taper to about 2.4 mm
const Y_END = 1.64; // the handle is at its widest here, then rounds off
const M = 4; // grid columns from a strip's edge to its middle
const K = 2 * M + 1; // columns per strip: one strip per tine, running on down the body side by side
const STRIPS = 4;
const COLS = STRIPS * K;

// ---------------------------------------------------------------- curves ----

/** Monotone cubic through [x, y(, slope)] keys (Fritsch-Carlson): smooth and never overshoots. Linear outside. */
function curve(keys) {
  const n = keys.length;
  const xs = keys.map((k) => k[0]);
  const ys = keys.map((k) => k[1]);
  const d = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  const m = keys.map((k, i) => {
    if (k.length > 2) return k[2];
    if (i === 0) return d[0];
    if (i === n - 1) return d[n - 2];
    if (d[i - 1] * d[i] <= 0) return 0;
    const h0 = xs[i] - xs[i - 1];
    const h1 = xs[i + 1] - xs[i];
    return (3 * h1 + 3 * h0) / ((2 * h1 + h0) / d[i - 1] + (h1 + 2 * h0) / d[i]);
  });
  const f = (x) => {
    if (x <= xs[0]) return ys[0] + m[0] * (x - xs[0]);
    if (x >= xs[n - 1]) return ys[n - 1] + m[n - 1] * (x - xs[n - 1]);
    let i = 0;
    while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
  f.slope = (x) => (f(x + 1e-5) - f(x - 1e-5)) / 2e-5;
  return f;
}

// Side profile, z of the mid-surface along the fork: the tips curl forward, the head dishes back,
// the neck kicks up and the handle arches gently over its length.
const SIDE = curve([[0, 0, -0.17], [0.1, -0.0145], [0.25, -0.031], [YS, -0.044], [0.54, -0.046, 0], [0.66, -0.03], [0.8, 0.008], [0.98, 0.04], [1.2, 0.058], [1.45, 0.064, 0], [L, 0.052]]);
// Thickness at the centre line: thin tines, a forged neck, a slightly thinner handle end.
const THICK = curve([[0, 0.0092], [0.06, 0.0112], [0.2, 0.013], [YS, 0.0165], [0.52, 0.019], [0.62, 0.026], [0.74, 0.03], [0.9, 0.028], [1.3, 0.025], [L, 0.023]]);
// Half-width of the outline, from the tips' shoulders to where the handle end starts to round off.
const WIDTH = curve([
  [TIP, 0.1015, 0.02], [0.2, 0.1088], [0.38, 0.1175], [YS, HALF, 0], [0.48, 0.1195], [0.53, 0.111], [0.58, 0.085],
  [0.63, 0.052], [0.68, 0.0375], [0.74, 0.034, 0], [0.95, 0.04], [1.2, 0.058], [1.45, 0.083], [1.58, 0.096], [Y_END, 0.099, 0],
]);
// The head is cupped across: the outer tines stand a little proud on the food side.
const cupAt = (y) => 1.3 * (1 - smoothstep(0.4, 0.66, y));

const edgeRadius = (y) => 0.38 * THICK(y); // a tight round: flat faces, a fine bright line along every edge

function slotHalf(y) {
  const yu = YS - G_ROOT;
  if (y <= yu) return G_ROOT + (G_TIP - G_ROOT) * Math.pow((yu - Math.max(y, 0)) / yu, 1.3);
  const t = Math.min(y - yu, G_ROOT);
  return Math.sqrt(G_ROOT * G_ROOT - t * t);
}

/** The outer edge is at x = ±halfWidth(y). */
function halfWidth(y) {
  if (y <= Y_END) return WIDTH(y);
  const t = Math.min(1, (y - Y_END) / (L - Y_END));
  return WIDTH(Y_END) * Math.sqrt(1 - t * t);
}

/** Left and right edges of tine k on its straight part (TIP <= y <= YS). */
function tineEdges(k, y, out) {
  const g = slotHalf(y);
  out[0] = k === 0 ? -halfWidth(y) : SLOTS[k - 1] + g;
  out[1] = k === STRIPS - 1 ? halfWidth(y) : SLOTS[k] - g;
  return out;
}

// Each tine ends in a rounded point: half an ellipse below y = TIP.
const TIP_X = [];
const TIP_HALF = [];
{
  const e = [0, 0];
  for (let k = 0; k < STRIPS; k++) {
    tineEdges(k, TIP, e);
    TIP_X.push((e[0] + e[1]) / 2);
    TIP_HALF.push((e[1] - e[0]) / 2);
  }
}
const TIP_POWER = 1.7; // under 2 the point is sharper than an ellipse
const tipShape = (y) => Math.pow(Math.max(0, 1 - Math.pow(Math.max(0, TIP - y) / TIP, TIP_POWER)), 1 / TIP_POWER);

/** Edges of strip k at height y: its tine (with the point) up to YS, a quarter of the body below that. */
function stripEdges(k, y, out) {
  if (y < TIP) {
    const w = TIP_HALF[k] * tipShape(y);
    out[0] = TIP_X[k] - w;
    out[1] = TIP_X[k] + w;
    return out;
  }
  if (y <= YS) return tineEdges(k, y, out);
  const W = halfWidth(y);
  out[0] = W * (k / 2 - 1);
  out[1] = W * ((k + 1) / 2 - 1);
  return out;
}

// The tips' centre is the origin: lift everything by the mean height of the four tips.
const Z0 = TIP_X.reduce((s, x) => s + SIDE(0) + cupAt(0) * x * x, 0) / STRIPS;
const midZ = (x, y) => SIDE(y) + cupAt(y) * x * x - Z0;

// --------------------------------------------------------------- outline ----

/** The outline as one closed counter-clockwise polyline (interior on the left), densely sampled. */
function outlinePoints() {
  const pts = [];
  const push = (x, y) => pts.push(x, y);
  const STEP = 0.002;
  const WE = WIDTH(Y_END);
  const run = (y0, y1, xAt) => {
    const n = Math.max(1, Math.ceil(Math.abs(y1 - y0) / STEP));
    for (let i = 1; i <= n; i++) {
      const y = y0 + ((y1 - y0) * i) / n;
      push(xAt(y), y);
    }
  };
  const tip = (k) => {
    // the same superellipse as tipShape, sampled by angle so the point itself is dense
    const pw = 2 / TIP_POWER;
    for (let i = 1; i < 60; i++) {
      const a = (i / 60) * Math.PI;
      const c = Math.cos(a);
      push(TIP_X[k] - TIP_HALF[k] * Math.sign(c) * Math.pow(Math.abs(c), pw), TIP - TIP * Math.pow(Math.sin(a), pw));
    }
  };
  const yu = YS - G_ROOT;
  // the handle end, from the top centre round to the left side
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * (Math.PI / 2);
    push(-WE * Math.sin(a), Y_END + (L - Y_END) * Math.cos(a));
  }
  push(-WE, Y_END);
  run(Y_END, TIP, (y) => -halfWidth(y));
  for (let k = 0; k < STRIPS; k++) {
    tip(k);
    if (k === STRIPS - 1) break;
    const s = SLOTS[k];
    run(TIP, yu, (y) => s - slotHalf(y));
    for (let i = 1; i < 60; i++) {
      const a = Math.PI - (i / 60) * Math.PI;
      push(s + G_ROOT * Math.cos(a), yu + G_ROOT * Math.sin(a));
    }
    push(s + G_ROOT, yu);
    run(yu, TIP, (y) => s + slotHalf(y));
  }
  push(TIP_X[STRIPS - 1] + TIP_HALF[STRIPS - 1], TIP);
  run(TIP, Y_END, (y) => halfWidth(y));
  for (let i = 1; i < 40; i++) {
    const a = (Math.PI / 2) * (1 - i / 40);
    push(WE * Math.sin(a), Y_END + (L - Y_END) * Math.cos(a));
  }
  return pts;
}

/** Distance to the outline, through a bucket grid: only the segments near a point are ever tested. */
class OutlineField {
  constructor(pts) {
    this.x = Float64Array.from(pts.filter((_, i) => i % 2 === 0));
    this.y = Float64Array.from(pts.filter((_, i) => i % 2 === 1));
    this.n = this.x.length;
    this.cell = 0.02; // larger than any distance anyone asks about (edge radius plus the coat)
    this.x0 = -0.17;
    this.y0 = -0.07;
    this.cols = Math.ceil(0.34 / this.cell);
    this.rows = Math.ceil((L + 0.14) / this.cell);
    this.buckets = Array.from({ length: this.cols * this.rows }, () => []);
    for (let i = 0; i < this.n; i++) {
      const j = (i + 1) % this.n;
      const c = this.cell;
      const ax = Math.floor((Math.min(this.x[i], this.x[j]) - c - this.x0) / c);
      const bx = Math.floor((Math.max(this.x[i], this.x[j]) + c - this.x0) / c);
      const ay = Math.floor((Math.min(this.y[i], this.y[j]) - c - this.y0) / c);
      const by = Math.floor((Math.max(this.y[i], this.y[j]) + c - this.y0) / c);
      for (let cy = Math.max(0, ay); cy <= Math.min(this.rows - 1, by); cy++) {
        for (let cx = Math.max(0, ax); cx <= Math.min(this.cols - 1, bx); cx++) this.buckets[cy * this.cols + cx].push(i);
      }
    }
  }

  /**
   * out.d: distance to the outline (Infinity when beyond one cell); out.gx, out.gy: unit gradient of the
   * distance (from the outline toward the point; on the outline itself, the inward normal there);
   * out.inside: whether the point is inside the plate.
   */
  query(px, py, out) {
    const cx = Math.floor((px - this.x0) / this.cell);
    const cy = Math.floor((py - this.y0) / this.cell);
    out.d = Infinity;
    out.gx = 0;
    out.gy = 0;
    out.inside = true;
    if (cx < 0 || cy < 0 || cx >= this.cols || cy >= this.rows) return out;
    let best = Infinity;
    let qx = 0;
    let qy = 0;
    let seg = -1;
    for (const i of this.buckets[cy * this.cols + cx]) {
      const j = (i + 1) % this.n;
      const ax = this.x[i];
      const ay = this.y[i];
      const dx = this.x[j] - ax;
      const dy = this.y[j] - ay;
      const t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
      const ex = px - ax - t * dx;
      const ey = py - ay - t * dy;
      const dd = ex * ex + ey * ey;
      if (dd < best) {
        best = dd;
        qx = ax + t * dx;
        qy = ay + t * dy;
        seg = i;
      }
    }
    if (seg < 0) return out;
    const j = (seg + 1) % this.n;
    const sx = this.x[j] - this.x[seg];
    const sy = this.y[j] - this.y[seg];
    const sl = Math.hypot(sx, sy);
    const nx = -sy / sl; // inward: the interior is on the left of a counter-clockwise outline
    const ny = sx / sl;
    out.d = Math.sqrt(best);
    if (out.d > 1e-7) {
      out.gx = (px - qx) / out.d;
      out.gy = (py - qy) / out.d;
      out.inside = out.gx * nx + out.gy * ny > 0;
      if (!out.inside) {
        out.gx = -out.gx;
        out.gy = -out.gy;
      }
    } else {
      out.gx = nx;
      out.gy = ny;
    }
    return out;
  }
}

// ------------------------------------------------------------------ grid ----

/** Heights of the grid rows: close together wherever the outline turns across them (points, slot bottoms, handle end). */
function gridRows() {
  const ys = [];
  const add = (y0, y1, n, shape) => {
    for (let i = 0; i < n; i++) ys.push(y0 + (y1 - y0) * shape(i / n));
  };
  const line = (t) => t;
  const ease = (t) => Math.sin((t * Math.PI) / 2);
  const round = (t) => 1 - Math.cos((t * Math.PI) / 2);
  // each run of the edge round is crossed at 15 degree steps of its arc
  const rTip = edgeRadius(0);
  add(0, rTip, 4, round);
  add(rTip, TIP, 8, line);
  const yu = YS - G_ROOT;
  // the tines, with close rows where the chocolate line runs (its thin edge needs them)
  add(TIP, 0.15, 8, line);
  add(0.15, 0.34, 24, line);
  add(0.34, yu, 6, line);
  add(yu, YS, 8, ease);
  const r = edgeRadius(YS);
  add(YS, YS + r, 6, round);
  add(YS + r, 0.76, 22, line);
  add(0.76, Y_END, 30, line);
  const rEnd = edgeRadius(L);
  add(Y_END, L - rEnd, 16, ease);
  add(L - rEnd, L, 6, ease);
  ys.push(L);
  return ys;
}

/** The x between a (at the edge) and b (toward the middle) where the distance to the outline reaches t. */
function reach(field, y, a, b, t, hit) {
  if (field.query(b, y, hit).d <= t) return b;
  if (field.query(a, y, hit).d >= t) return a;
  let lo = a;
  let hi = b;
  for (let i = 0; i < 14; i++) {
    const m = (lo + hi) / 2;
    if (field.query(m, y, hit).d < t) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

/**
 * Columns of one strip from xl to xr. Where a side is a real edge (roundness 1) they sit at true
 * distances from the outline that cross the edge round 30 degrees apart, so the round stays smooth
 * even where the outline turns (slot bottoms, the handle end); where a side is only the seam to the
 * next strip (0) they spread evenly.
 */
function placeColumns(field, y, xl, xr, r, roundL, roundR, out, o, hit) {
  const mid = (xl + xr) / 2;
  const half = (xr - xl) / 2;
  for (let j = 0; j <= M; j++) {
    const even = (j / M) * half;
    let left = half;
    let right = half;
    if (j === 0) {
      left = 0;
      right = 0;
    } else if (j < M) {
      const t = r * (1 - Math.cos((j / (M - 1)) * (Math.PI / 2)));
      if (roundL > 0) left = reach(field, y, xl, mid, t, hit) - xl;
      if (roundR > 0) right = xr - reach(field, y, xr, mid, t, hit);
    }
    out[o + j] = xl + even + (left - even) * roundL;
    out[o + K - 1 - j] = xr - even - (right - even) * roundR;
  }
}

/** Is column j of strip k at height y on the outline itself? */
function onOutline(k, j, y) {
  if (y <= 1e-9 || y >= L - 1e-9) return true;
  if (y <= YS + 1e-9 && (j === 0 || j === K - 1)) return true;
  return (k === 0 && j === 0) || (k === STRIPS - 1 && j === K - 1);
}

/**
 * Build the steel plate. Returns the geometry plus what the coat needs: the grid rows and, per
 * vertex, the surface point and normal (front block first, then back), indexed [row][col].
 */
function buildPlate(field) {
  const rows = gridRows();
  const R = rows.length;
  const pos = new Float32Array(R * COLS * 2 * 3);
  const nor = new Float32Array(R * COLS * 2 * 3);
  const uv = new Float32Array(R * COLS * 2 * 2);
  const xs = new Float64Array(COLS);
  const e = [0, 0];
  const hit = { d: 0, gx: 0, gy: 0, inside: true };
  const back = R * COLS;
  const put = (v, x, y, z, nx, ny, nz) => {
    const l = Math.hypot(nx, ny, nz) || 1;
    pos[v * 3] = x;
    pos[v * 3 + 1] = y;
    pos[v * 3 + 2] = z;
    nor[v * 3] = nx / l;
    nor[v * 3 + 1] = ny / l;
    nor[v * 3 + 2] = nz / l;
    uv[v * 2] = x / FORK.headWidth + 0.5;
    uv[v * 2 + 1] = y / L;
  };

  for (let i = 0; i < R; i++) {
    const y = rows[i];
    const T = THICK(y);
    const Ty = THICK.slope(y);
    const r = edgeRadius(y);
    const ry = 0.5 * Ty;
    const cup = cupAt(y);
    const cupY = (cupAt(y + 1e-5) - cupAt(y - 1e-5)) / 2e-5;
    const sideY = SIDE.slope(y);
    const seam = y <= YS ? 1 : 1 - smoothstep(YS, YS + 0.08, y);
    for (let k = 0; k < STRIPS; k++) {
      stripEdges(k, y, e);
      placeColumns(field, y, e[0], e[1], r, k === 0 ? 1 : seam, k === STRIPS - 1 ? 1 : seam, xs, k * K, hit);
    }
    for (let c = 0; c < COLS; c++) {
      const k = Math.floor(c / K);
      const j = c % K;
      const x = xs[c];
      const zc = midZ(x, y);
      const zx = 2 * cup * x;
      const zy = sideY + cupY * x * x;
      const f = i * COLS + c;
      field.query(x, y, hit);
      if (onOutline(k, j, y)) {
        // on the outline the surface stands square to the plate: the normal points straight out of it
        const ml = Math.hypot(zx, zy, 1);
        const mx = -zx / ml;
        const my = -zy / ml;
        const mz = 1 / ml;
        const dot = -hit.gx * mx - hit.gy * my;
        const nx = -hit.gx - dot * mx;
        const ny = -hit.gy - dot * my;
        const nz = -dot * mz;
        put(f, x, y, zc, nx, ny, nz);
        put(back + f, x, y, zc, nx, ny, nz);
        continue;
      }
      let h = T / 2;
      let hx = 0;
      let hy = Ty / 2;
      const u = hit.d / r;
      if (u < 1) {
        const E = Math.sqrt(1 - (1 - u) * (1 - u));
        const Ep = (1 - u) / Math.max(E, 1e-6);
        h = (T / 2) * E;
        hx = ((T / 2) * Ep * hit.gx) / r;
        hy = (Ty / 2) * E + (T / 2) * Ep * (hit.gy / r - (hit.d * ry) / (r * r));
      }
      put(f, x, y, zc + h, -(zx + hx), -(zy + hy), 1);
      put(back + f, x, y, zc - h, zx - hx, zy - hy, -1);
    }
  }

  const index = [];
  const area2 = (a, b, c) => {
    const ux = pos[b * 3] - pos[a * 3];
    const uy = pos[b * 3 + 1] - pos[a * 3 + 1];
    const uz = pos[b * 3 + 2] - pos[a * 3 + 2];
    const vx = pos[c * 3] - pos[a * 3];
    const vy = pos[c * 3 + 1] - pos[a * 3 + 1];
    const vz = pos[c * 3 + 2] - pos[a * 3 + 2];
    return (uy * vz - uz * vy) ** 2 + (uz * vx - ux * vz) ** 2 + (ux * vy - uy * vx) ** 2;
  };
  const tri = (a, b, c) => {
    if (area2(a, b, c) > 1e-22) index.push(a, b, c);
  };
  for (let i = 0; i < R - 1; i++) {
    for (let k = 0; k < STRIPS; k++) {
      for (let j = 0; j < K - 1; j++) {
        const a = i * COLS + k * K + j;
        const b = a + 1;
        const c = b + COLS;
        const d = a + COLS;
        tri(a, b, c);
        tri(a, c, d);
        tri(back + a, back + c, back + b);
        tri(back + a, back + d, back + c);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return { geometry, rows, pos, nor, back };
}

// ------------------------------------------------------------------ coat ----

const Y_COAT = 0.275; // where the chocolate line sits on average: two thirds of the way up the tines
const INSET = 0.0022; // how far inside the steel the coat hides where there is none
const CAP = [0.1, 0.22, 0.35, 0.48, 0.61, 0.74, 0.87]; // rows of the cap that rounds the coat over each tine's point
// Coat thickness along the tines at full coat: thickest where it gathers at the points.
const COAT = curve([[0, 0.0118], [0.03, 0.0098], [0.08, 0.0072], [0.16, 0.0058], [0.3, 0.0047]]);

/**
 * The chocolate coat: a skin offset from the tines along their normals, rounded over each point,
 * lumpy, ending in an uneven line two thirds of the way up where it dives back into the steel.
 * For every vertex it returns the steel point under it, the steel normal, the full thickness and a
 * rank (0 at the points .. 1 at the line) so the coat can grow up the tines.
 */
function buildCoat(plate) {
  const { rows, pos, nor, back } = plate;
  let top = 0;
  while (top < rows.length - 1 && rows[top + 1] <= Y_COAT + 0.05) top++;
  // The coat is far thicker than the round over each point, so it cannot simply follow the steel
  // there: a cap swings the offset from straight out of the point to where the round has ended.
  let capRow = 1;
  while (rows[capRow] < 0.4 * TIP) capRow++;
  const ringN = 2 * (K - 1); // around a tine: front edge to edge, then back
  const ringRows = CAP.length + 1 + top - capRow; // pole, cap rows, then steel rows capRow..top
  const count = STRIPS * (ringRows + 1) * ringN;
  const base = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const thick = new Float32Array(count);
  const rank = new Float32Array(count);
  const full = new Float32Array(count * 3);
  const fullNormal = new Float32Array(count * 3);

  // steel vertex for (tine k, ring slot q, steel row i)
  const steelIndex = (k, q, i) => {
    const j = q < K ? q : ringN - q;
    const v = i * COLS + k * K + j;
    return q < K ? v : back + v;
  };

  let v = 0;
  for (let k = 0; k < STRIPS; k++) {
    for (let rr = 0; rr <= ringRows; rr++) {
      for (let q = 0; q < ringN; q++) {
        let px;
        let py;
        let pz;
        let nx;
        let ny;
        let nz;
        let capT = 1;
        if (rr <= CAP.length) {
          // over the point: a rounded cap, swinging the normal from straight out of the tip to capRow's
          const t = rr === 0 ? 0 : CAP[rr - 1];
          capT = t;
          const a = steelIndex(k, q, 0);
          const b = steelIndex(k, q, capRow);
          px = pos[a * 3] + (pos[b * 3] - pos[a * 3]) * t * t;
          py = pos[a * 3 + 1] + (pos[b * 3 + 1] - pos[a * 3 + 1]) * t * t;
          pz = pos[a * 3 + 2] + (pos[b * 3 + 2] - pos[a * 3 + 2]) * t * t;
          nx = nor[a * 3] + (nor[b * 3] - nor[a * 3]) * t;
          ny = nor[a * 3 + 1] + (nor[b * 3 + 1] - nor[a * 3 + 1]) * t;
          nz = nor[a * 3 + 2] + (nor[b * 3 + 2] - nor[a * 3 + 2]) * t;
          const l = Math.hypot(nx, ny, nz);
          nx /= l;
          ny /= l;
          nz /= l;
        } else {
          const s = steelIndex(k, q, capRow + rr - CAP.length - 1);
          px = pos[s * 3];
          py = pos[s * 3 + 1];
          pz = pos[s * 3 + 2];
          nx = nor[s * 3];
          ny = nor[s * 3 + 1];
          nz = nor[s * 3 + 2];
        }
        const y = Math.max(py, 0);
        const around = (q / ringN) * Math.PI * 2;
        // an uneven line: each tine's chocolate reaches a different height, front and back
        const line = Y_COAT + 0.015 * Math.sin(around + k * 1.7) + 0.009 * Math.sin(2 * around + k * 2.9 + 1);
        // slow rolls where it sags, and finer lumps: highlights must wobble or it reads as a plastic sleeve
        const ca = Math.cos(around);
        const sa = Math.sin(around);
        // (calm over the cap, so the drop it gathers into stays round)
        const lump = 1 + capT * capT * (0.75 * (noise3(ca * 1.2 + k * 5, sa * 1.2, y * 22, 17) - 0.5) + 0.35 * (noise3(ca * 2.6 + k * 3, sa * 2.6, y * 70, 29) - 0.5));
        // the film thins over its last centimetre to nothing at the line (a meniscus, not a cut sleeve),
        // then hides just inside the steel
        const c = COAT(y) * lump * (1 - smoothstep(line - 0.1, line, y)) - INSET * smoothstep(line - 0.012, line + 0.006, y);
        base[v * 3] = px;
        base[v * 3 + 1] = py;
        base[v * 3 + 2] = pz;
        normal[v * 3] = nx;
        normal[v * 3 + 1] = ny;
        normal[v * 3 + 2] = nz;
        thick[v] = c;
        rank[v] = Math.min(1, y / line);
        full[v * 3] = px + nx * c;
        full[v * 3 + 1] = py + ny * c;
        full[v * 3 + 2] = pz + nz * c;
        v++;
      }
    }
  }

  // Normals of the full coat from its own grid (central differences around and along each tine).
  const at = (k, rr, q) => (k * (ringRows + 1) + rr) * ringN + ((q + ringN) % ringN);
  const P = (i, o) => full[i * 3 + o];
  for (let k = 0; k < STRIPS; k++) {
    for (let rr = 0; rr <= ringRows; rr++) {
      for (let q = 0; q < ringN; q++) {
        const i = at(k, rr, q);
        if (rr === 0) {
          fullNormal.set(normal.subarray(i * 3, i * 3 + 3), i * 3);
          continue;
        }
        const a = at(k, rr, q + 1);
        const b = at(k, rr, q - 1);
        const c = at(k, Math.min(ringRows, rr + 1), q);
        const d = at(k, rr - 1, q);
        const ux = P(a, 0) - P(b, 0);
        const uy = P(a, 1) - P(b, 1);
        const uz = P(a, 2) - P(b, 2);
        const wx = P(c, 0) - P(d, 0);
        const wy = P(c, 1) - P(d, 1);
        const wz = P(c, 2) - P(d, 2);
        let nx = uy * wz - uz * wy;
        let ny = uz * wx - ux * wz;
        let nz = ux * wy - uy * wx;
        // orient outward, like the steel normal under it
        if (nx * normal[i * 3] + ny * normal[i * 3 + 1] + nz * normal[i * 3 + 2] < 0) {
          nx = -nx;
          ny = -ny;
          nz = -nz;
        }
        const l = Math.hypot(nx, ny, nz) || 1;
        fullNormal[i * 3] = nx / l;
        fullNormal[i * 3 + 1] = ny / l;
        fullNormal[i * 3 + 2] = nz / l;
      }
    }
  }

  const index = [];
  for (let k = 0; k < STRIPS; k++) {
    for (let rr = 0; rr < ringRows; rr++) {
      for (let q = 0; q < ringN; q++) {
        const a = at(k, rr, q);
        const b = at(k, rr, q + 1);
        const c = at(k, rr + 1, q + 1);
        const d = at(k, rr + 1, q);
        if (rr > 0) index.push(a, b, c);
        index.push(a, c, d);
      }
    }
  }
  // wind every triangle to face out, judged against the normals at full coat
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t], index[t + 1], index[t + 2]];
    const ux = P(b, 0) - P(a, 0);
    const uy = P(b, 1) - P(a, 1);
    const uz = P(b, 2) - P(a, 2);
    const wx = P(c, 0) - P(a, 0);
    const wy = P(c, 1) - P(a, 1);
    const wz = P(c, 2) - P(a, 2);
    const fx = uy * wz - uz * wy;
    const fy = uz * wx - ux * wz;
    const fz = ux * wy - uy * wx;
    const sx = fullNormal[a * 3] + fullNormal[b * 3] + fullNormal[c * 3];
    const sy = fullNormal[a * 3 + 1] + fullNormal[b * 3 + 1] + fullNormal[c * 3 + 1];
    const sz = fullNormal[a * 3 + 2] + fullNormal[b * 3 + 2] + fullNormal[c * 3 + 2];
    if (fx * sx + fy * sy + fz * sz < 0) {
      index[t + 1] = c;
      index[t + 2] = b;
    }
  }

  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(full.slice(), 3).setUsage(THREE.DynamicDrawUsage);
  const normalAttr = new THREE.BufferAttribute(fullNormal.slice(), 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', normalAttr);
  geometry.setIndex(index);
  geometry.computeBoundingSphere();

  /** Grow the coat up the tines: 0 hides it inside the steel, 1 is the full coat. */
  const pose = (amount) => {
    const front = amount * 1.35;
    const p = position.array;
    const n = normalAttr.array;
    for (let i = 0; i < count; i++) {
      const g = smoothstep(rank[i], rank[i] + 0.35, front);
      const c = -INSET + (thick[i] + INSET) * g;
      const i3 = i * 3;
      p[i3] = base[i3] + normal[i3] * c;
      p[i3 + 1] = base[i3 + 1] + normal[i3 + 1] * c;
      p[i3 + 2] = base[i3 + 2] + normal[i3 + 2] * c;
      const nx = normal[i3] + (fullNormal[i3] - normal[i3]) * g;
      const ny = normal[i3 + 1] + (fullNormal[i3 + 1] - normal[i3 + 1]) * g;
      const nz = normal[i3 + 2] + (fullNormal[i3 + 2] - normal[i3 + 2]) * g;
      const l = Math.hypot(nx, ny, nz) || 1;
      n[i3] = nx / l;
      n[i3 + 1] = ny / l;
      n[i3 + 2] = nz / l;
    }
    position.needsUpdate = true;
    normalAttr.needsUpdate = true;
  };

  // where the drips hang from: just inside the coat over each point
  const tips = TIP_X.map((x) => [x, -0.004, midZ(x, 0)]);
  return { geometry, pose, tips };
}

// ----------------------------------------------------------------- drips ----

const DRIP_RINGS = 24;
const DRIP_SEGS = 16;
const DRIP_ROOT = 0.0085; // radius of a drop's root, buried in the coat over the point
const DRIP_DEPTH = 0.009; // how far above its hanging point the root starts, so the root never shows

/** Polynomial smooth maximum: max(a, b) with the corner rounded over a width k. */
function smax(a, b, k) {
  const h = Math.min(1, Math.max(0, 0.5 + (0.5 * (a - b)) / k));
  return b + (a - b) * h + k * h * (1 - h);
}

/**
 * A drop of chocolate hanging from a tine's point, down its own -Y from a root buried in the coat:
 * a pendant drop, a short thick neck out of the coat swelling into a round bulb (a long thin neck
 * reads as a lollipop). Reshaped in place as it grows (fixed buffers, no allocation).
 */
export class Drip {
  constructor() {
    const n = (DRIP_RINGS + 1) * (DRIP_SEGS + 1);
    this.geometry = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.normal = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.position);
    this.geometry.setAttribute('normal', this.normal);
    const index = [];
    for (let i = 0; i < DRIP_RINGS; i++) {
      for (let j = 0; j < DRIP_SEGS; j++) {
        const a = i * (DRIP_SEGS + 1) + j;
        const b = a + 1;
        const c = b + DRIP_SEGS + 1;
        const d = a + DRIP_SEGS + 1;
        index.push(a, b, c, a, c, d);
      }
    }
    this.geometry.setIndex(index);
    this.r = new Float64Array(DRIP_RINGS + 1);
    this.y = new Float64Array(DRIP_RINGS + 1);
  }

  /** length: the hanging point to the bottom of the bulb; bulb: its radius. */
  shape(length, bulb) {
    const { r, y } = this;
    const yc = -Math.max(length - bulb, 0);
    const split = Math.round(DRIP_RINGS * 0.55);
    for (let i = 0; i <= DRIP_RINGS; i++) {
      if (i <= split) {
        // root to the bulb's equator: out of the coat into a short neck, merged smoothly into the bulb
        const yy = DRIP_DEPTH + ((yc - DRIP_DEPTH) * i) / split;
        const waist = 0.85 * bulb;
        const neck = waist + (DRIP_ROOT - waist) * Math.exp((yy - DRIP_DEPTH) / bulb);
        const round = Math.sqrt(Math.max(0, bulb * bulb - (yy - yc) * (yy - yc)));
        y[i] = yy;
        r[i] = smax(neck, round, 0.3 * bulb);
      } else {
        // the lower half of the bulb, by angle so the bottom stays round
        const a = ((i - split) / (DRIP_RINGS - split)) * (Math.PI / 2);
        y[i] = yc - bulb * Math.sin(a);
        r[i] = bulb * Math.cos(a);
      }
    }
    const p = this.position.array;
    const nn = this.normal.array;
    for (let i = 0; i <= DRIP_RINGS; i++) {
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(DRIP_RINGS, i + 1);
      // outward normal of the profile (radius, height) walked downward
      let nr = y[i0] - y[i1];
      let ny = r[i1] - r[i0];
      const l = Math.hypot(nr, ny) || 1;
      nr /= l;
      ny /= l;
      for (let j = 0; j <= DRIP_SEGS; j++) {
        const f = (j / DRIP_SEGS) * Math.PI * 2;
        const c = Math.cos(f);
        const s = Math.sin(f);
        const v = (i * (DRIP_SEGS + 1) + j) * 3;
        p[v] = r[i] * c;
        p[v + 1] = y[i];
        p[v + 2] = r[i] * s;
        nn[v] = nr * c;
        nn[v + 1] = ny;
        nn[v + 2] = nr * s;
      }
    }
    this.position.needsUpdate = true;
    this.normal.needsUpdate = true;
  }
}

export function buildFork() {
  const field = new OutlineField(outlinePoints());
  const plate = buildPlate(field);
  const coat = buildCoat(plate);
  return { steel: plate.geometry, coat };
}
