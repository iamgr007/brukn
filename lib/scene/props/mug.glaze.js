// The mug's glaze: one MeshPhysicalMaterial (cream stoneware under a clear gloss
// coat), patched so every surface detail is computed per pixel from the
// object-space position: iron speckle, the toasty break where the glaze runs
// thin, the bare clay foot, the shade inside the cup and the window in the gloss.
// Nothing is textured, so it stays crisp in the rim macro and has no seams.

import * as THREE from '../three.js';
import { PALETTE } from '../core/materials.js';
import { DEG } from '../core/math.js';
import { MUG } from './dims.js';
import { SHAPE } from './mug.geo.js';

const BOUNCE = 0.6; // share of the light entering the cup's mouth that is bounced round inside it

/**
 * The studio's key window, as core/env.js builds a panel: `dist` from the point the environment
 * was captured at, toward azimuth `az` and elevation `el`, facing that point.
 */
function facingWindow({ az, el, dist, w, h }) {
  const toward = new THREE.Vector3(Math.sin(az * DEG) * Math.cos(el * DEG), Math.sin(el * DEG), Math.cos(az * DEG) * Math.cos(el * DEG));
  const normal = toward.clone().negate();
  const across = new THREE.Vector3(0, 1, 0).cross(normal).normalize();
  return {
    centre: toward.multiplyScalar(dist).toArray(),
    normal: normal.toArray(),
    across: across.toArray(),
    up: normal.clone().cross(across).toArray(),
    half: [w / 2, h / 2],
  };
}

// The studio's key window (core/env.js), which the gloss coat mirrors sharp: centre of its face,
// its facing, its axes, half-size, glazing bars (offsets from the centre, and their half-thickness
// across and up), linear radiance at its hot core and how much the glaze blurs its edges.
// The radiance is what the gloss studio's key gives steel and chocolate (14 x 1.5), not the bright
// studio's 10.5: at 10.5 a 4 % coat over a cream body lifted the window by 3 % after tone mapping,
// and only its dark glazing bar read (as a seam). The copy folded under the horizon for upright
// walls is `low` as strong and lowered by `lift` (the sine of the angle), so a camera 12 to 24
// degrees up meets its bright core.
const WINDOW = {
  ...facingWindow({ az: -42, el: 30, dist: 15, w: 6.5, h: 13 }),
  posts: [0],
  rails: [2.23, -2.23],
  bar: [0.102, 0.203],
  radiance: new THREE.Color().setRGB(21, 21 * 0.965, 21 * 0.915),
  soft: 0.1,
  low: 1,
  lift: 0.2,
};

const f = (x) => x.toFixed(4);
const vec3 = (v) => `vec3( ${f(v[0])}, ${f(v[1])}, ${f(v[2])} )`;
const bar = (axis, at) => `bar = max( bar, mugBar( q.${axis} - ${f(at)}, MUG_WIN_BAR.${axis}, aa.${axis} ) );`;

const GLSL_PARS_VERTEX = /* glsl */ `
attribute vec4 aBake;
varying vec4 vBake;
varying vec3 vObj;
varying vec3 vObjN;
`;

const GLSL_VERTEX = /* glsl */ `
vBake = aBake;
vObj = position;
vObjN = normal;
`;

const GLSL_PARS_FRAGMENT = /* glsl */ `
uniform mat4 modelViewMatrix;
uniform float uShadow;
uniform float uLamp;
uniform vec3 uToast;
uniform vec3 uBreak;
uniform vec3 uIron;
uniform vec3 uClay;
varying vec4 vBake;
varying vec3 vObj;
varying vec3 vObjN;

#define MUG_MOUTH_Y ${f(SHAPE.mouthY)}
#define MUG_MOUTH_R ${f(MUG.rInner + 0.003)}
#define MUG_LIP_MID ${f(SHAPE.lipMid)}
#define MUG_LIP_R ${f((MUG.rOuter - MUG.rInner) / 2)}
#define MUG_HANDLE_EDGE ${f(SHAPE.handleEdge)}
#define MUG_FOOT_IN ${f(SHAPE.footIn - 0.012)}
#define MUG_FLOOR_Y ${f(MUG.floorY)}
#define MUG_WALL_R ${f(MUG.rOuter)}
#define MUG_JOIN_TOP ${f(SHAPE.joinTop)}
#define MUG_JOIN_BOTTOM ${f(SHAPE.joinBottom)}
#define MUG_BOUNCE ${f(BOUNCE)}
#define MUG_LOW ${f(WINDOW.low)}
#define MUG_LIFT ${f(WINDOW.lift)}
#define MUG_WIN_C ${vec3(WINDOW.centre)}
#define MUG_WIN_N ${vec3(WINDOW.normal)}
#define MUG_WIN_X ${vec3(WINDOW.across)}
#define MUG_WIN_Y ${vec3(WINDOW.up)}
#define MUG_WIN_HALF vec2( ${f(WINDOW.half[0])}, ${f(WINDOW.half[1])} )
#define MUG_WIN_BAR vec2( ${f(WINDOW.bar[0])}, ${f(WINDOW.bar[1])} )
#define MUG_WIN_SOFT ${f(WINDOW.soft)}
#define MUG_WIN_L ${vec3(WINDOW.radiance.toArray())}
#define MUG_WIN_BARS ${[...WINDOW.posts.map((x) => bar('x', x)), ...WINDOW.rails.map((y) => bar('y', y))].join(' ')}

float mugInside = 0.0;
vec3 mugBounce = vec3( 0.0 );

vec3 mugHash( vec3 p ) {
	p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
	p += dot( p, p.yxz + 33.33 );
	return fract( ( p.xxy + p.yxx ) * p.zyx );
}

// Smooth variation without a lattice or a texture: warped sines. About -1..1.
float mugCloud( vec3 p ) {
	vec3 q = p + 0.6 * sin( p.zxy * 0.61 + 1.7 );
	return dot( sin( q ), cos( q.yzx * 1.27 + 0.4 ) ) * 0.4;
}

// Gradient of a gyroid: gentle unevenness for the glaze surface.
vec3 mugWave( vec3 p ) {
	return cos( p ) * cos( p.zxy ) - sin( p ) * sin( p.yzx );
}

// Iron spots: one jittered point per cell of a 3D grid, each a small sphere that the surface
// slices through, so sizes vary by themselves and nothing stretches or repeats. x = core, y = halo.
vec2 mugSpots( vec3 p, float cell, float rMax, float density, float px ) {
	vec3 g = p / cell;
	vec3 base = floor( g - 0.5 );
	vec2 acc = vec2( 0.0 );
	for ( int i = 0; i < 8; i ++ ) {
		vec3 id = base + vec3( i & 1, ( i >> 1 ) & 1, ( i >> 2 ) & 1 );
		vec3 h = mugHash( id );
		float size = fract( h.x * 7.31 + h.y * 3.17 );
		float r = rMax * mix( 0.3, 1.0, size * size ) * step( h.z, density );
		float d = length( g - ( id + 0.5 + ( h - 0.5 ) * 0.6 ) ) * cell;
		float w = max( px, r * 0.3 );
		float seen = min( 1.0, r * r / ( px * px + 1e-9 ) );
		acc.x = max( acc.x, ( 1.0 - smoothstep( r - w, r + w, d ) ) * seen );
		acc.y = max( acc.y, ( 1.0 - smoothstep( 0.0, r * 2.6 + px, d ) ) * seen );
	}
	return acc;
}

// 1 when a ray leaving this point along dir (object space) gets out through the mouth of the cup.
float mugMouth( vec3 dir ) {
	float s = max( MUG_MOUTH_Y - vObj.y, 0.0 ) / max( dir.y, 1e-3 );
	vec2 q = vObj.xz + dir.xz * s;
	float soft = 0.15 * s + 1e-3;
	return smoothstep( - soft, soft, MUG_MOUTH_R - length( q ) ) * smoothstep( 0.0, 0.06, dir.y );
}

// Direct light only reaches the inside of the cup through its mouth: an analytic shadow of
// the rim, for every light and on every quality tier. What comes in from above is also
// remembered, to be bounced around the cup later.
vec3 mugGate( vec3 color, vec3 dirView ) {
	vec3 dir = normalize( dirView * mat3( modelViewMatrix ) );
	mugBounce += color * max( dir.y, 0.0 );
	return color * mix( 1.0, mugMouth( dir ), mugInside );
}

#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )

	// The softbox face of env.js: a hot core falling to its edge level, drawn in sRGB.
	float mugSoftbox( vec2 q ) {
		float r = length( q / MUG_WIN_HALF ) * 0.806;
		float a = r < 0.35 ? mix( 1.0, 0.72, r / 0.35 ) : r < 0.75 ? mix( 0.72, 0.22, ( r - 0.35 ) / 0.4 ) : mix( 0.22, 0.0, saturate( ( r - 0.75 ) / 0.25 ) );
		return pow( 0.07 + 0.93 * a, 2.2 );
	}

	// How much of a pixel's footprint (half-width w, centred x from a glazing bar) the bar of
	// half-width b covers: crisp up close, a faint line rather than a wide smear far away.
	float mugBar( float x, float b, float w ) {
		return max( 0.0, min( x + w, b ) - max( x - w, - b ) ) / ( 2.0 * w );
	}

	// The studio's key window, ray-traced. The prefiltered environment blurs its edges and
	// loses its glazing bars; this copy keeps both, and the blurred one stays round it as a soft
	// bloom. rgb: its radiance along d (0 outside it), a: where a glazing bar crosses it.
	vec4 mugWindow( vec3 d ) {
		float facing = dot( d, MUG_WIN_N );
		vec3 hit = d * ( dot( MUG_WIN_C, MUG_WIN_N ) / min( facing, - 1e-3 ) ) - MUG_WIN_C;
		vec2 q = vec2( dot( hit, MUG_WIN_X ), dot( hit, MUG_WIN_Y ) );
		vec2 aa = fwidth( q ) + MUG_WIN_SOFT;
		vec2 box = 1.0 - smoothstep( MUG_WIN_HALF - aa, MUG_WIN_HALF + aa, abs( q ) );
		float bar = 0.0;
		MUG_WIN_BARS
		float seen = box.x * box.y * step( facing, - 1e-3 );
		return vec4( MUG_WIN_L * mugSoftbox( q ) * seen * ( 1.0 - bar ), seen * bar );
	}

	// What the gloss coat mirrors: the room with its window sharp. Inside the cup only rays
	// that leave through the mouth see the room; the others see the cup itself.
	vec3 mugCoatRadiance( vec3 viewDir, vec3 normal, float roughness, vec3 cupRadiance ) {
		vec3 rView = reflect( - viewDir, normal );
		vec3 r = envMapRotation * transformDirectionByInverseViewMatrix( rView, viewMatrix );
		// An upright wall seen from above mirrors the page below the horizon, and the window never
		// is there. Rays heading down see it folded over the horizon (and lowered by MUG_LIFT), as
		// if it reached down to the table beside the mug: less of it near the foot, where they meet
		// the table close in. Laid over the page, never replacing it.
		float down = max( - r.y, 0.0 );
		float reach = vObj.y * sqrt( max( 1.0 - r.y * r.y, 0.0 ) ) / max( down, 0.02 );
		vec3 folded = normalize( vec3( r.x, abs( r.y ) + MUG_LIFT * smoothstep( 0.0, 0.1, down ), r.z ) );
		vec4 win = mugWindow( folded ) * mix( 1.0, MUG_LOW * smoothstep( 0.0, 1.6, reach ), step( r.y, 0.0 ) );
		vec3 room = max( textureCubeUV( envMap, r, roughness ).rgb, win.rgb ) * ( 1.0 - 0.88 * win.a ) * envMapIntensity;
		float open = mix( 1.0, 0.85 * mugMouth( normalize( rView * mat3( modelViewMatrix ) ) ), mugInside );
		return mix( cupRadiance, room, open );
	}

#endif
`;

// Colour: cream glaze whose thickness varies in slow clouds and in faint runs down the wall,
// iron spots that show more where it is thin, a toasty break where it runs off an edge (the
// lip's crown, the handle's edges, its wiped line above the foot) and bare clay on the foot ring.
// Every break is a crisp core inside a soft halo: arc lengths, so the widths are true millimetres.
const GLSL_COLOR = /* glsl */ `
mugInside = vBake.w;
float mugPx = sqrt( length( dFdx( vObj ) ) * length( dFdy( vObj ) ) );
float mugPxLong = max( length( dFdx( vObj ) ), length( dFdy( vObj ) ) );
float mugRad = length( vObj.xz );
float mugCloudy = mugCloud( vObj * 7.0 ) * 0.6 + mugCloud( vObj.zxy * 19.0 + 3.1 ) * 0.4;
float mugFine = mugCloud( vObj.yzx * 63.0 + 5.3 );
float mugFeather = mugCloud( vObj * 290.0 ) * saturate( 1.0 - mugPx * 160.0 );

// 0 thin .. 1 thick. Outside, the glaze crept down the wall in the kiln: thinner toward the
// lip, thicker toward the foot, in soft vertical runs.
float mugRuns = mugCloud( vec3( vObj.x * 24.0, vObj.y * 2.6, vObj.z * 24.0 ) + 7.7 );
float mugSlope = ( 1.0 - mugInside ) * ( 0.5 - vObj.y / MUG_MOUTH_Y );
float mugThick = saturate( 0.55 + 0.4 * mugCloudy + ( 1.0 - mugInside ) * 0.3 * mugRuns + 0.3 * mugSlope );
vec3 mugGlaze = diffuseColor.rgb * mix( vec3( 0.96, 0.94, 0.905 ), vec3( 1.0, 0.997, 0.985 ), mugThick );

// A touch darker and warmer toward the floor of the cup, where the glaze pooled.
float mugDepth = saturate( ( MUG_MOUTH_Y - vObj.y ) / ( MUG_MOUTH_Y - MUG_FLOOR_Y ) );
mugGlaze *= mix( vec3( 1.0 ), vec3( 0.93, 0.9, 0.85 ), mugInside * mugDepth );

// Distance into the glaze from where it was wiped off the foot ring: up the outer wall,
// or inward across the recessed base (which is glazed).
float mugLine = 0.021 + 0.005 * mugCloud( vObj * 23.0 + 9.0 ) + 0.002 * mugFine;
float mugFromClay = max( vObj.y - mugLine, MUG_FOOT_IN - mugRad + 0.003 * mugFine );
float mugClay = 1.0 - smoothstep( - 0.0012 - mugPx, 0.0012 + mugPx, mugFromClay );

// Lip: arc length from the crown, over the half-round and on down either wall.
float mugLipA = atan( vObj.y - MUG_MOUTH_Y, mugRad - MUG_LIP_MID );
float mugFromCrown = vObj.y > MUG_MOUTH_Y ? abs( mugLipA - 1.5708 ) * MUG_LIP_R : 1.5708 * MUG_LIP_R + MUG_MOUTH_Y - vObj.y;
float mugRound = mugCloud( vec3( vObj.x, 0.0, vObj.z ) * 8.0 + 2.0 ); // varies only around the rim
float mugLipBand = 0.0052 * ( 1.0 + 0.55 * mugRound );
float mugLipCore = ( 1.0 - smoothstep( mugLipBand - 0.0004 - mugPx, mugLipBand + 0.0004 + mugPx, mugFromCrown + 0.0016 * mugFine + 0.0009 * mugFeather ) ) * ( 0.72 + 0.28 * mugRound );
float mugLipHalo = 1.0 - smoothstep( 0.002, 0.014 + 0.005 * mugCloudy, mugFromCrown );

// Handle: its two rounded edges, fading out where the strap flares into the wall. The glaze
// only breaks through in patches there, never as a drawn line.
float mugOff = abs( vBake.z - MUG_HANDLE_EDGE + 0.006 * mugFine + 0.004 * mugFeather );
float mugAway = smoothstep( 0.03, 0.11, mugRad - MUG_WALL_R );
float mugPatchy = smoothstep( 0.0, 0.4, mugCloud( vObj * 31.0 + 1.3 ) );
float mugStrapCore = ( 1.0 - smoothstep( 0.014, 0.034, mugOff ) ) * mugAway * mugPatchy * 0.4;
float mugStrapHalo = ( 1.0 - smoothstep( 0.0, 0.07, mugOff ) ) * mugAway * mix( 0.35, 0.8, mugPatchy );

// Foot: a thin line where the glaze ends.
float mugFootCore = 1.0 - smoothstep( 0.0, 0.0026, mugFromClay );
float mugFootHalo = 1.0 - smoothstep( 0.0, 0.012, mugFromClay );

float mugBreak = max( max( mugLipCore, mugStrapCore ), mugFootCore );
float mugWarm = max( max( mugLipHalo * 0.65, mugStrapHalo * 0.6 ), mugFootHalo * 0.7 );

// Iron in the clay comes in drifts: the fine pepper is denser in some places than others.
float mugDrift = smoothstep( - 0.55, 0.55, mugCloud( vObj * 4.3 + 2.0 ) );
vec2 mugFreckle = mugSpots( vObj + 0.0005 * mugFine, 0.021, 0.0042, mix( 0.45, 1.0, mugDrift ), mugPxLong );
vec2 mugSpot = mugSpots( vObj + 11.3 + 0.001 * mugFine, 0.075, 0.0105, 0.55, mugPxLong );
float mugCore = max( mugFreckle.x * 0.75, mugSpot.x ) * mix( 1.0, 0.62, mugThick );
float mugHalo = max( mugFreckle.y * 0.5, mugSpot.y );
mugGlaze = mix( mugGlaze, mugGlaze * vec3( 0.86, 0.7, 0.5 ), mugHalo * 0.5 );
mugGlaze = mix( mugGlaze, uToast, mugWarm * 0.55 );
mugGlaze = mix( mugGlaze, uBreak, mugBreak * 0.88 );
mugGlaze = mix( mugGlaze, uIron, mugCore * 0.85 );

vec3 mugBody = uClay * ( 0.92 + 0.16 * mugFine ) * ( 1.0 - 0.4 * mugFreckle.x );
diffuseColor.rgb = mix( mugGlaze, mugBody, mugClay );
`;

const GLSL_ROUGHNESS = /* glsl */ `
roughnessFactor = mix( roughnessFactor + 0.15 * mugBreak, 0.94, mugClay );
`;

// The glaze surface is never perfectly true: slow waviness and faint throwing rings.
// Mostly bent into the gloss coat, where reflections show it, barely into the body shading.
const GLSL_NORMAL = /* glsl */ `
vec3 mugN = normalize( vObjN );
vec3 mugBump = mugWave( vObj * 8.0 ) + 0.15 * mugWave( vObj.zxy * 27.0 + 2.0 );
mugBump -= mugN * dot( mugN, mugBump );
float mugRings = cos( vObj.y * 104.0 + 2.5 * sin( vObj.y * 23.0 ) ) * ( 1.0 - mugN.y * mugN.y ) * mix( 0.003, 0.006, mugInside );
mugBump = mugBump * 0.008 + vec3( 0.0, mugRings, 0.0 );
mat3 mugToView = mat3( modelViewMatrix );
normal = normalize( normal - mugToView * mugBump * 0.35 );
`;

const GLSL_COAT_NORMAL = /* glsl */ `
clearcoatNormal = normalize( clearcoatNormal - mugToView * mugBump );
`;

// No gloss on bare clay, less where the glaze has thinned to a break; iron spots dull it a little.
const GLSL_COAT = /* glsl */ `
material.clearcoat *= ( 1.0 - mugClay ) * ( 1.0 - 0.6 * mugBreak );
material.clearcoatRoughness = min( 1.0, material.clearcoatRoughness + 0.22 * mugBreak + 0.3 * mugCore );
// The night lamp is a shaded bulb, not a point: its glint in the coat is a soft spot, not a hairline.
float mugCoatRough = material.clearcoatRoughness;
float mugLampRough = max( mugCoatRough, 0.24 );
`;

// Occlusion (there is no SSAO): the cup's inside sees little of the room, the foot sits in
// its own contact shade (lifted with the shadow param), and the handle keeps light off the
// wall behind it. A light-coloured cup lights itself: the room's light that gets in bounces
// round it many times (multi-bounce fit, Jimenez et al. 2016), and the key's light that gets in
// bounces round once more, picking up the glaze's colour, so the shade inside is warm, not grey.
// The key's own highlight is kept only as the night lamp (uLamp): a small hot bulb with no softbox
// in the studio to stand for it. By day every highlight is the window's.
const GLSL_OCCLUSION = /* glsl */ `
clearcoatSpecularDirect *= uLamp;
reflectedLight.directSpecular *= uLamp;
float mugContact = mix( 1.0, vBake.y, uShadow );
float mugAlbedo = dot( material.diffuseContribution, vec3( 0.3333 ) );
float mugMulti = ( ( vBake.x * ( 2.0404 * mugAlbedo - 0.3324 ) - 4.7951 * mugAlbedo + 0.6417 ) * vBake.x + 2.7552 * mugAlbedo + 0.6903 ) * vBake.x;
float mugOpen = mix( vBake.x, max( vBake.x, mugMulti ), mugInside );
vec3 mugToJoin = vec3( mugRad - MUG_WALL_R, vObj.y - clamp( vObj.y, MUG_JOIN_BOTTOM, MUG_JOIN_TOP ), vObj.z );
float mugOcc = mugOpen * mugContact * mix( 0.72, 1.0, smoothstep( 0.02, 0.22, length( mugToJoin ) + 0.3 * max( - vObj.x, 0.0 ) ) );
reflectedLight.indirectDiffuse *= mugOcc;
reflectedLight.indirectSpecular *= computeSpecularOcclusion( saturate( dot( geometryNormal, geometryViewDir ) ), mugOcc, material.roughness );
clearcoatSpecularIndirect *= mugContact;
vec3 mugTint = material.diffuseContribution / max( 0.05, dot( material.diffuseContribution, vec3( 0.3333 ) ) );
reflectedLight.indirectDiffuse += mugBounce * mugTint * BRDF_Lambert( material.diffuseContribution ) * ( MUG_BOUNCE * mugInside * vBake.x );
`;

function patch(src, anchor, replacement) {
  if (!src.includes(anchor)) throw new Error(`mug glaze: shader anchor not found: ${anchor}`);
  return src.replace(anchor, replacement);
}

// The rig's soft shadow takes 5 taps on a disc turned per pixel: on the hero object its penumbrae
// (the body's shadow across the handle's roots, other props' shadows crossing the glaze) show as a
// fine cross-hatch in close-up. The mug's own copy of the chunk takes 16 taps on the same disc.
const PCF_FIVE = /shadow = \(\s*texture\( shadowMap, vec3\( shadowCoord\.xy \+ vogelDiskSample\( 0, 5, phi \)[\s\S]*?\) \* 0\.2;/;
const PCF_SIXTEEN = `shadow = 0.0;
\t\t\t\tfor ( int k = 0; k < 16; k ++ ) {
\t\t\t\t\tshadow += texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( k, 16, phi ) * radius, shadowCoord.z ) );
\t\t\t\t}
\t\t\t\tshadow *= 0.0625;`;

function softerShadows(chunk) {
  const found = chunk.match(new RegExp(PCF_FIVE.source, 'g'));
  if (!found || found.length !== 1) throw new Error('mug glaze: shadow sampling changed');
  return chunk.replace(PCF_FIVE, PCF_SIXTEEN);
}

/**
 * Returns { material, uniforms }. uniforms.uShadow (0..1) is the contact shade around the foot,
 * uniforms.uLamp (0..1) how much of the key's own highlight shows (stage.light.warmth: the lamp);
 * the mug's geometry must carry the `aBake` attribute (see mug.geo.js). The glaze is a paler, less
 * yellow cream than PALETTE.ceramic: under the warm key (R/B 1.14) and Neutral's toe, PALETTE.ceramic
 * renders darker and more saturated than the kraft page behind it and reads peach; this one stays a
 * cream that is lighter and cleaner than the page on its lit side.
 */
export function glazeMaterial() {
  const uniforms = {
    uShadow: { value: 1 },
    uLamp: { value: 0 },
    uToast: { value: new THREE.Color('#C8A57C') },
    uBreak: { value: new THREE.Color('#99663E') },
    uIron: { value: new THREE.Color('#5E3920') },
    uClay: { value: new THREE.Color(PALETTE.ceramicFoot) },
  };
  const material = new THREE.MeshPhysicalMaterial({
    color: '#F7F0E4',
    roughness: 0.5,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.09,
  });
  material.name = 'mugGlaze';
  material.defines.KEEP_DIRECT_SPECULAR = ''; // the stage strips the key's highlight from everything else

  const lightCall = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
  const coatCall = 'clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness );';

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    let vs = shader.vertexShader;
    vs = patch(vs, '#include <common>', `#include <common>\n${GLSL_PARS_VERTEX}`);
    vs = patch(vs, '#include <begin_vertex>', `#include <begin_vertex>\n${GLSL_VERTEX}`);
    shader.vertexShader = vs;

    // Every direct light (point, spot, directional) passes the rim-shadow gate. Inside the cup the
    // gate replaces the key's shadow map, whose soft-PCF stipple crawls over the inner wall.
    const parts = THREE.ShaderChunk.lights_fragment_begin.split(lightCall);
    if (parts.length !== 4 || !parts[2].includes('getDirectionalLightInfo( directionalLight, directLight );')) {
      throw new Error('mug glaze: light loop changed');
    }
    const gate = `directLight.color = mugGate( directLight.color, directLight.direction );\nmaterial.clearcoatRoughness = mugLampRough;\n${lightCall}\nmaterial.clearcoatRoughness = mugCoatRough;`;
    const unshadow = 'directLight.color = mix( directLight.color, directionalLight.color, mugInside );\n';
    const gatedLights = `${parts[0]}${gate}${parts[1]}${gate}${parts[2]}${unshadow}${gate}${parts[3]}`;

    // The gloss coat gets its own mirror image of the room (see mugCoatRadiance).
    const maps = patch(
      THREE.ShaderChunk.lights_fragment_maps,
      coatCall,
      /* glsl */ `
      #ifdef ENVMAP_TYPE_CUBE_UV
        clearcoatRadiance += mugCoatRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness, ( iblIrradiance * vBake.x + mugBounce * MUG_BOUNCE ) * RECIPROCAL_PI * material.diffuseColor );
      #else
        ${coatCall}
      #endif
      `,
    );

    let fs = shader.fragmentShader;
    fs = patch(fs, '#include <shadowmap_pars_fragment>', softerShadows(THREE.ShaderChunk.shadowmap_pars_fragment));
    fs = patch(fs, '#include <envmap_physical_pars_fragment>', `#include <envmap_physical_pars_fragment>\n${GLSL_PARS_FRAGMENT}`);
    fs = patch(fs, '#include <color_fragment>', `#include <color_fragment>\n${GLSL_COLOR}`);
    fs = patch(fs, '#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${GLSL_ROUGHNESS}`);
    fs = patch(fs, '#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${GLSL_NORMAL}`);
    fs = patch(fs, '#include <clearcoat_normal_fragment_begin>', `#include <clearcoat_normal_fragment_begin>\n${GLSL_COAT_NORMAL}`);
    fs = patch(fs, '#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${GLSL_COAT}`);
    fs = patch(fs, '#include <lights_fragment_begin>', gatedLights);
    fs = patch(fs, '#include <lights_fragment_maps>', maps);
    fs = patch(fs, '#include <aomap_fragment>', GLSL_OCCLUSION);
    shader.fragmentShader = fs;
  };
  material.customProgramCacheKey = () => 'mug-glaze-8';
  return { material, uniforms };
}
