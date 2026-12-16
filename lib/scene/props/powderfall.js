// Powderfall: dry cocoa premix pouring from the tipped sachet into the mug.
//
// The group sits at the world origin with no rotation; the params are world
// coordinates (sachet mouth -> top of the mound). Three draw calls:
//   - a camera-facing ribbon: the streaky core sheet, its alpha scrolling at fall speed
//   - loose grains, a few lumps and the dust's motes: instanced quads, smeared along their motion
//   - dust haze: soft billboards that stand in the mug's mouth and roll out over the rim
// All of it is lit from the stage rig (key and studio), so it follows day, night and backlight.
// Everything is stateless: each element's position is a pure function of its
// seed, the params and time, so scrubbing backwards replays the pour exactly.

import * as THREE from '../three.js';
import { PALETTE, neutralCompensate } from '../core/materials.js';
import { clamp, hash2, mulberry32, TAU } from '../core/math.js';
import { makeCanvas, canvasTexture, tileNoise2 } from '../core/textures.js';
import { MUG } from './dims.js';

const LOOP = 64; // seconds: shader time wraps here, so every rate below is a whole number of cycles per LOOP
const FALL = 0.5; // seconds a grain spends on the path (slower than life, so the streaks read instead of blurring away)
const LOOSE = 704; // loose grains at full quality, every eighth of them a mote of the dust cloud
const MOTE_EVERY = 8;
const LUMPS = 5;
const PUFFS = 12; // haze billboards at full quality
// Neutral tone mapping sinks dark browns into rust, so the powder's albedos are the ones that RENDER as
// these colours on the side of the stream facing the lens (that side receives about this light).
const FACING = [0.83, 0.77, 0.7];
const RIBBON_SEGMENTS = 56;
const GRAIN_WORLD = 0.6; // world size of one tile of the grain texture across the ribbon

// The path, shared by all three vertex shaders. u runs 0..1 in fall TIME, so equal steps of u
// are equal steps of time: powder leaves the mouth slowly and is fastest at the mound.
const PATH_GLSL = /* glsl */ `
uniform vec3 uFrom;
uniform vec3 uDrop;
uniform float uFlow;
const float ARC = 0.3;      // share of the drop covered at the speed it left the mouth with
const float STRIP = 1.6;    // the ribbon mesh is this much wider than the core, room for ragged edges
vec3 pathAt( float u ) {
  return uFrom + uDrop * vec3( u, u * ( ARC + ( 1.0 - ARC ) * u ), u );
}
vec3 pathVel( float u ) {
  return uDrop * vec3( 1.0, ARC + 2.0 * ( 1.0 - ARC ) * u, 1.0 );
}
// Half width of the core: 0.06 across at the mouth, 0.14 at the mound; a weak flow is a thinner stream.
float coreHalf( float u ) {
  return mix( 0.03, 0.07, pow( u, 0.75 ) ) * mix( 0.45, 1.0, uFlow );
}
`;

// Matte lighting from the stage rig, evaluated on a view-space normal: the key (at night the lamp
// IS the key) plus the studio environment, which a matte surface receives as a + b.n (a fit to
// the rig's white-card readings, good to about 0.01).
const LIGHT_GLSL = /* glsl */ `
uniform vec3 uAmbient;   // a, times the environment level
uniform vec3 uAmbDir;    // b in the room, times the environment level
uniform vec3 uKeyDir;
uniform vec3 uKeyCol;
vec3 mainLight( vec3 n ) {
  return uKeyCol * max( dot( n, mat3( viewMatrix ) * uKeyDir ), 0.0 );
}
vec3 ambientOn( vec3 n ) {
  return max( uAmbient + dot( n, mat3( viewMatrix ) * uAmbDir ), 0.0 );
}
vec3 lightOn( vec3 n ) {
  return ambientOn( n ) + mainLight( n );
}
`;

const OUTPUT_GLSL = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

const RIBBON_VERT = /* glsl */ `
${PATH_GLSL}
varying vec2 vRib;
varying vec3 vSide;
varying vec3 vToCam;
varying float vHalf;
varying float vMouth;
void main() {
  float u = position.x;
  vec3 at = pathAt( u );
  vMouth = distance( at, uFrom ); // world distance below the mouth
  vec4 mv = modelViewMatrix * vec4( at, 1.0 );
  vec3 along = normalize( mat3( modelViewMatrix ) * pathVel( u ) + vec3( 0.0, -1e-5, 0.0 ) );
  vec3 toCam = normalize( -mv.xyz );
  // turn the strip to face the lens; the tiny bias keeps it defined when the lens looks straight down the fall
  vec3 side = normalize( cross( along, toCam ) + vec3( 1e-4, 0.0, 0.0 ) );
  float halfW = coreHalf( u ) * STRIP;
  mv.xyz += side * halfW * position.y;
  vRib = vec2( u, position.y );
  vSide = side;
  vToCam = toCam;
  vHalf = halfW;
  gl_Position = projectionMatrix * mv;
}
`;

const RIBBON_FRAG = /* glsl */ `
uniform sampler2D uNoise;
uniform vec4 uPhase;     // scroll of: broad streaks, fine streaks, grain, slow swell
uniform vec2 uGrain;     // grain tiles per world unit across, texels per tile
uniform float uFlow;
uniform float uHead;
uniform float uTail;
uniform vec3 uDark;
uniform vec3 uMid;
uniform vec3 uFleck;
uniform vec3 uVeil;
uniform vec3 uSheen;
${LIGHT_GLSL}
varying vec2 vRib;
varying vec3 vSide;
varying vec3 vToCam;
varying float vHalf;
varying float vMouth;
const float STRIP = 1.6;
void main() {
  float u = vRib.x;
  float x = vRib.y;

  // Noise rides down with the powder: its row is ( time - u ), so it moves at fall speed and stretches as it accelerates.
  vec3 slow = texture2D( uNoise, vec2( x * 0.04 + 0.4, uPhase.w - u * 0.375 ) ).rgb;
  // the stream wanders and swells a little as it falls, pinned where it leaves the mouth
  float loose = smoothstep( 0.0, 0.3, u );
  float xs = x - ( slow.r - 0.5 ) * 0.36 * loose;
  float e = abs( xs ) * STRIP / mix( 1.0, 0.62 + 0.76 * slow.g, loose );      // 1 at the edge of the core
  float window = 1.0 - smoothstep( 1.25, 1.6, abs( x ) * STRIP );             // nothing reaches the edge of the mesh

  vec3 a = texture2D( uNoise, vec2( xs * 0.31 + 0.5, uPhase.x - u * 2.0 ) ).rgb;
  vec3 b = texture2D( uNoise, vec2( xs * 0.83 + 0.21, uPhase.y - u * 3.25 ) ).rgb;
  vec2 grainUv = vec2( x * vHalf * uGrain.x, uPhase.z - u * 1.5 );
  float grain = texture2D( uNoise, grainUv ).b;
  float finger = texture2D( uNoise, vec2( x * 0.27 + 0.7, 0.31 ) ).r - 0.5;

  // In flight the leading and trailing ends are ragged fingers; at rest they are pinned to mound and mouth.
  float flying = 1.0 - smoothstep( 0.9, 1.0, uHead );
  float leaving = smoothstep( 0.0, 0.08, uTail );
  float toHead = uHead - u + finger * 0.18 * flying;
  float toTail = u - uTail + finger * 0.22 * leaving;
  // it spills over the lip in clumps, so the top is ragged (and moving), never a square cut
  float lip = smoothstep( 0.0, 0.03, vMouth - 0.012 + ( b.r - 0.5 ) * 0.03 );
  float ends = smoothstep( 0.0, 0.03, toHead ) * smoothstep( 0.0, 0.04, toTail )
    * lip * ( 1.0 - 0.7 * smoothstep( 0.965, 1.0, u ) );

  // How much powder the eye looks through here: a dense middle, streaks that carry it out to the sides,
  // thinning as the sheet spreads and speeds up, and thinner again at a ragged head or tail.
  float across = exp( -1.25 * e * e ) * window;
  float strands = pow( a.r * 2.0, mix( 1.5, 2.2, u ) ) * ( 0.2 + 1.6 * b.r );
  float depth = uFlow * uFlow * mix( 7.0, 5.0, u ) * ( 0.5 + slow.g ) * across * ( 0.22 * across + 0.85 * strands ) * ( 0.8 + 0.4 * grain );
  // the packed middle of the stream hides what is behind it; it opens up as the sheet spreads lower down
  depth += uFlow * uFlow * mix( 3.0, 1.2, u ) * pow( across, 3.0 ) * ( 0.75 + 0.5 * slow.g );
  depth *= mix( 1.0, smoothstep( 0.0, 0.14, toHead ), 0.7 * flying ) * mix( 1.0, smoothstep( 0.0, 0.3, toTail ), 0.8 * leaving );
  float solid = 1.0 - exp( -depth );
  // Powder is grains, not film: where it is thin, let some grains show whole instead of all of them faintly.
  // The packed middle stays packed (gaps there would read as spots), and far away a grain is smaller
  // than a pixel, so both fall back to the plain coverage.
  float texels = max( fwidth( grainUv.x ), fwidth( grainUv.y ) ) * uGrain.y;
  float gate = 1.0 - solid;
  float sandy = smoothstep( gate - 0.3, gate + 0.3, grain );
  float core = mix( solid, sandy, 0.35 * ( 1.0 - smoothstep( 0.8, 2.0, texels ) ) * ( 1.0 - 0.7 * smoothstep( 0.6, 0.95, solid ) ) );

  // Veil: the fine dust that travels with the stream.
  float veil = exp( -1.1 * e * e ) * window * 0.13 * uFlow * ( 0.4 + a.g ) * smoothstep( 0.0, 0.45, u );

  float alpha = ( 1.0 - ( 1.0 - core ) * ( 1.0 - veil ) ) * ends * smoothstep( 0.0, 0.1, uFlow );
  if ( alpha < 0.004 ) discard;

  // Lit as a round stream: the key side is warm, the far side falls off, the edges catch a velvet sheen.
  float nx = clamp( xs * 0.9 + ( a.r - b.r ) * 0.5, -0.95, 0.95 );       // streaks stand a little proud
  float nz = sqrt( 1.0 - nx * nx );
  vec3 n = normalize( vSide * nx + vToCam * nz );
  vec3 albedo = mix( uDark, uMid, smoothstep( 0.3, 0.8, a.r * 0.5 + b.r * 0.5 + ( grain - 0.4 ) * 0.35 ) );
  albedo = mix( albedo, uFleck, smoothstep( 0.8, 0.95, grain ) * step( 0.6, b.g ) * 0.6 );
  // thin powder lets light through: it reads lighter and dustier than the packed core
  albedo = mix( uVeil, albedo, clamp( solid * 1.3, 0.0, 1.0 ) );
  vec3 col = albedo * lightOn( n ) + uSheen * mainLight( n ) * ( 0.35 + 0.65 * ( 1.0 - nz ) );
  gl_FragColor = vec4( col, alpha );
  ${OUTPUT_GLSL}
}
`;

const GRAIN_VERT = /* glsl */ `
${PATH_GLSL}
attribute vec4 aSeed;    // phase, cycles per second (negative: a mote of the dust cloud), angle, distance (1 = core edge)
attribute vec4 aLook;    // size, tone, flow gate (motes: how far over the rim they climb), front jitter (motes: wander)
uniform float uTime;
uniform float uHead;
uniform float uTail;
uniform float uPour;     // 1 while a fall is drawn; without one only the motes remain
uniform vec3 uTo;
uniform float uRim;      // height of the rim above the landing point
uniform float uMouth;    // inside radius of the mug
uniform float uDust;
uniform float uPixel;    // device pixels per unit at view depth 1
varying vec2 vQuad;      // -1..1 across the quad
varying vec3 vShape;     // length over width, lump flag, shape seed
varying vec2 vTone;      // tone, alpha
varying vec2 vDir;
varying float vMote;     // 1 for a mote of the dust cloud
const float TAU = 6.28318530718;

// A mote climbs out of the mug's mouth with the dust, slows, drifts outward and settles again. It
// keeps inside the mouth until it is over the rim, so none hangs in front of the mug's wall.
vec3 motePlace( float age, out float shown ) {
  float rise = 1.0 - ( 1.0 - age ) * ( 1.0 - age );
  float y = uRim + mix( -0.1, aLook.z, rise ) - 0.07 * age * age;
  float over = smoothstep( uRim - 0.02, uRim + 0.06, y );
  float r = aSeed.w * mix( 0.35, 1.0, rise ) * mix( uMouth - 0.04, uMouth + 0.2, over );
  float a = aSeed.z + 0.35 * sin( TAU * ( age + aLook.w ) );
  vec3 wander = 0.016 * vec3( sin( TAU * ( age * 2.0 + aLook.w ) ), 0.5 * sin( TAU * ( age * 3.0 + aLook.w * 1.7 ) ), cos( TAU * ( age * 2.0 + aLook.w * 2.3 ) ) );
  shown = uDust * smoothstep( 0.0, 0.2, age ) * ( 1.0 - smoothstep( 0.55, 1.0, age ) );
  return uTo + vec3( cos( a ) * r, y, sin( a ) * r ) + wander;
}

void main() {
  float mote = step( aSeed.y, 0.0 );
  float rate = abs( aSeed.y );
  float u = fract( uTime * rate + aSeed.x );     // a grain: where it is along the path; a mote: its age
  float lump = step( 0.02, aLook.x );
  vec3 centre;
  float shown;
  if ( mote > 0.5 ) {
    centre = motePlace( u, shown );
  } else {
    float stray = max( aSeed.w - 1.0, 0.0 );
    float r = coreHalf( u ) * aSeed.w + stray * 0.03 * pow( u, 1.4 );
    centre = pathAt( u ) + vec3( cos( aSeed.z ), 0.0, sin( aSeed.z ) ) * r;
    shown = uPour * smoothstep( 0.0, 0.06, uFlow - aLook.z * 0.94 )
      * step( u, uHead + aLook.w * 0.07 ) * step( uTail - aLook.w * 0.05, u )
      * smoothstep( 0.0, mix( 0.03, 0.006, lump ), u ) * ( 1.0 - smoothstep( 0.97, 1.0, u ) );
  }
  vec4 mv = modelViewMatrix * vec4( centre, 1.0 );

  // smear along the motion on screen, as a camera shutter would (motes hardly move)
  vec3 vel = mat3( modelViewMatrix ) * pathVel( u ) * rate * ( 1.0 - mote );
  float speed = length( vel.xy );
  vec2 dir = speed > 1e-4 ? vel.xy / speed : vec2( 0.0, -1.0 );
  // a lump tumbles out over the lip, so it grows into view there: faded in, it hung at the mouth as a pale ghost
  float radius = aLook.x * 0.5 * mix( 1.0, smoothstep( 0.0, 0.05, u ), lump );
  // keep the smallest grains about a pixel and a half wide so they survive on a phone
  float px = uPixel / max( -mv.z, 0.1 );
  float grow = max( 1.0, 0.75 / max( radius * px, 1e-3 ) );
  radius *= grow;
  float smear = speed * mix( 0.0013, 0.0007, lump );

  vec2 corner = position.xy;
  mv.xy += vec2( dir.y, -dir.x ) * ( corner.x * radius ) + dir * ( corner.y * ( radius + smear ) );
  vQuad = corner;
  vShape = vec3( ( radius + smear ) / radius, lump, aSeed.x * 37.0 );
  vTone = vec2( aLook.y, shown * mix( 1.0, radius / ( radius + smear ), 0.5 ) / grow );
  vDir = dir;
  vMote = mote;
  gl_Position = shown > 0.0 ? projectionMatrix * mv : vec4( 0.0, 0.0, 2.0, 1.0 );
}
`;

const GRAIN_FRAG = /* glsl */ `
uniform vec3 uDark;
uniform vec3 uMid;
uniform vec3 uFleck;
uniform vec3 uSheen;
uniform vec3 uDustShade;
uniform vec3 uDustGlow;
${LIGHT_GLSL}
varying vec2 vQuad;
varying vec3 vShape;
varying vec2 vTone;
varying vec2 vDir;
varying float vMote;
void main() {
  float ang = atan( vQuad.y, vQuad.x );
  // lumps are irregular clumps (several small bumps, none dominant), grains are nearly round;
  // both are soft ellipses once smeared
  float knob = 1.0 + mix( 0.35, 1.0, vShape.y ) * ( 0.07 * sin( ang * 2.0 + vShape.z ) + 0.05 * sin( ang * 3.0 - vShape.z * 2.1 )
    + 0.04 * sin( ang * 5.0 + vShape.z * 1.3 ) + 0.03 * sin( ang * 7.0 - vShape.z * 0.7 ) );
  float d = length( vQuad ) * knob;
  float alpha = ( 1.0 - smoothstep( mix( 0.45, 0.8, vShape.y ), 1.0, d ) ) * vTone.y;
  if ( alpha < 0.01 ) discard;
  // shade as a little ball, in the frame of the smear
  vec2 s = vec2( vQuad.x, vQuad.y * mix( 1.0, vShape.x, 0.5 ) ) * 0.9;
  vec3 n = normalize( vec3( vec2( vDir.y, -vDir.x ) * s.x + vDir * s.y, sqrt( max( 1.0 - dot( s, s ), 0.0 ) ) + mix( 0.9, 0.35, vShape.y ) ) );
  vec3 albedo = vTone.x < 0.5 ? uDark : ( vTone.x < 0.9 ? uMid : uFleck );
  vec3 col = albedo * lightOn( n ) + uSheen * mainLight( n ) * 0.5;
  // A mote is fine dust, lit like the haze it hangs in: as packed grains they read as pepper in the air.
  float keyLevel = dot( uKeyCol, vec3( 0.2126, 0.7152, 0.0722 ) );
  float toKey = max( dot( n, mat3( viewMatrix ) * uKeyDir ), 0.0 );
  col = mix( col, uDustShade * ambientOn( n ) + uDustGlow * keyLevel * toKey * 1.6, vMote );
  gl_FragColor = vec4( col, alpha * ( 1.0 - 0.35 * vMote ) );
  ${OUTPUT_GLSL}
}
`;

const HAZE_VERT = /* glsl */ `
attribute vec4 aSeed;    // phase, cycles per second, angle, distance from the fall
attribute vec4 aLook;    // size, how far over the rim it climbs (negative: it is kicked up off the mound instead), spin, density
uniform vec3 uTo;
uniform float uRim;      // height of the rim above the landing point
uniform float uDust;
uniform float uPuffGain; // with fewer puffs drawn, each carries a little more
uniform float uTime;
varying vec2 vUv;
varying vec4 vPuff;      // alpha, noise offset x, noise offset y, age
varying vec3 vAway;      // from the middle of the cloud, in view space (x, y) and 1 down in the mug's shade (z)
varying vec3 vRoom;      // from the centre of the mug's mouth, in the room
void main() {
  float age = fract( uTime * aSeed.y + aSeed.x );
  float rise = 1.0 - ( 1.0 - age ) * ( 1.0 - age );          // quick at first, then it hangs
  // Two homes: most puffs stand in the mug's mouth and roll out over the rim; a few burst off the
  // mound where the powder lands. Their ages are staggered, so they overlap into one slow cloud.
  float mound = step( aLook.y, 0.0 );
  float y = mix( uRim + mix( -0.1, aLook.y, rise ), mix( 0.02, uRim * 0.75, rise ), mound );
  float r = aSeed.w * mix( mix( 0.05, 0.32, age ), mix( 0.04, 0.2, rise ), mound );
  vec3 centre = uTo + vec3( cos( aSeed.z ) * r, y, sin( aSeed.z ) * r );
  float size = aLook.x * mix( 0.6, 1.25, age );
  float turn = aLook.z * ( 0.5 + age );
  vec2 c = position.xy;
  vec2 q = vec2( c.x * cos( turn ) - c.y * sin( turn ), c.x * sin( turn ) + c.y * cos( turn ) );
  vec4 mv = modelViewMatrix * vec4( centre, 1.0 );
  vec2 offset = q * size * vec2( 1.2, 0.9 );                 // dust spreads sideways more than it climbs
  mv.xy += offset;
  float life = smoothstep( 0.0, 0.3, age ) * ( 1.0 - smoothstep( 0.5, 1.0, age ) );
  vUv = c;
  vPuff = vec4( life * uDust * uPuffGain * aLook.w, aSeed.x * 7.3, aSeed.z * 1.9, age );
  vec4 middle = modelViewMatrix * vec4( uTo + vec3( 0.0, uRim + 0.12, 0.0 ), 1.0 );
  vAway = vec3( ( mv.xy - middle.xy ) / 0.6, 1.0 - smoothstep( uRim - 0.3, uRim + 0.05, y ) );
  // where this corner of the billboard is in the room (the group is never turned, so view = model view)
  vec3 right = vec3( viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0] );
  vec3 up = vec3( viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1] );
  vRoom = centre + right * offset.x + up * offset.y - uTo - vec3( 0.0, uRim, 0.0 );
  gl_Position = projectionMatrix * mv;
}
`;

const HAZE_FRAG = /* glsl */ `
uniform sampler2D uNoise;
uniform vec3 uDustShade;
uniform vec3 uDustGlow;
uniform float uRim;
uniform float uMouth;    // inside radius of the mug
${LIGHT_GLSL}
varying vec2 vUv;
varying vec4 vPuff;
varying vec3 vAway;
varying vec3 vRoom;
void main() {
  float d2 = dot( vUv, vUv );
  float fall = 1.0 - min( d2, 1.0 );
  // Two octaves of clumps on a warped lookup, sliding apart as the puff ages so it billows and curls
  // rather than just growing; dense in the middle of a puff and torn into wisps towards its edge.
  vec2 drift = vPuff.yz + vPuff.w * vec2( 0.05, -0.04 );
  vec2 warp = texture2D( uNoise, vUv * 0.11 + drift.yx ).rg - 0.5;
  float n = texture2D( uNoise, vUv * 0.17 + drift + warp * 0.14 ).g;
  float n2 = texture2D( uNoise, vUv * 0.43 - drift * 1.6 + warp * 0.22 ).g;
  float edge = mix( 0.1, 0.55, d2 );
  float cloud = fall * smoothstep( edge, edge + 0.35, n * 0.62 + n2 * 0.38 );
  // A flat billboard would be cut off hard where it passes through the mug or the mound, so the
  // dust lets go first: below the rim it keeps to the mouth (and opens out like a funnel above it),
  // and it thins out just above the mound.
  float aside = length( vRoom.xz );
  float inMouth = 1.0 - smoothstep( uMouth - 0.15, uMouth - 0.03, aside );
  float overRim = smoothstep( 0.0, 0.12, vRoom.y - max( aside - uMouth + 0.09, 0.0 ) * 0.4 );
  float clear = max( overRim, inMouth ) * smoothstep( 0.0, 0.12, vRoom.y + uRim );
  float alpha = cloud * clear * vPuff.x;
  if ( alpha < 0.003 ) discard;
  // The cloud is shaded as one soft body: the side toward the key glows honey (dust scatters the key's
  // brightness, and honey is the art direction whatever colour the key is: under the warm night lamp a
  // second warm tint would turn it orange); the far side and whatever is still down in the mug stay cocoa.
  vec3 n3 = normalize( vec3( vAway.xy, 0.8 ) );
  float toKey = dot( n3, mat3( viewMatrix ) * uKeyDir ) * 0.5 + 0.5;
  float keyLevel = dot( uKeyCol, vec3( 0.2126, 0.7152, 0.0722 ) );
  vec3 col = uDustShade * ambientOn( n3 ) + uDustGlow * keyLevel * toKey * toKey * 1.6;
  col *= 1.0 - 0.35 * vAway.z;
  gl_FragColor = vec4( col, alpha );
  ${OUTPUT_GLSL}
}
`;

// One tiling data texture: R long streaks, G soft clumps, B grains (soft dots of random weight).
function noiseTexture(size) {
  const canvas = makeCanvas(size);
  const g = canvas.getContext('2d');
  const img = g.createImageData(size, size);
  const d = img.data;
  const fbm = (u, v, fx, fy, octaves, seed) => {
    let amp = 0.5;
    let sum = 0;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * tileNoise2(u * fx, v * fy, fx, fy, seed + i * 31);
      norm += amp;
      amp *= 0.5;
      fx *= 2;
      fy *= 2;
    }
    // value noise bunches around 0.5: stretch it so thresholds have something to bite on
    return clamp((sum / norm - 0.5) * 1.9 + 0.5);
  };
  // Grains sit on a jittered grid (so the texture tiles), taller than wide: the fall squeezes rows together near the mouth.
  const NX = 80;
  const NY = 44;
  const wrap = (i, n) => ((i % n) + n) % n;
  const dots = (u, v) => {
    const gx = u * NX;
    const gy = v * NY;
    const cx = Math.floor(gx);
    const cy = Math.floor(gy);
    let best = 0;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const wx = wrap(cx + i, NX);
        const wy = wrap(cy + j, NY);
        const weight = hash2(wx, wy, 74);
        if (weight < 0.3) continue; // some cells stay empty, so no lattice shows
        const dx = gx - (cx + i + hash2(wx, wy, 71));
        const dy = gy - (cy + j + hash2(wx, wy, 72));
        const r = 0.3 + 0.35 * hash2(wx, wy, 73);
        const fall = 1 - (dx * dx + dy * dy) / (r * r);
        if (fall > 0) best = Math.max(best, fall * weight);
      }
    }
    return best;
  };
  let p = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      d[p++] = 255 * fbm(u, v, 12, 4, 3, 11);
      d[p++] = 255 * fbm(u, v, 5, 3, 4, 47);
      d[p++] = 255 * dots(u, v);
      d[p++] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return canvasTexture(canvas, { srgb: false, wrap: true, anisotropy: 1 });
}

// A unit quad drawn `count` times, with two free vec4 attributes per instance.
function quadInstances(count, bounds, fill) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const seed = new Float32Array(count * 4);
  const look = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) fill(i, seed, look, i * 4);
  geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  geometry.setAttribute('aLook', new THREE.InstancedBufferAttribute(look, 4));
  geometry.instanceCount = count;
  geometry.boundingSphere = bounds;
  return geometry;
}

/** A rate near `perSecond` that completes a whole number of cycles per LOOP, so the wrap is invisible. */
const looped = (perSecond) => Math.max(1, Math.round(perSecond * LOOP)) / LOOP;

/** A world coordinate from the choreography, kept finite and inside the room. */
const coord = (value) => (Number.isFinite(value) ? clamp(value, -100, 100) : 0);

export function create(ctx) {
  const quality = ctx.quality || {};
  const stage = ctx.stage || null;
  const group = new THREE.Group();
  group.name = 'powderfall';

  const params = {
    fromX: -0.25, // the sachet mouth (world)
    fromY: 1.75,
    fromZ: 0,
    toX: 0, // the top of the mound in the mug (world)
    toY: 0.35,
    toZ: 0,
    flow: 1, // 0..1: how much is coming out; widens and thickens the fall
    head: 1, // 0..1: how far the first powder has fallen (in fall time: a steady ramp accelerates like a real drop)
    tail: 0, // 0..1: how far the last powder has fallen; the fall is drawn between tail and head
    dust: 0.6, // 0..1: warm haze over the landing point and the rim
  };

  const noiseSize = Math.round(256 * (quality.textureScale || 1));
  const noise = noiseTexture(noiseSize);
  const tone = (hex) => new THREE.Color(hex);
  const seen = (hex) => neutralCompensate(hex, FACING);

  // Shared { value } objects: one write per frame reaches all three programs.
  const shared = {
    uFrom: { value: new THREE.Vector3() },
    uDrop: { value: new THREE.Vector3() },
    uFlow: { value: 1 },
    uHead: { value: 1 },
    uTail: { value: 0 },
    uPour: { value: 1 },
    uTime: { value: 0 },
    uTo: { value: new THREE.Vector3() },
    uRim: { value: 0.6 },
    uMouth: { value: MUG.rInner },
    uDust: { value: 0 },
    uNoise: { value: noise },
    uAmbient: { value: new THREE.Color() },
    uAmbDir: { value: new THREE.Vector3() },
    uKeyDir: { value: new THREE.Vector3(-0.448, 0.743, 0.497) },
    uKeyCol: { value: new THREE.Color() },
    // the body is the palette's cocoa powder, with lighter streaks and flecks
    uDark: { value: seen(PALETTE.cocoaPowder) },
    uMid: { value: seen('#523424') },
    uFleck: { value: seen('#8C6A50') },
    uSheen: { value: tone('#6B442C').multiplyScalar(0.5) },
    // the dust's shade and the glow where the key catches it, cross-faded with the page (see update)
    uDustShade: { value: new THREE.Color() },
    uDustGlow: { value: new THREE.Color() },
  };
  // Fine dust is far paler than the packed powder: in the studio's light its shade reads as a soft taupe.
  // It is alpha-blended over the page, so it needs a tint per backdrop: full honey over kraft read as a
  // salmon stain, so by day the key side is a light tan with a little honey in it; on walnut it glows honey.
  const dust = {
    shade: [neutralCompensate('#A8927E', [0.62, 0.59, 0.54]), neutralCompensate('#9A8270', [0.62, 0.59, 0.54])],
    glow: [tone(PALETTE.honey).lerp(tone('#D8B08A'), 0.5).multiplyScalar(0.6), tone(PALETTE.honey)],
  };
  const material = (vertexShader, fragmentShader, uniforms) =>
    new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: { ...shared, ...uniforms },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

  // All three meshes share one bounding sphere, so they sort as one object at the depth of the fall
  // and then draw in creation order: haze, ribbon, grains.
  const bounds = new THREE.Sphere(new THREE.Vector3(), 1);
  const rand = mulberry32(0xc0c0a);

  // --- Haze -------------------------------------------------------------------
  const hazeUniforms = {
    uPuffGain: { value: 1 },
  };
  const hazeGeometry = quadInstances(PUFFS, bounds, (i, seed, look, o) => {
    const mound = i % 3 === 2; // interleaved, so a lowered count keeps both homes
    // ages spread evenly, and shuffled so neighbours in the list are not neighbours in age
    seed[o] = (((i * 5) % PUFFS) + rand()) / PUFFS;
    seed[o + 1] = looped(mound ? 0.3 + rand() * 0.1 : 0.13 + rand() * 0.06);
    seed[o + 2] = rand() * TAU;
    seed[o + 3] = 0.3 + rand() * 0.7;
    look[o] = mound ? 0.2 + rand() * 0.1 : 0.4 + rand() * 0.18;
    look[o + 1] = mound ? -1 : 0.1 + rand() * 0.35;
    look[o + 2] = (rand() - 0.5) * 2.4;
    look[o + 3] = mound ? 0.7 : 0.6 + rand() * 0.2;
  });
  const haze = new THREE.Mesh(hazeGeometry, material(HAZE_VERT, HAZE_FRAG, hazeUniforms));

  // --- Ribbon -----------------------------------------------------------------
  const ribbonGeometry = new THREE.BufferGeometry();
  {
    const pos = [];
    const idx = [];
    for (let i = 0; i <= RIBBON_SEGMENTS; i++) {
      const u = i / RIBBON_SEGMENTS;
      pos.push(u, -1, 0, u, 1, 0);
      if (i < RIBBON_SEGMENTS) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    }
    ribbonGeometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    ribbonGeometry.setIndex(idx);
    ribbonGeometry.boundingSphere = bounds;
  }
  const ribbonUniforms = {
    uPhase: { value: new THREE.Vector4() },
    uGrain: { value: new THREE.Vector2(1 / GRAIN_WORLD, noiseSize) },
    uVeil: { value: seen('#664C3D') },
  };
  const ribbon = new THREE.Mesh(ribbonGeometry, material(RIBBON_VERT, RIBBON_FRAG, ribbonUniforms));

  // --- Grains, lumps and motes -------------------------------------------------------
  const grainUniforms = { uPixel: { value: 600 } };
  const grainGeometry = quadInstances(LUMPS + LOOSE, bounds, (i, seed, look, o) => {
    const lump = i < LUMPS; // lumps first, so they survive a lowered instance count
    if (!lump && (i - LUMPS) % MOTE_EVERY === MOTE_EVERY - 1) {
      // a mote: interleaved with the grains, so a lowered count thins both alike
      seed[o] = rand();
      seed[o + 1] = -looped(1 / (3.5 + rand() * 3));
      seed[o + 2] = rand() * TAU;
      seed[o + 3] = Math.sqrt(rand());
      look[o] = 0.003 + rand() * 0.004;
      look[o + 1] = 0.5 + rand() * 0.5; // the paler tones: fine dust
      look[o + 2] = 0.05 + rand() * 0.3;
      look[o + 3] = rand();
      return;
    }
    const stray = !lump && rand() < 0.4;
    seed[o] = rand();
    seed[o + 1] = looped((0.86 + rand() * 0.28) / FALL);
    seed[o + 2] = rand() * TAU;
    seed[o + 3] = lump ? rand() * 0.9 : stray ? 1 + rand() * rand() * 1.7 : Math.sqrt(rand());
    look[o] = lump ? 0.022 + rand() * 0.02 : 0.0045 + rand() * rand() * rand() * 0.012;
    look[o + 1] = lump ? rand() * 0.85 : rand();
    look[o + 2] = rand();
    look[o + 3] = rand();
  });
  const grains = new THREE.Mesh(grainGeometry, material(GRAIN_VERT, GRAIN_FRAG, grainUniforms));

  for (const mesh of [haze, ribbon, grains]) {
    mesh.frustumCulled = false; // the shaders place every vertex
    group.add(mesh);
  }

  const buffer = new THREE.Vector2();
  const INV_PI = 1 / Math.PI;
  let particles = -1;

  // The rig, folded into what a matte surface at the fall receives: the key's diffuse (colour x
  // intensity / pi, exactly what three gives a white card) and the studio's a + b.n, which scales
  // with the environment level and turns with envRot.
  function readLights() {
    const env = stage && stage.scene ? stage.scene.environmentIntensity : 1;
    shared.uAmbient.value.setRGB(0.684, 0.649, 0.592).multiplyScalar(env);
    const turn = stage && stage.light ? (stage.light.envRot || 0) * (Math.PI / 180) : 0;
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    shared.uAmbDir.value.set(-0.15 * c - 0.064 * s, 0.062, 0.15 * s - 0.064 * c).multiplyScalar(env);
    if (!stage || !stage.key) {
      shared.uKeyDir.value.set(-0.448, 0.743, 0.497);
      shared.uKeyCol.value.setRGB(0.509, 0.469, 0.427);
      return;
    }
    const { key } = stage;
    shared.uKeyDir.value.copy(key.position).sub(key.target.position).normalize();
    shared.uKeyCol.value.copy(key.color).multiplyScalar(key.intensity * INV_PI);
  }

  function readBackdrop() {
    const walnut = stage && stage.light ? clamp(stage.light.backdrop) || 0 : 0;
    shared.uDustShade.value.copy(dust.shade[0]).lerp(dust.shade[1], walnut);
    shared.uDustGlow.value.copy(dust.glow[0]).lerp(dust.glow[1], walnut);
  }

  return {
    group,
    params,
    anchors: {},
    update(time) {
      const flow = clamp(params.flow);
      const head = clamp(params.head);
      const tail = clamp(params.tail);
      const dust = clamp(params.dust);
      const pouring = flow > 0.002 && head > tail;
      const dusty = dust > 0.002;
      ribbon.visible = pouring;
      grains.visible = pouring || dusty; // the motes hang on after the fall has gone
      haze.visible = dusty;
      if (!pouring && !dusty) return;
      shared.uPour.value = pouring ? 1 : 0;

      // counts follow the quality governor, which can lower `particles` mid-session
      const p = clamp(quality.particles ?? 1, 0.2, 1);
      if (p !== particles) {
        particles = p;
        grainGeometry.instanceCount = LUMPS + Math.round(LOOSE * p);
        hazeGeometry.instanceCount = Math.max(4, Math.round(PUFFS * p));
        hazeUniforms.uPuffGain.value = Math.sqrt(PUFFS / hazeGeometry.instanceCount);
      }

      const fromX = coord(params.fromX);
      const fromY = coord(params.fromY);
      const fromZ = coord(params.fromZ);
      const toX = coord(params.toX);
      const toY = coord(params.toY);
      const toZ = coord(params.toZ);
      shared.uFrom.value.set(fromX, fromY, fromZ);
      shared.uDrop.value.set(toX - fromX, toY - fromY, toZ - fromZ);
      shared.uFlow.value = flow;
      shared.uHead.value = head;
      shared.uTail.value = tail;
      const t = ((time % LOOP) + LOOP) % LOOP;
      shared.uTime.value = t;
      const falls = t / FALL;
      ribbonUniforms.uPhase.value.set((falls * 2) % 1, (falls * 3.25) % 1, (falls * 1.5) % 1, (falls * 0.375) % 1);

      shared.uTo.value.set(toX, toY, toZ);
      // the mug stands on the table, so its rim is a fixed height above wherever the mound has grown to
      shared.uRim.value = clamp(MUG.height - toY, 0.15, 1.2);
      shared.uDust.value = dust;

      const cx = (fromX + toX) / 2;
      const cy = (fromY + toY) / 2;
      const cz = (fromZ + toZ) / 2;
      bounds.center.set(cx, cy, cz);
      bounds.radius = Math.hypot(toX - fromX, toY - fromY, toZ - fromZ) / 2 + 1;
      readLights();
      readBackdrop();

      if (ctx.renderer) {
        const camera = stage && stage.camera;
        const scale = camera ? camera.projectionMatrix.elements[5] : 3.7;
        grainUniforms.uPixel.value = ctx.renderer.getDrawingBufferSize(buffer).y * 0.5 * scale;
      }
    },
    dispose() {
      for (const mesh of [haze, ribbon, grains]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      noise.dispose();
    },
  };
}
