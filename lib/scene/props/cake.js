// The baked mug cake, and the money shot: a fork lifting a chunk on molten strands.
//
// Origin: the mug's origin (centre of its base); the cake fits the mug in dims.js.
// At rise = 0 and crust = 0 it is the shared "stirred batter": a flat glossy disc
// at MUG.fillY with a meniscus, so swapping it for the batter prop is invisible.
//
// One polar grid is the whole top surface. Its pole is the middle of the crater
// the fork leaves (the film dives into that crater), so the chunk is simply the
// grid's inner rings and its torn outline is one ring; the outer rings run from
// that outline to the rim, spaced evenly along the settled dome's profile. Every
// vertex's place on the settled dome is fixed at load and the profile is linear in
// a handful of rise-dependent numbers, so morphing it is a cheap pass over
// precomputed factors, done only when rise or the fork's press changes.
//
// The fork itself is another prop: attach it to anchors.fork.

import * as THREE from '../three.js';
import { clamp, lerp, smoothstep, ease, noise2, fbm2, hash2, TAU, DEG } from '../core/math.js';
import { disposeTree } from '../core/geo.js';
import { MUG, mugInnerRadius } from './dims.js';
import { MOLTEN_BODY, UV_RADIUS, bindRoom, createCakeTextures, createCrustMaterial, createCrumbMaterial, createMoltenMaterial, roomUniforms } from './cake.look.js';
import { STRANDS, LOOP, createStrands } from './cake.strands.js';
import { createPool, POOL_FEET, POOL_IMPACTS } from './cake.pool.js';

// ------------------------------------------------------------ the grid ------
const NR = 72; // rings: 0 is the crater's middle, I1 the chunk's outline, I_EQ the widest point, the rest curl under
const NS = 180; // columns around the crater's middle
const I1 = 22;
const I_EQ = 67;
const COUNT = (NR + 1) * NS;
const R_WALL = mugInnerRadius(MUG.fillY);
const R_REST = R_WALL + 0.004; // the surface ends inside the ceramic, so no gap can show
const R_TUCK = R_WALL + 0.002;
const MENISCUS = 0.012; // shared with the batter prop
const MENISCUS_LENGTH = 0.018;
const MUSHROOM = 0.018; // how far the settled top spreads over the lip
const RE1 = R_REST + MUSHROOM; // radius of the widest ring on the settled cake

// The chunk: a rounded, torn wedge around the crater's middle, which sits a touch toward the camera.
const WEDGE_AZ = 12; // its long axis, degrees from +Z toward +X
const DX = Math.sin(WEDGE_AZ * DEG);
const DZ = Math.cos(WEDGE_AZ * DEG);
const KX = DZ; // across the wedge
const KZ = -DX;
const C0X = 0.01;
const C0Z = 0.02;
const EGG = { front: 0.2, back: 0.165, wFront: 0.15, wBack: 0.11 };
const TEAR = 11; // straight runs in the torn outline
const UNDER = [0, 4, 8, 12, 16, 19, I1]; // rings of the chunk's underside
const WALL_ROWS = 8; // crater wall, crust edge down to below the pool
const SIDE_ROWS = 7; // chunk's torn sides
const WALL_DEPTH = 0.22;
const SLOPE = 0.12; // torn faces lean in a little as they go down

// The fork: it arrives from the upper right, tines pointing down and to the left into the chunk.
const FORK_AZ = 100; // heading of the handle over the table, degrees from +Z toward +X
const FORK_PITCH = 50 * DEG; // handle above horizontal on arrival
const HX = Math.sin(FORK_AZ * DEG);
const HZ = Math.cos(FORK_AZ * DEG);
const TIPS_X = C0X - 0.03 * HX; // where the tips end up: a little short of the middle, under the crust
const TIPS_Z = C0Z - 0.03 * HZ;
const TINE_SINK = 0.11;
const TINE_HOVER = 0.05;
const TINES = [-0.09, -0.03, 0.03, 0.09];

// The pull.
const HINGE_AZ = 12; // where the chunk tears free last, degrees around the crater's middle: its front, so the crust turns to the camera
const TILT = 25 * DEG;
const TILT_BREAK = 6 * DEG; // how far it levers while the crust is still tearing
const LIFT = 0.34;
const SLIDE = 0.26; // and toward the handle, far enough to clear the camera's dive into the pool
const CARRY = 3.5; // how far the bite travels up the fork's handle when it is taken away
// The molten middle wells up into the hole but stays a few millimetres under its lowest lip, so the torn
// wall shows above it, and it bulges: a flat brimming pool mirrors the studio's back window as one milky sheet.
const POOL_BELOW = 0.03;
const WELL_DOME = 0.024;

/** Area-weighted vertex normals into `nor`, without allocating (computeVertexNormals makes vectors per call). */
function smoothNormals(pos, idx, nor) {
  nor.fill(0);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3;
    const b = idx[t + 1] * 3;
    const c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a];
    const uy = pos[b + 1] - pos[a + 1];
    const uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a];
    const vy = pos[c + 1] - pos[a + 1];
    const vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    nor[a] += nx;
    nor[a + 1] += ny;
    nor[a + 2] += nz;
    nor[b] += nx;
    nor[b + 1] += ny;
    nor[b + 2] += nz;
    nor[c] += nx;
    nor[c + 1] += ny;
    nor[c + 2] += nz;
  }
  for (let o = 0; o < nor.length; o += 3) {
    const l = Math.hypot(nor[o], nor[o + 1], nor[o + 2]) || 1;
    nor[o] /= l;
    nor[o + 1] /= l;
    nor[o + 2] /= l;
  }
}

const smin = (a, b, k) => {
  const h = clamp(0.5 + (0.5 * (b - a)) / k);
  return lerp(b, a, h) - k * h * (1 - h);
};

/** Top-surface profile at parameter tau (0 axis .. 1 widest point): radial and height factors. */
function profile(tau, out) {
  const phi = (Math.PI / 2) * Math.pow(clamp(tau), 1.2);
  out.q = Math.pow(Math.sin(phi), 0.72);
  out.c = Math.pow(Math.max(0, Math.cos(phi)), 0.9);
  return out;
}

/** The rise-dependent numbers that shape the whole surface. */
function shapeAt(rise, out) {
  const peak = MUG.fillY + (MUG.domeY - MUG.fillY) * rise;
  // the widest ring climbs the wall, then comes to rest just above the lip
  out.yEq = smin(MUG.fillY + 0.4 * rise, 0.978 + 0.05 * (rise - 1), 0.03);
  out.h = peak - out.yEq;
  out.mu = smoothstep(0.86, 1, rise); // how far the top has mushroomed over the lip
  out.re = R_REST + out.mu * MUSHROOM + (Math.max(0, rise - 1) / 0.15) * 0.004;
  out.men = MENISCUS * (1 - smoothstep(0, 0.25, rise));
  out.drop = lerp(0.012, out.yEq - 0.948, out.mu);
  return out;
}

/** Distance from the crater's middle to its torn outline (settled cake), theta from +Z toward +X. */
function outlineRadius(theta) {
  const sx = Math.sin(theta);
  const sz = Math.cos(theta);
  const ca = sx * DX + sz * DZ;
  const sb = sx * KX + sz * KZ;
  const f = 0.5 + 0.5 * ca;
  const r = 1 / Math.hypot(ca / lerp(EGG.back, EGG.front, f), sb / lerp(EGG.wBack, EGG.wFront, f));
  // a tear: straight runs with a change of heading at each lattice point, and a slow wander
  const x = (((theta / TAU) % 1) + 1) % 1 * TEAR;
  const k = Math.floor(x);
  const kink = lerp(hash2(k % TEAR, 3, 71), hash2((k + 1) % TEAR, 3, 71), x - k) * 2 - 1;
  const wander = noise2(Math.cos(theta) * 2.2 + 3, Math.sin(theta) * 2.2 + 5, 72) - 0.5;
  return r * (1 + 0.075 * kink + 0.09 * wander);
}

export function create(ctx) {
  const group = new THREE.Group();
  group.name = 'cake';

  // ------------------------------------------------------- profile tables ---
  const pr = { q: 0, c: 0 };
  const sh = { yEq: 0, h: 0, mu: 0, re: 0, men: 0, drop: 0 };
  const sh1 = shapeAt(1, { yEq: 0, h: 0, mu: 0, re: 0, men: 0, drop: 0 });
  const TN = 2048;
  const qTab = new Float32Array(TN + 1);
  const cTab = new Float32Array(TN + 1);
  const arcTab = new Float32Array(TN + 1);
  for (let k = 0; k <= TN; k++) {
    profile(k / TN, pr);
    qTab[k] = pr.q;
    cTab[k] = pr.c;
    if (k > 0) arcTab[k] = arcTab[k - 1] + Math.hypot(RE1 * (qTab[k] - qTab[k - 1]), sh1.h * (cTab[k] - cTab[k - 1]));
  }
  const ARC_MAX = arcTab[TN];
  const CURL = 0.036; // length of the curl under the muffin top
  const arcTotal = ARC_MAX + CURL;
  // monotonic table lookups: value -> tau, and tau -> value
  const invert = (tab, value) => {
    let lo = 0;
    let hi = TN;
    if (value <= tab[0]) return 0;
    if (value >= tab[TN]) return 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (tab[mid] < value) lo = mid;
      else hi = mid;
    }
    return (lo + (value - tab[lo]) / (tab[hi] - tab[lo] || 1)) / TN;
  };
  const lookup = (tab, tau) => {
    const f = clamp(tau) * TN;
    const k = Math.min(TN - 1, Math.floor(f));
    return lerp(tab[k], tab[k + 1], f - k);
  };

  // --------------------------------------------------- static per-vertex data
  const ux = new Float32Array(COUNT); // place on the settled cake, in units of its widest radius
  const uz = new Float32Array(COUNT);
  const sT = new Float32Array(COUNT); // direction from the axis
  const cT = new Float32Array(COUNT);
  const qF = new Float32Array(COUNT); // radial factor
  const hF = new Float32Array(COUNT); // height factor
  const und = new Float32Array(COUNT); // 0 on top, 0..1 along the curl
  const rimN = new Float32Array(COUNT); // how unevenly the top mushrooms
  const menE = new Float32Array(COUNT);
  const dentW = new Float32Array(COUNT);
  const uvs = new Float32Array(COUNT * 2);
  const pos = new Float32Array(COUNT * 3);
  const nor = new Float32Array(COUNT * 3);

  const c0x = C0X / RE1;
  const c0z = C0Z / RE1;
  const c0sq = c0x * c0x + c0z * c0z;
  for (let j = 0; j < NS; j++) {
    const th = (j / NS) * TAU;
    const dx = Math.sin(th);
    const dz = Math.cos(th);
    // a crumbly edge: every column of the outline is nudged a little
    const sOut = (outlineRadius(th) + 0.0028 * (hash2(j, 0, 73) * 2 - 1)) / RE1;
    const cd = c0x * dx + c0z * dz;
    const arcOut = lookup(arcTab, invert(qTab, Math.hypot(c0x + sOut * dx, c0z + sOut * dz)));
    for (let i = 0; i <= NR; i++) {
      let s;
      if (i <= I1) s = sOut * Math.pow(i / I1, 0.85);
      else if (i <= I_EQ) {
        // even steps along the dome's profile, so the shoulder gets its share of rings
        const rho = lookup(qTab, invert(arcTab, lerp(arcOut, ARC_MAX, (i - I1) / (I_EQ - I1))));
        s = -cd + Math.sqrt(Math.max(0, cd * cd - c0sq + rho * rho));
      } else s = -cd + Math.sqrt(cd * cd - c0sq + 1);
      const v = i * NS + j;
      ux[v] = c0x + s * dx;
      uz[v] = c0z + s * dz;
    }
  }

  let shapeMax = 0;
  for (let i = 0; i <= NR; i++) {
    for (let j = 0; j < NS; j++) {
      const v = i * NS + j;
      const rho = Math.hypot(ux[v], uz[v]);
      sT[v] = rho > 1e-6 ? ux[v] / rho : 0;
      cT[v] = rho > 1e-6 ? uz[v] / rho : 1;
      rimN[v] = (fbm2(1.7 * sT[v] + 5, 1.7 * cT[v] + 9, 2, 91) - 0.5) * 2;
      let rhoUv;
      if (i <= I_EQ) {
        const tau = invert(qTab, rho);
        qF[v] = rho;
        const x1 = RE1 * ux[v];
        const z1 = RE1 * uz[v];
        // Real mug cakes are not hemispheres: lumps, a peak pushed off-centre, a slight sag in the wet middle.
        const lumps = (fbm2(x1 * 4.2 + 11.3, z1 * 4.2 + 4.1, 3, 77) - 0.5) * 0.44;
        const skew = (0.11 * (-0.6 * x1 - 0.8 * z1)) / 0.4;
        const sag = -0.05 * Math.exp(-(x1 * x1 + z1 * z1) / (0.12 * 0.12));
        hF[v] = lookup(cTab, tau) + (lumps + skew + sag) * (1 - Math.pow(tau, 2.6));
        shapeMax = Math.max(shapeMax, hF[v]);
        menE[v] = Math.exp((R_REST * rho - R_WALL) / MENISCUS_LENGTH);
        rhoUv = lookup(arcTab, tau) / arcTotal;
      } else {
        und[v] = (i - I_EQ) / (NR - I_EQ);
        rhoUv = (ARC_MAX + und[v] * CURL) / arcTotal;
      }
      uvs[v * 2] = 0.5 + UV_RADIUS * rhoUv * sT[v];
      uvs[v * 2 + 1] = 0.5 + UV_RADIUS * rhoUv * cT[v];
    }
  }
  for (let v = 0; v < COUNT; v++) hF[v] /= shapeMax; // so the highest point is exactly the asked-for peak

  // The fork's frame at rest: +Y up the handle, +Z the food side, +X across the tines.
  const forkY = new THREE.Vector3(Math.cos(FORK_PITCH) * HX, Math.sin(FORK_PITCH), Math.cos(FORK_PITCH) * HZ);
  const forkZ = new THREE.Vector3(-Math.sin(FORK_PITCH) * HX, Math.cos(FORK_PITCH), -Math.sin(FORK_PITCH) * HZ);
  const forkX = new THREE.Vector3(-HZ, 0, HX);
  const forkQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(forkX, forkY, forkZ));
  // Where the tines go through the crust: the crust dimples there as they press in.
  const entryRun = TINE_SINK / Math.tan(FORK_PITCH);
  const entryX = TIPS_X + entryRun * HX;
  const entryZ = TIPS_Z + entryRun * HZ;
  for (let v = 0; v < NS * (I_EQ + 1); v++) {
    const x = RE1 * ux[v];
    const z = RE1 * uz[v];
    const along = (x - entryX) * forkX.x + (z - entryZ) * forkX.z;
    const toward = (x - entryX) * HX + (z - entryZ) * HZ;
    const a = clamp(along, -0.1, 0.1);
    const dLine = Math.hypot(along - a, toward);
    let w = 0.014 * Math.exp(-(dLine * dLine) / (0.05 * 0.05));
    for (const t of TINES) {
      const d2 = (along - t) ** 2 + toward * toward;
      w += 0.012 * Math.exp(-d2 / (0.015 * 0.015));
    }
    dentW[v] = w;
  }

  // ------------------------------------------------------------- indices ----
  const polarIndex = (fromRing, toRing, stride, ringOf, down) => {
    const out = [];
    for (let i = fromRing; i < toRing; i++) {
      for (let j = 0; j < NS; j++) {
        const a = ringOf(i) * stride + j;
        const b = ringOf(i + 1) * stride + j;
        const c = ringOf(i) * stride + ((j + 1) % NS);
        const d = ringOf(i + 1) * stride + ((j + 1) % NS);
        const pole = ringOf(i) === 0;
        if (down) {
          if (!pole) out.push(a, c, b);
          out.push(b, c, d);
        } else {
          if (!pole) out.push(a, b, c);
          out.push(b, d, c);
        }
      }
    }
    return out;
  };
  const dyn = (array, size) => new THREE.BufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage);

  // ------------------------------------------------------------ materials ---
  // The outline at rest, and stretches of it pre-scored into the crust (never the whole loop).
  const loopX = new Float32Array(NS);
  const loopZ = new Float32Array(NS);
  for (let j = 0; j < NS; j++) {
    loopX[j] = RE1 * ux[I1 * NS + j];
    loopZ[j] = RE1 * uz[I1 * NS + j];
  }
  const scoreRun = (from, to, fissure, width, dark) => {
    const pts = [];
    for (let j = from; j <= to; j += 2) {
      const v = I1 * NS + (((j % NS) + NS) % NS);
      pts.push(uvs[v * 2], uvs[v * 2 + 1]);
    }
    return { pts, fissure, width, dark };
  };
  const scored = [scoreRun(-20, 26, 0.75, 0.04, 0.7), scoreRun(64, 92, 0.45, 0.028, 0.55), scoreRun(118, 140, 0.35, 0.026, 0.5)];
  const tex = createCakeTextures(ctx, scored);
  const room = roomUniforms();
  const crust = createCrustMaterial({ data: tex.data, grain: tex.grain, room });
  crust.material.shadowSide = THREE.FrontSide; // an open shell: its lit side must cast
  const crumb = createCrumbMaterial({ map: tex.crumbMap, normalMap: tex.crumbNormal, room });
  const crumbMat = crumb.material;
  const moltenMat = createMoltenMaterial();

  // ----------------------------------------------------------- top surface --
  const topGeo = new THREE.BufferGeometry();
  const topPos = dyn(pos, 3);
  const topNor = dyn(nor, 3);
  topGeo.setAttribute('position', topPos);
  topGeo.setAttribute('normal', topNor);
  topGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  topGeo.setIndex(polarIndex(I1, NR, NS, (i) => i, false));
  topGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 0.7);
  const top = new THREE.Mesh(topGeo, crust.material);
  top.name = 'cake-top';
  top.castShadow = true;
  top.receiveShadow = true;
  group.add(top);

  // ------------------------------------------------------------- the chunk --
  // Its top is the grid's inner rings (same vertex order), its body the torn sides and a lumpy underside.
  const chunk = new THREE.Group();
  chunk.name = 'cake-chunk';
  group.add(chunk);
  const CT = (I1 + 1) * NS;
  const ctPos = new Float32Array(CT * 3);
  const ctNor = new Float32Array(CT * 3);
  const ctGeo = new THREE.BufferGeometry();
  const ctPosA = dyn(ctPos, 3);
  const ctNorA = dyn(ctNor, 3);
  ctGeo.setAttribute('position', ctPosA);
  ctGeo.setAttribute('normal', ctNorA);
  ctGeo.setAttribute('uv', new THREE.BufferAttribute(uvs.subarray(0, CT * 2), 2));
  ctGeo.setIndex(polarIndex(0, I1, NS, (i) => i, false));
  const chunkTop = new THREE.Mesh(ctGeo, crust.material);
  chunkTop.name = 'cake-chunk-top';
  chunkTop.castShadow = true;
  chunkTop.receiveShadow = true;
  chunkTop.frustumCulled = false;
  chunk.add(chunkTop);

  // Distance to the outline, on the settled cake.
  const edgeDistance = (x, z) => {
    let best = Infinity;
    for (let k = 0; k < NS; k++) {
      const ax = loopX[k];
      const az = loopZ[k];
      const bx = loopX[(k + 1) % NS] - ax;
      const bz = loopZ[(k + 1) % NS] - az;
      const t = clamp(((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz || 1));
      best = Math.min(best, Math.hypot(x - ax - bx * t, z - az - bz * t));
    }
    return best;
  };

  const NU = UNDER.length;
  const sideCount = NS * (SIDE_ROWS + 1);
  const bodyCount = sideCount + NU * NS;
  const underEdge = new Float32Array(NU * NS);
  const underThick = new Float32Array(NU * NS);
  for (let u = 0; u < NU; u++) {
    for (let j = 0; j < NS; j++) {
      const v = UNDER[u] * NS + j;
      const x = RE1 * ux[v];
      const z = RE1 * uz[v];
      const k = u * NS + j;
      underEdge[k] = UNDER[u] === I1 ? 0 : edgeDistance(x, z);
      // thicker toward the middle of the cake, lumpy underneath, rounded off at the torn edge
      const lumps = (fbm2(x * 16 + 3, z * 16 + 8, 3, 33) - 0.5) * 0.05;
      underThick[k] = (0.14 + 0.035 * smoothstep(0.3, 0.04, Math.hypot(x, z)) + lumps) * (0.86 + 0.14 * smoothstep(0, 0.05, underEdge[k]));
    }
  }
  const bodyPos = new Float32Array(bodyCount * 3);
  const bodyUv = new Float32Array(bodyCount * 2);
  const bodyCrumb = new Float32Array(bodyCount * 2);
  const bodyIdx = [];
  for (let k = 0; k < NS; k++) {
    for (let r = 0; r < SIDE_ROWS; r++) {
      const a = k * (SIDE_ROWS + 1) + r;
      const b = ((k + 1) % NS) * (SIDE_ROWS + 1) + r;
      bodyIdx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  for (const q of polarIndex(0, NU - 1, NS, (u) => u, true)) bodyIdx.push(q + sideCount);
  const bodyGeo = new THREE.BufferGeometry();
  const bodyPosA = dyn(bodyPos, 3);
  const bodyCrumbA = dyn(bodyCrumb, 2);
  bodyGeo.setAttribute('position', bodyPosA);
  const bodyNor = new Float32Array(bodyCount * 3);
  const bodyNorA = dyn(bodyNor, 3);
  bodyGeo.setAttribute('normal', bodyNorA);
  bodyGeo.setAttribute('uv', new THREE.BufferAttribute(bodyUv, 2));
  bodyGeo.setAttribute('aCrumb', bodyCrumbA);
  bodyGeo.setIndex(bodyIdx);
  const chunkBody = new THREE.Mesh(bodyGeo, crumbMat);
  chunkBody.name = 'cake-chunk-body';
  chunkBody.castShadow = true;
  chunkBody.receiveShadow = true;
  chunkBody.frustumCulled = false;
  chunk.add(chunkBody);

  // Crater wall: the torn face left in the cake, from the crust edge down past the pool.
  const wallCount = NS * (WALL_ROWS + 1);
  const wallPos = new Float32Array(wallCount * 3);
  const wallUv = new Float32Array(wallCount * 2);
  const wallCrumb = new Float32Array(wallCount * 2);
  const wallIdx = [];
  for (let k = 0; k < NS; k++) {
    for (let r = 0; r < WALL_ROWS; r++) {
      const a = k * (WALL_ROWS + 1) + r;
      const b = ((k + 1) % NS) * (WALL_ROWS + 1) + r;
      wallIdx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const wallGeo = new THREE.BufferGeometry();
  const wallPosA = dyn(wallPos, 3);
  const wallCrumbA = dyn(wallCrumb, 2);
  wallGeo.setAttribute('position', wallPosA);
  const wallNor = new Float32Array(wallCount * 3);
  const wallNorA = dyn(wallNor, 3);
  wallGeo.setAttribute('normal', wallNorA);
  wallGeo.setAttribute('uv', new THREE.BufferAttribute(wallUv, 2));
  wallGeo.setAttribute('aCrumb', wallCrumbA);
  wallGeo.setIndex(wallIdx);
  const wall = new THREE.Mesh(wallGeo, crumbMat);
  wall.name = 'cake-crater-wall';
  wall.receiveShadow = true;
  wall.frustumCulled = false;
  group.add(wall);

  // Static uv for the torn faces: along the outline, and down the face.
  {
    let run = 0;
    for (let k = 0; k < NS; k++) {
      if (k > 0) run += Math.hypot(loopX[k] - loopX[k - 1], loopZ[k] - loopZ[k - 1]);
      for (let r = 0; r <= SIDE_ROWS; r++) {
        const o = (k * (SIDE_ROWS + 1) + r) * 2;
        bodyUv[o] = run * 4.2;
        bodyUv[o + 1] = (r / SIDE_ROWS) * 0.5;
      }
      for (let r = 0; r <= WALL_ROWS; r++) {
        const o = (k * (WALL_ROWS + 1) + r) * 2;
        wallUv[o] = run * 4.2 + 0.37;
        wallUv[o + 1] = (r / WALL_ROWS) * 0.9;
      }
    }
    for (let k = 0; k < NU * NS; k++) {
      const v = UNDER[Math.floor(k / NS)] * NS + (k % NS);
      bodyUv[(sideCount + k) * 2] = RE1 * ux[v] * 4.2;
      bodyUv[(sideCount + k) * 2 + 1] = RE1 * uz[v] * 4.2;
      bodyCrumb[(sideCount + k) * 2] = 1;
      bodyCrumb[(sideCount + k) * 2 + 1] = 0.1;
    }
  }

  // ---------------------------------------------------------------- pool ----
  const pool = createPool({
    outline: { x: loopX, z: loopZ },
    centre: { x: C0X, z: C0Z },
    radius: outlineRadius,
    axis: { x: DX, z: DZ },
    semi: [0.18, 0.135],
    look: MOLTEN_BODY,
  });
  group.add(pool.mesh);
  const poolU = pool.uniforms;

  // -------------------------------------------------------------- strands ---
  const nearestUnder = (x, z) => {
    let best = 0;
    let bd = Infinity;
    for (let k = 0; k < NU * NS; k++) {
      const v = UNDER[Math.floor(k / NS)] * NS + (k % NS);
      const d = (RE1 * ux[v] - x) ** 2 + (RE1 * uz[v] - z) ** 2;
      if (d < bd) {
        bd = d;
        best = k;
      }
    }
    return best;
  };
  const wedge = (a, b) => [C0X + a * DX + b * KX, C0Z + a * DZ + b * KZ];
  const strandUnder = STRANDS.map((s) => nearestUnder(...wedge(s.a, s.b)));
  const strandAnchors = STRANDS.map(() => new THREE.Vector3());
  const feet = STRANDS.map((s) => {
    const [x, z] = wedge(s.fa, s.fb);
    return { x, z, pull: 0, ripple: -1 };
  });
  const strands = createStrands({ material: moltenMat, anchors: strandAnchors, feet, poolHeight: pool.heightAt });
  group.add(strands.mesh);

  // ---------------------------------------------------------------- fork ----
  const anchors = { fork: new THREE.Object3D() };
  anchors.fork.name = 'cake-fork-anchor';
  group.add(anchors.fork);
  let tipsV = 0; // the chunk-top vertex over the tips
  {
    let bd = Infinity;
    for (let v = 0; v < CT; v++) {
      const d = (RE1 * ux[v] - TIPS_X) ** 2 + (RE1 * uz[v] - TIPS_Z) ** 2;
      if (d < bd) {
        bd = d;
        tipsV = v;
      }
    }
  }
  const tipsRest = new THREE.Vector3();
  // The hinge: the point of the outline at HINGE_AZ, where the chunk tears free last and which it swings up about.
  let pivotV = I1 * NS;
  {
    let bd = Infinity;
    const hx = Math.sin(HINGE_AZ * DEG);
    const hz = Math.cos(HINGE_AZ * DEG);
    for (let j = 0; j < NS; j++) {
      const d = -((loopX[j] - C0X) * hx + (loopZ[j] - C0Z) * hz) / Math.hypot(loopX[j] - C0X, loopZ[j] - C0Z);
      if (d < bd) {
        bd = d;
        pivotV = I1 * NS + j;
      }
    }
  }
  const pivotIn = new THREE.Vector3(C0X - RE1 * ux[pivotV], 0, C0Z - RE1 * uz[pivotV]).normalize();
  const hingeAxis = new THREE.Vector3(-pivotIn.z, 0, pivotIn.x);
  const pivot = new THREE.Vector3();
  const liftV = new THREE.Vector3();
  const chunkQ = new THREE.Quaternion();
  const chunkM = new THREE.Matrix4();
  const one = new THREE.Vector3(1, 1, 1);
  const v3 = new THREE.Vector3();

  // -------------------------------------------------------------- rebuild ---
  /** Morph the whole top (and everything hanging off it) for a rise and a fork press. */
  function rebuildGrid(rise, press) {
    shapeAt(rise, sh);
    for (let v = 0; v < COUNT; v++) {
      const re = sh.re + sh.mu * 0.006 * rimN[v];
      let r;
      let y;
      if (und[v] === 0) {
        r = re * qF[v];
        y = sh.yEq + sh.h * hF[v] + sh.men * menE[v] - press * dentW[v];
      } else {
        r = re - und[v] * und[v] * (re - R_TUCK);
        y = sh.yEq - und[v] * sh.drop;
      }
      pos[v * 3] = r * sT[v];
      pos[v * 3 + 1] = y;
      pos[v * 3 + 2] = r * cT[v];
    }
    // Normals by central differences over the grid (the columns wrap; the curl is one-sided).
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let i = 1; i <= NR; i++) {
      const iu = Math.min(i + 1, NR);
      for (let j = 0; j < NS; j++) {
        const v = i * NS + j;
        const a = (iu * NS + j) * 3;
        const b = ((i - 1) * NS + j) * 3;
        const c = (i * NS + ((j + 1) % NS)) * 3;
        const d = (i * NS + ((j + NS - 1) % NS)) * 3;
        const ux0 = pos[a] - pos[b];
        const uy0 = pos[a + 1] - pos[b + 1];
        const uz0 = pos[a + 2] - pos[b + 2];
        const tx = pos[c] - pos[d];
        const ty = pos[c + 1] - pos[d + 1];
        const tz = pos[c + 2] - pos[d + 2];
        let nx = uy0 * tz - uz0 * ty;
        let ny = uz0 * tx - ux0 * tz;
        let nz = ux0 * ty - uy0 * tx;
        const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
        nx *= inv;
        ny *= inv;
        nz *= inv;
        nor[v * 3] = nx;
        nor[v * 3 + 1] = ny;
        nor[v * 3 + 2] = nz;
        if (i === 1) {
          cx += nx;
          cy += ny;
          cz += nz;
        }
      }
    }
    const cinv = 1 / (Math.hypot(cx, cy, cz) || 1);
    for (let j = 0; j < NS; j++) {
      nor[j * 3] = cx * cinv;
      nor[j * 3 + 1] = cy * cinv;
      nor[j * 3 + 2] = cz * cinv;
    }
  }

  const live = { lip: 1, rim: 1, low: 1, high: 1 };
  /** Copy the chunk's top out of the grid and rebuild the torn faces that hang from its outline. */
  function rebuildChunk() {
    ctPos.set(pos.subarray(0, CT * 3));
    ctNor.set(nor.subarray(0, CT * 3));
    let lip = Infinity; // lowest point of the hole's rim: the pool stays under it
    let rim = 0;
    for (let j = 0; j < NS; j++) {
      const y = pos[(I1 * NS + j) * 3 + 1];
      lip = Math.min(lip, y);
      rim += y / NS;
    }
    live.lip = lip;
    live.rim = rim;
    live.low = lip - 0.13;
    live.high = lip - POOL_BELOW;
    for (let k = 0; k < NU * NS; k++) {
      const v = (UNDER[Math.floor(k / NS)] * NS + (k % NS)) * 3;
      // underside: pulled in from the outline (the torn faces lean), lumpy
      const inset = SLOPE * underThick[k] * (1 - smoothstep(0, 0.07, underEdge[k]));
      const x = pos[v];
      const z = pos[v + 2];
      const len = Math.hypot(C0X - x, C0Z - z) || 1;
      const o = (sideCount + k) * 3;
      bodyPos[o] = x + ((C0X - x) / len) * inset;
      bodyPos[o + 1] = pos[v + 1] - underThick[k];
      bodyPos[o + 2] = z + ((C0Z - z) / len) * inset;
    }
    for (let k = 0; k < NS; k++) {
      const v = (I1 * NS + k) * 3;
      const kb = (NU - 1) * NS + k;
      const x = pos[v];
      const y = pos[v + 1];
      const z = pos[v + 2];
      const len = Math.hypot(C0X - x, C0Z - z) || 1;
      const ix = (C0X - x) / len;
      const iz = (C0Z - z) / len;
      const bo = (sideCount + kb) * 3;
      for (let r = 0; r <= SIDE_ROWS; r++) {
        const f = r / SIDE_ROWS;
        // ragged tear: the face wanders in and out between its two fixed edges
        const rag = ((noise2(k * 0.11, r * 0.7, 41) - 0.5) * 0.05 + (noise2(k * 0.2, r * 0.8, 42) - 0.5) * 0.014) * Math.sin(Math.PI * Math.sqrt(f));
        const o = (k * (SIDE_ROWS + 1) + r) * 3;
        bodyPos[o] = lerp(x, bodyPos[bo], f) + ix * rag;
        bodyPos[o + 1] = lerp(y, bodyPos[bo + 1], f);
        bodyPos[o + 2] = lerp(z, bodyPos[bo + 2], f) + iz * rag;
        const c = (k * (SIDE_ROWS + 1) + r) * 2;
        // molten coats the lower edge and runs up in a few drips of different lengths, not a fringe
        const drip = noise2(k * 0.05, 7, 43) - 0.5 + (noise2(k * 0.21, 3, 44) - 0.5) * 0.3;
        bodyCrumb[c] = smoothstep(0.42, 1, f + drip * 0.6);
        bodyCrumb[c + 1] = f * underThick[kb];
      }
      for (let r = 0; r <= WALL_ROWS; r++) {
        const depth = WALL_DEPTH * Math.pow(r / WALL_ROWS, 1.25);
        const rag = ((noise2(k * 0.1, r * 0.6, 47) - 0.5) * 0.05 + (noise2(k * 0.2, r * 0.8, 48) - 0.5) * 0.016) * Math.min(1, r * 0.7);
        const o = (k * (WALL_ROWS + 1) + r) * 3;
        wallPos[o] = x + ix * (SLOPE * depth + rag);
        wallPos[o + 1] = y - depth;
        wallPos[o + 2] = z + iz * (SLOPE * depth + rag);
        const c = (k * (WALL_ROWS + 1) + r) * 2;
        // chocolate clings up to a little above where the pool settles
        wallCrumb[c] = smoothstep(live.high + 0.03, live.high - 0.015, y - depth) + 0.12 * (noise2(k * 0.19, r, 49) - 0.5);
        wallCrumb[c + 1] = depth;
      }
    }
    ctPosA.needsUpdate = true;
    ctNorA.needsUpdate = true;
    bodyPosA.needsUpdate = true;
    bodyCrumbA.needsUpdate = true;
    wallPosA.needsUpdate = true;
    wallCrumbA.needsUpdate = true;
    smoothNormals(bodyPos, bodyIdx, bodyNor);
    smoothNormals(wallPos, wallIdx, wallNor);
    bodyNorA.needsUpdate = true;
    wallNorA.needsUpdate = true;
    for (let i = 0; i < STRANDS.length; i++) {
      const o = (sideCount + strandUnder[i]) * 3;
      strandAnchors[i].set(bodyPos[o], bodyPos[o + 1] + 0.004, bodyPos[o + 2]);
    }
  }

  // ----------------------------------------------------------------- API ----
  const params = {
    rise: 1, // 0..1.15: 0 = raw batter level, 1 = settled dome (peak at MUG.domeY), up to 1.15 = the overshoot before it settles
    crust: 1, // 0..1: how baked the surface is (sets from the wall inward; the middle stays glossy)
    dig: 0, // 0..1: the fork pull (press, break, lift on strands, hold)
    ooze: 1, // 0..1: amplitude of the idle life (pool breathing, drips, strand sway)
    carry: 0, // 0..1: the bite is taken away up the fork's handle, out of shot; its strands let go one by one
    folds: 1, // 0..1: the broad folds on the molten pool. Seen from straight above they break a window's
    //          reflection into odd marks, so the dive smooths them to one soft highlight
  };
  const last = { rise: -1, press: -1 };
  // the crust gives in three small snaps, not one smooth slide
  const tearing = (d) => 0.35 * smoothstep(0.155, 0.175, d) + 0.35 * smoothstep(0.2, 0.22, d) + 0.3 * smoothstep(0.25, 0.29, d);

  function update(time) {
    const rise = clamp(params.rise, 0, 1.15);
    const crustK = clamp(params.crust);
    const dig = clamp(params.dig);
    const ooze = clamp(params.ooze);
    const carry = clamp(params.carry);
    const lt = time % LOOP;

    // The press: tines touch, then sink; the crust dimples under them.
    const press = smoothstep(0.035, 0.15, dig);
    if (rise !== last.rise || press !== last.press) {
      rebuildGrid(rise, press);
      rebuildChunk();
      topPos.needsUpdate = true;
      topNor.needsUpdate = true;
      last.rise = rise;
      last.press = press;
    }

    bindRoom(room, ctx.stage);
    const warmth = ctx.stage && ctx.stage.light ? ctx.stage.light.warmth : 0;
    crust.setWarmth(warmth);
    crumb.setWarmth(warmth);
    crust.uniforms.uBake.value.x = crustK;
    // fissures open late in the bake, and strain a little wider under the fork
    crust.uniforms.uBake.value.y = smoothstep(0.5, 1, crustK) * (0.84 + 0.16 * smoothstep(0.03, 0.3, dig));

    // --- The chunk: levers about its hinge while the crust tears, then lifts toward the handle and settles.
    const breaking = tearing(dig);
    // the molten holds it back at first, then it comes up, rides a little past the top and settles
    const lifting = clamp((dig - 0.28) / 0.47);
    const liftK = smoothstep(0, 0.85, lifting) + 0.04 * Math.sin(Math.PI * clamp((lifting - 0.6) / 0.4)) ** 2;
    const hold = smoothstep(0.75, 1, dig);
    const angle = TILT_BREAK * breaking + (TILT - TILT_BREAK) * ease.outCubic(clamp((dig - 0.3) / 0.36)) + 1.5 * DEG * hold;
    pivot.set(pos[pivotV * 3], pos[pivotV * 3 + 1], pos[pivotV * 3 + 2]);
    liftV.set(HX * (SLIDE * liftK + 0.01 * hold), 0.01 * breaking + LIFT * liftK + 0.012 * hold, HZ * (SLIDE * liftK + 0.01 * hold));
    chunkQ.setFromAxisAngle(hingeAxis, angle);
    v3.copy(pivot).applyQuaternion(chunkQ);
    chunk.position.copy(pivot).add(liftV).sub(v3);
    v3.copy(forkY).applyQuaternion(chunkQ);
    chunk.position.addScaledVector(v3, CARRY * carry);
    chunk.quaternion.copy(chunkQ);
    chunkM.compose(chunk.position, chunkQ, one);

    // --- The fork: slides down its own axis into the crust, then the chunk rides on it.
    tipsRest.set(TIPS_X, pos[tipsV * 3 + 1] + press * dentW[tipsV] - TINE_SINK, TIPS_Z);
    const out = (TINE_SINK + TINE_HOVER) / Math.sin(FORK_PITCH) * (1 - ease.inOutSine(clamp(dig / 0.15)));
    anchors.fork.position.copy(tipsRest).addScaledVector(forkY, out).applyMatrix4(chunkM);
    anchors.fork.quaternion.copy(chunkQ).multiply(forkQ);

    // --- Molten parts only exist once the crust has started to give.
    const open = dig > 0.15;
    wall.visible = open;
    chunkBody.visible = open;
    pool.mesh.visible = open;
    strands.mesh.visible = open;
    if (open) {
      const well = smoothstep(0.24, 0.7, dig);
      // it wells up into a low dome: a flat pool would mirror the studio's back window all or nothing
      poolU.uPool.value.set(lerp(live.low, live.high, well), WELL_DOME * well, lt, ooze);
      poolU.uScale.value = sh.re / RE1;
      poolU.uRimY.value = live.rim;
      poolU.uFold.value = clamp(params.folds);
      strands.update(dig, time, ooze, chunkM, carry);
      for (let i = 0; i < POOL_FEET; i++) {
        const f = feet[i];
        poolU.uFeet.value[i].set(f.x, f.z, f.pull > 0 ? f.pull * STRANDS[i].r0 * 0.4 : 0, f.ripple);
      }
      for (let i = 0; i < POOL_IMPACTS; i++) {
        const o = i * 4;
        if (o < strands.impacts.length) poolU.uImpact.value[i].fromArray(strands.impacts, o);
        else poolU.uImpact.value[i].set(0, 0, -1, 0);
      }
    }
  }

  update(0);

  return {
    group,
    params,
    anchors,
    update,
    dispose() {
      // the gloss studio is the stage's: let go of it so disposeTree does not dispose it with our materials
      for (const m of [crust.material, crumbMat, moltenMat, pool.mesh.material]) m.envMap = null;
      tex.data.dispose(); // these two live in shader uniforms, which disposeTree does not walk
      tex.grain.dispose();
      disposeTree(group);
    },
  };
}
