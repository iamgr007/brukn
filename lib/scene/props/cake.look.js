// Surface looks for the mug cake: the canvas-drawn maps and the three materials
// (crust that sets over wet batter, torn crumb, molten chocolate).
//
// The crust material's base values ARE the shared "stirred batter" look. Its
// shader patch steps aside completely while crust = 0, so the swap from the
// batter prop to the cake is invisible.

import * as THREE from '../three.js';
import { PALETTE, color, moltenMaterial, applyGloss } from '../core/materials.js';
import { mulberry32 } from '../core/math.js';
import { makeCanvas, canvasTexture, heightToNormal, scatter } from '../core/textures.js';

const TAU = Math.PI * 2;

/** Radius (in uv) of the cake's top inside the crust maps. */
export const UV_RADIUS = 0.48;

/** The batter's level in the rig's dark gloss studio: the same as the contents prop's, so the swap is invisible. */
const GLOSS_BATTER = 1.5;
/** Molten chocolate's level in the gloss studio (the rig's recipe for chocolate and strands). */
const GLOSS_MOLTEN = 1.7;

// Colours. Neutral tone mapping's toe pulls the darkest channel of a dark colour towards zero, so a
// saturated brown albedo renders as rust: these are muted on purpose and render as cocoa (the crust
// about 74, 48, 36 on its lit top by day). Under the warm 10 pm lamp the same albedos read as a tan
// sponge, so the matte parts darken and lose some red as the key warms (stage.light.warmth).
const COLOURS = {
  crust: '#564641', // the set cocoa skin
  dry: '#6A574F', // where it dried most
  edge: '#3E3331', // the fudgy ring at the wall
  crackWall: '#1E140F',
  molten: '#33231C', // dark chocolate: by day a visibly brown body under mirror highlights
  glow: '#3A1406', // warm from inside, in the molten parts only
};
const NIGHT = [0.62, 0.7, 0.88];

/** Set `out` to a matte day colour adjusted for the key's warmth (no allocation). */
function forWarmth(out, day, warmth) {
  return out.setRGB(day.r * (1 + (NIGHT[0] - 1) * warmth), day.g * (1 + (NIGHT[1] - 1) * warmth), day.b * (1 + (NIGHT[2] - 1) * warmth));
}

function patch(src, anchor, add) {
  if (!src.includes(anchor)) throw new Error(`cake: missing shader chunk ${anchor}`);
  return src.replace(anchor, add);
}

// ------------------------------------------------------------ crack paths ---
// Cracks are polylines in uv space. `pts` is a flat [u, v, u, v, ...] list.

/** A kinked line from a to b: straight runs with small changes of heading, like a crust tearing. */
function wander(rand, ax, ay, bx, by, steps, amp) {
  const pts = [ax, ay];
  const nx = -(by - ay);
  const ny = bx - ax;
  let off = 0;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    off = off * 0.55 + (rand() - 0.5) * amp;
    const env = Math.sin(Math.PI * t) ** 0.5;
    pts.push(ax + (bx - ax) * t + nx * off * env, ay + (by - ay) * t + ny * off * env);
  }
  pts.push(bx, by);
  return pts;
}

/** uv of a point on the top: azimuth in degrees (0 = +Z, 90 = +X), radius 0..1 of the top. */
function polar(az, rr) {
  const a = (az * Math.PI) / 180;
  return [0.5 + UV_RADIUS * rr * Math.sin(a), 0.5 + UV_RADIUS * rr * Math.cos(a)];
}

/**
 * Stroke a crack into the fissure field (red channel). The field is a cone
 * around the centre line whose height is the crack's local strength, so one
 * threshold in the shader opens every crack from its strongest stretch outward
 * and tapers the ends.
 */
function strokeFissure(ctx, S, pts, strength, width) {
  const LEVELS = 48;
  const n = pts.length / 2;
  ctx.globalCompositeOperation = 'lighten';
  ctx.lineCap = 'round';
  for (let k = 0; k < n - 1; k++) {
    const s = (strength(k / (n - 1)) + strength((k + 1) / (n - 1))) * 0.5;
    for (let l = 1; l <= LEVELS; l++) {
      const v = l / LEVELS;
      if (v > s) break;
      ctx.strokeStyle = `rgb(${Math.round(v * 255)},0,0)`;
      ctx.lineWidth = Math.max(0.6, (s - v) * width * S + 0.6);
      ctx.beginPath();
      ctx.moveTo(pts[k * 2] * S, (1 - pts[k * 2 + 1]) * S);
      ctx.lineTo(pts[k * 2 + 2] * S, (1 - pts[k * 2 + 3]) * S);
      ctx.stroke();
    }
  }
}

/** Stroke a hairline crack: it only lowers the blue channel (1 = intact crust). */
function strokeHairline(ctx, S, pts, dark, width) {
  ctx.globalCompositeOperation = 'multiply';
  ctx.strokeStyle = `rgb(255,255,${Math.round(255 * (1 - dark))})`;
  ctx.lineWidth = width * S;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(pts[0] * S, (1 - pts[1]) * S);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i] * S, (1 - pts[i + 1]) * S);
  ctx.stroke();
}

/**
 * The crust's data map, one canvas for the whole top:
 *   R  fissure field (1 on the centre line of a strong crack, falling off sideways)
 *   G  mottle: slow patchiness that drives colour, dryness and the ragged setting front
 *   B  hairline cracks and pores (1 = intact)
 * `scored` lists the chunk's outline as crack paths so the crust is pre-scored
 * exactly where the fork will break it: { pts, fissure: 0..1, width }.
 */
export function drawCrustData(size, scored) {
  const S = size;
  const c = makeCanvas(S);
  const ctx = c.getContext('2d');
  const rand = mulberry32(7411);

  ctx.fillStyle = 'rgb(0,96,255)';
  ctx.fillRect(0, 0, S, S);

  // --- G: mottle. Big soft patches, then smaller ones.
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 150; i++) {
    const big = i < 40;
    const r = (big ? 0.09 + rand() * 0.14 : 0.02 + rand() * 0.05) * S;
    const x = rand() * S;
    const y = rand() * S;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(0,255,0,${big ? 0.17 : 0.12})`);
    g.addColorStop(1, 'rgba(0,255,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.globalCompositeOperation = 'multiply';
  for (let i = 0; i < 70; i++) {
    const r = (0.03 + rand() * 0.1) * S;
    const x = rand() * S;
    const y = rand() * S;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,150,255,0.5)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // --- The crack network. Each entry: [path, fissure strength 0..1, fissure width (uv), hairline darkness].
  const cracks = [];
  const add = (a, b, steps, amp, fissure, width, dark = 0.8) => cracks.push([wander(rand, a[0], a[1], b[0], b[1], steps, amp), fissure, width, dark]);

  // The long split every mug cake gets, running past the middle; the chunk's left edge is one stretch of it.
  add(polar(248, 0.86), polar(232, 0.42), 9, 0.12, 0.9, 0.05);
  add(polar(232, 0.42), polar(205, 0.1), 8, 0.14, 1, 0.062);
  // Radial tears around the dome.
  add(polar(118, 0.2), polar(104, 0.88), 12, 0.11, 0.95, 0.05);
  add(polar(168, 0.3), polar(176, 0.9), 10, 0.12, 0.8, 0.042);
  add(polar(300, 0.26), polar(292, 0.9), 11, 0.12, 0.9, 0.05);
  add(polar(338, 0.42), polar(346, 0.92), 9, 0.1, 0.6, 0.036);
  add(polar(72, 0.5), polar(80, 0.93), 8, 0.1, 0.55, 0.034);
  add(polar(214, 0.5), polar(204, 0.92), 8, 0.1, 0.5, 0.034);
  // Ring-wise tears that join them into plates.
  add(polar(118, 0.5), polar(170, 0.56), 9, 0.14, 0.75, 0.04);
  add(polar(232, 0.42), polar(298, 0.52), 11, 0.14, 0.85, 0.046);
  add(polar(300, 0.26), polar(345, 0.3), 7, 0.16, 0.5, 0.03);
  add(polar(104, 0.74), polar(64, 0.7), 8, 0.12, 0.45, 0.03);
  add(polar(176, 0.72), polar(214, 0.7), 8, 0.12, 0.6, 0.036);
  add(polar(292, 0.76), polar(338, 0.7), 9, 0.12, 0.4, 0.03);
  add(polar(248, 0.7), polar(214, 0.7), 7, 0.12, 0.35, 0.028);
  // Short side branches.
  for (let i = 0; i < 26; i++) {
    const az = rand() * 360;
    const rr = 0.25 + rand() * 0.62;
    const a = polar(az, rr);
    const b = polar(az + (rand() - 0.5) * 34, rr + (rand() - 0.5) * 0.3);
    add(a, b, 5, 0.2, rand() < 0.3 ? 0.3 + rand() * 0.2 : 0, 0.024, 0.45 + rand() * 0.3);
  }

  // --- B: hairlines for every crack, a fine crackle between them, and pores.
  for (const [pts, , , dark] of cracks) strokeHairline(ctx, S, pts, dark, 0.0022);
  for (const s of scored) strokeHairline(ctx, S, s.pts, s.dark, 0.002);
  for (let i = 0; i < 150; i++) {
    const az = rand() * 360;
    const rr = 0.12 + rand() * 0.84;
    const a = polar(az, rr);
    const len = 0.03 + rand() * 0.07;
    const h = rand() * TAU;
    strokeHairline(ctx, S, wander(rand, a[0], a[1], a[0] + Math.cos(h) * len, a[1] + Math.sin(h) * len, 4, 0.3), 0.25 + rand() * 0.35, 0.0013);
  }
  ctx.globalCompositeOperation = 'multiply';
  for (let i = 0; i < 1500; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const r = (0.0007 + rand() * rand() * 0.0026) * S;
    ctx.fillStyle = `rgba(255,255,${Math.round(40 + rand() * 120)},${0.5 + rand() * 0.5})`;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * (0.6 + rand() * 0.4), rand() * 3.14, 0, TAU);
    ctx.fill();
  }

  // --- R: the fissure field.
  const bell = (peak) => (t) => peak * Math.sin(Math.PI * Math.min(1, Math.max(0, t))) ** 0.55;
  for (const [pts, fissure, width] of cracks) if (fissure > 0) strokeFissure(ctx, S, pts, bell(fissure), width);
  for (const s of scored) if (s.fissure > 0) strokeFissure(ctx, S, s.pts, bell(s.fissure), s.width);
  ctx.globalCompositeOperation = 'source-over';

  // The stacked strokes leave the field in fine terraces; the shader takes slopes from it (the
  // fissure bevel, the molten bulge), so smooth it into ramps.
  const img = ctx.getImageData(0, 0, S, S);
  blurChannel(img.data, S, 0, Math.max(1, Math.round(S / 512)));
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Two passes of a separable box blur over one channel of RGBA pixels (edges clamp). */
function blurChannel(px, S, channel, radius) {
  const a = new Float32Array(S * S);
  const b = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) a[i] = px[i * 4 + channel];
  const pass = (src, dst, stepX) => {
    const n = radius * 2 + 1;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) {
          const xx = stepX ? Math.min(S - 1, Math.max(0, x + k)) : x;
          const yy = stepX ? y : Math.min(S - 1, Math.max(0, y + k));
          sum += src[yy * S + xx];
        }
        dst[y * S + x] = sum / n;
      }
    }
  };
  for (let i = 0; i < 2; i++) {
    pass(a, b, true);
    pass(b, a, false);
  }
  for (let i = 0; i < S * S; i++) px[i * 4 + channel] = Math.round(a[i]);
}

/**
 * Tileable crust grain. A microwaved crust never browns: it is a fine sponge whose surface
 * bubbles burst as it set. RG hold the normal's x and y (z is rebuilt in the shader), B the
 * cavity: 1 at the bottom of a burst bubble, so the pores can darken as well as dent.
 */
export function drawCrustGrain(size) {
  const k = size / 512;
  const height = makeCanvas(size);
  const cavity = makeCanvas(size);
  const h = height.getContext('2d');
  const cv = cavity.getContext('2d');
  h.fillStyle = 'rgb(128,128,128)';
  h.fillRect(0, 0, size, size);
  cv.fillStyle = '#000';
  cv.fillRect(0, 0, size, size);
  const wide = { margin: 100 * k };
  const soft = (c, x, y, r, v, alpha) => {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${v},${v},${v},${alpha})`);
    g.addColorStop(1, `rgba(${v},${v},${v},0)`);
    c.fillStyle = g;
    c.fillRect(x - r, y - r, r * 2, r * 2);
  };
  // the sponge swells and sags between the pores
  scatter(h, 150, 11, (c, x, y, rand) => soft(c, x, y, (16 + rand() * 30) * k, rand() < 0.5 ? 255 : 0, 0.2), wide);
  // a fine, dense sandy tooth: what makes it read as crumb under a skin rather than smooth leather
  scatter(h, 6000, 12, (c, x, y, rand) => soft(c, x, y, (0.7 + rand() * 1.6) * k, rand() < 0.5 ? 255 : 0, 0.32));
  // burst bubbles: open holes with a crisp edge, no rim; many tiny ones, a few bigger
  const hole = (c, x, y, r, aspect, turn, rgb, alpha) => {
    c.fillStyle = `rgba(${rgb},${alpha})`;
    c.beginPath();
    c.ellipse(x, y, r, r * aspect, turn, 0, TAU);
    c.fill();
  };
  const BUBBLE = (rand) => [(0.7 + 3.4 * rand() ** 3) * k, 0.6 + rand() * 0.4, rand() * Math.PI, 0.55 + rand() * 0.45];
  scatter(h, 2600, 13, (c, x, y, rand) => {
    const [r, aspect, turn, pit] = BUBBLE(rand);
    hole(c, x, y, r, aspect, turn, '0,0,0', pit);
  });
  scatter(cv, 2600, 13, (c, x, y, rand) => {
    const [r, aspect, turn, pit] = BUBBLE(rand);
    hole(c, x, y, r, aspect, turn, '255,255,255', pit * 0.8);
  });

  const out = heightToNormal(height, 3, { wrap: true });
  const o = out.getContext('2d');
  const img = o.getImageData(0, 0, size, size);
  const cav = cv.getImageData(0, 0, size, size).data;
  for (let p = 2; p < img.data.length; p += 4) img.data[p] = cav[p - 2];
  o.putImageData(img, 0, 0);
  return out;
}

/** Tileable torn crumb: an albedo canvas and a normal canvas with the same air cells. */
export function drawCrumb(size) {
  const k = size / 512;
  const albedo = makeCanvas(size);
  const height = makeCanvas(size);
  const a = albedo.getContext('2d');
  const h = height.getContext('2d');
  a.fillStyle = '#3F2C22';
  a.fillRect(0, 0, size, size);
  h.fillStyle = 'rgb(150,150,150)';
  h.fillRect(0, 0, size, size);

  const blob = (c, x, y, r, rgb, alpha) => {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${rgb},${alpha})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = g;
    c.fillRect(x - r, y - r, r * 2, r * 2);
  };
  // lumpy tear: soft highs and lows, with matching colour shifts
  scatter(a, 260, 21, (c, x, y, rand) => blob(c, x, y, (10 + rand() * 30) * k, rand() < 0.5 ? '92,64,48' : '30,18,12', 0.35));
  scatter(h, 260, 21, (c, x, y, rand) => {
    const r = (10 + rand() * 30) * k;
    blob(c, x, y, r, rand() < 0.5 ? '255,255,255' : '0,0,0', 0.3);
  });
  // air cells: dark, sharp-edged pits of every size
  const cell = (c, x, y, rand, fill) => {
    const r = (1.2 + rand() * rand() * 11) * k;
    c.fillStyle = fill;
    c.beginPath();
    c.ellipse(x, y, r, r * (0.55 + rand() * 0.45), rand() * 3.14, 0, TAU);
    c.fill();
  };
  scatter(a, 900, 22, (c, x, y, rand) => cell(c, x, y, rand, 'rgba(20,11,7,0.82)'));
  scatter(h, 900, 22, (c, x, y, rand) => cell(c, x, y, rand, 'rgba(0,0,0,0.85)'));
  // fine grain
  scatter(a, 1600, 23, (c, x, y, rand) => blob(c, x, y, (1.5 + rand() * 3) * k, rand() < 0.5 ? '104,74,56' : '24,13,8', 0.4));
  scatter(h, 1600, 23, (c, x, y, rand) => blob(c, x, y, (1.5 + rand() * 3) * k, rand() < 0.5 ? '255,255,255' : '0,0,0', 0.4));
  return { albedo, normal: heightToNormal(height, 3.4, { wrap: true }) };
}

// ------------------------------------------------------------ room light ---
// The cake's materials reflect the rig's dark gloss studio (wet batter, molten chocolate), but their
// dry parts (set crust, torn crumb) are matte and belong in the bright room that lights every other
// matte thing. These swap the gloss studio's diffuse for the room's wherever `weight` says the
// surface is dry. The two studios share size and rotation, so one envMapRotation serves both.
const ROOM_PARS = /* glsl */ `
uniform sampler2D uRoomEnv;
uniform vec2 uRoom; // the room's intensity, 1 while it is bound
`;

const roomLight = (weight) => /* glsl */ `
	#if defined( ENVMAP_TYPE_CUBE_UV )
	if ( uRoom.y > 0.0 && ${weight} > 0.0 ) {
		vec3 rmIrr = PI * textureCubeUV( uRoomEnv, envMapRotation * inverseTransformDirection( geometryNormal, viewMatrix ), 1.0 ).rgb * uRoom.x;
		reflectedLight.indirectDiffuse += BRDF_Lambert( material.diffuseColor ) * ( rmIrr - iblIrradiance ) * ${weight};
	}
	#endif
`;

/** The room's uniforms; keep them current with bindRoom (the stage can re-bake its studios). */
export function roomUniforms() {
  return { uRoomEnv: { value: null }, uRoom: { value: new THREE.Vector2(1, 0) } };
}

/** Point room uniforms at the stage's bright studio. No allocation: fine per frame. */
export function bindRoom(uniforms, stage) {
  const env = stage ? stage.scene.environment : null;
  uniforms.uRoomEnv.value = env;
  uniforms.uRoom.value.set(stage ? stage.scene.environmentIntensity : 1, env ? 1 : 0);
}

// ----------------------------------------------------------------- crust ----
const CRUST_PARS = /* glsl */ `${ROOM_PARS}
uniform sampler2D uCrustData;
uniform sampler2D uCrustGrain;
uniform vec4 uBake; // crust 0..1, fissure openness 0..1, grain repeat, fissure depth (uv)
uniform vec4 uRelief; // fissure lip depth, hairline depth (world units), grain strength, molten glow
uniform vec3 uColCrust;
uniform vec3 uColDry;
uniform vec3 uColEdge;
uniform vec3 uColMolten;
uniform vec3 uColWall;
uniform vec3 uColGlow;

// tangent frame from screen-space derivatives (the mesh carries no tangents)
mat3 ckFrame( vec3 eyePos, vec3 N, vec2 uv ) {
	vec3 q0 = dFdx( eyePos );
	vec3 q1 = dFdy( eyePos );
	vec2 st0 = dFdx( uv );
	vec2 st1 = dFdy( uv );
	vec3 q1perp = cross( q1, N );
	vec3 q0perp = cross( N, q0 );
	vec3 T = q1perp * st0.x + q0perp * st1.x;
	vec3 B = q1perp * st0.y + q0perp * st1.y;
	float det = max( dot( T, T ), dot( B, B ) );
	float scale = ( det == 0.0 ) ? 0.0 : inversesqrt( det );
	return mat3( T * scale, B * scale, N );
}
// Mikkelsen bump with heights in world units, so the relief is the same at any zoom
vec3 ckBump( vec3 surfPos, vec3 N, vec2 dHdxy, float faceDir ) {
	vec3 sx = dFdx( surfPos );
	vec3 sy = dFdy( surfPos );
	vec3 R1 = cross( sy, N );
	vec3 R2 = cross( N, sx );
	float det = dot( sx, R1 ) * faceDir;
	vec3 grad = sign( det ) * ( dHdxy.x * R1 + dHdxy.y * R2 );
	return normalize( abs( det ) * N - grad );
}
// height of the crust skin: it dips toward an open fissure and into hairlines and pores
float ckRelief( vec4 d, float th ) {
	float lip = smoothstep( th - 0.36, th, d.r );
	return - uRelief.x * lip * lip - uRelief.y * ( 1.0 - d.b );
}
// the molten floor of an open fissure bulges up between its walls, steepest where it meets them
float ckBulge( float r, float th ) {
	return uRelief.x * 1.4 * sqrt( clamp( ( r - th ) * 3.0, 0.0, 1.0 ) );
}
`;

const CRUST_LOOK = /* glsl */ `
	float ckCoat = 1.0;
	float ckCoatRough = 0.0;
	float ckAo = 1.0;
	float ckSpecOcc = 1.0;
	float ckPool = 0.0;
	vec3 ckFilmN = vec3( 0.0, 0.0, 1.0 );
	float ckFilm = 0.0;
	float ckDull = 0.0;
	float ckRoom = 0.0;
	if ( uBake.x > 0.0 ) {
		vec2 ckUv = vUv;
		vec4 ckD = texture2D( uCrustData, ckUv );
		float ckRho = length( ckUv - 0.5 ) / ${UV_RADIUS.toFixed(2)};
		float ckMott = ckD.g;

		// The skin sets from the wall inward; the mottle makes the front ragged.
		float ckFront = clamp( ckRho + ( ckMott - 0.5 ) * 0.5, 0.0, 1.0 );
		float ckLo = 0.6 * pow( 1.0 - ckFront, 1.3 );
		float ckSet = smoothstep( ckLo, ckLo + 0.3, uBake.x );
		// The middle never quite sets: darker and glossy ("stop while the centre is glossy").
		float ckMiddle = 1.0 - smoothstep( 0.08, 0.34, ckRho + ( ckMott - 0.5 ) * 0.5 );
		float ckBaked = ckSet * ( 1.0 - 0.72 * ckMiddle );

		// Fissures open as the crust tightens, strongest stretch first.
		float ckTh = mix( 1.03, 0.4, uBake.y );
		float ckAa = max( fwidth( ckD.r ), 0.012 );
		float ckOpen = smoothstep( ckTh - ckAa, ckTh + ckAa, ckD.r ) * ckSet;

		// Parallax into the fissure: where the shifted lookup is still open we see the molten
		// floor, otherwise the far wall of the crack.
		mat3 ckT = ckFrame( - vViewPosition, normal, ckUv );
		vec3 ckV = normalize( vViewPosition );
		vec2 ckShift = vec2( dot( ckV, ckT[ 0 ] ), dot( ckV, ckT[ 1 ] ) ) / max( dot( ckV, normal ), 0.3 ) * uBake.w;
		vec2 ckFloorUv = ckUv - ckShift;
		float ckFloorR = texture2D( uCrustData, ckFloorUv ).r;
		ckPool = ckOpen * smoothstep( ckTh - ckAa, ckTh + ckAa, ckFloorR );
		float ckWall = ckOpen - ckPool;
		float ckSkin = ckBaked * ( 1.0 - ckOpen );
		// the sponge shows through wherever it has set, the wet middle included: it is bubbly, not glazed
		float ckSponge = ckSet * ( 1.0 - ckOpen ) * ( 1.0 - 0.3 * ckMiddle );

		// Relief: two scales of tiling grain plus the bevel of the cracks, only where the skin has set.
		vec4 ckGa = texture2D( uCrustGrain, ckUv * uBake.z );
		vec4 ckGb = texture2D( uCrustGrain, ckUv * uBake.z * 0.37 + 0.31 );
		vec2 ckGxy = ( ckGa.xy * 2.0 - 1.0 + ( ckGb.xy * 2.0 - 1.0 ) * 0.5 ) * uRelief.z * ckSponge;
		// the drier patches set first and burst the most bubbles; the damp ones stay smoother
		float ckCav = max( ckGa.z, ckGb.z * 0.7 ) * ckSponge * mix( 0.4, 1.25, smoothstep( 0.25, 0.85, ckMott ) );
		vec2 ckDu = dFdx( ckUv );
		vec2 ckDv = dFdy( ckUv );
		float ckH0 = ckRelief( ckD, ckTh );
		vec2 ckDH = vec2(
			ckRelief( texture2D( uCrustData, ckUv + ckDu ), ckTh ) - ckH0,
			ckRelief( texture2D( uCrustData, ckUv + ckDv ), ckTh ) - ckH0 );
		vec3 ckSkinN = ckBump( - vViewPosition, normalize( ckT * vec3( ckGxy, 1.0 ) ), ckDH * ckSkin, faceDirection );
		float ckB0 = ckBulge( ckFloorR, ckTh );
		vec2 ckDB = vec2(
			ckBulge( texture2D( uCrustData, ckFloorUv + ckDu ).r, ckTh ) - ckB0,
			ckBulge( texture2D( uCrustData, ckFloorUv + ckDv ).r, ckTh ) - ckB0 );
		vec3 ckPoolN = ckBump( - vViewPosition, nonPerturbedNormal, ckDB, faceDirection );
		normal = normalize( mix( ckSkinN, ckPoolN, ckPool ) );

		// A crack only sees the sky straight above it: grazing reflections hit its far wall.
		float ckSky = smoothstep( 0.3, 0.9, dot( reflect( - ckV, normal ), nonPerturbedNormal ) );
		ckSpecOcc = 1.0 - ckOpen * ( 1.0 - mix( 0.08, 1.0, ckSky ) * ( 1.0 - ckWall ) );

		// Colour: dry cocoa skin, lighter where it dried most, a darker fudgy ring at the wall,
		// shade in every burst bubble and hairline.
		float ckHair = 1.0 - ckD.b;
		vec3 ckCrust = mix( uColCrust, uColDry, smoothstep( 0.3, 0.9, ckMott ) );
		ckCrust = mix( ckCrust, uColEdge, smoothstep( 0.72, 1.0, ckRho ) * 0.55 );
		ckCrust *= ( 1.0 - 0.6 * ckHair ) * ( 1.0 - 0.55 * ckCav );
		ckCrust *= 1.0 - 0.4 * smoothstep( ckTh - 0.3, ckTh, ckD.r ); // the lip of a fissure is damp
		vec3 ckWet = mix( diffuseColor.rgb, uColMolten, ckSet * 0.8 );
		vec3 ckCol = mix( ckWet, ckCrust, ckBaked );
		ckCol = mix( ckCol, uColWall, ckWall );
		ckCol = mix( ckCol, uColMolten, ckPool );
		diffuseColor.rgb = ckCol;

		// The body under the wet film goes matte early; the film itself (the clearcoat) is there or it
		// is not, so the setting front stays crisp instead of a band of half-gloss haze. The tacky middle
		// keeps a thinner film than the batter had; damper patches of skin keep a faint, broad sheen.
		float ckDamp = 1.0 - smoothstep( 0.3, 0.8, ckMott );
		float ckRough = mix( roughnessFactor, 0.94 - 0.16 * ckDamp - 0.2 * ckHair, smoothstep( 0.0, 0.4, ckSet ) );
		ckRough = mix( ckRough, 0.6, ckWall );
		roughnessFactor = mix( ckRough, 0.1, ckPool );
		float ckKeep = 1.0 - smoothstep( 0.35, 0.65, ckSkin );
		ckCoat = max( ckKeep, 0.06 * ckDamp * ckSkin ) * ( 1.0 - ckWall ) * ( 1.0 - 0.6 * ckMiddle * ckSet );
		ckCoatRough = 0.5 * ( 1.0 - ckKeep ) * ( 1.0 - ckPool );
		// a porous skin shadows its own sheen
		ckDull = 0.4 * ckSkin;
		ckRoom = clamp( ckSkin + ckWall, 0.0, 1.0 );
		// the film over the middle drapes over the sponge's swells and pores, so its highlight breaks up
		ckFilm = ckMiddle * ckSet * ( 1.0 - ckOpen );
		ckFilmN = normalize( ckT * vec3( ( ckGb.xy * 2.0 - 1.0 ) * 0.07, 1.0 ) );
		// seen at a glance the swells hide the film in their hollows, so a low camera gets glints, not a milky sheet
		ckCoat *= 1.0 - 0.7 * ckFilm * ( 1.0 - smoothstep( 0.3, 0.75, dot( ckV, nonPerturbedNormal ) ) );
		ckAo = ( 1.0 - 0.5 * ckCav ) * ( 1.0 - 0.5 * ckMiddle * ckSet ) * ( 1.0 - 0.45 * ckOpen );
		totalEmissiveRadiance += uColGlow * ( ckPool * uRelief.w );
	}
`;

// The molten floor's coat follows its bulge, so a crack shows a thin highlight line rather than a
// flat mirror; the middle's film follows the sponge under it.
const CRUST_COAT_NORMAL = /* glsl */ `
	if ( ckPool + ckFilm > 0.0 ) {
		clearcoatNormal = normalize( mix( clearcoatNormal, normal, ckPool ) );
		clearcoatNormal = normalize( mix( clearcoatNormal, ckFilmN, ckFilm ) );
	}
`;

const CRUST_COAT = /* glsl */ `
	material.clearcoat = saturate( material.clearcoat * ckCoat );
	material.clearcoatRoughness = max( material.clearcoatRoughness, ckCoatRough );
	material.specularColor *= 1.0 - ckDull;
	material.specularColorBlended *= 1.0 - ckDull;
	material.specularF90 *= 1.0 - ckDull;
`;

const CRUST_AO = /* glsl */ `${roomLight('ckRoom')}
	reflectedLight.indirectSpecular *= ckAo * ckSpecOcc;
	reflectedLight.indirectDiffuse *= mix( 1.0, ckAo, 0.6 );
	reflectedLight.directSpecular *= ckSpecOcc;
	clearcoatSpecularIndirect *= ckAo * ckSpecOcc;
	clearcoatSpecularDirect *= ckSpecOcc;
`;

/**
 * The top of the cake. With uBake.x = 0 it renders exactly as its base values:
 * the shared stirred-batter material.
 */
export function createCrustMaterial({ data, grain, room }) {
  // a cocoa skin: microwaved, it never browns
  const day = { crust: color(COLOURS.crust), dry: color(COLOURS.dry), edge: color(COLOURS.edge) };
  const uniforms = {
    ...room,
    uCrustData: { value: data },
    uCrustGrain: { value: grain },
    uBake: { value: new THREE.Vector4(0, 0, 7, 0.005) },
    uRelief: { value: new THREE.Vector4(0.0045, 0.0012, 1.4, 0.05) },
    uColCrust: { value: day.crust.clone() },
    uColDry: { value: day.dry.clone() },
    uColEdge: { value: day.edge.clone() },
    uColMolten: { value: color(COLOURS.molten) },
    uColWall: { value: color(COLOURS.crackWall) },
    uColGlow: { value: color(COLOURS.glow) },
  };
  const material = new THREE.MeshPhysicalMaterial({
    color: color(PALETTE.batter),
    roughness: 0.2,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.1,
  });
  applyGloss(material, GLOSS_BATTER);
  material.defines.USE_UV = '';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = patch(shader.fragmentShader, '#include <common>', `#include <common>\n${CRUST_PARS}`);
    shader.fragmentShader = patch(shader.fragmentShader, '#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${CRUST_LOOK}`);
    shader.fragmentShader = patch(shader.fragmentShader, '#include <clearcoat_normal_fragment_maps>', `#include <clearcoat_normal_fragment_maps>\n${CRUST_COAT_NORMAL}`);
    shader.fragmentShader = patch(shader.fragmentShader, '#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${CRUST_COAT}`);
    shader.fragmentShader = patch(shader.fragmentShader, '#include <lights_fragment_end>', `#include <lights_fragment_end>\n${CRUST_AO}`);
  };
  material.customProgramCacheKey = () => 'cake-crust-v2';
  /** Follow the key's warmth (stage.light.warmth, 0 day .. 1 the lamp). Uniforms only: fine per frame. */
  function setWarmth(warmth) {
    forWarmth(uniforms.uColCrust.value, day.crust, warmth);
    forWarmth(uniforms.uColDry.value, day.dry, warmth);
    forWarmth(uniforms.uColEdge.value, day.edge, warmth);
  }
  return { material, uniforms, setWarmth };
}

// ----------------------------------------------------------------- crumb ----
const CRUMB_VERTEX_PARS = /* glsl */ `
attribute vec2 aCrumb; // wetness 0..1, depth below the crust (world units)
varying vec2 vCrumb;
`;

const CRUMB_PARS = /* glsl */ `${ROOM_PARS}
varying vec2 vCrumb;
uniform vec3 uColMolten;
uniform vec3 uColSkin;
uniform vec3 uColGlow;
`;

const CRUMB_LOOK = /* glsl */ `
	float cbCoat;
	float cbDry;
	{
		float cbTex = dot( texture2D( map, vMapUv ).rgb, vec3( 3.2 ) );
		// molten chocolate coats the torn face from below, with a ragged, clinging edge
		float cbWet = smoothstep( 0.42, 0.62, vCrumb.x + ( cbTex - 0.5 ) * 0.34 );
		// the thin baked skin at the top edge of a torn face
		float cbSkin = ( 1.0 - smoothstep( 0.004, 0.014, vCrumb.y + ( cbTex - 0.5 ) * 0.008 ) ) * ( 1.0 - cbWet );
		diffuseColor.rgb = mix( diffuseColor.rgb, uColSkin, cbSkin * 0.8 );
		diffuseColor.rgb = mix( diffuseColor.rgb, uColMolten, cbWet );
		roughnessFactor = mix( mix( roughnessFactor, 0.9, cbSkin ), 0.08, cbWet );
		normal = normalize( mix( normal, nonPerturbedNormal, cbWet * 0.9 ) );
		cbCoat = mix( 0.16 * ( 1.0 - cbSkin ), 1.0, cbWet );
		cbDry = 1.0 - cbWet;
		totalEmissiveRadiance += uColGlow * ( cbWet * 0.05 );
	}
`;

const CRUMB_COAT = /* glsl */ `
	material.clearcoat = saturate( material.clearcoat * cbCoat );
`;

/** Torn faces: moist, porous crumb with a baked skin at the top and molten chocolate clinging below. */
export function createCrumbMaterial({ map, normalMap, room }) {
  const daySkin = color(COLOURS.crust);
  const dayTint = color('#ffffff');
  const uniforms = {
    ...room,
    uColMolten: { value: color(COLOURS.molten) },
    uColSkin: { value: daySkin.clone() },
    uColGlow: { value: color(COLOURS.glow) },
  };
  const material = new THREE.MeshPhysicalMaterial({
    color: color('#ffffff'),
    map,
    normalMap,
    normalScale: new THREE.Vector2(1.5, 1.5),
    roughness: 0.6,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.28,
  });
  applyGloss(material, GLOSS_MOLTEN); // the molten coat mirrors what the strands and the pool mirror
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = patch(shader.vertexShader, '#include <common>', `#include <common>\n${CRUMB_VERTEX_PARS}`);
    shader.vertexShader = patch(shader.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\n\tvCrumb = aCrumb;');
    shader.fragmentShader = patch(shader.fragmentShader, '#include <common>', `#include <common>\n${CRUMB_PARS}`);
    shader.fragmentShader = patch(shader.fragmentShader, '#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${CRUMB_LOOK}`);
    shader.fragmentShader = patch(shader.fragmentShader, '#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${CRUMB_COAT}`);
    shader.fragmentShader = patch(shader.fragmentShader, '#include <lights_fragment_end>', `#include <lights_fragment_end>\n${roomLight('cbDry')}`);
  };
  material.customProgramCacheKey = () => 'cake-crumb-v2';
  /** Follow the key's warmth, as the crust does. */
  function setWarmth(warmth) {
    forWarmth(uniforms.uColSkin.value, daySkin, warmth);
    forWarmth(material.color, dayTint, warmth);
  }
  return { material, setWarmth };
}

/** The molten chocolate's body, shared by the pool, the strands and the drips. */
export const MOLTEN_BODY = {
  color: color(COLOURS.molten),
  emissive: color(COLOURS.glow),
  emissiveIntensity: 0.05,
};

/** Mirror-gloss molten chocolate for the strands and the drips (the pool has its own, see cake.pool.js). */
export function createMoltenMaterial() {
  return moltenMaterial({ roughness: 0.1, clearcoatRoughness: 0.04, ...MOLTEN_BODY });
}

/** Build every map the cake needs. `scored` is the chunk outline (see drawCrustData). */
export function createCakeTextures(ctx, scored) {
  const scale = ctx.quality.textureScale;
  const aniso = Math.min(8, ctx.maxAnisotropy || 4);
  const data = canvasTexture(drawCrustData(1024 * scale, scored), { srgb: false, anisotropy: aniso });
  const grain = canvasTexture(drawCrustGrain(512 * scale), { srgb: false, wrap: true, anisotropy: aniso });
  const crumb = drawCrumb(512 * scale);
  const crumbMap = canvasTexture(crumb.albedo, { srgb: true, wrap: true, anisotropy: aniso });
  const crumbNormal = canvasTexture(crumb.normal, { srgb: false, wrap: true, anisotropy: aniso });
  return { data, grain, crumbMap, crumbNormal };
}
