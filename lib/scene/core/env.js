// The procedural "warm bakery studio": two image-based lights, each rendered
// once into a prefiltered cube map (PMREM) and then thrown away. No HDRI file.
//
//   ENV_A (high-key)   scene.environment: lights everything diffuse (stoneware,
//                      paper, wood, powder, crumb) and gives glaze its window.
//   ENV_B (dark gloss) the same softboxes in a dark room, plus what glossy
//                      surfaces need to mirror (see below). Assigned per material
//                      (materials.applyGloss) to steel, chocolate and water: in the
//                      bright room metal reads as frosted plastic and dark
//                      chocolate goes milky.
//
// Every surface is UNLIT (MeshBasicMaterial), so each number below is exactly
// the linear radiance the PMREM holds: no lights inside the env scene, the
// same result on every GPU. Both rooms were calibrated with a white card
// (see stage.js); change a number here and the calibration moves with it.
//
// Angles: az 0 = +Z (towards the default camera), positive az = towards +X
// (screen right); el = elevation. Panels sit `dist` units from the capture
// point and face it. 1 unit = 10 cm.
//
// What a glossy surface mirrors, from a camera `el` degrees above the table:
//   vertical walls (strands, the water stream, the kettle's side) mirror the FLOOR
//   at -el: ENV_B's floor is dark, with two bright strips below the horizon that
//   become the highlight lines along them;
//   level liquids (batter, the molten pool) mirror the FAR side at +el: ENV_B has
//   a second window behind the set for them;
//   surfaces tilted back (lips, handles, shoulders) see the tall key window.

import * as THREE from '../three.js';
import { DEG } from './math.js';

const MULLIONS = { cols: 2, rows: 3, thickness: 0.035 };

const ENV_A = {
  size: 128, // PMREM cube size. Both rooms share it: the second bake reuses the blur shaders, and a
  // material moving between the two rooms keeps the same shader program.
  sigma: 0.035,
  capture: [0, 0.8, 0], // the height of the props, not the table
  dist: 15,
  tint: [1.0, 0.965, 0.915], // white balance of every emitter: warm, but only R/B 1.09
  page: '#EFE4D2', // the lower hemisphere is the kraft page, so undersides sit IN the page
  wallBottom: 0.4, // wall radiance at the horizon ...
  wallTop: 0.6, // ... and at the zenith
  floor: 0.72, // x page colour at the horizon
  nadir: 0.5, // x that again straight below: free ambient occlusion under every prop
  // Panels: radiance L, size w x h, edge = brightness of the softbox rim (no edge: a flat card).
  // The key is a tall mullioned window spanning elevation 5 to 55 degrees, so tilted features
  // (lips, handles, shoulders) all find it.
  key: { az: -42, el: 30, w: 6.5, h: 13, L: 10.5, edge: 0.07, mullions: true },
  top: { az: 160, el: 78, w: 9, h: 5, L: 7, edge: 0.16 }, // lids, rims, the batter surface
  rimL: { az: -140, el: 22, w: 1.6, h: 11, L: 10, edge: 0.5 }, // back-left edge light
  rimR: { az: 125, el: 25, w: 1.2, h: 11, L: 8, edge: 0.5 }, // back-right edge light
  fill: { az: 15, el: 8, w: 16, h: 7, L: 1.2, edge: 0.35 }, // front card: lifts the camera-facing side
  flag: { az: 70, el: 10, w: 5, h: 7, L: 0.05, dist: 12 }, // dark flag: a darker right edge on round objects
  extra: [],
};

const ENV_B = {
  ...ENV_A,
  wallBottom: 0.05,
  wallTop: 0.14,
  floor: 0.15, // dark: vertical gloss mirrors the floor, and chocolate must stay chocolate
  nadir: 0.6,
  key: { az: -42, el: 28, w: 6, h: 13, L: 14, edge: 0.07, mullions: true },
  top: { az: 160, el: 78, w: 9, h: 5, L: 6, edge: 0.16 },
  rimL: { az: -140, el: 22, w: 1.6, h: 11, L: 14, edge: 0.5 },
  rimR: { az: 125, el: 25, w: 1.2, h: 11, L: 10, edge: 0.5 },
  fill: { az: 15, el: 8, w: 16, h: 7, L: 0.6, edge: 0.35 }, // keeps the camera-facing side off black
  flag: null,
  extra: [
    { az: -50, el: -22, w: 2.4, h: 9, L: 9, edge: 0.15 }, // strip BELOW the horizon, key side: the highlight line on strands, the stream, steel
    { az: 75, el: -25, w: 2.4, h: 9, L: 9, edge: 0.15 }, // second strip, camera-right: the thinner second line
    { az: 190, el: 26, w: 5.5, h: 11, L: 12, edge: 0.07, mullions: true }, // back window: what level liquids mirror
  ],
};

/**
 * A softbox face: hot core falling to `edge` at the rim (real softboxes are never flat white cards),
 * optionally crossed by mullions so the reflection reads as a window with panes.
 */
function softboxTexture(edge, mullions) {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const e = Math.round(edge * 255);
  ctx.fillStyle = `rgb(${e},${e},${e})`;
  ctx.fillRect(0, 0, size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size * 0.62);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.72)');
  g.addColorStop(0.75, 'rgba(255,255,255,0.22)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  if (mullions) {
    ctx.fillStyle = 'rgb(6,5,4)';
    const t = Math.max(1, Math.round(size * MULLIONS.thickness));
    for (let i = 1; i < MULLIONS.cols; i++) ctx.fillRect(Math.round((i / MULLIONS.cols) * size - t / 2), 0, t, size);
    for (let j = 1; j < MULLIONS.rows; j++) ctx.fillRect(0, Math.round((j / MULLIONS.rows) * size - t / 2), size, t);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; // decoded to linear 0..1, then multiplied by the HDR panel colour
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  return tex;
}

/** Build one room and bake it. Returns the PMREM render target (the caller owns it). */
function bake(pmrem, o) {
  const env = new THREE.Scene();
  const trash = [];
  const centre = new THREE.Vector3(o.capture[0], o.capture[1], o.capture[2]);
  const tint = (L) => new THREE.Color().setRGB(L * o.tint[0], L * o.tint[1], L * o.tint[2]);

  // Room: a back-faced sphere with a vertical gradient in vertex colours. Upper half walls, lower half page.
  const RADIUS = 40;
  const roomGeo = new THREE.SphereGeometry(RADIUS, 32, 16);
  const pos = roomGeo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const page = new THREE.Color(o.page); // sRGB hex -> linear working space
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / RADIUS; // -1 nadir .. 1 zenith
    if (y >= 0) {
      const L = o.wallBottom + (o.wallTop - o.wallBottom) * Math.pow(y, 0.6);
      col[i * 3] = L * o.tint[0];
      col[i * 3 + 1] = L * o.tint[1];
      col[i * 3 + 2] = L * o.tint[2];
    } else {
      const k = o.floor * (1 - (1 - o.nadir) * y * y);
      col[i * 3] = page.r * k;
      col[i * 3 + 1] = page.g * k;
      col[i * 3 + 2] = page.b * k;
    }
  }
  roomGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const roomMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  const room = new THREE.Mesh(roomGeo, roomMat);
  room.position.copy(centre);
  env.add(room);
  trash.push(roomGeo, roomMat);

  const plane = new THREE.PlaneGeometry(1, 1);
  trash.push(plane);
  const panel = (p) => {
    if (!p || p.L <= 0) return;
    const map = p.edge === undefined ? null : softboxTexture(p.edge, p.mullions);
    const mat = new THREE.MeshBasicMaterial({ color: tint(p.L), map, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(plane, mat);
    const d = p.dist ?? o.dist;
    const a = p.az * DEG;
    const e = p.el * DEG;
    mesh.position.set(centre.x + d * Math.sin(a) * Math.cos(e), centre.y + d * Math.sin(e), centre.z + d * Math.cos(a) * Math.cos(e));
    mesh.scale.set(p.w, p.h, 1);
    mesh.lookAt(centre);
    env.add(mesh);
    trash.push(mat);
    if (map) trash.push(map);
  };
  panel(o.key);
  panel(o.top);
  panel(o.rimL);
  panel(o.rimR);
  panel(o.fill);
  panel(o.flag); // no edge: a flat dark card
  for (const p of o.extra) panel(p);

  try {
    return pmrem.fromScene(env, o.sigma, 0.1, 100, { size: o.size, position: centre });
  } finally {
    for (const t of trash) t.dispose();
  }
}

/**
 * Bake both rooms: { texture, glossTexture, dispose() }. `texture` goes to scene.environment,
 * `glossTexture` to the gloss materials (materials.bindGlossEnvironment). Run it after the page has
 * painted, never per frame or on resize; the PMREMs live on the GPU, so bake again after a restored
 * WebGL context. About 3 MB of GPU memory for the two.
 */
export function createStudioEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  let high = null;
  let gloss = null;
  try {
    high = bake(pmrem, ENV_A);
    gloss = bake(pmrem, ENV_B);
  } catch (err) {
    if (high) high.dispose();
    throw err;
  } finally {
    pmrem.dispose(); // frees the generator's scratch target and blur shaders, not the two results
  }

  let alive = true;
  return {
    texture: high.texture,
    glossTexture: gloss.texture,
    dispose() {
      if (!alive) return;
      alive = false;
      high.dispose();
      gloss.dispose();
    },
  };
}
