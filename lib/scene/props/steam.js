// Steam: thin curling wisps that stretch as they rise, fold over and dissolve.
//
// Origin = the emission point (top of the mug, the kettle's spout, the microwave
// doorway); the plume rises along +Y. One draw call: a dozen ribbons facing the
// lens, each a strip whose centreline curls in the vertex shader. What is seen on
// a ribbon is drawn in the fragment shader: folds of a thin sheet of vapour (bright
// where the sheet is edge-on, a faint veil between), carried upward with the wisp
// and eaten away by a noise texture as it climbs. Its colour follows the light that
// reaches it: white by day, cream under the night lamp, glowing when backlit, and
// lit by any point light beside it (inside the microwave, the oven's lamp).
// Stateless and looping: every vertex and pixel is a pure function of its seed,
// the params and time.

import * as THREE from '../three.js';
import { PALETTE } from '../core/materials.js';
import { clamp, mulberry32, TAU } from '../core/math.js';
import { makeCanvas, canvasTexture, tileFbm2 } from '../core/textures.js';

const LOOP = 64; // seconds: shader time wraps here, so every rate below is a whole number of cycles per LOOP
const WISPS = 12; // ribbons at full quality
const SEGMENTS = 64; // along each ribbon: enough to bend smoothly through three curls

const VERT = /* glsl */ `
attribute vec4 aWisp;    // phase, compass angle of its root, distance of the root from the centre, rise rate (rows per second)
attribute vec4 aLook;    // half width, share of the full height, index, density
uniform float uTime;
uniform float uHeight;
uniform float uSpread;
uniform float uLean;
uniform vec2 uSway;      // phases of the two slow meanders the whole plume shares
uniform float uRows;     // rows along a wisp: more in a tall plume, so its eddies keep their size and pace in the room
varying vec3 vStrip;     // offset from the centreline, half width there, along (0..1)
varying vec4 vWisp;      // seed, row, density, index
varying vec3 vLamp;      // what the scene's point lights (the oven lamp) add to the stage's level
const float TAU = 6.28318530718;
const float LAMP_SCATTER = 0.08; // share of a lamp's irradiance the vapour sends towards the lens
#if NUM_POINT_LIGHTS > 0
struct PointLight { vec3 position; vec3 color; float distance; float decay; };
uniform PointLight pointLights[ NUM_POINT_LIGHTS ];
#endif

// What rises with the steam: curls and texture are functions of this, so they travel up together
// and stretch as the wisp accelerates.
float rowAt( float v ) {
  return pow( v, 0.7 ) * uRows - uTime * aWisp.w;
}

vec3 centreAt( float v ) {
  float h = uHeight * aLook.y;
  float row = rowAt( v );
  float grow = smoothstep( 0.0, 0.45, v ) * ( 0.3 + 0.7 * v );          // straight off the surface, wilder higher up
  float a1 = TAU * ( row * 2.0 + aWisp.x );
  float a2 = TAU * ( row * 3.0 + aWisp.x * 3.1 ) + 1.7;
  float a3 = TAU * ( row * 1.0 + aWisp.x * 5.3 ) + 0.6;
  // a roll superimposed on the rise: sideways, and a little up-and-down so the wisp bunches and
  // stretches. Never so fast that it runs level for long: the strip is sliced level (see main).
  vec3 curl = vec3(
    sin( a1 ) * 0.55 + sin( a2 ) * 0.3 + sin( a3 ) * 0.4,
    -cos( a1 ) * 0.15 - cos( a2 ) * 0.08,
    cos( a3 ) * 0.5 + sin( a2 + 1.1 ) * 0.3
  ) * ( min( uSpread, h * 0.3 ) * 0.42 * grow );
  vec2 away = vec2( cos( aWisp.y ), sin( aWisp.y ) ) * ( aWisp.z * uSpread * ( 0.5 + 0.7 * pow( v, 1.3 ) ) );
  // the room's air moves the plume as one: a slow meander that climbs with it, so even a narrow
  // jet wanders instead of standing like a spear
  float y = v * aLook.y;
  vec2 sway = vec2(
    sin( TAU * y * 0.9 - uSway.x ) + 0.6 * sin( TAU * y * 1.7 - uSway.y + 2.0 ),
    cos( TAU * y * 0.7 - uSway.y ) * 0.8
  ) * ( uHeight * 0.05 * pow( y, 1.5 ) );
  return vec3( away.x + sway.x + uLean * h * pow( v, 1.6 ), v * h, away.y + sway.y ) + curl;
}

void main() {
  float v = position.y;
  vec4 mv = modelViewMatrix * vec4( centreAt( v ), 1.0 );

  // a ribbon of vapour turns as it rises: edge-on it is narrower and a little denser
  float row = rowAt( v );
  float face = abs( cos( TAU * ( row * ( 1.0 + mod( aLook.z, 2.0 ) ) + aWisp.x * 2.3 ) ) );
  float thin = 0.45 + 0.55 * face;
  // a short plume keeps slender wisps: width follows the spread only while the wisp stays several times longer than wide
  float halfW = aLook.x * min( uSpread, uHeight * 0.25 ) * ( 0.45 + 0.55 * smoothstep( 0.0, 0.55, v ) ) * thin;
  // The strip is sliced level with the lens (not square to its own direction): every quad then has
  // parallel ends, so offset / half width, divided per pixel, is exact and the folds never kink at
  // a quad's diagonal. Where the wisp runs slanted it reads thinner, as a turning sheet does; where
  // it runs level on screen the slice collapses to a hard sliver, so it is let go there instead.
  vec2 ahead = ( modelViewMatrix * vec4( centreAt( v + 0.01 ), 1.0 ) ).xy - mv.xy;
  float stand = smoothstep( 0.1, 0.4, abs( ahead.y ) / max( length( ahead ), 1e-5 ) );
  mv.x += halfW * position.x;

  vStrip = vec3( halfW * position.x, halfW, v );
  vWisp = vec4( aWisp.x * 7.31, row, aLook.w * stand * mix( 1.0, 1.0 / thin, 0.25 ), aLook.z );
  // Vapour is lit by every lamp near it, not only the stage's key: inside the oven its own lamp is the
  // light, and steam it misses reads as grey smoke. Same falloff as three's (positions are in view space).
  // Bright vapour reads paler than the lamp-lit walls behind it (a lens rolls highlights off towards
  // white): at the lamp's full saturation it read as flames.
  vLamp = vec3( 0.0 );
  #if NUM_POINT_LIGHTS > 0
  for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {
    float d = length( pointLights[ i ].position - mv.xyz );
    float cut = pointLights[ i ].distance > 0.0 ? pow( clamp( 1.0 - pow( d / pointLights[ i ].distance, 4.0 ), 0.0, 1.0 ), 2.0 ) : 1.0;
    vec3 lit = pointLights[ i ].color * ( cut / max( pow( d, pointLights[ i ].decay ), 0.01 ) );
    vLamp += mix( vec3( dot( lit, vec3( 0.2126, 0.7152, 0.0722 ) ) ), lit, 0.35 );
  }
  vLamp *= LAMP_SCATTER;
  #endif
  gl_Position = projectionMatrix * mv;
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uMist;      // R broad blotches, G mist, B erosion
uniform float uAmount;
uniform float uCover;         // how much one wisp hides at full amount
uniform float uGlow;          // light scattered towards the lens on top of the cover: backlit or honey-warm steam
uniform float uDrift;         // slow scroll, so no two passes of a wisp look alike
uniform vec3 uCore;           // the colours of the vapour, already following the rig's warmth and warm
uniform vec3 uBody;
uniform float uLevel;         // how much of the stage's light reaches it
varying vec3 vStrip;
varying vec4 vWisp;
varying vec3 vLamp;
const float TAU = 6.28318530718;

// arithmetic only (no sin of a large number), so it gives the same folds on every GPU
float hash( float n ) {
  n = fract( n * 0.1031 );
  n *= n + 33.33;
  n *= n + n;
  return fract( n );
}

// How strongly one fold shows at this height: each swells and fades along its length.
float swell( float id, float row ) {
  float h = hash( id );
  return smoothstep( -0.3, 0.7, sin( TAU * ( row * 0.5 + h ) ) + 0.4 * sin( TAU * ( row * 1.5 + h * 7.0 ) ) );
}

// A family of folds in a sheet of vapour, f counting them across the ribbon: each is a thin bright
// edge (the sheet seen edge-on) with the sheet itself trailing off to one side. Returns ( edge, sheet ).
// - soft widens the edges where the ribbon is narrow, so a fold is as thick in the room wherever it
//   is and the pinched foot of a wisp blurs into haze instead of drawing hairs.
// - family is a whole number, so every fold has a whole number and both sides of it look up exactly
//   the same random values (sums of fractions round differently on either side and leave a seam).
vec2 folds( float f, float row, float family, float soft ) {
  float id = floor( f );
  float t = f - id;
  float fold = id + family;
  float s0 = swell( fold, row );
  float s1 = swell( fold + 1.0, row );
  // a fold keeps its thickness on screen however far it slants across the ribbon, and is never
  // thinner than a pixel and a bit, or the edges crawl
  vec2 grad = vec2( dFdx( f ), dFdy( f ) );
  float steep = length( grad );
  float px = steep * 1.3;
  soft *= min( steep / max( abs( grad.x ), 1e-6 ), 12.0 );
  // where a fold weakens it has spread into haze: wider as it fades, so it never ends in a point
  float w0 = min( 0.5, mix( 0.05, 0.17, hash( fold + 0.5 ) ) * soft * ( 2.0 - s0 ) );
  float w1 = min( 0.5, mix( 0.05, 0.17, hash( fold + 1.5 ) ) * soft * ( 2.0 - s1 ) );
  float e0 = max( w0, px );
  float e1 = max( w1, px );
  float u = 1.0 - t;
  float edge = exp( -t * t / ( e0 * e0 ) ) * s0 * w0 / e0 + exp( -u * u / ( e1 * e1 ) ) * s1 * w1 / e1;
  // the sheet hangs off one side of its fold, and a little vapour glows round both sides
  float sheet = smoothstep( 0.0, 0.1, t ) * exp( -t * 2.4 ) * ( 1.0 - t * t ) * s0
    + 0.5 * ( exp( -t * t / ( e0 * e0 * 12.0 ) ) * s0 + exp( -u * u / ( e1 * e1 * 12.0 ) ) * s1 );
  return vec2( edge, sheet );
}

void main() {
  float x = clamp( vStrip.x / vStrip.y, -1.0, 1.0 );
  float v = vStrip.z;
  float row = vWisp.y;
  float seed = vWisp.x;

  // two families that wander across the ribbon in opposite senses, so edges cross and part;
  // the wander grows as the wisp climbs, which is what curls its top over
  float wild = 0.6 + 1.1 * v;
  float bendA = wild * ( 0.55 * sin( TAU * ( row * 0.5 + seed ) ) + 0.3 * sin( TAU * ( row * 1.5 + seed * 3.0 + uDrift ) ) );
  float bendB = wild * ( 0.5 * sin( TAU * ( row * 1.0 + seed * 5.0 ) + 1.3 ) - 0.35 * sin( TAU * ( row * 0.5 - uDrift + seed ) ) );
  float soft = clamp( 0.11 / vStrip.y, 1.0, 5.0 ) * ( 1.0 + 1.4 * smoothstep( 0.35, 0.9, v ) );
  float index = floor( vWisp.w + 0.5 );
  vec2 a = folds( x * 0.95 + bendA + seed * 13.0, row, index * 37.0, soft );
  vec2 b = folds( -x * 1.7 + bendB + seed * 29.0, row + 0.37, index * 37.0 + 500.0, soft * 1.7 );

  // both samples repeat every two rows, like everything else that rides the wisp (see looped)
  vec2 uv = vec2( x * 0.16 + seed, row * 0.5 );
  vec3 mist = texture2D( uMist, uv ).rgb;
  vec3 slow = texture2D( uMist, uv * vec2( 0.7, 1.0 ) + vec2( 0.31, uDrift ) ).rgb;

  float sides = 1.0 - x * x;
  sides *= sides;
  float born = smoothstep( 0.02, 0.2, v );
  // dissolve: it thins evenly as it climbs and evaporates in patches, wide and faint at the top
  // rather than tapering to a point
  float gone = mix( -0.4, 0.7, v ) + ( 1.0 - uAmount ) * 0.15;
  float left = ( 1.0 - v ) * smoothstep( gone - 0.4, gone + 0.4, slow.r * 0.5 + mist.b * 0.5 );
  // off the surface the vapour is a soft haze; it shears into wisps as it climbs
  float wispy = smoothstep( 0.05, 0.5, v );
  float edges = ( a.x * 0.5 + b.x * 0.28 ) * mix( 0.35, 1.0, wispy );
  float veil = smoothstep( 0.3, 0.8, mist.g ) * ( 0.6 + 0.4 * slow.g );
  float body = a.y * 0.34 + b.y * 0.16 + veil * 0.22;
  float density = ( edges + body ) * sides * born * left * vWisp.z;
  float alpha = clamp( density * uAmount * uCover, 0.0, 1.0 );
  if ( alpha < 0.003 ) discard;

  // a cool white core inside a soft pale body by day, cream under the lamp, honey when warm
  float core = smoothstep( 0.05, 0.4, density );
  // the lamps' light comes off white vapour: it carries its own warmth, a honey tint on top turned it orange
  vec3 lit = mix( uBody, uCore, core ) * uLevel + vLamp * mix( 0.8, 1.0, core );
  gl_FragColor = vec4( min( lit, 1.0 ), alpha );
  #include <colorspace_fragment>
  // premultiplied by hand so the glow can add light without adding cover
  gl_FragColor.rgb *= alpha * ( 1.0 + uGlow * mix( 0.4, 1.0, core ) );
}
`;

// One tiling data texture of soft noise: R broad blotches, G mist, B finer erosion.
// (The thin folds are drawn analytically in the shader, so they stay smooth at any distance.)
function mistTexture(size) {
  const canvas = makeCanvas(size);
  const g = canvas.getContext('2d');
  const img = g.createImageData(size, size);
  const d = img.data;
  const stretch = (n) => clamp((n - 0.5) * 2 + 0.5);
  let p = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      d[p++] = 255 * stretch(tileFbm2(u, v, 2, 3, 53));
      d[p++] = 255 * stretch(tileFbm2(u, v, 3, 3, 61));
      d[p++] = 255 * stretch(tileFbm2(u, v, 4, 4, 77));
      d[p++] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return canvasTexture(canvas, { srgb: false, wrap: true, anisotropy: 1 });
}

/** A rate near `perSecond` that completes a whole, even number of cycles per LOOP, so the wrap is invisible. */
const looped = (perSecond) => (Math.max(1, Math.round((perSecond * LOOP) / 2)) * 2) / LOOP;

const HG = 0.6; // forward-scattering lobe of fine water droplets (Henyey-Greenstein g)

export function create(ctx) {
  const quality = ctx.quality || {};
  const stage = ctx.stage || null;
  const group = new THREE.Group();
  group.name = 'steam';

  const params = {
    amount: 1, // 0..1: overall opacity / density; 0 draws nothing
    height: 1.5, // how far the wisps rise before they are gone
    spread: 0.35, // how wide the plume opens (its radius near the top)
    lean: 0, // sideways drift in X as a share of the height, as if a gentle draught
    warm: 0, // 0..1: tint toward honey and glow, for backlit night shots
  };

  // --- Geometry: every wisp is a strip of SEGMENTS quads; position = (side, along, 0) -----
  const perWisp = (SEGMENTS + 1) * 2;
  const pos = new Float32Array(WISPS * perWisp * 3);
  const wisp = new Float32Array(WISPS * perWisp * 4);
  const look = new Float32Array(WISPS * perWisp * 4);
  const idx = [];
  const rand = mulberry32(0x57ea3);
  for (let w = 0; w < WISPS; w++) {
    const phase = (w + rand()) / WISPS;
    const angle = rand() * TAU;
    const reach = Math.sqrt(rand());
    const rate = looped(0.2 + rand() * 0.12);
    const halfWidth = 0.3 + rand() * 0.25;
    const share = 0.6 + rand() * 0.4;
    const density = 0.75 + rand() * 0.5;
    for (let i = 0; i <= SEGMENTS; i++) {
      for (let s = 0; s < 2; s++) {
        const k = w * perWisp + i * 2 + s;
        pos.set([s * 2 - 1, i / SEGMENTS, 0], k * 3);
        wisp.set([phase, angle, reach, rate], k * 4);
        look.set([halfWidth, share, w, density], k * 4);
      }
      if (i < SEGMENTS) {
        const a = w * perWisp + i * 2;
        idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aWisp', new THREE.BufferAttribute(wisp, 4));
  geometry.setAttribute('aLook', new THREE.BufferAttribute(look, 4));
  geometry.setIndex(idx);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.75, 0), 2);

  const map = mistTexture(Math.round(256 * (quality.textureScale || 1)));
  const uniforms = {
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights), // lit by the scene's point lights (the oven lamp)
    uTime: { value: 0 },
    uHeight: { value: params.height },
    uSpread: { value: params.spread },
    uLean: { value: 0 },
    uSway: { value: new THREE.Vector2() },
    uRows: { value: 1 },
    uAmount: { value: 1 },
    uCover: { value: 1.7 },
    uGlow: { value: 0 },
    uDrift: { value: 0 },
    uMist: { value: map },
    uCore: { value: new THREE.Color() },
    uBody: { value: new THREE.Color() },
    uLevel: { value: 1 },
  };
  // What the vapour looks like (core, body) by day, under the warm night lamp, and with `warm` at 1.
  // By day: a barely cool white core in a pale neutral body. On kraft any white already reads cool; a
  // bluer body turned the plume icy.
  const day = [new THREE.Color('#F8FAFB'), new THREE.Color('#E2E3E1')];
  const lamp = [new THREE.Color('#FFF1DF'), new THREE.Color('#D9C8B6')];
  const honey = [new THREE.Color('#FFEBD0'), new THREE.Color(PALETTE.honey).lerp(new THREE.Color(PALETTE.cream), 0.4)];
  const at = new THREE.Vector3();
  const toEye = new THREE.Vector3();
  const keyDir = new THREE.Vector3();
  const material = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    lights: true,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false; // the shader places every vertex
  group.add(mesh);

  let particles = -1;

  return {
    group,
    params,
    anchors: {},
    update(time) {
      const amount = clamp(params.amount);
      mesh.visible = amount > 0.002;
      if (!mesh.visible) return;

      // the wisp count follows the quality governor, which can lower `particles` mid-session
      const p = clamp(quality.particles ?? 1, 0.2, 1);
      if (p !== particles) {
        particles = p;
        geometry.setDrawRange(0, Math.max(4, Math.round(WISPS * p)) * SEGMENTS * 6);
      }

      const height = clamp(params.height, 0.1, 6);
      const warm = clamp(params.warm);
      uniforms.uAmount.value = amount;
      // Against a dark room the same cover reads far stronger, so the backlit look carries less of it;
      // with fewer wisps drawn, each carries a little more.
      uniforms.uCover.value = (1.7 - 0.5 * warm) * (1.35 - 0.35 * p);
      uniforms.uHeight.value = height;
      // past the mug's own plume a wisp gets more curls rather than longer ones: tall, it rose as straight noodles
      uniforms.uRows.value = Math.max(1, height / 1.5);
      uniforms.uSpread.value = clamp(params.spread, 0.02, 3);
      uniforms.uLean.value = clamp(params.lean, -1.5, 1.5);

      // The vapour shows the light that reaches it: the lamp's colour as the key warms, dimmer as the
      // room goes dark, and brighter with the key behind it (fine droplets scatter mostly forward).
      const light = stage && stage.light;
      const warmth = light ? clamp(light.warmth) : 0;
      uniforms.uLevel.value = light ? clamp(0.6 * light.env + 0.4 * light.key, 0.1, 1) : 1;
      uniforms.uCore.value.copy(day[0]).lerp(lamp[0], warmth).lerp(honey[0], warm);
      uniforms.uBody.value.copy(day[1]).lerp(lamp[1], warmth).lerp(honey[1], warm);
      let backlit = 0;
      if (light && stage.key && stage.camera) {
        group.getWorldPosition(at);
        toEye.copy(stage.camera.position).sub(at).normalize();
        keyDir.copy(stage.key.position).sub(stage.key.target.position).normalize();
        const cos = -keyDir.dot(toEye); // 1 when the lens looks through the steam straight into the key
        // 4 pi x the Henyey-Greenstein phase: 0.4 lit from the side, 10 looking straight into the light
        const phase = (1 - HG * HG) / Math.pow(1 + HG * HG - 2 * HG * cos, 1.5);
        backlit = clamp((phase - 0.4) * 0.6, 0, 0.8) * Math.min(light.key, 1.25);
      }
      uniforms.uGlow.value = 0.2 * warm + backlit;
      const t = ((time % LOOP) + LOOP) % LOOP;
      uniforms.uTime.value = t;
      uniforms.uDrift.value = (t * 3) / LOOP;
      uniforms.uSway.value.set((TAU * t * 5) / LOOP, (TAU * t * 8) / LOOP);
      geometry.boundingSphere.center.y = height / 2;
      geometry.boundingSphere.radius = height;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      map.dispose();
    },
  };
}
