// Geometry for the mug: the lathed body and the handle in one indexed
// BufferGeometry, so the whole mug is a single draw call.
//
// Besides position and normal, every vertex carries `aBake` (vec4), which the
// glaze shader (mug.glaze.js) reads:
//   x  openness  how much of the room a point inside the cup sees (baked occlusion)
//   y  contact   shade near the table and under the base
//   z  edge      how close a point on the handle is to one of the strap's two edges (1 on it)
//   w  inside    1 on the inner surface of the cup, 0 outside
// There are no UVs: the glaze is computed from the object-space position.

import * as THREE from '../three.js';
import { clamp, lerp, smoothstep } from '../core/math.js';
import { MUG } from './dims.js';

const H = MUG.height;
const R = MUG.rOuter;
const RI = MUG.rInner;
const LIP = MUG.rimRound;
const MOUTH_Y = H - LIP;
const LIP_MID = (R + RI) / 2;
const FOOT_IN = MUG.rFoot - 0.04;
const JOIN_TOP = 0.74;
const JOIN_BOTTOM = 0.27;
const SEGMENTS = 128; // around the body: the rim must stay round in the macro
const SKIN = 0.0007; // how far the handle's feet float above the wall (hides the join, no z-fighting)

/** Landmarks of the shape that the glaze shader needs. */
export const SHAPE = {
  mouthY: MOUTH_Y, // where the inner wall turns into the rounded lip
  lipMid: LIP_MID, // radius of the lip's crown
  footIn: FOOT_IN, // inner edge of the foot ring; the base inside it is recessed
  joinTop: JOIN_TOP, // heights at which the handle's centreline meets the wall
  joinBottom: JOIN_BOTTOM,
  handleEdge: 0.937, // aBake.z on the strap's edges: where its section curves hardest (about 70 degrees round)
};

/**
 * Cosine-weighted share of the hemisphere above a point inside the cup that
 * looks out through the mouth, lifted for the light the cream walls bounce around.
 */
function mouthOpenness(r, y, nr, ny) {
  if (y >= MOUTH_Y) return 1;
  const A = 24;
  const B = 12;
  let hit = 0;
  for (let i = 0; i < A; i++) {
    const phi = ((i + 0.5) / A) * Math.PI * 2;
    for (let j = 0; j < B; j++) {
      const u = (j + 0.5) / B;
      const sinT = Math.sqrt(u);
      const cosT = Math.sqrt(1 - u);
      const dy = ny * cosT - nr * sinT * Math.sin(phi);
      if (dy <= 1e-4) continue;
      const s = (MOUTH_Y - y) / dy;
      const px = r + (nr * cosT + ny * sinT * Math.sin(phi)) * s;
      const pz = sinT * Math.cos(phi) * s;
      if (px * px + pz * pz < RI * RI) hit++;
    }
  }
  const k = hit / (A * B);
  return k / (1 - 0.74 * (1 - k));
}

/**
 * The body's cross-section, listed along the underside, up the outside, over the
 * lip and down the inside. Each point: r, y, normal (r, y), then the baked
 * openness, contact and inside values.
 */
function bodyProfile() {
  const { rFoot, cornerOuter: co, cornerInner: ci, floorY } = MUG;
  const pts = [];
  const add = (r, y, nr, ny, open = 1, contact = 1, inside = 0) => pts.push([r, y, nr, ny, open, contact, inside]);
  const under = 0.3;

  // Recessed base inside the foot ring.
  const recess = 0.02;
  add(0, recess, 0, -1, 1, under);
  add(FOOT_IN * 0.5, recess, 0, -1, 1, under);
  for (let i = 0; i <= 5; i++) {
    const t = i / 5;
    const slope = -recess * 6 * t * (1 - t);
    const l = Math.hypot(slope, 0.022);
    add(FOOT_IN - 0.022 + 0.022 * t, recess * (1 - t * t * (3 - 2 * t)), slope / l, -0.022 / l, 1, under);
  }
  add(rFoot - 0.012, 0, 0, -1, 1, under);

  // Rounded corner up to the wall (mugOuterRadius in dims.js).
  for (let i = 0; i <= 14; i++) {
    const a = (i / 14) * Math.PI * 0.5;
    const y = co - co * Math.cos(a);
    add(rFoot + co * Math.sin(a), y, Math.sin(a), -Math.cos(a), 1, lerp(under, 1, smoothstep(0, 0.1, y)));
  }
  for (let i = 1; i <= 5; i++) add(R, lerp(co, MOUTH_Y, i / 6), 1, 0);

  // Rounded lip: a half circle from the outer wall over the crown to the inner wall.
  const half = (R - RI) / 2;
  for (let i = 0; i <= 14; i++) {
    const a = (i / 14) * Math.PI;
    add(LIP_MID + half * Math.cos(a), MOUTH_Y + LIP * Math.sin(a), Math.cos(a), Math.sin(a), 1, 1, smoothstep(Math.PI * 0.5, Math.PI, a));
  }

  // Inner wall, corner and floor (mugInnerRadius in dims.js).
  const wallBottom = floorY + ci;
  for (let i = 1; i <= 8; i++) {
    const y = lerp(MOUTH_Y, wallBottom, Math.pow(i / 9, 1.25));
    add(RI, y, -1, 0, mouthOpenness(RI, y, -1, 0), 1, 1);
  }
  for (let i = 0; i <= 12; i++) {
    const a = (i / 12) * Math.PI * 0.5;
    const r = RI - ci + ci * Math.cos(a);
    const y = wallBottom - ci * Math.sin(a);
    add(r, y, -Math.cos(a), Math.sin(a), mouthOpenness(r, y, -Math.cos(a), Math.sin(a)), 1, 1);
  }
  for (const f of [0.7, 0.38, 0]) {
    const r = (RI - ci) * f;
    add(r, floorY, 0, 1, mouthOpenness(r, floorY, 0, 1), 1, 1);
  }
  return pts;
}

function buildBody(out) {
  const pts = bodyProfile();
  const base = out.pos.length / 3;
  for (const [r, y, nr, ny, open, contact, inside] of pts) {
    for (let j = 0; j < SEGMENTS; j++) {
      const phi = (j / SEGMENTS) * Math.PI * 2;
      const c = Math.cos(phi);
      const s = Math.sin(phi);
      out.pos.push(r * c, y, r * s);
      out.nor.push(nr * c, ny, nr * s);
      out.bake.push(open, contact, 0, inside);
    }
  }
  for (let i = 0; i < pts.length - 1; i++) {
    for (let j = 0; j < SEGMENTS; j++) {
      const j1 = (j + 1) % SEGMENTS;
      const a = base + i * SEGMENTS + j;
      const b = base + (i + 1) * SEGMENTS + j;
      const c = base + (i + 1) * SEGMENTS + j1;
      const d = base + i * SEGMENTS + j1;
      out.idx.push(a, b, d, b, c, d);
    }
  }
}

/**
 * The handle: a flattened strap swept along an ear-shaped loop. At each end it
 * flares into the wall on a true quarter-circle fillet, like slip-joined clay:
 * every column of vertices is placed by its own distance from the wall, and the
 * last row lies on the wall and takes the wall's normal, so no seam shows.
 */
function buildHandle(out) {
  const AROUND = 28;
  const FILLET_ROWS = 7;
  const fillet = 0.024;
  const bury = 0.06;
  const hMid = 0.041; // half thickness, in the plane of the loop
  const wMid = 0.068; // half width, along Z

  const dTop = new THREE.Vector2(1, 0.3).normalize(); // leaves the wall rising
  const dBottom = new THREE.Vector2(-1, -0.6).normalize(); // comes back heading in and down
  const dFar = new THREE.Vector2(-0.12, -1).normalize(); // the outer side leans in toward the bottom: an ear, not a D
  const start = new THREE.Vector2(R, JOIN_TOP).addScaledVector(dTop, -bury);
  const end = new THREE.Vector2(R, JOIN_BOTTOM).addScaledVector(dBottom, bury);
  const loop = (farX) => {
    const far = new THREE.Vector2(farX, 0.56);
    return [
      new THREE.CubicBezierCurve(start, start.clone().addScaledVector(dTop, 0.34), far.clone().addScaledVector(dFar, -0.15), far),
      new THREE.CubicBezierCurve(far, far.clone().addScaledVector(dFar, 0.17), end.clone().addScaledVector(dBottom, -0.26), end),
    ];
  };
  // The leaning side bulges a little past the far point: shift the loop so its outermost point
  // sits exactly MUG.handleReach out from the wall.
  const bulge = (list) => Math.max(...list.flatMap((c) => c.getPoints(96).map((p) => p.x)));
  const farX = R + MUG.handleReach - hMid;
  const curves = loop(farX - (bulge(loop(farX)) - farX));

  // Arc-length table over both curves.
  const N = 96;
  const table = [];
  let length = 0;
  const prev = new THREE.Vector2();
  const C = new THREE.Vector2();
  const T = new THREE.Vector2();
  curves.forEach((curve, ci) => {
    for (let i = ci ? 1 : 0; i <= N; i++) {
      curve.getPoint(i / N, C);
      if (table.length) length += C.distanceTo(prev);
      table.push([length, ci, i / N]);
      prev.copy(C);
    }
  });
  const frameAt = (s) => {
    let i = 1;
    while (i < table.length - 1 && table[i][0] < s) i++;
    const a = table[i - 1];
    const b = table[i];
    const t = lerp(a[1] === b[1] ? a[2] : 0, b[2], clamp((s - a[0]) / Math.max(1e-9, b[0] - a[0])));
    curves[b[1]].getPoint(t, C);
    curves[b[1]].getTangent(t, T);
  };

  // Column j of the plain strap at arc length s: Q is the point, O the outward offset from
  // the centreline. Returns the distance from the wall (negative inside it).
  const Q = new THREE.Vector3();
  const O = new THREE.Vector3();
  const strapAt = (s, j) => {
    frameAt(s);
    const u = s / length;
    const e = Math.pow(Math.abs(2 * u - 1), 2.2);
    const h = hMid + e * (u < 0.5 ? 0.007 : 0.003); // thicker where it joins, most at the top
    const w = wMid + e * (u < 0.5 ? 0.013 : 0.006);
    const a = (j / AROUND) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    // slightly squared-off oval: a strap, not a tube
    const cx = Math.sign(ca) * Math.pow(Math.abs(ca), 0.8) * h;
    O.set(-T.y * cx, T.x * cx, Math.sign(sa) * Math.pow(Math.abs(sa), 0.8) * w);
    Q.set(C.x + O.x, C.y + O.y, O.z);
    return Math.hypot(Q.x, Q.z) - R;
  };
  const solve = (j, target, lo, hi) => {
    // strapAt rises from lo to hi (lo is inside the wall)
    for (let i = 0; i < 26; i++) {
      const m = (lo + hi) / 2;
      if (strapAt(m, j) < target) lo = m;
      else hi = m;
    }
    return (lo + hi) / 2;
  };

  // Rows of vertices: fillet rows hold one arc length per column, the rest share one.
  const rows = [];
  const filletRows = (fromEnd) => {
    const list = [];
    for (let k = 0; k <= FILLET_ROWS; k++) {
      const beta = (k / FILLET_ROWS) * Math.PI * 0.5;
      const s = [];
      for (let j = 0; j < AROUND; j++) s.push(solve(j, fillet * (1 - Math.cos(beta)), fromEnd ? length : 0, length * 0.5));
      list.push({ s, flare: fillet * (1 - Math.sin(beta)), onWall: k === 0 });
    }
    return fromEnd ? list.reverse() : list;
  };
  const head = filletRows(false);
  const tail = filletRows(true);
  const sA = Math.max(...head[FILLET_ROWS].s) + 0.008;
  const sB = Math.min(...tail[0].s) - 0.008;
  const n = Math.ceil((sB - sA) / 0.021);
  rows.push(...head);
  for (let i = 0; i <= n; i++) rows.push({ s: new Array(AROUND).fill(lerp(sA, sB, i / n)), flare: 0, onWall: false });
  rows.push(...tail);

  const base = out.pos.length / 3;
  const count = rows.length * AROUND;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  rows.forEach((row, k) => {
    for (let j = 0; j < AROUND; j++) {
      const d = strapAt(row.s[j], j);
      if (row.flare > 0) {
        // push sideways along the wall, away from the strap's centreline
        const rad = Math.hypot(Q.x, Q.z);
        const ux = Q.x / rad;
        const uz = Q.z / rad;
        const along = O.x * ux + O.z * uz;
        O.x -= ux * along;
        O.z -= uz * along;
        Q.addScaledVector(O.normalize(), row.flare);
      }
      if (row.onWall) {
        const k2 = (R + SKIN) / Math.hypot(Q.x, Q.z);
        Q.x *= k2;
        Q.z *= k2;
      }
      Q.toArray(pos, (k * AROUND + j) * 3);
      // The crease where the strap meets the body sits in a little shade. |sin| of the section
      // angle lets the shader find the strap's rounded edges, where the glaze runs thin.
      const crease = lerp(0.82, 1, smoothstep(0, 0.09, d));
      out.bake.push(crease, 1, Math.abs(Math.sin((j / AROUND) * Math.PI * 2)), 0);
    }
  });
  const idx = [];
  for (let k = 0; k < rows.length - 1; k++) {
    for (let j = 0; j < AROUND; j++) {
      const j1 = (j + 1) % AROUND;
      const a = k * AROUND + j;
      const b = (k + 1) * AROUND + j;
      const c = (k + 1) * AROUND + j1;
      const d = k * AROUND + j1;
      idx.push(a, d, b, b, d, c);
    }
  }
  // Smooth normals from the faces; the rows on the wall take the wall's normal.
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  for (let i = 0; i < idx.length; i += 3) {
    Q.fromArray(pos, idx[i] * 3);
    e1.fromArray(pos, idx[i + 1] * 3).sub(Q);
    e2.fromArray(pos, idx[i + 2] * 3).sub(Q);
    e1.cross(e2);
    for (let v = 0; v < 3; v++) {
      const o = idx[i + v] * 3;
      nor[o] += e1.x;
      nor[o + 1] += e1.y;
      nor[o + 2] += e1.z;
    }
  }
  rows.forEach((row, k) => {
    for (let j = 0; j < AROUND; j++) {
      const o = (k * AROUND + j) * 3;
      if (row.onWall) e1.set(pos[o], 0, pos[o + 2]);
      else e1.fromArray(nor, o);
      e1.normalize().toArray(nor, o);
    }
  });
  for (let i = 0; i < count * 3; i++) {
    out.pos.push(pos[i]);
    out.nor.push(nor[i]);
  }
  for (const i of idx) out.idx.push(base + i);
}

export function mugGeometry() {
  const out = { pos: [], nor: [], bake: [], idx: [] };
  buildBody(out);
  buildHandle(out);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(out.nor, 3));
  g.setAttribute('aBake', new THREE.Float32BufferAttribute(out.bake, 4));
  g.setIndex(out.idx);
  return g;
}
