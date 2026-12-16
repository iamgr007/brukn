// Geometry helpers for building props procedurally.

import * as THREE from '../three.js';

/**
 * Tube swept along a curve with a radius that can vary along its length and an
 * optional elliptical cross-section. Returns an indexed BufferGeometry with
 * position / normal / uv (u = around, v = along).
 *
 * opts.radius        number | (t) => number      radius at t in [0,1]
 * opts.squash        number | (t) => number      cross-section y-scale (1 = round, 0.5 = flat oval)
 * opts.segments      rings along the curve (default 48)
 * opts.radial        segments around (default 12)
 * opts.capStart/End  close the ends with a small rounded cap (default false)
 * opts.spaced        true = sample by arc length (even ring spacing), default true
 */
export function taperedTube(curve, opts = {}) {
  const segments = opts.segments ?? 48;
  const radial = opts.radial ?? 12;
  const radiusFn = typeof opts.radius === 'function' ? opts.radius : () => opts.radius ?? 0.05;
  const squashFn = typeof opts.squash === 'function' ? opts.squash : () => opts.squash ?? 1;
  const spaced = opts.spaced ?? true;

  const frames = curve.computeFrenetFrames(segments, false);
  const pos = [];
  const nor = [];
  const uv = [];
  const idx = [];
  const P = new THREE.Vector3();
  const N = new THREE.Vector3();

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    if (spaced) curve.getPointAt(t, P);
    else curve.getPoint(t, P);
    const r = radiusFn(t);
    const sq = squashFn(t);
    const n = frames.normals[i];
    const b = frames.binormals[i];
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a) * sq;
      N.set(ca * n.x + sa * b.x, ca * n.y + sa * b.y, ca * n.z + sa * b.z);
      pos.push(P.x + r * N.x, P.y + r * N.y, P.z + r * N.z);
      // normal of an ellipse: scale by inverse radii
      const nn = new THREE.Vector3(
        Math.cos(a) * n.x + (Math.sin(a) / Math.max(sq, 1e-3)) * b.x,
        Math.cos(a) * n.y + (Math.sin(a) / Math.max(sq, 1e-3)) * b.y,
        Math.cos(a) * n.z + (Math.sin(a) / Math.max(sq, 1e-3)) * b.z,
      ).normalize();
      nor.push(nn.x, nn.y, nn.z);
      uv.push(j / radial, t);
    }
  }
  const ring = radial + 1;
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * ring + j;
      const b = (i + 1) * ring + j;
      const c = (i + 1) * ring + j + 1;
      const d = i * ring + j + 1;
      idx.push(a, d, b, b, d, c);
    }
  }

  const addCap = (atEnd) => {
    const i = atEnd ? segments : 0;
    const t = atEnd ? 1 : 0;
    if (spaced) curve.getPointAt(t, P);
    else curve.getPoint(t, P);
    const tan = frames.tangents[i].clone().multiplyScalar(atEnd ? 1 : -1);
    const r = radiusFn(t);
    // dome tip slightly beyond the end
    const tip = P.clone().addScaledVector(tan, r * 0.6);
    const tipIndex = pos.length / 3;
    pos.push(tip.x, tip.y, tip.z);
    nor.push(tan.x, tan.y, tan.z);
    uv.push(0.5, t);
    const base = i * ring;
    for (let j = 0; j < radial; j++) {
      if (atEnd) idx.push(base + j, tipIndex, base + j + 1);
      else idx.push(base + j, base + j + 1, tipIndex);
    }
  };
  if (opts.capStart) addCap(false);
  if (opts.capEnd) addCap(true);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  if (opts.capStart || opts.capEnd || typeof opts.radius === 'function') g.computeVertexNormals();
  return g;
}

/**
 * Lathe from a list of [radius, y] pairs. If smooth > 0 the profile is first
 * resampled along a spline with that many points (keeps silhouettes round).
 * Normals come from LatheGeometry (smooth across the profile). Use `creases`
 * (array of profile indices in the ORIGINAL list) by duplicating those points
 * in the list yourself if you need a hard edge.
 */
export function lathe(profile, { segments = 64, smooth = 0, phiStart = 0, phiLength = Math.PI * 2 } = {}) {
  let pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0), y));
  if (smooth > 0) {
    const spline = new THREE.SplineCurve(pts);
    pts = spline.getPoints(smooth);
    for (const p of pts) p.x = Math.max(p.x, 0);
  }
  return new THREE.LatheGeometry(pts, segments, phiStart, phiLength);
}

/** Box with rounded edges and corners. s = segments per rounded edge. */
export function roundedBox(w, h, d, r = 0.1, s = 4) {
  r = Math.min(r, w / 2, h / 2, d / 2);
  const seg = Math.max(2, s * 2 + 1);
  const g = new THREE.BoxGeometry(w, h, d, seg, seg, seg);
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const v = new THREE.Vector3();
  const inner = new THREE.Vector3(w / 2 - r, h / 2 - r, d / 2 - r);
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    c.set(
      Math.max(-inner.x, Math.min(inner.x, v.x)),
      Math.max(-inner.y, Math.min(inner.y, v.y)),
      Math.max(-inner.z, Math.min(inner.z, v.z)),
    );
    n.subVectors(v, c);
    if (n.lengthSq() < 1e-12) {
      n.fromBufferAttribute(nor, i);
    } else {
      n.normalize();
    }
    pos.setXYZ(i, c.x + n.x * r, c.y + n.y * r, c.z + n.z * r);
    nor.setXYZ(i, n.x, n.y, n.z);
  }
  pos.needsUpdate = true;
  nor.needsUpdate = true;
  return g;
}

/**
 * Minimal merge of BufferGeometries that share the same attributes
 * (position, normal, uv). Handles indexed and non-indexed input.
 * Each entry may be a geometry or { geometry, matrix } to bake a transform.
 */
export function mergeGeometries(list) {
  const pos = [];
  const nor = [];
  const uv = [];
  const idx = [];
  let offset = 0;
  const nm = new THREE.Matrix3();
  const v = new THREE.Vector3();
  for (const item of list) {
    const g = item.geometry ? item.geometry : item;
    const m = item.matrix || null;
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const t = g.attributes.uv;
    if (m) nm.getNormalMatrix(m);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      if (m) v.applyMatrix4(m);
      pos.push(v.x, v.y, v.z);
      if (n) {
        v.fromBufferAttribute(n, i);
        if (m) v.applyMatrix3(nm).normalize();
        nor.push(v.x, v.y, v.z);
      } else {
        nor.push(0, 1, 0);
      }
      if (t) uv.push(t.getX(i), t.getY(i));
      else uv.push(0, 0);
    }
    if (g.index) {
      const ia = g.index;
      for (let i = 0; i < ia.count; i++) idx.push(ia.getX(i) + offset);
    } else {
      for (let i = 0; i < p.count; i++) idx.push(i + offset);
    }
    offset += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(idx);
  return out;
}

/**
 * Push vertices along their normals by fn(position, normal, uv, index) and
 * rebuild normals. Mutates and returns the geometry.
 */
export function displace(geometry, fn, { recomputeNormals = true } = {}) {
  const pos = geometry.attributes.position;
  const nor = geometry.attributes.normal;
  const uv = geometry.attributes.uv;
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const t = new THREE.Vector2();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(nor, i);
    if (uv) t.fromBufferAttribute(uv, i);
    const d = fn(p, n, t, i);
    pos.setXYZ(i, p.x + n.x * d, p.y + n.y * d, p.z + n.z * d);
  }
  pos.needsUpdate = true;
  if (recomputeNormals) geometry.computeVertexNormals();
  return geometry;
}

/** Dispose a whole object tree (geometries, materials, textures). */
export function disposeTree(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      for (const k in m) {
        const val = m[k];
        if (val && val.isTexture) val.dispose();
      }
      if (m.uniforms) {
        for (const k in m.uniforms) {
          const val = m.uniforms[k] && m.uniforms[k].value;
          if (val && val.isTexture) val.dispose();
        }
      }
      m.dispose();
    }
  });
}
