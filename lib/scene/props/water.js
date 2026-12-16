// The pour: a thin, laminar thread of hot water from the kettle's spout into the mug.
//
// The group sits at the world origin with no rotation, so every position param is a
// world coordinate. Nothing keeps state: the pose is a pure function of params + time.
//
// Three draw calls: the thread itself (a tube written into buffers we own), a handful of
// instanced droplets (the broken-up tail and the hops at the impact) and a small patch laid
// over the liquid where the water lands, which shades the dimple, rings and ripples there.
//
// No transmission is available, so the water is built from what a clear thread shows
// on a bright set: a dark, cool refracted edge, a white core streak from the key light,
// a soft band of light on the far side, and the gloss studio's strip lights mirrored along it.

import * as THREE from '../three.js';
import { TAU, clamp, lerp, smoothstep, hash2, mulberry32 } from '../core/math.js';
import { PALETTE, applyGloss } from '../core/materials.js';
import { MUG } from './dims.js';

const R_SPOUT = 0.025; // radius at the spout at flow 1 (5 mm across); the kettle's bore is the same
const NECK = 0.7; // radius where it lands relative to the spout (3.5 mm across)
const NECK_K = Math.pow(NECK, -4) - 1; // continuity: radius ~ speed^-1/2 ~ (1 + k * drop)^-1/4
const HEAD_LAND = 0.94; // head value at which the front touches down; the rest is the front sinking in
const BACK = 0.03; // the thread starts this far up inside the spout, so no open end shows at the lip
const TAPER = 0.3; // path fraction over which a stopping pour thins to a thread
const THREAD = 0.2; // radius of that thread relative to the full stream...
const THREAD_MIN = 0.0045; // ...but never finer than this (or than the stream itself): surface tension sets it, not the flow
const TAIL_GAPS = [0.05, 0.115, 0.19]; // the last droplets trail the end of the thread by these path fractions
const TAIL_SIZES = [0.72, 0.56, 0.42]; // their radius relative to the spout's full bore
const TAIL_SPAN = TAIL_GAPS[2] + TAPER;
const TAIL_DONE = 0.93; // tail value at which the last droplet reaches the liquid; after it only its ring spreads
const HOP_GRAVITY = 22; // units/s^2: about half speed, so a hop lasts long enough to be seen
const RING_LIFE = 0.1; // how long a landing's ring runs, in path fractions of the falling end (see `rings`)
const RING_REACH = 0.075; // how far it spreads

const RINGS = 128; // rings along the thread
const RINGS_TAIL = 38; // of which: packed into the thinning end
const RINGS_HEAD = 34; // of which: packed into the leading drop / the foot
const RINGS_CAP = 5; // of which: the rounded end up inside the spout while the pour runs
const RADIAL = 16;
const ARC = 32; // arc-length table resolution
const PATCH = 0.24; // radius of the patch on the liquid

const finite = (v, fallback) => (Number.isFinite(v) ? v : fallback);

// Time enters the shaders modulo 64 s, so every rate is a whole number of cycles per 64 s.
const rate = (cyclesPer64) => ((TAU * cyclesPer64) / 64).toFixed(5);
const RIPPLE_K1 = (TAU / 0.055).toFixed(3);
const RIPPLE_K2 = (TAU / 0.034).toFixed(3);

// Height of the liquid around the impact: the dimple the thread drags into the surface with a
// soft lip around it, capillary rings running outward (slightly out of round), and the ring
// wave sent out by the latest arrival (the front of the pour, the end of the thread, a droplet).
const GLSL_POOL = /* glsl */ `
uniform float uWTime;
uniform vec4 uWPool; // x foot radius, y ripple height, z ripple reach, w dimple depth
uniform vec4 uWRing; // x radius, y height, z width
float waterPool( vec2 p, float ripple ) {
	float rho = length( p );
	float th = atan( p.y, p.x + 1e-6 );
	float d = max( rho - uWPool.x, 0.0 );
	float u = d / ( uWPool.x * 0.6 + 1e-4 );
	float h = uWPool.w * ( 0.25 * exp( - ( u - 1.7 ) * ( u - 1.7 ) ) - exp( - u * u ) );
	float wob = 1.0 + 0.05 * sin( 2.0 * th + uWTime * ${rate(14)} ) + 0.035 * sin( 3.0 * th - uWTime * ${rate(9)} );
	float env = smoothstep( 0.0, uWPool.x * 1.5 + 1e-4, d ) * exp( - d / uWPool.z );
	float a = rho * wob;
	h += ripple * uWPool.y * env * ( sin( a * ${RIPPLE_K1} - uWTime * ${rate(320)} ) + 0.5 * sin( a * ${RIPPLE_K2} - uWTime * ${rate(464)} + 1.3 ) );
	float c = ( rho - uWRing.x ) / uWRing.z;
	h += uWRing.y * ( exp( - c * c ) - 0.45 * exp( - ( c + 1.6 ) * ( c + 1.6 ) ) ) * ( 1.0 + 0.15 * cos( 5.0 * th + 1.7 ) );
	return h;
}
`;

const VERT_PARS = /* glsl */ `
varying vec4 vWAxis;
centroid varying vec3 vWNormal;
varying float vWRadius;
#if WATER_KIND == 0
	attribute vec4 aAxis;
	attribute float aRadius;
#endif
#if WATER_KIND == 2
	uniform float uWPatch;
	varying vec2 vWPos;
#endif
`;

const VERT_MAIN = /* glsl */ `
#if WATER_KIND == 2
	// a flat disc on the liquid: its relief only exists in the per-pixel normal
	vec2 wPos = position.xz * uWPatch;
	vec3 transformed = vec3( wPos.x, 0.0, wPos.y );
	vWPos = wPos;
	vWAxis = vec4( 0.0 );
	vWRadius = 1.0;
#else
	#include <begin_vertex>
	#if WATER_KIND == 0
		vWAxis = vec4( normalize( ( modelViewMatrix * vec4( aAxis.xyz, 0.0 ) ).xyz ), aAxis.w );
		vWRadius = aRadius;
	#else
		vWAxis = vec4( 0.0 );
		vWRadius = length( instanceMatrix[ 0 ].xyz );
	#endif
#endif
`;

// Lighting: the stock physical BRDF is swapped out. Direct lights only leave their streaks,
// and the room is sampled by hand in the composition.
const FRAG_PARS = /* glsl */ `
varying vec4 vWAxis; // xyz: axis of the thread in view space (zero on droplets and the pool), w: running ripple
centroid varying vec3 vWNormal;
varying float vWRadius; // radius of curvature across the water (the thread's ring, a droplet's girth)
#if WATER_KIND == 2
	uniform float uWPatch;
	varying vec2 vWPos;
	${GLSL_POOL}
#endif
const vec3 W_LUMA = vec3( 0.2126, 0.7152, 0.0722 );
#if WATER_KIND == 0
	#define W_GLINT 260.0
	#define W_FLANK 0.78
#else
	// a droplet is a ball lens: it bends harder, so its rim is wider; its glint is a hard point
	#define W_GLINT 150.0
	#define W_FLANK 0.38
#endif
#define W_VEIL 0.12 // how much of the backdrop's tone the middle of the thread carries
#define W_SHADE_POW 5.0 // how fast that tone gathers into the cool shade toward the sides
#define W_SHADE_A 0.5 // opacity of the shade
float wPx = 0.0; // one pixel, measured across the water (0 on the centre line .. 1 on the silhouette)
float wGrain = 0.0; // how far the normal turns across that pixel
vec3 wNGlint; // the normal highlights are read from: held most of a pixel back from the silhouette
uniform vec3 uWBackdrop; // the page behind the canvas, linear
uniform vec2 uWLight; // x: the studio's level (stage.light.env), y: the backdrop, 0 kraft .. 1 walnut
uniform vec4 uWLiquid; // xyz: where the water lands, w: radius of the liquid it lands in
uniform float uWFoot; // height over the liquid in which the thread's foot melts into it

float waterFresnel( const in float edge ) {
	return 0.05 + 0.5 * pow( edge, 3.0 );
}

// Radiance of the gloss studio along a view-space direction. A falling thread mirrors its floor,
// which is dark but for two low strip lights: those draw the highlight lines along it.
vec3 waterEnv( const in vec3 dir, const in float rough ) {
	#ifdef USE_ENVMAP
		vec3 d = transformDirectionByInverseViewMatrix( dir, viewMatrix );
		return textureCubeUV( envMap, envMapRotation * d, rough ).rgb * envMapIntensity;
	#else
		return vec3( 0.0 );
	#endif
}

vec3 waterStreak( const in IncidentLight light, const in vec3 N, const in vec3 V, const in float grain ) {
	vec3 T = vWAxis.xyz;
	vec3 H = normalize( light.direction + V );
	// A tall source (a window, a strip box) streaks the whole length of a thread of liquid:
	// drop most of the along-axis part of the half vector so the streak never breaks.
	vec3 Hp = normalize( H - T * dot( H, T ) * 0.94 );
	float nh = saturate( dot( N, Hp ) );
	// widen the lobe to what one pixel sees of the curve, or a thin thread sparkles
	float lobe = 1.0 / ( 1.0 / W_GLINT + grain * grain * 0.5 );
	float core = pow( nh, lobe ) * mix( 1.0, sqrt( lobe / W_GLINT ), 0.6 ) * ( 3.0 + 0.7 * vWAxis.w );
	float halo = pow( nh, 14.0 ) * 0.08;
	// the same source seen again off the inside of the far wall: thinner, dimmer, on the other side
	vec3 Hm = normalize( Hp - 1.7 * ( Hp - V * dot( Hp, V ) ) );
	float inner = pow( saturate( dot( N, Hm ) ), lobe * 1.6 ) * 0.4;
	return light.color * ( core + halo + inner );
}

void RE_Direct_Water( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	reflectedLight.directSpecular += waterStreak( directLight, wNGlint, geometryViewDir, wGrain );
	#if WATER_KIND == 2
		// the patch shows only what the relief changes, so take away what the flat liquid would catch
		reflectedLight.directSpecular -= waterStreak( directLight, normalize( mat3( viewMatrix ) * vec3( 0.0, 1.0, 0.0 ) ), geometryViewDir, 0.0 );
	#endif
}
// The room is sampled by hand in the composition, so the stock image-based lighting is switched off.
#undef RE_Direct
#undef RE_IndirectDiffuse
#undef RE_IndirectSpecular
#define RE_Direct RE_Direct_Water
`;

// The pool's normal is computed per pixel from the height function, so the rings stay crisp.
const FRAG_NORMAL = /* glsl */ `
#if WATER_KIND != 2
	// The facet on the silhouette is a sliver thinner than a pixel. Shaded at the pixel centre its
	// normal is extrapolated far off the facet and the edge line breaks into dashes, so take the
	// normal where the facet actually is.
	normal = normalize( vWNormal );
	{
		// Highlights within a pixel of the silhouette would flicker along the thread: there the normal
		// swings through a right angle inside one pixel. Read them a little way in, and blur to match.
		vec3 wEye = isOrthographic ? vec3( 0.0, 0.0, 1.0 ) : normalize( vViewPosition );
		// One pixel at this depth over the radius of curvature: how far the normal turns per pixel. x / z is
		// linear across the screen, so its derivative is exact in every 2x2 quad; the derivative of the
		// interpolated normal is not, and along the silhouette it stippled the edge.
		float wPixel = isOrthographic ? abs( dFdx( vViewPosition.x ) ) : vViewPosition.z * abs( dFdx( vViewPosition.x / vViewPosition.z ) );
		wPx = min( wPixel / max( vWRadius, 1e-5 ), 0.5 );
		float wFacing = dot( normal, wEye );
		vec3 wAcross = normal - wEye * wFacing;
		float wLength = length( wAcross );
		float wLimit = 1.0 - 0.6 * wPx;
		wNGlint = ( wLength > wLimit || wFacing < 0.0 ) ? normalize( wAcross * ( wLimit / max( wLength, 1e-4 ) ) + wEye * sqrt( 1.0 - wLimit * wLimit ) ) : normal;
		wGrain = wPx / max( dot( wNGlint, wEye ), wPx );
	}
#else
	{
		// rings that fall under a couple of pixels per wave are faded out instead of aliasing
		float wSoft = 1.0 - smoothstep( 0.2, 0.5, fwidth( length( vWPos ) ) * ${RIPPLE_K1} / 6.2832 );
		const float wE = 0.0012;
		float wH = waterPool( vWPos, wSoft );
		float wHx = waterPool( vWPos + vec2( wE, 0.0 ), wSoft ) - wH;
		float wHz = waterPool( vWPos + vec2( 0.0, wE ), wSoft ) - wH;
		normal = normalize( mat3( viewMatrix ) * vec3( - wHx, wE, - wHz ) );
		wNGlint = normal;
	}
#endif
`;

const FRAG_COMPOSE = /* glsl */ `
{
	vec3 wV = geometryViewDir;
	float wNdv = saturate( dot( normal, wV ) );
	#if WATER_KIND == 2
		// The patch only adds what the relief changes: the reflection in the tilted surface minus
		// the reflection the flat liquid underneath already shows (both clipped like the eye clips them).
		vec3 wUp = normalize( mat3( viewMatrix ) * vec3( 0.0, 1.0, 0.0 ) );
		vec3 wNow = waterEnv( reflect( - wV, normal ), material.roughness ) * waterFresnel( 1.0 - wNdv ) + reflectedLight.directSpecular;
		vec3 wWas = waterEnv( reflect( - wV, wUp ), material.roughness ) * waterFresnel( 1.0 - saturate( dot( wUp, wV ) ) );
		vec3 wDelta = min( wNow, vec3( 1.0 ) ) - min( wWas, vec3( 1.0 ) );
		vec3 wAdd = max( wDelta, vec3( 0.0 ) ) * 0.6;
		float wDark = max( - dot( wDelta, W_LUMA ), 0.0 ) * 0.45;
		float wA = saturate( wDark + dot( wAdd, W_LUMA ) );
		outgoingLight = wAdd / max( wA, 1e-3 );
		diffuseColor.a = wA * ( 1.0 - smoothstep( 0.6, 1.0, length( vWPos ) / uWPatch ) );
	#else
		float wX = sqrt( 1.0 - wNdv * wNdv ); // 0 on the centre line .. 1 on the silhouette
		vec3 wSpec = waterEnv( reflect( - wV, wNGlint ), min( 0.05 + wGrain, 1.0 ) ) * waterFresnel( 1.0 - saturate( dot( wNGlint, wV ) ) ) + reflectedLight.directSpecular;
		// Clear water shows the room bent through it: straight behind through the middle, swung far
		// out to the opposite side through the flanks, which is what draws its dark, cool edge.
		float wLimit = 1.0 - 0.6 * wPx; // as for the highlights: nothing is read from the last bit of a pixel at the edge
		float wXs = min( wX, wLimit );
		float wBend = 2.0 * ( asin( wXs ) - asin( wXs * 0.752 ) );
		vec3 wSide = ( normal - wV * wNdv ) / max( wX, 1e-4 );
		vec3 wBent = - wV * cos( wBend ) - wSide * sin( wBend );
		vec3 wThrough = clamp( waterEnv( wBent, 0.16 ), vec3( 0.3 * uWLight.x ), vec3( 0.5 * uWLight.x ) ) * vec3( 0.55, 0.63, 0.7 );
		#if WATER_KIND == 0
			// the waves running down tip the walls toward lighter and darker parts of the room: the edge breathes
			// along the stream instead of reading as a drawn outline
			wThrough *= 1.0 + 0.3 * vWAxis.w;
		#elif WATER_KIND == 1
			// A drop is a ball lens and shows the room upside down: the floor across its upper rim, the lit studio
			// above across its lower rim. That light crescent underneath is what tells a drop from a bubble.
			float wSky = smoothstep( 0.2, 0.78, transformDirectionByInverseViewMatrix( wBent, viewMatrix ).y );
			wThrough = mix( wThrough * 0.55, mix( vec3( 0.95, 0.92, 0.87 ), vec3( 0.95, 0.66, 0.4 ), uWLight.y ) * ( 0.6 + 0.4 * min( uWLight.x, 1.0 ) ), wSky );
		#endif
		float wFlank = smoothstep( min( W_FLANK, 1.0 - 2.5 * wPx ), min( 0.99, wLimit ), wX );
		// Through the middle a thread shows a squeezed panorama of the whole backdrop: a breath of the
		// backdrop's own tone across whatever is right behind it, gathering into a cool shade toward the sides.
		// On walnut that shade must stay darker than the page, or the sides glow.
		float wShade = pow( wX, W_SHADE_POW );
		vec3 wVeil = mix( uWBackdrop, mix( vec3( 0.36, 0.392, 0.4 ), vec3( 0.012, 0.013, 0.014 ), uWLight.y ), wShade );
		// Where the line of sight ends on the liquid in the mug, that liquid is what shows through: the veil lifts.
		vec3 wVw = transformDirectionByInverseViewMatrix( wV, viewMatrix );
		vec2 wHit = cameraPosition.xz - wVw.xz * ( ( cameraPosition.y - uWLiquid.y ) / max( wVw.y, 1e-3 ) ) - uWLiquid.xz;
		float wOver = step( 0.0, wVw.y ) * ( 1.0 - smoothstep( 0.82, 1.0, length( wHit ) / uWLiquid.w ) );
		#if WATER_KIND == 0
			// the foot melts into the liquid it lands in: no dark outline where they meet
			float wHeight = cameraPosition.y + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).y - uWLiquid.y;
			wFlank *= smoothstep( 0.0, max( uWFoot, 1e-4 ), wHeight );
		#endif
		vec3 wBody = mix( wVeil, wThrough, wFlank );
		float wBodyA = mix( mix( W_VEIL * ( 1.0 - wOver ), W_SHADE_A * ( 1.0 - 0.75 * wOver ), wShade ), 0.92, wFlank );
		// When the thread is only a few pixels across, whatever lights its flanks (the room on the silhouette,
		// the far wall's glint) cancels the dark edge and the thread dissolves into a bright backdrop.
		// Flag the sides, as on set.
		wSpec *= 1.0 - 0.85 * smoothstep( 0.6, 0.88, wX ) * smoothstep( 0.03, 0.12, wPx );
		// The outermost pixel is shaded at its MSAA centroid, which wanders along a slanted edge: any highlight
		// left there stipples the outline. Up close too, the silhouette pixel keeps only the refracted shade.
		wSpec *= 1.0 - 0.8 * smoothstep( 1.0 - 2.5 * wPx, 1.0 - wPx, wX );
		float wA = saturate( wBodyA + dot( wSpec, W_LUMA ) );
		outgoingLight = ( wBody * wBodyA + wSpec ) / max( wA, 1e-3 );
		diffuseColor.a = wA;
	#endif
}
`;

function patch(source, anchor, replacement) {
  if (!source.includes(anchor)) throw new Error(`water: missing shader chunk ${anchor}`);
  return source.replace(anchor, replacement);
}

/** kind 0 = the thread, 1 = droplets, 2 = the patch on the liquid. */
function waterMaterial(kind, uniforms, extra = {}) {
  const material = new THREE.MeshStandardMaterial({
    color: 0x000000,
    roughness: 0.05,
    metalness: 0,
    transparent: true,
    depthWrite: false,
    ...extra,
  });
  material.defines.WATER_KIND = kind;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    let vs = shader.vertexShader;
    let fs = shader.fragmentShader;
    vs = patch(vs, '#include <common>', `#include <common>\n${VERT_PARS}`);
    vs = patch(vs, '#include <begin_vertex>', VERT_MAIN);
    vs = patch(vs, '#include <normal_vertex>', '#include <normal_vertex>\n\tvWNormal = normalize( transformedNormal );');
    fs = patch(fs, '#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${FRAG_PARS}`);
    fs = patch(fs, '#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FRAG_NORMAL}`);
    fs = patch(fs, '#include <opaque_fragment>', `${FRAG_COMPOSE}\n#include <opaque_fragment>`);
    shader.vertexShader = vs;
    shader.fragmentShader = fs;
  };
  material.customProgramCacheKey = () => `water-v4-${kind}`;
  // Water mirrors the dark gloss studio: its floor strips are what draw the highlight lines along a falling stream.
  return applyGloss(material, 1.6);
}

export function create(ctx) {
  const particles = (ctx && ctx.quality && ctx.quality.particles) || 1;
  const stage = ctx && ctx.stage;
  const kraft = new THREE.Color(PALETTE.kraft);
  const walnut = new THREE.Color(PALETTE.walnut);
  const group = new THREE.Group();
  group.name = 'water';

  const params = {
    fromX: 0.55, // where the water leaves the spout
    fromY: 1.75,
    fromZ: 0,
    dirX: -1, // the direction it leaves in (any length)
    dirY: -0.35,
    dirZ: 0,
    toX: 0, // where it lands on the liquid
    toY: 0.56,
    toZ: 0,
    flow: 1, // 0..1 thickness: 1 is 5 mm across at the spout, necking to 3.5 mm
    head: 1, // 0..1 the front of the water falling from the spout to the liquid as the pour starts
    tail: 0, // 0..1 the end of the water falling away as the pour stops
    splash: 1, // 0..1 strength of the dimple, rings, ripples and hopping droplets where it lands (0 while it lands on dry powder)
  };

  const uniforms = {
    uWTime: { value: 0 },
    uWPool: { value: new THREE.Vector4(0.03, 0, 0.08, 0) },
    uWRing: { value: new THREE.Vector4(0.06, 0, 0.012, 0) },
    uWPatch: { value: PATCH },
    uWBackdrop: { value: kraft.clone() },
    uWLight: { value: new THREE.Vector2(1, 0) },
    uWLiquid: { value: new THREE.Vector4(0, 0, 0, MUG.rInner) },
    uWFoot: { value: 0 },
  };

  // --- The thread ------------------------------------------------------------
  const ringCount = RINGS + 1;
  const row = RADIAL + 1;
  const vertexCount = ringCount * row;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const axes = new Float32Array(vertexCount * 4);
  const radii = new Float32Array(vertexCount);
  const indices = new Uint16Array(RINGS * RADIAL * 6);
  for (let i = 0, o = 0; i < RINGS; i++) {
    for (let j = 0; j < RADIAL; j++) {
      const a = i * row + j;
      const b = a + row;
      indices[o++] = a;
      indices[o++] = a + 1;
      indices[o++] = b;
      indices[o++] = b;
      indices[o++] = a + 1;
      indices[o++] = b + 1;
    }
  }
  const threadGeometry = new THREE.BufferGeometry();
  const positionAttr = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  const normalAttr = new THREE.BufferAttribute(normals, 3).setUsage(THREE.DynamicDrawUsage);
  const axisAttr = new THREE.BufferAttribute(axes, 4).setUsage(THREE.DynamicDrawUsage);
  const radiusAttr = new THREE.BufferAttribute(radii, 1).setUsage(THREE.DynamicDrawUsage);
  threadGeometry.setAttribute('position', positionAttr);
  threadGeometry.setAttribute('normal', normalAttr);
  threadGeometry.setAttribute('aAxis', axisAttr);
  threadGeometry.setAttribute('aRadius', radiusAttr);
  threadGeometry.setIndex(new THREE.BufferAttribute(indices, 1));
  threadGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4); // kept at the middle of the path for depth sorting
  const thread = new THREE.Mesh(threadGeometry, waterMaterial(0, uniforms));
  thread.frustumCulled = false;
  thread.renderOrder = 3;
  group.add(thread);

  // --- Droplets --------------------------------------------------------------
  const hops = [];
  const hopCount = Math.max(3, Math.round(9 * particles));
  const rand = mulberry32(0xb0a7);
  for (let i = 0; i < hopCount; i++) {
    hops.push({ period: lerp(0.55, 1.15, rand()), offset: rand(), size: lerp(0.0055, 0.011, Math.pow(rand(), 1.5)), gate: (i + 0.5) / hopCount });
  }
  const drops = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 10), waterMaterial(1, uniforms), hopCount + TAIL_GAPS.length);
  drops.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  drops.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4);
  drops.frustumCulled = false;
  drops.renderOrder = 4;
  group.add(drops);

  // --- The patch on the liquid -----------------------------------------------
  const pool = new THREE.Mesh(
    new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2),
    waterMaterial(2, uniforms, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  );
  pool.frustumCulled = false;
  pool.renderOrder = 2;
  group.add(pool);

  const anchors = { impact: new THREE.Object3D() };
  group.add(anchors.impact);

  // --- Path: a quadratic curve that leaves along `dir` and arrives vertically ---
  const P0 = new THREE.Vector3();
  const P2 = new THREE.Vector3();
  const A = new THREE.Vector3(); // control - from
  const B = new THREE.Vector3(); // to - control
  const W = new THREE.Vector3(); // normal of the plane the curve lies in
  const C = new THREE.Vector3();
  const T = new THREE.Vector3();
  const arc = new Float32Array(ARC + 1);
  let speed0 = 1;

  /** `lip`: how far below the middle of the bore the water leaves (a thin pour runs along the bottom of the spout). */
  function solvePath(lip) {
    let dx = finite(params.dirX, 0);
    let dy = finite(params.dirY, -1);
    let dz = finite(params.dirZ, 0);
    const dl = Math.hypot(dx, dy, dz);
    if (dl > 1e-6) {
      dx /= dl;
      dy /= dl;
      dz /= dl;
    } else {
      dx = 0;
      dy = -1;
      dz = 0;
    }
    // down, square to the direction of travel (zero when it already leaves straight down)
    P0.set(finite(params.fromX, 0.55) + dx * dy * lip, finite(params.fromY, 1.75) + (dy * dy - 1) * lip, finite(params.fromZ, 0) + dz * dy * lip);
    P2.set(finite(params.toX, 0), finite(params.toY, 0.56), finite(params.toZ, 0));
    const hx = P2.x - P0.x;
    const hz = P2.z - P0.z;
    const reach = Math.hypot(hx, hz);
    // The control point sits on the vertical through the target, where the departure line crosses it.
    let cy;
    if (reach < 1e-4) {
      cy = lerp(P0.y, P2.y, 0.3);
    } else {
      const toward = (dx * hx + dz * hz) / reach; // how fast `dir` closes the horizontal gap
      cy = toward > 1e-3 ? P0.y + (reach / toward) * dy : -1e6;
      const low = Math.max(lerp(P2.y, P0.y, 0.35), P2.y + 0.02); // keep the arrival pointing down
      cy = clamp(cy, low, Math.max(low, P0.y + reach * 1.5));
    }
    A.set(P2.x - P0.x, cy - P0.y, P2.z - P0.z);
    B.set(0, P2.y - cy, 0);
    W.crossVectors(A, B);
    if (W.lengthSq() < 1e-10) W.set(A.y, -A.x, 0);
    if (W.lengthSq() < 1e-10) W.set(0, 0, 1);
    W.normalize();

    let previous = 0;
    for (let k = 0; k <= ARC; k++) {
      const speed = 2 * T.lerpVectors(A, B, k / ARC).length();
      if (k === 0) speed0 = Math.max(speed, 1e-4);
      arc[k] = k === 0 ? 0 : arc[k - 1] + ((previous + speed) * 0.5) / ARC;
      previous = speed;
    }
  }

  /** Point on the path at fraction t (t < 0 runs back up inside the spout). */
  function pointAt(t, out) {
    const k1 = 2 * t;
    const k2 = t * t;
    return out.set(P0.x + k1 * A.x + k2 * (B.x - A.x), P0.y + k1 * A.y + k2 * (B.y - A.y), P0.z + k1 * A.z + k2 * (B.z - A.z));
  }
  const tangentAt = (t, out) => out.lerpVectors(A, B, t).normalize();
  function arcOf(t) {
    if (t <= 0) return t * speed0;
    const f = Math.min(t, 1) * ARC;
    const i = Math.min(ARC - 1, Math.floor(f));
    return lerp(arc[i], arc[i + 1], f - i);
  }
  function fractionOf(s) {
    if (s <= 0) return s / speed0;
    if (s >= arc[ARC]) return 1;
    let lo = 0;
    let hi = ARC;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (arc[mid] <= s) lo = mid;
      else hi = mid;
    }
    return (lo + (s - arc[lo]) / (arc[hi] - arc[lo])) / ARC;
  }

  // --- Profiles ----------------------------------------------------------------
  let rSpout = R_SPOUT;
  let fall = 1;
  let beading = 0;
  let threadRatio = THREAD;
  /** Undisturbed radius at height y: the stream necks as it falls and speeds up. */
  const radiusAt = (y) => rSpout * Math.pow(1 + NECK_K * clamp((P0.y - y) / fall, 0, 1.5), -0.25);

  /** A stopping pour: 1 on the full stream, thinning to a thread with a rounded end at tTip. */
  function tailProfile(t, tTip) {
    const q = (t - tTip) / TAPER;
    if (q <= 0) return 0;
    if (q >= 1) return 1;
    const nose = Math.min(1, q / 0.035);
    // the thread beads up before it lets go (the same instability that makes the droplets)
    const beads = beading * (1 - smoothstep(0.1, 0.42, q)) * (0.5 - 0.5 * Math.cos((TAU * q) / 0.105));
    return (threadRatio * (1 + beads) + (1 - threadRatio) * smoothstep(0.22, 1, q)) * Math.sqrt(nose * (2 - nose));
  }

  /** Radius d behind the very front of the water: a round nose, a drop's shoulder, a slight neck behind it. */
  function headProfile(d, rs, rb) {
    if (d <= 0) return 0;
    if (d < rb) return Math.sqrt(d * (2 * rb - d));
    const q = (d - rb) / (1.6 * rb);
    const n = (d - 4.6 * rb) / (1.6 * rb);
    return rs * (1 + (rb / rs - 1) * Math.exp(-q * q) - 0.18 * Math.exp(-n * n));
  }

  /** Faint varicose waves carried down with the flow (t is time-like, so they stretch as it speeds up). */
  const ripple = (t, time) => 0.6 * Math.sin(TAU * (7 * t - 3.125 * time)) + 0.4 * Math.sin(TAU * (4.5 * t - 2 * time) + 1.3);

  /**
   * Where the end of the pour reaches the liquid, as values of tEnd (the last droplet's path fraction):
   * the end of the thread, then each droplet. Each arrival sends out a ring.
   */
  const arrivals = [1 - TAIL_GAPS[2], ...TAIL_GAPS.map((gap) => 1 - TAIL_GAPS[2] + gap)];
  const arrivalSizes = [0.6, ...TAIL_SIZES];

  const ringS = new Float32Array(ringCount);
  const ringR = new Float32Array(ringCount);
  const ringE = new Float32Array(ringCount);
  const ringWave = new Float32Array(ringCount);
  const ringK = new Float32Array(ringCount);
  const ringC = new Float32Array(ringCount * 3);
  const ringT = new Float32Array(ringCount * 3);
  const cosA = new Float32Array(row);
  const sinA = new Float32Array(row);
  const cos2A = new Float32Array(row);
  const sin2A = new Float32Array(row);
  for (let j = 0; j < row; j++) {
    const a = (j / RADIAL) * TAU;
    cosA[j] = Math.cos(a);
    sinA[j] = Math.sin(a);
    cos2A[j] = Math.cos(2 * a);
    sin2A[j] = Math.sin(2 * a);
  }

  const _p = new THREE.Vector3();
  const _v = new THREE.Vector3();
  const _s = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _m = new THREE.Matrix4();
  const UP = new THREE.Vector3(0, 1, 0);

  function putDrop(index, x, y, z, vx, vy, vz, radius, stretch) {
    _v.set(vx, vy, vz);
    const speed = _v.length();
    if (speed > 1e-6) _q.setFromUnitVectors(UP, _v.multiplyScalar(1 / speed));
    else _q.identity();
    const girth = radius / Math.sqrt(stretch);
    _m.compose(_p.set(x, y, z), _q, _s.set(girth, radius * stretch, girth));
    drops.setMatrixAt(index, _m);
  }

  function update(time) {
    const flow = clamp(finite(params.flow, 1));
    const head = clamp(finite(params.head, 1));
    const tail = clamp(finite(params.tail, 0));
    const splash = clamp(finite(params.splash, 1));
    time = finite(time, 0);
    rSpout = R_SPOUT * flow;
    solvePath(0.85 * (R_SPOUT - rSpout));
    anchors.impact.position.copy(P2);
    uniforms.uWLiquid.value.set(P2.x, P2.y, P2.z, MUG.rInner);
    // the stage's light state: how bright the studio is, and what page the water is seen against
    const light = stage && stage.light;
    const backdrop = light ? clamp(finite(light.backdrop, 0)) : 0;
    uniforms.uWLight.value.set(light ? Math.max(finite(light.env, 1), 0) : 1, backdrop);
    uniforms.uWBackdrop.value.copy(kraft).lerp(walnut, backdrop);

    threadRatio = Math.min(1, Math.max(THREAD, THREAD_MIN / Math.max(rSpout, 1e-6)));
    fall = Math.max(P0.y - P2.y, 1e-3);
    const sLand = arc[ARC];
    const rLand = radiusAt(P2.y);
    const front = Math.min(head / HEAD_LAND, 1); // path fraction the front has reached
    const sink = clamp((head - HEAD_LAND) / (1 - HEAD_LAND)); // 0..1 the leading drop sinking into the liquid
    const landed = smoothstep(0, 0.6, sink);
    // The end of the water: the last droplet sits at tEnd, the thread's tip TAIL_GAPS[2] below it.
    const tEnd = tail > 0 ? lerp(-TAIL_SPAN, 1, tail / TAIL_DONE) : -TAIL_SPAN;
    const tTip = tail > 0 ? tEnd + TAIL_GAPS[2] : -1e3;
    beading = 0.9 * smoothstep(0, 0.45, tTip);

    // the leading drop: a round bead as it pushes out of the spout, swelling as it falls
    const rb = Math.max(radiusAt(pointAt(front, _p).y) * (1 + 0.45 * smoothstep(0, 0.14, front)), 1e-5);
    const sFront = front < 1 ? arcOf(front) : sLand + sink * 7.5 * rb;
    const sBottom = Math.min(sFront, sLand);
    const tipInView = tTip * speed0 > -BACK;
    const sTop = tipInView ? arcOf(tTip) : -BACK;
    const span = sBottom - sTop;
    const flowing = flow > 0.002 && head > 0 && span > 1e-4;

    let rFoot = 0;
    thread.visible = flowing;
    if (flowing) {
      const headLength = Math.min(0.24, 0.55 * span);
      const tailRings = tipInView ? RINGS_TAIL : RINGS_CAP;
      const tailLength = tipInView ? Math.min(arcOf(tTip + TAPER) - sTop, 0.4 * span) : Math.min(BACK, 0.4 * span);
      const bodyRings = RINGS - RINGS_HEAD - tailRings;

      for (let i = 0; i <= RINGS; i++) {
        let s;
        if (i < tailRings) s = sTop + tailLength * Math.pow(i / tailRings, tipInView ? 1.5 : 2);
        else if (i <= RINGS - RINGS_HEAD) s = lerp(sTop + tailLength, sBottom - headLength, (i - tailRings) / bodyRings);
        else s = sBottom - headLength * Math.pow((RINGS - i) / RINGS_HEAD, 2.4);
        const t = fractionOf(s);
        pointAt(t, C);
        tangentAt(t, T);
        const rs = radiusAt(C.y);
        // the waves grow out of the lip, which is as wide as the bore: glassy there, rippling lower down
        const wave = ripple(t, time) * smoothstep(0, 0.5, t);
        let r = headProfile(sFront - s, rs, rb) * tailProfile(t, tTip);
        r *= 1 + 0.075 * wave;
        if (s < 0) {
          r *= 0.94; // clear of the bore's wall
          if (!tipInView) {
            const u = 1 + s / BACK;
            r *= Math.sqrt(Math.max(u * (2 - u), 0)); // closed, rounded end out of sight in the spout
          }
        }
        // meniscus: the thread flares a little where it meets the liquid
        r *= 1 + 0.35 * landed * Math.exp(-(sLand - s) / (0.7 * rs));
        ringS[i] = s;
        ringR[i] = r;
        // the stream is slightly flattened once clear of the lip and swaps its long axis as it falls, dying out downstream
        ringE[i] = s > 0 ? 0.08 * smoothstep(0, 0.06, s) * Math.exp(-s / 0.6) * Math.cos((TAU * s) / 0.46 + 0.5) : 0;
        ringWave[i] = wave;
        const o = i * 3;
        ringC[o] = C.x;
        ringC[o + 1] = C.y;
        ringC[o + 2] = C.z;
        ringT[o] = T.x;
        ringT[o + 1] = T.y;
        ringT[o + 2] = T.z;
      }
      rFoot = front >= 1 ? ringR[RINGS] : 0;

      // Radius of curvature across the water (the shader's pixel footprint): the ring's own radius along the
      // stream, the drop's radius over a rounded end. A closed end's last ring is a point: it takes its neighbour's.
      for (let i = 0; i <= RINGS; i++) {
        const ia = Math.max(i - 1, 0);
        const ib = Math.min(i + 1, RINGS);
        const slope = (ringR[ib] - ringR[ia]) / Math.max(ringS[ib] - ringS[ia], 1e-6);
        ringK[i] = ringR[i] * Math.sqrt(1 + slope * slope);
      }
      if (ringR[0] < 0.5 * ringR[1]) ringK[0] = ringK[1];
      if (ringR[RINGS] < 0.5 * ringR[RINGS - 1]) ringK[RINGS] = ringK[RINGS - 1];

      let v = 0;
      let w = 0;
      for (let i = 0; i <= RINGS; i++) {
        const o = i * 3;
        const tx = ringT[o];
        const ty = ringT[o + 1];
        const tz = ringT[o + 2];
        // in-plane normal of the frame: W x T
        const nx = W.y * tz - W.z * ty;
        const ny = W.z * tx - W.x * tz;
        const nz = W.x * ty - W.y * tx;
        const ia = Math.max(i - 1, 0);
        const ib = Math.min(i + 1, RINGS);
        const ds = Math.max(ringS[ib] - ringS[ia], 1e-6);
        const r = ringR[i];
        const e = ringE[i];
        for (let j = 0; j < row; j++) {
          const c = cosA[j];
          const s = sinA[j];
          const radius = r * (1 + e * cos2A[j]);
          const slope = (ringR[ib] * (1 + ringE[ib] * cos2A[j]) - ringR[ia] * (1 + ringE[ia] * cos2A[j])) / ds;
          const twist = (2 * e * sin2A[j]) / (1 + e * cos2A[j]); // -(dr/dphi) / r
          const ex = c * nx + s * W.x;
          const ey = c * ny + s * W.y;
          const ez = c * nz + s * W.z;
          const fx = -s * nx + c * W.x;
          const fy = -s * ny + c * W.y;
          const fz = -s * nz + c * W.z;
          let qx = ex - slope * tx + twist * fx;
          let qy = ey - slope * ty + twist * fy;
          let qz = ez - slope * tz + twist * fz;
          const ql = 1 / Math.hypot(qx, qy, qz);
          qx *= ql;
          qy *= ql;
          qz *= ql;
          positions[v] = ringC[o] + radius * ex;
          positions[v + 1] = ringC[o + 1] + radius * ey;
          positions[v + 2] = ringC[o + 2] + radius * ez;
          normals[v] = qx;
          normals[v + 1] = qy;
          normals[v + 2] = qz;
          radii[i * row + j] = ringK[i];
          v += 3;
          axes[w] = tx;
          axes[w + 1] = ty;
          axes[w + 2] = tz;
          axes[w + 3] = ringWave[i];
          w += 4;
        }
      }
      positionAttr.needsUpdate = true;
      normalAttr.needsUpdate = true;
      axisAttr.needsUpdate = true;
      radiusAttr.needsUpdate = true;
      pointAt(fractionOf((sTop + sBottom) * 0.5), threadGeometry.boundingSphere.center);
    }
    uniforms.uWFoot.value = 1.6 * rFoot;

    // How hard water is arriving at the liquid right now (0 before it lands and after the thread has gone).
    const arrive = rFoot > 0 ? clamp(rFoot / (1.35 * R_SPOUT * NECK)) : 0;
    const strength = splash * Math.sqrt(arrive);

    // --- droplets ---
    let n = 0;
    if (tail > 0 && flow > 0.002) {
      for (let j = 0; j < TAIL_GAPS.length; j++) {
        const t = tTip - TAIL_GAPS[j];
        if (t <= 0 || t >= 1 || t > front) continue;
        pointAt(t, C);
        tangentAt(t, T);
        // a drip's size is set by surface tension more than by the flow; it swells at the lip before it lets go
        const radius = R_SPOUT * lerp(0.6, 1, flow) * TAIL_SIZES[j] * smoothstep(0, 0.05, t);
        putDrop(n++, C.x, C.y, C.z, T.x, T.y, T.z, radius, 1.12 + 0.14 * Math.sin(t * 38 + j * 2.1));
      }
    }
    if (strength > 0) {
      for (let i = 0; i < hopCount; i++) {
        const hop = hops[i];
        const on = smoothstep(hop.gate * 0.85, hop.gate * 0.85 + 0.12, strength);
        if (on <= 0) continue;
        const beat = time / hop.period + hop.offset;
        const cycle = Math.floor(beat);
        const apex = lerp(0.025, 0.08, Math.pow(hash2(i, cycle, 23), 2)) * (0.45 + 0.55 * splash);
        const flight = Math.sqrt((8 * apex) / HOP_GRAVITY);
        const x = ((beat - cycle) * hop.period) / flight;
        if (x >= 1) continue;
        const az = hash2(i, cycle, 11) * TAU;
        const reach = lerp(0.03, 0.1, hash2(i, cycle, 37));
        const rho = rLand * 1.6 + reach * x;
        const size = hop.size * on * smoothstep(0, 0.1, x) * (1 - smoothstep(0.9, 1, x));
        const vh = reach / flight;
        const vy = (4 * apex * (1 - 2 * x)) / flight;
        putDrop(
          n++,
          P2.x + Math.cos(az) * rho,
          P2.y + 4 * apex * x * (1 - x) + size * 0.5,
          P2.z + Math.sin(az) * rho,
          Math.cos(az) * vh,
          vy,
          Math.sin(az) * vh,
          size,
          1 + Math.min(0.6, Math.hypot(vh, vy) * 0.25),
        );
      }
    }
    drops.count = n;
    drops.visible = n > 0;
    if (n > 0) {
      drops.instanceMatrix.needsUpdate = true;
      drops.boundingSphere.center.copy(P2);
    }

    // --- the patch: the dimple while water lands, the ripples it drives (they outlast it a little)
    // and the ring from the latest arrival ---
    const wet = flow > 0.002;
    let age = -1;
    let size = 0;
    if (wet && tail > 0 && tEnd >= arrivals[0]) {
      let k = arrivals.length - 1;
      while (arrivals[k] > tEnd) k--;
      age = (tEnd - arrivals[k]) / RING_LIFE;
      size = arrivalSizes[k] * lerp(0.6, 1, flow);
    } else if (wet && head >= HEAD_LAND) {
      age = sink;
      size = 1.4 * Math.sqrt(flow);
    }
    const ring = age >= 0 && age < 1 ? splash * size * (1 - age) * (1 - age) * smoothstep(0, 0.06, age) : 0;
    // once the end of the thread is in, the ripples it drove settle over the rest of the tail
    const settle = wet && tail > 0 ? 0.3 * (1 - smoothstep(arrivals[0] - 0.1, 1, tEnd)) : 0;
    const ripples = splash * Math.sqrt(Math.max(arrive, settle));

    pool.visible = ripples > 0.001 || ring > 0.001;
    if (pool.visible) {
      pool.position.set(P2.x, P2.y + 0.004, P2.z);
      uniforms.uWTime.value = time % 64;
      // a weak splash also stays close in, so it can be used while the pool the water lands in is still small
      uniforms.uWPool.value.set(Math.max(rFoot, rLand), 0.0006 * ripples, 0.02 + 0.07 * splash, 0.32 * rFoot * strength);
      uniforms.uWRing.value.set(rLand * 1.4 + RING_REACH * (1 - (1 - age) * (1 - age)), 0.0035 * ring, 0.008 + 0.012 * Math.max(age, 0), 0);
    }
  }

  return {
    group,
    params,
    anchors,
    update,
    dispose() {
      threadGeometry.dispose();
      thread.material.dispose();
      drops.geometry.dispose();
      drops.material.dispose();
      drops.dispose();
      pool.geometry.dispose();
      pool.material.dispose();
    },
  };
}
