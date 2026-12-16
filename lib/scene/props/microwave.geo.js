// Geometry kit for the microwave.
//
// Every box-like part (housing, door, fascia plates, cavity, window frame) is a
// stack of rounded-rectangle outlines skinned into one surface (`loft`), and
// every opaque part is written into a shared buffer (`createPaintBuilder`) that
// carries its finish per vertex, so the fixed body is one enamel draw call and
// one steel draw call.

import * as THREE from '../three.js';

const HALF_PI = Math.PI / 2;

const cornerRadii = (rect) => (Array.isArray(rect.r) ? rect.r : [rect.r || 0, rect.r || 0, rect.r || 0, rect.r || 0]);

/**
 * Offset an outline outward by s (negative shrinks it). Corner radii follow, so the result is a true parallel curve.
 * rect = { cx, cy, hw, hh, r }  with r a number or [bottomRight, topRight, topLeft, bottomLeft].
 */
export function grow(rect, s) {
  return {
    cx: rect.cx,
    cy: rect.cy,
    hw: Math.max(rect.hw + s, 0),
    hh: Math.max(rect.hh + s, 0),
    r: cornerRadii(rect).map((v) => Math.max(v + s, 0)),
  };
}

/**
 * Points of a rounded rectangle, counter-clockwise seen from +Z, starting and ending at the
 * middle of the bottom edge (the seam is duplicated so UVs can wrap). Every outline built with
 * the same k (segments per corner) and e (segments per straight edge) has the same point count,
 * which is what lets two different outlines be skinned together.
 */
function outline(rect, k, e) {
  const { cx, cy, hw, hh } = rect;
  const lim = Math.min(hw, hh);
  const r = cornerRadii(rect).map((v) => Math.min(Math.max(v, 0), lim));
  const pts = [];
  const edge = (xa, ya, xb, yb, nx, ny, from, to, n) => {
    for (let i = from; i <= to; i++) {
      const t = i / n;
      pts.push(xa + (xb - xa) * t, ya + (yb - ya) * t, nx, ny);
    }
  };
  const corner = (ax, ay, rad, a0, n0x, n0y, n1x, n1y) => {
    for (let i = 0; i <= k; i++) {
      const a = a0 + (i / k) * HALF_PI;
      const c = Math.cos(a);
      const s = Math.sin(a);
      if (rad > 1e-6) pts.push(ax + rad * c, ay + rad * s, c, s);
      // a sharp corner keeps its crease: half the points take each neighbouring edge's normal
      else if (i * 2 < k + 1) pts.push(ax, ay, n0x, n0y);
      else pts.push(ax, ay, n1x, n1y);
    }
  };
  const h = Math.max(1, Math.ceil(e / 2));
  edge(cx, cy - hh, cx + hw - r[0], cy - hh, 0, -1, 0, h - 1, h);
  corner(cx + hw - r[0], cy - hh + r[0], r[0], -HALF_PI, 0, -1, 1, 0);
  edge(cx + hw, cy - hh + r[0], cx + hw, cy + hh - r[1], 1, 0, 1, e - 1, e);
  corner(cx + hw - r[1], cy + hh - r[1], r[1], 0, 1, 0, 0, 1);
  edge(cx + hw - r[1], cy + hh, cx - hw + r[2], cy + hh, 0, 1, 1, e - 1, e);
  corner(cx - hw + r[2], cy + hh - r[2], r[2], HALF_PI, 0, 1, -1, 0);
  edge(cx - hw, cy + hh - r[2], cx - hw, cy - hh + r[3], -1, 0, 1, e - 1, e);
  corner(cx - hw + r[3], cy - hh + r[3], r[3], Math.PI, -1, 0, 0, -1);
  edge(cx - hw + r[3], cy - hh, cx, cy - hh, 0, -1, 1, h, h);

  // fraction of the way round, by length
  const n = pts.length / 4;
  const frac = new Float32Array(n);
  let total = 0;
  for (let i = 1; i < n; i++) {
    total += Math.hypot(pts[i * 4] - pts[i * 4 - 4], pts[i * 4 + 1] - pts[i * 4 - 3]);
    frac[i] = total;
  }
  if (total > 0) for (let i = 1; i < n; i++) frac[i] /= total;
  return { pts, frac, count: n, length: total };
}

/**
 * One outline in a loft.
 *  z            where it sits
 *  out, nz      the surface normal there = out * (outline normal) + nz * Z, normalised
 *  planar       true: UVs are a flat XY projection (faces that look along Z); false: they run round the outline
 */
export const ring = (rect, z, out, nz, planar = false) => ({ rect, z, out, nz, planar });

/**
 * Rings along an arc in the (offset, depth) plane: offset = sc + rs * cos(a), z = zc + rz * sin(a).
 * sign = 1 for a convex round (normal points away from the arc centre), -1 for a cove.
 */
export function arcRings(rect, sc, zc, rs, rz, a0, a1, steps, sign = 1) {
  const out = [];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    const c = Math.cos(a);
    const s = Math.sin(a);
    out.push(ring(grow(rect, sc + rs * c), zc + rz * s, sign * c * rz, sign * s * rs));
  }
  return out;
}

/**
 * Skin a stack of outlines into one indexed surface with normals and UVs.
 * Two consecutive rings at the same place with different normals make a hard crease.
 * A ring whose rect has zero size closes the stack with a flat cap.
 * density = normal-map tiles per unit of surface.
 */
export function loft(rings, { k = 6, e = 1, density = 1 } = {}) {
  const pos = [];
  const nor = [];
  const uv = [];
  const idx = [];
  let n = 0;
  let longest = 0;
  const lines = rings.map((r) => {
    const o = outline(r.rect, k, e);
    n = o.count;
    longest = Math.max(longest, o.length);
    return o;
  });
  const tilesAround = Math.max(1, Math.round(longest * density));
  let along = 0;
  for (let i = 0; i < rings.length; i++) {
    const r = rings[i];
    const o = lines[i];
    if (i > 0) {
      // distance from the previous ring, measured where the outlines are furthest apart
      const p = lines[i - 1];
      let d = 0;
      for (let j = 0; j < n; j += 3) {
        d = Math.max(d, Math.hypot(o.pts[j * 4] - p.pts[j * 4], o.pts[j * 4 + 1] - p.pts[j * 4 + 1], r.z - rings[i - 1].z));
      }
      along += d;
    }
    for (let j = 0; j < n; j++) {
      const x = o.pts[j * 4];
      const y = o.pts[j * 4 + 1];
      const nx = o.pts[j * 4 + 2] * r.out;
      const ny = o.pts[j * 4 + 3] * r.out;
      const len = Math.hypot(nx, ny, r.nz) || 1;
      pos.push(x, y, r.z);
      nor.push(nx / len, ny / len, r.nz / len);
      if (r.planar) uv.push(x * density, y * density);
      else uv.push(o.frac[j] * tilesAround, along * density);
    }
  }
  // Wind every triangle to agree with its vertex normals, so callers never think about ring order.
  const tri = (a, b, c) => {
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
    if (fx * fx + fy * fy + fz * fz < 1e-16) return; // collapsed (creases, cap centres)
    const facing =
      fx * (nor[a * 3] + nor[b * 3] + nor[c * 3]) +
      fy * (nor[a * 3 + 1] + nor[b * 3 + 1] + nor[c * 3 + 1]) +
      fz * (nor[a * 3 + 2] + nor[b * 3 + 2] + nor[c * 3 + 2]);
    if (facing >= 0) idx.push(a, b, c);
    else idx.push(a, c, b);
  };
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < n - 1; j++) {
      const a = i * n + j;
      const b = a + 1;
      const c = a + n + 1;
      const d = a + n;
      tri(a, b, c);
      tri(a, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Flat rounded-rectangle sheet facing +Z, UVs 0..1 across its bounding box (the door glass). */
export function sheet(rect, z, k = 8) {
  const o = outline(rect, k, 1);
  const pos = [rect.cx, rect.cy, z];
  const uv = [0.5, 0.5];
  const idx = [];
  for (let j = 0; j < o.count; j++) {
    const x = o.pts[j * 4];
    const y = o.pts[j * 4 + 1];
    pos.push(x, y, z);
    uv.push((x - rect.cx + rect.hw) / (2 * rect.hw), (y - rect.cy + rect.hh) / (2 * rect.hh));
    if (j > 0) idx.push(0, j, j + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * The dial: a turned steel knob with a smooth skirt and face (two lathes with real creases)
 * and a straight-knurled grip. The grip is flat-shaded V flutes: sharp facets are what make
 * knurling sparkle. Built around +Z, base at z = 0.
 */
export function knobParts({ flutes = 48, segments = 64 } = {}) {
  const turned = (profile) => new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z)), segments).rotateX(HALF_PI);
  const skirt = turned([
    [0.306, 0],
    [0.306, 0.016],
    [0.298, 0.03],
    [0.284, 0.037],
    [0.25, 0.04],
  ]);
  const face = turned([
    [0.246, 0.196],
    [0.24, 0.214],
    [0.226, 0.226],
    [0.205, 0.23],
    [0.12, 0.224],
    [0, 0.221],
  ]);

  const pos = [];
  const nor = [];
  const uv = [];
  const z0 = 0.04;
  const z1 = 0.196;
  const peak = 0.254;
  const valley = 0.24;
  const taper = 0.006; // the grip narrows slightly toward the face
  const P = (i, top) => {
    const a = (i / (flutes * 2)) * Math.PI * 2;
    const r = (i % 2 ? valley : peak) - (top ? taper : 0);
    return [Math.cos(a) * r, Math.sin(a) * r, top ? z1 : z0];
  };
  for (let i = 0; i < flutes * 2; i++) {
    const a = P(i, false);
    const b = P(i + 1, false);
    const c = P(i + 1, true);
    const d = P(i, true);
    // facet normal
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = d[0] - a[0];
    const vy = d[1] - a[1];
    const vz = d[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    for (const p of [a, b, c, a, c, d]) {
      pos.push(p[0], p[1], p[2]);
      nor.push(nx, ny, nz);
      uv.push(0, 0);
    }
  }
  const grip = new THREE.BufferGeometry();
  grip.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  grip.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  grip.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return { skirt, face, grip, faceZ: 0.2315, skirtZ: 0.041 };
}

/**
 * Collects parts into geometry and stamps each with its finish:
 *   color            albedo (linear)
 *   aSurf  (vec4)    metalness, roughness, clearcoat, ambient occlusion
 *   aGlow  (vec3)    how much the oven lamp's bounce lights it, how much the indicator lamp does,
 *                    and whether it is inside the cavity (shut away from the room's light)
 * paint = { color: '#hex', metal, rough, coat, ao, glow, lamp, inside }
 * shade(p, n, out) may adjust out.{r,g,b,ao,glow,lamp,inside} per vertex (baked light gradients).
 * Metal parts are kept apart, because steel reflects a different room from enamel: build() returns
 * { paint, steel }, two geometries with the same attributes (null where no part went). layer: 'steel'
 * puts a non-metal part on a steel mesh (the pointer inlaid in the knob turns with it).
 */
export function createPaintBuilder() {
  const layer = () => ({ pos: [], nor: [], uv: [], col: [], surf: [], glow: [], idx: [], count: 0 });
  const layers = { paint: layer(), steel: layer() };
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const nm = new THREE.Matrix3();
  const c = new THREE.Color();
  const out = { r: 0, g: 0, b: 0, ao: 1, glow: 0, lamp: 0, inside: 0 };

  const toGeometry = (L) => {
    if (!L.count) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(L.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(L.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(L.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(L.col, 3));
    g.setAttribute('aSurf', new THREE.Float32BufferAttribute(L.surf, 4));
    g.setAttribute('aGlow', new THREE.Float32BufferAttribute(L.glow, 3));
    g.setIndex(L.idx);
    return g;
  };

  return {
    /** Adds a geometry (consumed: it is disposed) with the given finish. */
    add(geometry, paint, { matrix = null, shade = null, uvScale = 1, layer = paint.metal ? 'steel' : 'paint' } = {}) {
      const L = layers[layer];
      const gp = geometry.attributes.position;
      const gn = geometry.attributes.normal;
      const gu = geometry.attributes.uv;
      c.set(paint.color);
      if (matrix) nm.getNormalMatrix(matrix);
      for (let i = 0; i < gp.count; i++) {
        p.fromBufferAttribute(gp, i);
        n.fromBufferAttribute(gn, i);
        if (matrix) {
          p.applyMatrix4(matrix);
          n.applyMatrix3(nm).normalize();
        }
        out.r = c.r;
        out.g = c.g;
        out.b = c.b;
        out.ao = paint.ao ?? 1;
        out.glow = paint.glow ?? 0;
        out.lamp = paint.lamp ?? 0;
        out.inside = paint.inside ?? 0;
        if (shade) shade(p, n, out);
        L.pos.push(p.x, p.y, p.z);
        L.nor.push(n.x, n.y, n.z);
        if (gu) L.uv.push(gu.getX(i) * uvScale, gu.getY(i) * uvScale);
        else L.uv.push(0, 0);
        L.col.push(out.r, out.g, out.b);
        L.surf.push(paint.metal ?? 0, paint.rough ?? 0.5, paint.coat ?? 0, out.ao);
        L.glow.push(out.glow, out.lamp, out.inside);
      }
      if (geometry.index) {
        const gi = geometry.index;
        for (let i = 0; i < gi.count; i++) L.idx.push(gi.getX(i) + L.count);
      } else {
        for (let i = 0; i < gp.count; i++) L.idx.push(i + L.count);
      }
      L.count += gp.count;
      geometry.dispose();
      return this;
    },

    build() {
      return { paint: toGeometry(layers.paint), steel: toGeometry(layers.steel) };
    },
  };
}
