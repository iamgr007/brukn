// Geometry for the gooseneck kettle. Every surface carries analytic normals:
// a mirror finish shows any wobble that recomputed (face-averaged) normals add.

import * as THREE from '../three.js';
import { KETTLE } from './dims.js';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

// ------------------------------------------------------------ mesh builder ---

/** Collects indexed triangles. Winding is derived from the vertex normals, so parts never worry about it. */
class MeshBuilder {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.col = [];
    this.idx = [];
    this.matrix = null;
    this.normalMatrix = new THREE.Matrix3();
    this._v = new THREE.Vector3();
  }

  get count() {
    return this.pos.length / 3;
  }

  /** Bake a transform into everything added until it is cleared with place(null). */
  place(matrix) {
    this.matrix = matrix;
    if (matrix) this.normalMatrix.getNormalMatrix(matrix);
  }

  vert(x, y, z, nx, ny, nz, u = 0, v = 0, shade = 1) {
    const p = this._v;
    if (this.matrix) {
      p.set(x, y, z).applyMatrix4(this.matrix);
      x = p.x;
      y = p.y;
      z = p.z;
      p.set(nx, ny, nz).applyMatrix3(this.normalMatrix);
      nx = p.x;
      ny = p.y;
      nz = p.z;
    }
    const l = Math.hypot(nx, ny, nz) || 1;
    this.pos.push(x, y, z);
    this.nor.push(nx / l, ny / l, nz / l);
    this.uv.push(u, v);
    this.col.push(shade, shade, shade);
    return this.pos.length / 3 - 1;
  }

  tri(a, b, c) {
    const { pos, nor } = this;
    const ax = pos[a * 3];
    const ay = pos[a * 3 + 1];
    const az = pos[a * 3 + 2];
    const ux = pos[b * 3] - ax;
    const uy = pos[b * 3 + 1] - ay;
    const uz = pos[b * 3 + 2] - az;
    const vx = pos[c * 3] - ax;
    const vy = pos[c * 3 + 1] - ay;
    const vz = pos[c * 3 + 2] - az;
    const fx = uy * vz - uz * vy;
    const fy = uz * vx - ux * vz;
    const fz = ux * vy - uy * vx;
    if (fx * fx + fy * fy + fz * fz < 1e-18) return; // collapsed (a pole or a crease duplicate)
    const facing =
      fx * (nor[a * 3] + nor[b * 3] + nor[c * 3]) +
      fy * (nor[a * 3 + 1] + nor[b * 3 + 1] + nor[c * 3 + 1]) +
      fz * (nor[a * 3 + 2] + nor[b * 3 + 2] + nor[c * 3 + 2]);
    if (facing >= 0) this.idx.push(a, b, c);
    else this.idx.push(a, c, b);
  }

  /** Join two rings of n + 1 vertices (the last repeats the first for the UV seam). */
  skin(ringA, ringB, n) {
    for (let j = 0; j < n; j++) {
      this.tri(ringA + j, ringA + j + 1, ringB + j + 1);
      this.tri(ringA + j, ringB + j + 1, ringB + j);
    }
  }

  /** Close a ring onto a single centre vertex. */
  fan(ring, n, centre) {
    for (let j = 0; j < n; j++) this.tri(centre, ring + j, ring + j + 1);
  }

  build({ colors = false } = {}) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    return g;
  }
}

// ------------------------------------------------------- lathe profiles ------

/**
 * Turtle that draws a lathe profile out of straight runs and circular arcs, so
 * every joint is tangent-continuous and every normal is exact.
 * Heading is in degrees from +r, counter-clockwise; the solid is on the left.
 */
function turtle(r, y, heading) {
  const pts = [];
  let h = heading * DEG;
  let shade = 1;
  const push = () => pts.push({ r: Math.max(r, 0), y, nr: Math.sin(h), ny: -Math.cos(h), shade });
  push();
  const t = {
    pts,
    get r() {
      return r;
    },
    get y() {
      return y;
    },
    shade(s) {
      shade = s;
      push(); // same point, new shade: a hard edge in the baked shading
      return t;
    },
    forward(len, n = 1) {
      for (let i = 1; i <= n; i++) {
        r += (Math.cos(h) * len) / n;
        y += (Math.sin(h) * len) / n;
        push();
      }
      return t;
    },
    /** Arc of the given radius; positive degrees turn left (convex), negative turn right (concave fillet). */
    turn(radius, degrees, n) {
      const step = (degrees * DEG) / n;
      const s = Math.sign(degrees);
      for (let i = 0; i < n; i++) {
        const h1 = h + step;
        r += s * radius * (Math.sin(h1) - Math.sin(h));
        y += s * radius * (Math.cos(h) - Math.cos(h1));
        h = h1;
        push();
      }
      return t;
    },
  };
  return t;
}

/** Revolve a profile about Y. uv = (around, distance along the profile) scaled by uvScale. */
function revolve(b, pts, segments, { shadeAt = null, uvScale = [1, 1] } = {}) {
  let prev = -1;
  let dist = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (i > 0) dist += Math.hypot(p.r - pts[i - 1].r, p.y - pts[i - 1].y);
    const ring = b.count;
    for (let j = 0; j <= segments; j++) {
      const a = (j / segments) * TAU;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const x = p.r * c;
      const z = p.r * s;
      const shade = p.shade * (shadeAt ? shadeAt(x, p.y, z) : 1);
      b.vert(x, p.y, z, p.nr * c, p.ny, p.nr * s, (j / segments) * uvScale[0], dist * uvScale[1], shade);
    }
    if (prev >= 0) b.skin(prev, ring, segments);
    prev = ring;
  }
}

// ------------------------------------------------------------- 2D paths ------

/**
 * Trace a planar path from straight runs and bends: pieces are { len, turn } with
 * turn in degrees (positive = left). Inside a bend the heading follows a
 * smootherstep, so curvature starts and ends at zero and reflections flow
 * through the joints without a kink. Returns n + 1 stations evenly spaced by
 * arc length, with unit tangents.
 */
function tracePath(start, heading, pieces, n) {
  const step = 0.002;
  const dense = [[start[0], start[1], heading * DEG]];
  let x = start[0];
  let y = start[1];
  let h0 = heading * DEG;
  for (const piece of pieces) {
    const count = Math.max(1, Math.round(piece.len / step));
    const ds = piece.len / count;
    const turn = (piece.turn || 0) * DEG;
    for (let i = 1; i <= count; i++) {
      const um = (i - 0.5) / count;
      const u = i / count;
      const hm = h0 + turn * um * um * um * (um * (um * 6 - 15) + 10);
      x += Math.cos(hm) * ds;
      y += Math.sin(hm) * ds;
      dense.push([x, y, h0 + turn * u * u * u * (u * (u * 6 - 15) + 10)]);
    }
    h0 += turn;
  }
  return resample(dense, n);
}

function resample(dense, n) {
  const acc = [0];
  for (let i = 1; i < dense.length; i++) acc.push(acc[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  const total = acc[acc.length - 1];
  const x = new Float64Array(n + 1);
  const y = new Float64Array(n + 1);
  const tx = new Float64Array(n + 1);
  const ty = new Float64Array(n + 1);
  let seg = 0;
  for (let i = 0; i <= n; i++) {
    const target = (i / n) * total;
    while (seg < dense.length - 2 && acc[seg + 1] < target) seg++;
    const f = Math.min(1, (target - acc[seg]) / Math.max(acc[seg + 1] - acc[seg], 1e-12));
    const a = dense[seg];
    const b = dense[seg + 1];
    x[i] = a[0] + (b[0] - a[0]) * f;
    y[i] = a[1] + (b[1] - a[1]) * f;
    const h = a[2] + (b[2] - a[2]) * f;
    tx[i] = Math.cos(h);
    ty[i] = Math.sin(h);
  }
  return { x, y, tx, ty, length: total, n };
}

/** Net displacement of one eased bend (see tracePath) that starts at the given heading. */
function bendOffset(heading, len, turn) {
  const path = tracePath([0, 0], heading, [{ len, turn }], 1);
  return [path.x[1], path.y[1]];
}

/**
 * One ring of a sweep along a planar (XY) path. `section` lists [a, b, na, nb]:
 * offsets and normal along the in-plane normal N = (-ty, tx) and along Z.
 * `slope` leans the normals along the tangent where the section grows or shrinks.
 */
function ring(b, path, i, section, { slope = 0, u = 0, vScale = 1, shade = 1, alongNormal = 0 } = {}) {
  const px = path.x[i];
  const py = path.y[i];
  const tx = path.tx[i];
  const ty = path.ty[i];
  const start = b.count;
  const m = section.length;
  for (let j = 0; j <= m; j++) {
    const [a, bz, na, nb] = section[j % m];
    // alongNormal lets a cap face point down the path instead of outward
    const nx = (-ty * na - tx * slope) * (1 - Math.abs(alongNormal)) + tx * alongNormal;
    const ny = (tx * na - ty * slope) * (1 - Math.abs(alongNormal)) + ty * alongNormal;
    const nz = nb * (1 - Math.abs(alongNormal));
    b.vert(px - ty * a, py + tx * a, bz, nx, ny, nz, u, (j / m) * vScale, shade);
  }
  return start;
}

const circle = (radius, n) => {
  const out = [];
  for (let j = 0; j < n; j++) {
    const a = (j / n) * TAU;
    out.push([Math.cos(a) * radius, Math.sin(a) * radius, Math.cos(a), Math.sin(a)]);
  }
  return out;
};

/**
 * Superellipse section: half-sizes (A along N, B along Z); power 2 is an ellipse, higher is boxier.
 * Points are spaced evenly by the direction of their normal, so the tight corners get their share.
 */
const superellipse = (A, B, power, n) => {
  const out = [];
  const q = power / (power - 1);
  for (let j = 0; j < n; j++) {
    const a = (j / n) * TAU;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const ac = Math.abs(A * c);
    const bs = Math.abs(B * s);
    const k = (ac ** q + bs ** q) ** (-1 / power);
    out.push([Math.sign(c) * ac ** (1 / (power - 1)) * k * A, Math.sign(s) * bs ** (1 / (power - 1)) * k * B, c, s]);
  }
  return out;
};

// --------------------------------------------------------------- layout ------

const TIP = KETTLE.spoutTip;

/** The gooseneck: out of the body low down, an eased bend up, a short riser, an eased bend over to the tip. */
const SPOUT = { root: [-0.5, 0.215], heading: 160, riser: 103, tipHeading: 190, lowerBend: 0.5, upperBend: 0.43 };

function spoutPath(n) {
  const { root, heading, riser, tipHeading, lowerBend, upperBend } = SPOUT;
  const b1 = bendOffset(heading, lowerBend, riser - heading);
  const b2 = bendOffset(riser, upperBend, tipHeading - riser);
  // the two straight runs make up the difference, so the tip lands exactly on KETTLE.spoutTip
  const ex = TIP[0] - root[0] - b1[0] - b2[0];
  const ey = TIP[1] - root[1] - b1[1] - b2[1];
  const ax = Math.cos(heading * DEG);
  const ay = Math.sin(heading * DEG);
  const bx = Math.cos(riser * DEG);
  const by = Math.sin(riser * DEG);
  const det = ax * by - ay * bx;
  const run = (ex * by - ey * bx) / det;
  const rise = (ax * ey - ay * ex) / det;
  return tracePath(root, heading, [{ len: run }, { len: lowerBend, turn: riser - heading }, { len: rise }, { len: upperBend, turn: tipHeading - riser }], n);
}

/**
 * The handle strap: out of the shoulder, down behind the grip, back into the body near the base. Tight
 * bends leave a long straight run, so the walnut grip is long enough to hold (about 6 cm).
 */
const STRAP = {
  start: [0.36, 0.925],
  heading: 8,
  pieces: [{ len: 0.47 }, { len: 0.2, turn: -91 }, { len: 0.58 }, { len: 0.18, turn: -90 }, { len: 0.36 }],
};

const SPOUT_ROOT = [-0.6, 0.255, 0];
const STRAP_TOP = [0.44, 0.935, 0];
const STRAP_FOOT = [0.6, 0.18, 0];

// ---------------------------------------------------------------- parts ------

function addBody(b) {
  const R0 = KETTLE.bodyRadius;
  const top = KETTLE.bodyHeight;
  const foot = 0.03; // rounding of the bottom edge
  const leanBase = 6.5; // wall lean at the base, degrees from vertical
  const leanTop = 15; // and under the shoulder: the slight belly makes the reflections flow
  const wallRise = 0.82;
  const shoulder = 0.165;
  const fillet = 0.012;
  const bead = 0.007;

  // self-occlusion where the spout and the strap meet the body: a mirror would show them reflected there
  const dab = (x, y, z, c, radius) => Math.exp(-((x - c[0]) ** 2 + (y - c[1]) ** 2 + (z - c[2]) ** 2) / (radius * radius));
  const shadeAt = (x, y, z) => 1 - 0.62 * dab(x, y, z, SPOUT_ROOT, 0.19) - 0.45 * dab(x, y, z, STRAP_TOP, 0.1) - 0.45 * dab(x, y, z, STRAP_FOOT, 0.1);

  const t = turtle(0, 0, 0);
  t.forward(R0 - foot).turn(foot, 90 + leanBase, 6);
  // the seam of the base cap: a hairline rib that catches its own highlight
  t.forward(0.028).turn(0.004, -55, 3).turn(0.004, 110, 4).turn(0.004, -55, 3).forward(0.012);
  const wallRadius = wallRise / (Math.cos((90 + leanBase) * DEG) - Math.cos((90 + leanTop) * DEG));
  t.turn(wallRadius, leanTop - leanBase, 10);
  t.turn(shoulder, 65, 12); // heading 170: almost flat on top
  t.turn(fillet, -80, 4); // up into the collar the lid sits in
  t.forward(Math.max(top - bead - t.y, 0.002));
  t.turn(bead, 180, 6);
  t.shade(0.12).forward(0.022); // inside of the collar: only ever seen as the dark gap around the lid
  revolve(b, t.pts, 96, { shadeAt });
}

function addLid(b) {
  const t = turtle(0.292, 1.026, 90);
  t.shade(0.12).forward(0.012).shade(1).forward(0.018);
  t.turn(0.015, 80, 6);
  // a shallow dome: dead flat would mirror one flat tone, this lets the room slide across it
  const domeRadius = (t.r - 0.072) / (Math.sin(170 * DEG) - Math.sin(179 * DEG));
  t.turn(domeRadius, 9, 6);
  t.turn(0.008, -89, 4).forward(0.006).turn(0.004, 90, 3).forward(0.04);
  revolve(b, t.pts, 64);
  return t.y; // top of the boss the knob stands on
}

function addSpout(b) {
  const n = 124;
  const radial = 22;
  const path = spoutPath(n);
  const tipRadius = 0.034;
  // tapers all the way; flares into a welded root where it leaves the body
  const radiusAt = (s) => tipRadius + 0.068 * (1 - s) ** 1.5 + 0.03 * Math.exp(-Math.max(0, s - 0.055) / 0.028);
  let prev = -1;
  for (let i = 0; i <= n; i++) {
    const s = i / n;
    // one-sided at the ends: past s = 1 the taper term is the root of a negative number
    const s0 = Math.max(0, s - 1e-3);
    const s1 = Math.min(1, s + 1e-3);
    const slope = (radiusAt(s1) - radiusAt(s0)) / ((s1 - s0) * path.length);
    const shade = 1 - 0.5 * Math.exp(-(((s - 0.07) / 0.035) ** 2));
    const cur = ring(b, path, i, circle(radiusAt(s), radial), { slope, shade });
    if (prev >= 0) b.skin(prev, cur, radial);
    prev = cur;
  }

  // The mouth: a rolled lip, then a short dark bore so the tip reads as an open tube.
  const tx = path.tx[n];
  const ty = path.ty[n];
  const lip = 0.0045;
  const station = (radius, along, nAcross, nAlong, shade) => {
    const start = b.count;
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * TAU;
      const c = Math.cos(a);
      const sn = Math.sin(a);
      b.vert(
        TIP[0] - ty * c * radius + tx * along,
        TIP[1] + tx * c * radius + ty * along,
        sn * radius,
        -ty * c * nAcross + tx * nAlong,
        tx * c * nAcross + ty * nAlong,
        sn * nAcross,
        0,
        0,
        shade,
      );
    }
    b.skin(prev, start, radial);
    prev = start;
  };
  for (let k = 1; k <= 6; k++) {
    const a = (k / 6) * Math.PI;
    station(tipRadius - lip + lip * Math.cos(a), lip * Math.sin(a), Math.cos(a), Math.sin(a), 1 - 0.75 * (k / 6));
  }
  const bore = tipRadius - 2 * lip;
  station(bore, -0.04, -1, 0, 0.1);
  station(bore, -0.09, -1, 0, 0.03);
  const centre = b.vert(TIP[0] - tx * 0.09, TIP[1] - ty * 0.09, 0, tx, ty, 0, 0, 0, 0.03);
  b.fan(prev, radial, centre);
  return [tx, ty, 0];
}

/** Rounded-rectangle section for the strap: half thickness along N, half width along Z. */
function strapSection(ht, hw, cr) {
  const out = [];
  const corners = [
    [ht - cr, hw - cr, 0],
    [-(ht - cr), hw - cr, 90],
    [-(ht - cr), -(hw - cr), 180],
    [ht - cr, -(hw - cr), 270],
  ];
  for (const [ca, cb, a0] of corners) {
    for (let k = 0; k <= 3; k++) {
      const a = (a0 + k * 30) * DEG;
      out.push([ca + Math.cos(a) * cr, cb + Math.sin(a) * cr, Math.cos(a), Math.sin(a)]);
    }
  }
  return out;
}

function addStrap(b, path) {
  const section = strapSection(0.011, 0.076, 0.007);
  let prev = -1;
  for (let i = 0; i <= path.n; i++) {
    const d2 = Math.min((path.x[i] - STRAP_TOP[0]) ** 2 + (path.y[i] - STRAP_TOP[1]) ** 2, (path.x[i] - STRAP_FOOT[0]) ** 2 + (path.y[i] - STRAP_FOOT[1]) ** 2);
    const cur = ring(b, path, i, section, { shade: 1 - 0.45 * Math.exp(-d2 / 0.006) });
    if (prev >= 0) b.skin(prev, cur, section.length);
    prev = cur;
  }
}

/** Two domed steel rivets through the grip, one pair on each side. */
function addRivets(b, path, i0, i1, halfWidth) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (const f of [0.24, 0.76]) {
    const i = Math.round(i0 + (i1 - i0) * f);
    for (const side of [1, -1]) {
      q.setFromUnitVectors(up, new THREE.Vector3(0, 0, side));
      m.compose(new THREE.Vector3(path.x[i], path.y[i], side * (halfWidth - 0.004)), q, new THREE.Vector3(1, 1, 1));
      b.place(m);
      const t = turtle(0.019, 0, 90);
      t.forward(0.003).turn(0.006, 60, 3);
      t.turn(t.r / Math.sin(30 * DEG), 30, 3);
      revolve(b, t.pts, 14);
    }
  }
  b.place(null);
}

function addKnob(b, baseY) {
  // a turned mushroom knob: stem, flare, rounded cap. The stem length is solved so the top lands on KETTLE.height.
  const draw = (stem) => {
    const t = turtle(0.052, baseY - 0.004, 90);
    t.forward(stem).turn(0.08, -60, 7).turn(0.055, 140, 14);
    t.turn(t.r / Math.sin(10 * DEG), 10, 5);
    return t;
  };
  const trial = draw(0.02);
  const t = draw(0.02 + KETTLE.height - trial.y);
  // grain runs around the knob like turning marks: u = around, v = up the profile
  revolve(b, t.pts, 44, { uvScale: [1, 3.2] });
}

function addGrip(b, path, i0, i1) {
  const A = 0.082; // half depth, across the strap
  const B = 0.105; // half width
  const m = 28;
  const steps = i1 - i0;
  const len = (steps / path.n) * path.length;
  // rounded shoulders at both ends, a slight swell in the middle where the palm sits
  const scaleAt = (f) => {
    const d = Math.min(f, 1 - f) * len;
    const round = d < 0.03 ? Math.sqrt(1 - (1 - d / 0.03) ** 2) : 1;
    return (0.8 + 0.2 * round) * (1 + 0.06 * Math.sin(f * Math.PI));
  };
  let prev = -1;
  for (let k = 0; k <= steps; k++) {
    const f = k / steps;
    const sc = scaleAt(f);
    const slope = (scaleAt(Math.min(1, f + 1e-3)) - scaleAt(Math.max(0, f - 1e-3))) / (2e-3 * len);
    const cur = ring(b, path, i0 + k, superellipse(A * sc, B * sc, 2.7, m), { slope: slope * 0.085, u: (f * len) / 0.55, vScale: 2 });
    if (prev >= 0) b.skin(prev, cur, m);
    prev = cur;
  }
  // flat end grain, top and bottom
  for (const [i, dir] of [
    [i0, -1],
    [i1, 1],
  ]) {
    const sc = scaleAt(i === i0 ? 0 : 1);
    const u = i === i0 ? 0 : len / 0.55;
    const cap = ring(b, path, i, superellipse(A * sc, B * sc, 2.7, m), { alongNormal: dir, u, vScale: 2 });
    const centre = b.vert(path.x[i], path.y[i], 0, path.tx[i] * dir, path.ty[i] * dir, 0, u - dir * 0.05, 0.75);
    b.fan(cap, m, centre);
  }
  return B;
}

/**
 * Build the kettle. Returns the polished-steel geometry (its `color` attribute
 * is baked self-occlusion), the walnut geometry, the pose of the spout tip and
 * the point a hand would hold: the middle of the grip.
 */
export function buildKettle() {
  const steel = new MeshBuilder();
  const wood = new MeshBuilder();

  addBody(steel);
  const bossY = addLid(steel);
  const tipDirection = addSpout(steel);

  const n = 84;
  const strap = tracePath(STRAP.start, STRAP.heading, STRAP.pieces, n);
  addStrap(steel, strap);
  // the grip covers the straight run between the two bends
  const before = STRAP.pieces[0].len + STRAP.pieces[1].len;
  const i0 = Math.round((before / strap.length) * n);
  const i1 = Math.round(((before + STRAP.pieces[2].len) / strap.length) * n);
  const gripHalfWidth = addGrip(wood, strap, i0, i1);
  addRivets(steel, strap, i0, i1, gripHalfWidth);
  addKnob(wood, bossY);

  const mid = Math.round((i0 + i1) / 2);
  return {
    steel: steel.build({ colors: true }),
    wood: wood.build(),
    tip: { position: TIP, direction: tipDirection },
    grip: [strap.x[mid], strap.y[mid], 0],
  };
}
