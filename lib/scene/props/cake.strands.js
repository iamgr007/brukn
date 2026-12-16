// Molten strands between the lifted chunk and the pool, their snapped stubs and
// the drips that fall from them. One mesh, one dynamic buffer: every piece is a
// short tube whose rings are rewritten each frame from (dig, time), so the whole
// thing is stateless and scrubs both ways.
//
// A strand is a cubic curve that leaves the chunk falling straight down (the
// chocolate drips off the underside), runs slanted where it is stretched, and
// stands up out of the pool on its meniscus: that S is what reads as viscous.

import * as THREE from '../three.js';
import { clamp, lerp, smoothstep, fract, TAU } from '../core/math.js';

const RINGS = 24; // rings per piece
const RAD = 12; // vertices around a ring
const L0 = 0.06; // length at which a strand has its rest radius; beyond it r ~ 1/sqrt(length)
const GRAVITY = 7; // units/s^2 for a falling drip: slowed, thick chocolate reads better than real time
export const LOOP = 12; // seconds; every period below divides it, so the idle life loops seamlessly

/**
 * Strand table, in the wedge's own axes from the crater's middle (a = along the
 * wedge, toward the camera; b = across it, toward the fork's handle).
 * a,b: where it leaves the chunk's underside. fa,fb: its foot in the pool.
 * r0: rest radius. snap: the dig value at which it breaks (0 = never).
 * neck: where along its length it breaks. stub: length of the stub left hanging.
 * bead / drip: periods in seconds (0 = none), with a phase offset.
 * letGo: the carry value at which it breaks when the bite is taken away (see cake.js).
 */
export const STRANDS = [
  { a: 0.03, b: -0.04, fa: 0.02, fb: -0.07, r0: 0.03, snap: 0, neck: 0.5, stub: 0.07, bead: 6, drip: 0, phase: 0.1, letGo: 0.06 },
  { a: 0.11, b: 0.03, fa: 0.08, fb: -0.01, r0: 0.016, snap: 0, neck: 0.5, stub: 0.06, bead: 4, drip: 0, phase: 0.55, letGo: 0.035 },
  { a: -0.07, b: -0.02, fa: -0.06, fb: -0.05, r0: 0.011, snap: 0.57, neck: 0.42, stub: 0.05, bead: 0, drip: 3, phase: 0.3, letGo: 0.02 },
  { a: -0.01, b: 0.07, fa: -0.02, fb: 0.02, r0: 0.012, snap: 0.66, neck: 0.55, stub: 0.085, bead: 0, drip: 2.4, phase: 0.75, letGo: 0.02 },
  { a: 0.09, b: -0.07, fa: 0.07, fb: -0.1, r0: 0.02, snap: 0.76, neck: 0.46, stub: 0.065, bead: 0, drip: 4, phase: 0.05, letGo: 0.03 },
  { a: 0.15, b: -0.01, fa: 0.13, fb: -0.04, r0: 0.009, snap: 0.88, neck: 0.6, stub: 0.06, bead: 3, drip: 0, phase: 0.4, letGo: 0.02 },
];

const PIECES = STRANDS.length * 2 + STRANDS.filter((s) => s.drip > 0).length;

/** A soft elastic settle: 1 at x = 0, small overshoot below 0, then rest at 0. */
function recoil(x, span) {
  const t = x / span;
  return Math.exp(-3.2 * t) * Math.cos(5.2 * t);
}

export function createStrands({ material, anchors, feet, poolHeight }) {
  const vertCount = PIECES * RINGS * RAD;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const indices = new Uint16Array(PIECES * (RINGS - 1) * RAD * 6);
  let q = 0;
  for (let p = 0; p < PIECES; p++) {
    const base = p * RINGS * RAD;
    for (let k = 0; k < RINGS - 1; k++) {
      for (let j = 0; j < RAD; j++) {
        const a = base + k * RAD + j;
        const b = base + k * RAD + ((j + 1) % RAD);
        const c = a + RAD;
        const d = b + RAD;
        indices[q++] = a;
        indices[q++] = b;
        indices[q++] = c;
        indices[q++] = b;
        indices[q++] = d;
        indices[q++] = c;
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  const norAttr = new THREE.BufferAttribute(normals, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('normal', norAttr);
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'cake-strands';
  mesh.frustumCulled = false; // rewritten every frame; bounds would be stale
  mesh.receiveShadow = true;

  // Ring parameters: denser toward both ends, where the flares and the bulbs are.
  const ts = new Float32Array(RINGS);
  for (let k = 0; k < RINGS; k++) {
    const u = k / (RINGS - 1);
    ts[k] = lerp(u, 0.5 - 0.5 * Math.cos(Math.PI * u), 0.75);
  }
  const radii = new Float32Array(RINGS);
  const ringCos = new Float32Array(RAD);
  const ringSin = new Float32Array(RAD);
  for (let j = 0; j < RAD; j++) {
    ringCos[j] = Math.cos((j / RAD) * TAU);
    ringSin[j] = Math.sin((j / RAD) * TAU);
  }

  // Scratch (no per-frame allocation).
  const A = new THREE.Vector3();
  const B = new THREE.Vector3();
  const C1 = new THREE.Vector3();
  const C2 = new THREE.Vector3();
  const N = new THREE.Vector3();
  const T = new THREE.Vector3();
  const U = new THREE.Vector3();
  const W = new THREE.Vector3();
  const P = new THREE.Vector3();
  const tip = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);

  const bez = (p0, p1, p2, p3, t, out) => {
    const s = 1 - t;
    const a = s * s * s;
    const b = 3 * s * s * t;
    const c = 3 * s * t * t;
    const d = t * t * t;
    return out.set(a * p0.x + b * p1.x + c * p2.x + d * p3.x, a * p0.y + b * p1.y + c * p2.y + d * p3.y, a * p0.z + b * p1.z + c * p2.z + d * p3.z);
  };
  const bezTangent = (p0, p1, p2, p3, t, out) => {
    const s = 1 - t;
    const a = 3 * s * s;
    const b = 6 * s * t;
    const c = 3 * t * t;
    return out.set(
      a * (p1.x - p0.x) + b * (p2.x - p1.x) + c * (p3.x - p2.x),
      a * (p1.y - p0.y) + b * (p2.y - p1.y) + c * (p3.y - p2.y),
      a * (p1.z - p0.z) + b * (p2.z - p1.z) + c * (p3.z - p2.z),
    );
  };

  /** Write one tube along the cubic p0 -> p1 -> p2 -> p3 using radii[] at ts[]. */
  function writePiece(piece, p0, p1, p2, p3) {
    // One binormal for the whole piece (the curve is nearly planar), so the tube never twists.
    W.subVectors(p3, p0);
    N.crossVectors(W, UP);
    if (N.lengthSq() < 1e-8) N.set(1, 0, 0);
    N.normalize();
    let o = piece * RINGS * RAD * 3;
    for (let k = 0; k < RINGS; k++) {
      const t = ts[k];
      bez(p0, p1, p2, p3, t, P);
      bezTangent(p0, p1, p2, p3, t, T);
      const speed = T.length() || 1e-6;
      T.multiplyScalar(1 / speed);
      U.crossVectors(N, T).normalize(); // in-plane normal
      W.crossVectors(T, U); // the binormal, made square to this ring's tangent
      const r = radii[k];
      // slope of the radius along the tube tilts the shading normal (flares, beads, bulbs)
      const k0 = Math.max(0, k - 1);
      const k1 = Math.min(RINGS - 1, k + 1);
      const slope = clamp((radii[k1] - radii[k0]) / Math.max(1e-5, (ts[k1] - ts[k0]) * speed), -4, 4);
      const inv = 1 / Math.sqrt(1 + slope * slope);
      for (let j = 0; j < RAD; j++) {
        const cx = ringCos[j] * U.x + ringSin[j] * W.x;
        const cy = ringCos[j] * U.y + ringSin[j] * W.y;
        const cz = ringCos[j] * U.z + ringSin[j] * W.z;
        positions[o] = P.x + cx * r;
        positions[o + 1] = P.y + cy * r;
        positions[o + 2] = P.z + cz * r;
        normals[o] = (cx - T.x * slope) * inv;
        normals[o + 1] = (cy - T.y * slope) * inv;
        normals[o + 2] = (cz - T.z * slope) * inv;
        o += 3;
      }
    }
  }

  /** A straight vertical-ish piece from a to b (stubs and drops). */
  function writeStraight(piece, a, b) {
    C1.lerpVectors(a, b, 1 / 3);
    C2.lerpVectors(a, b, 2 / 3);
    writePiece(piece, a, C1, C2, b);
  }

  function hidePiece(piece) {
    const o = piece * RINGS * RAD * 3;
    positions.fill(0, o, o + RINGS * RAD * 3);
  }

  /** A hanging stub or a falling drop: a thread that swells into a round bulb at its free end. */
  function bulbRadii(len, threadR, flareR, bulbR) {
    const bulbT = 1 - Math.min(0.9, bulbR / Math.max(len, 1e-4));
    for (let k = 0; k < RINGS; k++) {
      const t = ts[k];
      const s = t * len;
      let r = threadR * (1 - 0.35 * t) + flareR * Math.exp(-s / 0.016);
      const d = (t - bulbT) * len;
      if (d > -bulbR) {
        // teardrop: long shoulder above the centre, round below it
        const up = d < 0 ? d / 1.8 : d;
        r = Math.max(r * (d < 0 ? 1 : 0), Math.sqrt(Math.max(0, bulbR * bulbR - up * up)));
      }
      radii[k] = t >= 1 ? 0 : r;
    }
  }

  // Idle impacts for the pool: [x, z, age in seconds, strength] per dripping stub.
  const dripCount = STRANDS.filter((s) => s.drip > 0).length;
  const impacts = new Float32Array(dripCount * 4);

  /** dig 0..1, time in seconds, ooze 0..1, chunk = the chunk's rigid transform (Matrix4), carry 0..1. */
  function update(dig, time, ooze, chunk, carry) {
    const lt = time % LOOP;
    let dripIndex = 0;
    for (let i = 0; i < STRANDS.length; i++) {
      const s = STRANDS[i];
      const pieceUp = i * 2;
      const pieceDown = i * 2 + 1;
      const pieceDrop = STRANDS.length * 2 + dripIndex;

      A.copy(anchors[i]).applyMatrix4(chunk);
      B.set(feet[i].x, 0, feet[i].z);
      B.y = poolHeight(B.x, B.z);
      const dy = A.y - B.y;
      const horiz = Math.hypot(A.x - B.x, A.z - B.z);
      const len = Math.hypot(dy, horiz);
      // nothing to draw until the chunk has actually left the pool
      const born = smoothstep(0.012, 0.05, dy);

      // A slight sway keeps it alive; each strand also bows its own way, like something pulled, not ruled.
      const sway = 0.006 * ooze * Math.sin(TAU * (lt / 4 + s.phase));
      const sway2 = 0.004 * ooze * Math.sin(TAU * (lt / 6 + s.phase * 1.7));
      const bow = (((i * 7) % 5) - 2) * 0.03 * len;
      // falls straight off the chunk, sags where it is stretched sideways, stands up out of the pool
      C1.set(A.x + sway + bow * 0.4, A.y - 0.36 * dy - 0.12 * horiz, A.z + sway2 - bow * 0.3);
      C2.set(B.x + bow * 0.5 + sway * 0.5, B.y + 0.22 * dy - 0.05 * horiz, B.z + bow * 0.4 + sway2 * 0.5);

      const rm = s.r0 * Math.sqrt(L0 / Math.max(len, L0));
      // how far past its break it is, in dig units: broken by the pull, or by the bite being carried off
      const x = Math.max(s.snap > 0 ? dig - s.snap : -1, carry > 0 ? carry - s.letGo : -1);

      if (x <= 0) {
        // --- whole strand
        const necking = s.snap > 0 || carry > 0 ? smoothstep(-0.07, 0, x) ** 2 : 0;
        const beadT = s.bead > 0 ? fract(lt / s.bead + s.phase) : -1;
        for (let k = 0; k < RINGS; k++) {
          const t = ts[k];
          // long, slow tapers from both ends to a thin waist: that is what reads as viscous
          let r = rm * (0.5 + 2.6 * (1 - t) ** 3 + 1.4 * t ** 6) * (1 + 0.16 * Math.sin(t * 8 + i * 2.1) + 0.08 * Math.sin(t * 19 + i * 5.3));
          r += s.r0 * 0.55 * Math.exp((-t * len) / 0.014); // the chocolate gathers where it leaves the chunk
          r += s.r0 * 0.6 * Math.exp((-(1 - t) * len) / 0.012); // meniscus where it meets the pool
          if (beadT >= 0) {
            const e = (t - lerp(0.08, 0.92, beadT)) / 0.07;
            r += rm * 0.95 * ooze * Math.sin(Math.PI * beadT) ** 0.6 * Math.exp(-e * e);
          }
          if (necking > 0) {
            const e = (t - s.neck) / 0.2;
            r *= 1 - 0.92 * necking * Math.exp(-e * e);
          }
          radii[k] = r * born;
        }
        writePiece(pieceUp, A, C1, C2, B);
        hidePiece(pieceDown);
        if (s.drip > 0) hidePiece(pieceDrop);
        feet[i].pull = born * (1 - necking);
        feet[i].ripple = -1;
      } else {
        // --- snapped: a stub under the chunk, a remnant sinking into the pool
        const e = recoil(x, 0.07);
        bez(A, C1, C2, B, s.neck, P); // where it broke

        // Idle drip cycle on this stub.
        let swell = 0;
        let stretch = 0;
        let dropY = -1;
        let dropR = 0;
        const settled = smoothstep(0.05, 0.1, x) * ooze * (1 - smoothstep(0, 0.06, carry));
        if (s.drip > 0) {
          const p = fract(lt / s.drip + s.phase);
          const grow = smoothstep(0, 0.55, p);
          const letGo = smoothstep(0.55, 0.68, p);
          swell = (grow * 0.55 - letGo * 0.85 + smoothstep(0.68, 1, p) * 0.3) * settled;
          stretch = (grow * 0.3 + letGo * 0.5 - smoothstep(0.68, 0.8, p) * 0.8) * settled;
          if (p > 0.6 && settled > 0.05) {
            const fall = (p - 0.6) * s.drip;
            dropY = 0.5 * GRAVITY * fall * fall;
            dropR = s.r0 * 0.62 * settled;
          }
        }

        const stubLen = s.stub * (1 + stretch);
        tip.set(A.x, A.y - stubLen, A.z).lerp(P, e);
        const upLen = tip.distanceTo(A);
        C1.lerpVectors(A, tip, 1 / 3);
        C2.lerpVectors(A, tip, 2 / 3);
        C1.x += sway * 0.3;
        C2.x += sway * 0.5;
        C2.z += sway2 * 0.5;
        bulbRadii(upLen, s.r0 * 0.3, s.r0 * 1.1, s.r0 * (0.62 + 0.3 * (1 - Math.abs(e))) * (1 + swell));
        for (let k = 0; k < RINGS; k++) radii[k] *= born;
        writePiece(pieceUp, A, C1, C2, tip);

        // lower remnant: collapses into the pool, fast
        const sink = Math.exp(-x / 0.03);
        if (sink > 0.03) {
          tip.copy(B).lerp(P, sink * (0.55 + 0.45 * e));
          const downLen = tip.distanceTo(B);
          for (let k = 0; k < RINGS; k++) {
            const t = ts[k];
            radii[k] = t >= 1 ? 0 : (rm * 1.2 + s.r0 * 1.9 * Math.exp((-t * downLen) / 0.03)) * Math.sqrt(1 - t * t) * sink ** 0.35;
          }
          writeStraight(pieceDown, B, tip);
        } else hidePiece(pieceDown);
        feet[i].pull = sink * 0.6;
        feet[i].ripple = x;

        if (s.drip > 0) {
          const o = dripIndex * 4;
          const top = A.y - s.stub * 1.5;
          const floor = poolHeight(A.x, A.z);
          // where the last drop landed and how long ago (this cycle's, or the one before): the ring never pops
          const fallTime = Math.sqrt((2 * Math.max(0, top - floor)) / GRAVITY);
          let age = (fract(lt / s.drip + s.phase) - 0.6) * s.drip - fallTime;
          if (age < 0) age += s.drip;
          impacts[o] = A.x;
          impacts[o + 1] = A.z;
          impacts[o + 2] = age;
          impacts[o + 3] = settled;
          if (dropR > 0 && top - dropY > floor) {
            // the falling drop, stretched a little by its own speed
            const y = top - dropY;
            const tail = dropR * (2.4 + Math.min(2, dropY * 14));
            A.set(A.x, y + tail, A.z);
            tip.set(A.x, y - dropR, A.z);
            bulbRadii(tail + dropR, 0, 0, dropR);
            radii[0] = 0;
            writeStraight(pieceDrop, A, tip);
          } else hidePiece(pieceDrop);
        }
      }
      if (s.drip > 0) dripIndex++;
    }
    posAttr.needsUpdate = true;
    norAttr.needsUpdate = true;
  }

  return { mesh, update, impacts, triangles: indices.length / 3 };
}
