// The molten pool in the crater. Its height is one smooth field evaluated in the
// vertex shader and again, with its exact gradient, per pixel in the fragment
// shader: the film's opening move ends a couple of centimetres above this pool,
// so its reflection has to stay smooth (no facets, no texels) at any magnification.
//
// The mesh is a polar disc around the crater's middle that reaches a little past
// the crater's outline; past the outline the surface dives under the crust.

import * as THREE from '../three.js';
import { moltenMaterial } from '../core/materials.js';
import { TAU } from '../core/math.js';

const RINGS = 26;
const AROUND = 128;
export const POOL_FEET = 6;
export const POOL_IMPACTS = 4;
const MARGIN = 0.03; // how far the disc runs on under the crust
const ROUND = 0.009; // how far the edge rounds down where the chocolate meets the torn wall
const ROUND_LENGTH = 0.014;
const SOFT = 0.006; // how far the edge's slope direction is averaged: the outline's crumbly jags would crease it
const FOOT = 0.022; // width of the mound a strand draws up around its foot
const LENS = 0.3; // radius of the camera body (and the hand behind it) the pool mirrors back at the lens
const BODY = 0.011; // what that body gives back: about as much as the dark studio it hides, and neutral
const WALL = [0.03, 0.015, 0.009]; // the torn crumb wall the pool mirrors from inside its crater (x the gloss level)
// Folds the pull left in the welled-up chocolate, as a fraction of the well's height: one set of
// arcs across the long axis, wobbled by a weaker set along it (wavelengths of about 11 and 9 mm).
const FOLD = 0.22;
const FOLD_K = [10.4, 9.4];
const FOLD_W = [0.8, 0.2];

function patch(src, anchor, add) {
  if (!src.includes(anchor)) throw new Error(`cake pool: missing shader chunk ${anchor}`);
  return src.replace(anchor, add);
}

// One field, two uses. Returns ( height, d/dx, d/dz ) in the cake's own units.
const FIELD = /* glsl */ `
uniform vec4 uPool; // level, well height, looped time (s), ooze
uniform vec4 uWell; // crater middle x, z, long axis x, z
uniform vec2 uWellR; // 1 / semi-axis along, 1 / semi-axis across
uniform float uFold; // 0..1: the broad folds the pull left behind (the dive smooths them out)
uniform vec4 uFeet[ ${POOL_FEET} ]; // x, z, pull height, ripple age (dig units, < 0 none)
uniform vec4 uImpact[ ${POOL_IMPACTS} ]; // x, z, age (s), strength
uniform float uScale; // the cake's current size relative to the settled one

vec3 ckWave( vec2 p, vec2 k, float phase, float amp ) {
	float a = dot( k, p ) + phase;
	return amp * vec3( sin( a ), k * cos( a ) );
}

vec3 ckPoolField( vec2 p ) {
	float t = uPool.z;
	float amp = 0.0045 * uPool.w;
	vec3 f = vec3( uPool.x + amp * 0.5 * sin( ${TAU.toFixed(6)} * t / 6.0 + 1.3 ), 0.0, 0.0 );
	// two slow swells cross the pool: the highlights drift, they never jump
	f += ckWave( p, vec2( 8.0, 6.0 ), ${TAU.toFixed(6)} * t / 4.0, amp * 0.45 );
	f += ckWave( p, vec2( -5.0, 9.5 ), ${TAU.toFixed(6)} * t / 3.0 + 2.0, amp * 0.3 );
	f += ckWave( p, vec2( 13.0, -4.0 ), ${TAU.toFixed(6)} * t / 6.0 + 4.1, amp * 0.18 );

	// the well: a low dome over the crater, smooth everywhere (an ellipse, not the torn outline)
	vec2 q = p - uWell.xy;
	vec2 ax = uWell.zw;
	vec2 ac = vec2( ax.y, - ax.x );
	float u = dot( q, ax ) * uWellR.x;
	float v = dot( q, ac ) * uWellR.y;
	float s2 = u * u + v * v;
	if ( s2 < 1.0 ) {
		float w = 1.0 - s2;
		f.x += uPool.y * w * w;
		f.yz += - 4.0 * uPool.y * w * ( u * uWellR.x * ax + v * uWellR.y * ac );
		// broad folds the pull left behind: they break the studio's windows into bands
		float fa = uPool.y * ${FOLD.toFixed(3)} * uFold;
		float a1 = ${FOLD_K[0].toFixed(2)} * ( u + 0.4 * v * v ) + 0.7;
		float a2 = ${FOLD_K[1].toFixed(2)} * ( v - 0.3 * u * u ) + 2.1;
		float c1 = ${FOLD_W[0].toFixed(2)} * cos( a1 ) * ${FOLD_K[0].toFixed(2)};
		float c2 = ${FOLD_W[1].toFixed(2)} * cos( a2 ) * ${FOLD_K[1].toFixed(2)};
		float S = ${FOLD_W[0].toFixed(2)} * sin( a1 ) + ${FOLD_W[1].toFixed(2)} * sin( a2 );
		float dSu = c1 - c2 * 0.6 * u;
		float dSv = c1 * 0.8 * v + c2;
		f.x += fa * w * w * S;
		f.yz += fa * ( ( - 4.0 * u * w * S + w * w * dSu ) * uWellR.x * ax + ( - 4.0 * v * w * S + w * w * dSv ) * uWellR.y * ac );
	}

	for ( int i = 0; i < ${POOL_FEET}; i ++ ) {
		vec4 ft = uFeet[ i ];
		vec2 d = p - ft.xy;
		float d2 = dot( d, d );
		// the chocolate is drawn up into the foot of a strand
		if ( ft.z > 0.0 ) {
			float g = ft.z * exp( - d2 / ${(FOOT * FOOT).toFixed(6)} );
			f.x += g;
			f.yz += g * ${(-2 / (FOOT * FOOT)).toFixed(3)} * d;
		}
		// a strand let go here: one ring runs out and dies
		if ( ft.w >= 0.0 && ft.w < 0.3 ) {
			float r = sqrt( d2 ) + 1e-4;
			float D = r - ft.w * 1.4;
			float a = 0.004 * exp( - ft.w / 0.07 );
			float e = exp( - D * D / ( 0.02 * 0.02 ) );
			f.x += a * e * cos( D * 90.0 );
			float dD = a * e * ( - 2.0 * D / ( 0.02 * 0.02 ) * cos( D * 90.0 ) - 90.0 * sin( D * 90.0 ) );
			f.yz += dD * d / r;
		}
	}
	for ( int i = 0; i < ${POOL_IMPACTS}; i ++ ) {
		vec4 im = uImpact[ i ];
		if ( im.w <= 0.0 || im.z < 0.0 ) continue;
		vec2 d = p - im.xy;
		float r = length( d ) + 1e-4;
		float D = r - im.z * 0.2;
		float a = 0.0035 * im.w * exp( - im.z / 0.55 );
		float e = exp( - D * D / ( 0.016 * 0.016 ) );
		f.x += a * e * cos( D * 120.0 );
		float dD = a * e * ( - 2.0 * D / ( 0.016 * 0.016 ) * cos( D * 120.0 ) - 120.0 * sin( D * 120.0 ) );
		f.yz += dD * d / r;
	}
	return f;
}
`;

const VERTEX_PARS = /* glsl */ `
attribute vec3 aEdge; // signed distance to the crater outline (+ inside), its gradient (x, z)
varying vec2 vPoolP;
varying float vPoolY;
varying vec2 vRound; // the gradient of the rounded edge, which the field leaves out
varying vec3 vAxX;
varying vec3 vAxY;
varying vec3 vAxZ;
${FIELD}
`;

const VERTEX_MAIN = /* glsl */ `
	vec2 ckP = position.xz * uScale;
	float ckE = aEdge.x * uScale;
	vec3 ckF = ckPoolField( ckP );
	float ckRound;
	float ckRoundD;
	if ( ckE >= 0.0 ) {
		ckRound = - ${ROUND.toFixed(4)} * exp( - ckE / ${ROUND_LENGTH.toFixed(4)} );
		ckRoundD = - ckRound / ${ROUND_LENGTH.toFixed(4)};
	} else {
		ckRound = - ${ROUND.toFixed(4)} + ckE * 0.8; // past the outline: straight down, under the crust
		ckRoundD = 0.8;
	}
	transformed = vec3( ckP.x, ckF.x + ckRound, ckP.y );
	vPoolP = ckP;
	vPoolY = transformed.y;
	vRound = ckRoundD * aEdge.yz;
	vAxX = normalMatrix * vec3( 1.0, 0.0, 0.0 );
	vAxY = normalMatrix * vec3( 0.0, 1.0, 0.0 );
	vAxZ = normalMatrix * vec3( 0.0, 0.0, 1.0 );
`;

const FRAGMENT_PARS = /* glsl */ `
varying vec2 vPoolP;
varying float vPoolY;
varying vec2 vRound;
varying vec3 vAxX;
varying vec3 vAxY;
varying vec3 vAxZ;
uniform vec4 uCrater; // the crater as an ellipse: centre x, z, 1 / semi-axis along the well's axis, 1 / semi-axis across
uniform float uRimY; // mean height of the crater's rim
${FIELD}
`;

const FRAGMENT_NORMAL = /* glsl */ `
	{
		vec3 ckF = ckPoolField( vPoolP );
		vec2 g = ckF.yz + vRound;
		normal = normalize( - g.x * vAxX + vAxY - g.y * vAxZ );
		nonPerturbedNormal = normal;
	}
`;

// What a mirror lying low in a crater really sees, written into the studio radiance before three
// weighs it by Fresnel. An infinitely distant studio would give every reflection the sky:
// 1. The crater's own wall. A reflection that leaves the pool below the rim's height by the time it
//    reaches the wall shows the dark torn crumb. Low cameras (the hero) see the studio's windows only in
//    the near part of the pool, as a band, and the far part goes dark under its rim, like a real hole.
// 2. The camera. A mirror held close to the lens shows the camera body and the hand behind it. From the
//    hero that is a speck; at the end of the dive it fills the middle of the pool, which goes dark for the cut.
const FRAGMENT_MIRROR = /* glsl */ `
	#ifdef USE_ENVMAP
	{
		vec3 mrV = normalize( vViewPosition );
		vec3 mrR = reflect( - mrV, normal );
		vec3 mrO = vec3( dot( mrR, vAxX ), dot( mrR, vAxY ), dot( mrR, vAxZ ) ); // in the cake's own axes
		vec2 mrAx = uWell.zw;
		vec2 mrAc = vec2( mrAx.y, - mrAx.x );
		vec2 mrQ = vPoolP - uCrater.xy;
		vec2 mrQe = vec2( dot( mrQ, mrAx ), dot( mrQ, mrAc ) ) * uCrater.zw;
		float mrH = length( mrO.xz ) + 1e-5;
		vec2 mrDe = vec2( dot( mrO.xz, mrAx ), dot( mrO.xz, mrAc ) ) * uCrater.zw / mrH;
		float mrA = dot( mrDe, mrDe );
		float mrB = dot( mrQe, mrDe );
		float mrC = dot( mrQe, mrQe ) - 1.0;
		float mrRun = max( 0.0, ( - mrB + sqrt( max( mrB * mrB - mrA * mrC, 0.0 ) ) ) / mrA ); // to the wall, across the table
		float mrWall = 1.0 - smoothstep( - 0.003, 0.003, mrRun * mrO.y / mrH - ( uRimY - vPoolY ) );
		radiance = mix( radiance, vec3( ${WALL.map((c) => c.toFixed(4)).join(', ')} ) * envMapIntensity, mrWall );

		float lnD = length( vViewPosition );
		float lnEdge = lnD * inversesqrt( lnD * lnD + ${(LENS * LENS).toFixed(4)} );
		float lnOcc = 0.94 * smoothstep( lnEdge - 0.06, lnEdge + 0.02, dot( mrR, mrV ) );
		radiance = mix( radiance, vec3( ${BODY.toFixed(4)} ) * envMapIntensity, lnOcc );
	}
	#endif
`;

/**
 * outline: { x: Float32Array, z: Float32Array } closed polyline of the crater's edge (settled cake),
 * centre: { x, z } crater middle, radius(theta) -> outline distance from the middle (theta: radians,
 * 0 = +Z, positive toward +X), axis: { x, z } long axis, semi: [along, across] for the smooth well,
 * look: the chocolate's body (color, emissive, emissiveIntensity).
 */
export function createPool({ outline, centre, radius, axis, semi, look }) {
  const count = 1 + RINGS * AROUND;
  const pos = new Float32Array(count * 3);
  const edge = new Float32Array(count * 3);
  const n = outline.x.length;

  // Signed distance to the outline, measured once on the settled cake, and its slope direction:
  // the away-from-the-edge directions of every nearby segment, weighted by how near each is.
  const dist = new Float32Array(n);
  const dirX = new Float32Array(n);
  const dirZ = new Float32Array(n);
  const measure = (x, z, inside, o) => {
    let best = Infinity;
    for (let k = 0; k < n; k++) {
      const ax = outline.x[k];
      const az = outline.z[k];
      const dx = outline.x[(k + 1) % n] - ax;
      const dz = outline.z[(k + 1) % n] - az;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      const ex = x - ax - dx * t;
      const ez = z - az - dz * t;
      const d = Math.hypot(ex, ez) || 1e-6;
      dist[k] = d;
      dirX[k] = ex / d;
      dirZ[k] = ez / d;
      best = Math.min(best, d);
    }
    let sum = 0;
    let gx = 0;
    let gz = 0;
    for (let k = 0; k < n; k++) {
      const w = Math.exp((best - dist[k]) / SOFT);
      sum += w;
      gx += w * dirX[k];
      gz += w * dirZ[k];
    }
    const s = inside ? 1 : -1;
    edge[o] = s * best;
    edge[o + 1] = (s * gx) / sum;
    edge[o + 2] = (s * gz) / sum;
  };

  pos[0] = centre.x;
  pos[2] = centre.z;
  measure(centre.x, centre.z, true, 0);
  let v = 1;
  for (let i = 1; i <= RINGS; i++) {
    // denser toward the edge, where the chocolate rounds off into the wall
    const f = 1 - Math.pow(1 - i / RINGS, 1.7);
    for (let j = 0; j < AROUND; j++) {
      const th = (j / AROUND) * TAU;
      const rOut = radius(th);
      const r = f * (rOut + MARGIN);
      const x = centre.x + r * Math.sin(th);
      const z = centre.z + r * Math.cos(th);
      pos[v * 3] = x;
      pos[v * 3 + 2] = z;
      measure(x, z, r < rOut, v * 3);
      v++;
    }
  }
  const idx = [];
  for (let j = 0; j < AROUND; j++) idx.push(0, 1 + j, 1 + ((j + 1) % AROUND));
  for (let i = 0; i < RINGS - 1; i++) {
    for (let j = 0; j < AROUND; j++) {
      const a = 1 + i * AROUND + j;
      const b = 1 + i * AROUND + ((j + 1) % AROUND);
      const c = a + AROUND;
      const d = b + AROUND;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const up = new Float32Array(count * 3);
  for (let k = 1; k < up.length; k += 3) up[k] = 1;
  geometry.setAttribute('normal', new THREE.BufferAttribute(up, 3)); // the shading normal is per pixel; this one feeds the shadow bias
  geometry.setAttribute('aEdge', new THREE.BufferAttribute(edge, 3));
  geometry.setIndex(idx);

  // The crater for the mirror: the ellipse that fits inside the outline, along and across the well's axis.
  let aMin = Infinity;
  let aMax = -Infinity;
  let bMin = Infinity;
  let bMax = -Infinity;
  for (let k = 0; k < n; k++) {
    const dx = outline.x[k] - centre.x;
    const dz = outline.z[k] - centre.z;
    const a = dx * axis.x + dz * axis.z;
    const b = dx * axis.z - dz * axis.x;
    aMin = Math.min(aMin, a);
    aMax = Math.max(aMax, a);
    bMin = Math.min(bMin, b);
    bMax = Math.max(bMax, b);
  }
  const aMid = (aMin + aMax) / 2;
  const bMid = (bMin + bMax) / 2;

  const feet = [];
  for (let i = 0; i < POOL_FEET; i++) feet.push(new THREE.Vector4(0, 0, 0, -1));
  const impacts = [];
  for (let i = 0; i < POOL_IMPACTS; i++) impacts.push(new THREE.Vector4(0, 0, -1, 0));
  const uniforms = {
    uPool: { value: new THREE.Vector4(1, 0, 0, 1) },
    uWell: { value: new THREE.Vector4(centre.x, centre.z, axis.x, axis.z) },
    uWellR: { value: new THREE.Vector2(1 / semi[0], 1 / semi[1]) },
    uFeet: { value: feet },
    uImpact: { value: impacts },
    uScale: { value: 1 },
    uCrater: {
      value: new THREE.Vector4(
        centre.x + aMid * axis.x + bMid * axis.z,
        centre.z + aMid * axis.z - bMid * axis.x,
        2 / (0.94 * (aMax - aMin)),
        2 / (0.94 * (bMax - bMin)),
      ),
    },
    uRimY: { value: 1 },
    uFold: { value: 1 },
  };

  // Mirror-gloss dark chocolate: one wet surface, so one specular lobe (a clear coat over it would mirror
  // the studio twice). Dithered: a slow gradient on a near-black surface bands in 8 bits.
  const material = moltenMaterial({ roughness: 0.06, clearcoat: 0, ior: 1.5, dithering: true, ...look });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = patch(shader.vertexShader, '#include <common>', `#include <common>\n${VERTEX_PARS}`);
    shader.vertexShader = patch(shader.vertexShader, '#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_MAIN}`);
    shader.fragmentShader = patch(shader.fragmentShader, '#include <common>', `#include <common>\n${FRAGMENT_PARS}`);
    shader.fragmentShader = patch(shader.fragmentShader, '#include <normal_fragment_begin>', `#include <normal_fragment_begin>\n${FRAGMENT_NORMAL}`);
    shader.fragmentShader = patch(shader.fragmentShader, '#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${FRAGMENT_MIRROR}`);
  };
  material.customProgramCacheKey = () => 'cake-pool-v4';

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'cake-pool';
  mesh.receiveShadow = true;
  mesh.frustumCulled = false; // displaced in the shader

  // The same field on the CPU, for the strands' feet (no edge rounding: the feet stand well inside).
  const wave = (x, z, kx, kz, phase, amp) => amp * Math.sin(kx * x + kz * z + phase);
  function heightAt(x, z) {
    const u = uniforms.uPool.value;
    const t = u.z;
    const amp = 0.0045 * u.w;
    let h = u.x + amp * 0.5 * Math.sin((TAU * t) / 6 + 1.3);
    h += wave(x, z, 8, 6, (TAU * t) / 4, amp * 0.45);
    h += wave(x, z, -5, 9.5, (TAU * t) / 3 + 2, amp * 0.3);
    h += wave(x, z, 13, -4, (TAU * t) / 6 + 4.1, amp * 0.18);
    const w = uniforms.uWell.value;
    const qx = x - w.x;
    const qz = z - w.y;
    const uu = (qx * w.z + qz * w.w) * uniforms.uWellR.value.x;
    const vv = (qx * w.w - qz * w.z) * uniforms.uWellR.value.y;
    const s2 = uu * uu + vv * vv;
    if (s2 < 1) {
      const ww = (1 - s2) * (1 - s2);
      const fold = FOLD_W[0] * Math.sin(FOLD_K[0] * (uu + 0.4 * vv * vv) + 0.7) + FOLD_W[1] * Math.sin(FOLD_K[1] * (vv - 0.3 * uu * uu) + 2.1);
      h += u.y * ww * (1 + FOLD * uniforms.uFold.value * fold);
    }
    return h;
  }

  return { mesh, uniforms, heightAt };
}
