// What is inside the mug before baking: dry premix powder, hot water wetting it,
// then stirring into glossy batter.
//
// Origin: the mug's origin (centre of its base). The surface is one polar disc
// that fills the inside of the mug; its height is a procedural field evaluated in
// the vertex shader, and the fragment shader evaluates the same field again to get
// per-pixel normals and the powder / wet / batter looks. Nothing is written on the
// CPU per frame except a handful of uniforms, so scrubbing costs nothing.
//
// A second, transparent mesh hugs the mug's inner wall: the dusting of powder just
// above the pile and the soft contact shading where the contents meet the ceramic.
// It is blended over the glaze, never over the page, so it needs no backdrop tint.
//
// stir = 1 is the shared "stirred batter": both shader patches step aside and the
// surface is a plain MeshPhysicalMaterial on a flat disc with a meniscus, in the
// rig's dark gloss studio at the batter's level, exactly as the cake prop builds it.

import * as THREE from '../three.js';
import { PALETTE, color, neutralCompensate, applyGloss } from '../core/materials.js';
import { clamp, lerp, smoothstep, ease, TAU, DEG } from '../core/math.js';
import { MUG, mugInnerRadius } from './dims.js';

const R = mugInnerRadius(MUG.fillY); // inside radius of the mug wall
const FLOOR = MUG.floorY;
const CORNER = MUG.cornerInner;
const TAN_REPOSE = Math.tan(35 * DEG);
const TIP = 0.035; // rounding of the cone's tip
const APEX = 0.5; // peak of the full mound
const LEVEL_WET = 0.56; // lumpy surface once all the water is in
const LEVEL_FULL = MUG.fillY; // stirred batter
const MENISCUS = 0.012; // how far the batter climbs the wall
const MENISCUS_LENGTH = 0.018; // e-folding distance of that climb
const MERGE = 0.5; // water value at which the crater pool and the moat become one surface
const DISH = 0.012; // how far the pool the water digs sits below its rim
const STIR_RADIUS = 0.2; // the fork's orbit
const DIMPLE = 0.013; // depth of the vortex dimple behind the fork
const DIMPLE_TRAIL = 0.02; // how far behind the tines it sits
const WIND = 13; // radians the wall has held the outer ring back by the end of the stir
const CLUMPS = 8;
const GLOSS_BATTER = 1.5; // the batter's level in the rig's dark gloss studio (core/materials.js applyGloss), as the cake's

// ---------------------------------------------------------------- GLSL -------
const f = (n) => (Number.isInteger(n) ? n.toFixed(1) : String(n));
const glslLinear = (c) => `vec3( ${c.r.toFixed(5)}, ${c.g.toFixed(5)}, ${c.b.toFixed(5)} )`;
const glslColor = (hex) => glslLinear(color(hex));
// Matte powder renders as its swatch where the room lights it. Without this the Neutral tone mapper's toe
// sinks the blue of every dark brown to nothing and cocoa reads as terracotta.
const POWDER_GAIN = [0.9, 0.9, 0.9];
const powderTone = (hex) => glslLinear(neutralCompensate(hex, POWDER_GAIN));

const NOISE_GLSL = /* glsl */ `
vec2 cHash2( vec2 p ) {
	vec3 p3 = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	p3 += dot( p3, p3.yzx + 33.33 );
	return fract( ( p3.xx + p3.yz ) * p3.zy );
}
// gradient noise, about -1..1
float cNoise( vec2 x ) {
	vec2 i = floor( x );
	vec2 f = x - i;
	vec2 u = f * f * f * ( f * ( f * 6.0 - 15.0 ) + 10.0 );
	float a = dot( cHash2( i ) - 0.5, f );
	float b = dot( cHash2( i + vec2( 1.0, 0.0 ) ) - 0.5, f - vec2( 1.0, 0.0 ) );
	float c = dot( cHash2( i + vec2( 0.0, 1.0 ) ) - 0.5, f - vec2( 0.0, 1.0 ) );
	float d = dot( cHash2( i + vec2( 1.0, 1.0 ) ) - 0.5, f - vec2( 1.0, 1.0 ) );
	return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y ) * 2.8;
}
// value noise, 0..1
float cValue( vec2 x ) {
	vec2 i = floor( x );
	vec2 f = x - i;
	vec2 u = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( cHash2( i ).x, cHash2( i + vec2( 1.0, 0.0 ) ).x, u.x ), mix( cHash2( i + vec2( 0.0, 1.0 ) ).x, cHash2( i + vec2( 1.0, 1.0 ) ).x, u.x ), u.y );
}
`;

const PILE_GLSL = /* glsl */ `
#define C_R ${f(R)}
uniform vec4 uPile; // apex height, tan( repose ), tip rounding, dent under the falling stream
uniform vec4 uClump[ ${CLUMPS} ]; // x, z, radius, height

// the mug's inner floor and its rounded corner
float cFloor( float r ) {
	float d = clamp( r - ( C_R - ${f(CORNER)} ), 0.0, ${f(CORNER)} );
	return ${f(FLOOR + CORNER)} - sqrt( max( ${f(CORNER * CORNER)} - d * d, 0.0 ) );
}

// The dry mound: a cone at the angle of repose, with avalanche tongues and channels, soft heaps and a few
// clumps. clump = ( clump height, 0..1 closeness to a clump's foot: the crease it rests in ).
float cPile( vec2 p, float r, out vec2 clump ) {
	float rr = sqrt( r * r + uPile.z * uPile.z ) - uPile.z;
	vec2 dir = p / max( r, 1e-4 );
	float lobe = 0.6 * cNoise( dir * 1.9 + 7.1 ) + 0.4 * cNoise( dir * 4.6 + vec2( 3.7, r * 5.0 - uPile.x * 6.0 ) );
	float h = uPile.x - uPile.y * rr * ( 1.0 + 0.15 * lobe );
	// avalanche channels run straight down the flanks, so they converge on the tip; some flanks have none
	float channel = cNoise( dir * 8.0 + vec2( r * 2.5, 41.0 ) ) * smoothstep( - 0.3, 0.5, cNoise( dir * 2.2 + vec2( r * 4.0, 17.0 ) ) );
	h += ( 0.012 * cNoise( p * 8.0 + 3.3 ) + 0.005 * cNoise( p * 19.0 + 12.1 ) + 0.0065 * channel ) * smoothstep( 0.03, 0.16, r );
	h -= uPile.w * exp( - r * r / 0.0018 );
	// clumps are crumbly nuggets half sunk in the powder, not domes: steep flanks, and one shared two-octave
	// wobble bends their outlines (each sits in a different part of it, so no two match)
	vec2 pw = p + 0.014 * vec2( cNoise( p * 34.0 + 1.3 ), cNoise( p * 34.0 + 8.1 ) ) + 0.005 * vec2( cNoise( p * 83.0 + 4.4 ), cNoise( p * 83.0 + 9.6 ) );
	clump = vec2( 0.0 );
	for ( int i = 0; i < ${CLUMPS}; i ++ ) {
		vec4 c = uClump[ i ];
		vec2 d = pw - c.xy;
		float b = 1.0 - dot( d, d ) / ( c.z * c.z );
		if ( b > 0.0 ) clump.x += c.w * pow( b, 0.6 );
		else if ( c.w > 0.0 ) clump.y = max( clump.y, 1.0 - min( - b / 1.4, 1.0 ) );
	}
	if ( clump.x > 0.0 ) clump.x *= 1.0 + 0.28 * cNoise( p * 80.0 + 5.7 ) + 0.14 * cNoise( p * 230.0 + 2.9 );
	return h + clump.x;
}
`;

const SURFACE_GLSL = /* glsl */ `
uniform vec4 uLiq; // level, meniscus, crater radius, crater floor
uniform vec4 uWet; // inner wet margin, inner bias, capillary rise, island threshold
uniform vec4 uRaft; // raft height, lump amplitude, ripple amplitude, ripple phase
uniform vec4 uPale; // ribbon amount, threshold, edge softness, ridge height
uniform vec4 uStir; // stir, cos( stirAngle ), sin( stirAngle ), winding (radians)
uniform vec4 uFork; // dimple depth, funnel depth, -, -
uniform vec4 uWake; // groove depth, how far the fork drags what it passes (radians), vein amount, vein width
uniform vec4 uFlags; // the mound can still show (1/0), bubbles, hand-over to the plain batter's normals, radius of the last dry ring

float cSmin( float a, float b, float k ) {
	float h = max( k - abs( a - b ), 0.0 ) / k;
	return min( a, b ) - h * h * k * 0.25;
}
float cSmax( float a, float b, float k ) {
	float h = max( k - abs( a - b ), 0.0 ) / k;
	return max( a, b ) + h * h * k * 0.25;
}

// Height of the contents at object-space xz.
// m = ( dryness score: > 0 dry, liquid 0..1, ribbon field, mottling field ), e = ( clump height, stirred-frame xz, clump crease )
float cSurface( vec2 p, out vec4 m, out vec4 e ) {
	float r = length( p );
	float lev = uLiq.x + uLiq.y * exp( ( r - C_R ) / ${f(MENISCUS_LENGTH)} );
	m = vec4( - 9.0, 1.0, 0.0, 0.5 );
	e = vec4( 0.0 );
	if ( uStir.x >= 1.0 ) return lev;

	// the fork's own frame (it sits on +x), and how far behind the fork this point trails
	float rn = r / C_R;
	vec2 pf = vec2( uStir.y * p.x - uStir.z * p.y, uStir.z * p.x + uStir.y * p.y );
	float behind = atan( pf.y, pf.x + 1e-5 ) + 0.25; // measured from a little ahead of it: the batter bulges before the tines arrive
	if ( behind < 0.0 ) behind += 6.2831853;
	float dr = r - ${f(STIR_RADIUS)};
	float trail = smoothstep( 0.0, 0.55, behind ) * exp( - max( behind - 0.25, 0.0 ) / 0.9 );

	// the frame the batter carries: it turns with the fork, the wall holds the outer rings back
	// (a logarithmic spiral, so the arms are as fine at the centre as at the wall), and the fork
	// drags along whatever it has just cut through
	float lag = uStir.w * log( 1.0 + 44.4 * rn * rn ) / 3.816 - uWake.y * trail * exp( - dr * dr / 0.006 );
	float cl = cos( lag ), sl = sin( lag );
	vec2 q = vec2( cl * pf.x + sl * pf.y, - sl * pf.x + cl * pf.y );
	vec2 dq = q / max( r, 1e-4 );

	float n1 = cNoise( q * 6.5 + 1.7 );
	float n2 = cNoise( q * 14.0 + 9.2 );
	float J = 0.5 + 0.5 * ( n1 + 0.45 * n2 );
	float K = 0.5 + 0.5 * ( 0.6 * n1 + 0.5 * cNoise( q * 3.6 + 31.7 ) ); // lumps: slow octaves only, they stay smooth when sheared
	// the last dry powder is the ring between the crater and the moat, never where the water lands
	float ringR = ( r - uFlags.w ) / 0.1;
	float Jr = J + 0.1 * exp( - ringR * ringR ) - 0.4 * ( 1.0 - smoothstep( 0.04, 0.12, r ) );
	float island = ( Jr - uWet.w ) / 0.08;

	float pile = 0.0;
	vec2 clump = vec2( 0.0 );
	float ring = - 9.0;
	float aLobe = 0.0;
	if ( uFlags.x > 0.5 ) {
		// the pool's outline: round while it is small, lobed and ragged once it has spread
		float lobed = smoothstep( 0.03, 0.15, uLiq.z );
		aLobe = uLiq.z * ( 1.0 + lobed * ( 0.2 * cNoise( dq * 1.6 + 11.3 ) + 0.07 * cNoise( dq * 5.3 + 2.9 ) ) ) + 0.007 * lobed * n2;
		pile = cPile( p, r, clump );
		// the wet front runs down from the crater in fingers, and creeps up from the moat
		float fingers = max( cNoise( dq * 3.7 + 23.0 ) + 0.15, 0.0 );
		float rIn = aLobe * 1.1 + uWet.x * ( 1.0 + 2.4 * lobed * fingers * fingers ) - uWet.y;
		ring = min( ( pile - uLiq.x - uWet.z ) / 0.02, ( r - rIn ) / 0.03 );
	}
	float D = max( ring, island );

	// dry powder floats: a domed dry top on a wet shoulder
	float raft = uRaft.x * ( 0.4 * smoothstep( - 1.6, 0.2, D ) + 0.45 * smoothstep( 0.0, 0.9, D ) + 0.15 * clamp( D - 0.9, 0.0, 3.0 ) );
	float open = 1.0 - smoothstep( - 1.2, 0.0, D );
	// the stream's impact rings, broken up by the lumps they run through (never a clean bullseye)
	float ripple = uRaft.z * sin( r * 110.0 + 4.0 * n1 + 2.0 * n2 - uRaft.w ) * exp( - r * 8.0 ) * open;
	float top = lev + raft + ripple + uRaft.y * ( K - 0.5 ) * 2.0 + uPale.w * smoothstep( - 0.3, 0.6, n1 );

	// the fork: a dimple just behind the tines, drawn out along its path, with a bow wave ahead of them, a
	// groove closing behind, a shallow funnel
	vec2 dk = pf - vec2( ${f(STIR_RADIUS)}, ${f(DIMPLE_TRAIL)} );
	vec2 db = pf - vec2( ${f(STIR_RADIUS + 0.01)}, - 0.075 );
	top -= uFork.x * ( exp( - dk.x * dk.x / 0.0035 - dk.y * dk.y / 0.012 ) - 0.25 * exp( - dot( db, db ) / 0.006 ) );
	top -= uWake.x * trail * exp( - dr * dr / 0.0016 );
	top -= uFork.y * ( 1.0 - rn * rn );

	float h = top;
	float liq = 1.0;
	if ( uFlags.x > 0.5 ) {
		// the crater the water digs: a flat pool with a steep bank, cut into the mound
		float cup = uLiq.w + raft + ripple + 1.1 * max( r - aLobe, 0.0 );
		float solid = cSmin( pile, cup, 0.02 );
		float pool = ( 1.0 - smoothstep( aLobe - 0.02, aLobe - 0.004, r ) ) * smoothstep( 0.0, 0.02, uLiq.z );
		h = cSmax( solid, top, 0.006 );
		liq = max( smoothstep( 0.0, 0.007, top - solid ), pool ); // the shore itself stays damp powder
		h = max( h, cFloor( r ) - 0.006 ); // where there is nothing, hide inside the ceramic
	}
	m = vec4( D, liq, Jr, K );
	e = vec4( clump.x, q, clump.y );
	return h;
}
`;

const SURFACE_VERTEX_NORMAL = /* glsl */ `
	vec4 cvM;
	vec4 cvE;
	// central differences: the meniscus curls up within a couple of centimetres of the wall, and a one-sided
	// step would tilt its normals and move the rim highlight off the cake's
	float cvH = cSurface( position.xz, cvM, cvE );
	float cvHx = cSurface( position.xz + vec2( 0.002, 0.0 ), cvM, cvE ) - cSurface( position.xz - vec2( 0.002, 0.0 ), cvM, cvE );
	float cvHz = cSurface( position.xz + vec2( 0.0, 0.002 ), cvM, cvE ) - cSurface( position.xz - vec2( 0.0, 0.002 ), cvM, cvE );
	objectNormal = normalize( vec3( - cvHx, 0.004, - cvHz ) );
	vCxz = position.xz;
`;

const SURFACE_FRAGMENT_PARS = /* glsl */ `
varying vec2 vCxz;
uniform mat3 normalMatrix;
uniform sampler2D uRoomEnv; // the stage's bright studio (scene.environment): what lights every matte thing
uniform vec2 uRoom; // its intensity, 1 while it is bound
uniform vec3 uColLiquid;
uniform vec3 uColThick;
uniform vec3 uColPale;
uniform vec4 uGloss; // liquid roughness, liquid clearcoat, ribbon roughness, ribbon clearcoat
uniform vec4 uGloss2; // extra roughness of thick patches, liquid coat roughness, ribbon coat roughness, mottling amount
uniform vec4 uLook; // base-layer reflection of the liquid, room light on the ribbons, -, -

#define C_POWDER ${powderTone(PALETTE.cocoaPowder)}
#define C_FLECK_PALE ${powderTone('#A7876D')}
#define C_FLECK_DARK ${powderTone('#2A1811')}
#define C_DAMP ${powderTone('#2E1B12')}
#define C_HALO ${powderTone('#2B1810')}
#define C_SHEEN ${glslColor('#8A6248')} * 0.5 // the rig's powder recipe: velvet at grazing angles

// one round fleck in some of the lattice cells, clear of the cell's edges: ( coverage, a random number )
vec2 cFleck( vec2 x, float chance, float soft ) {
	vec2 i = floor( x );
	vec2 h = cHash2( i );
	vec2 g = cHash2( i + 71.3 );
	float rad = 0.09 + 0.15 * g.y;
	float d = length( x - i - 0.5 - ( h - 0.5 ) * 0.5 );
	return vec2( step( g.x, chance ) * ( 1.0 - smoothstep( rad - soft, rad + soft, d ) ), h.x );
}

// value noise with its gradient: ( value 0..1, d/dx, d/dy )
vec3 cValueD( vec2 x ) {
	vec2 i = floor( x );
	vec2 f = x - i;
	vec2 u = f * f * f * ( f * ( f * 6.0 - 15.0 ) + 10.0 );
	vec2 du = 30.0 * f * f * ( f * ( f - 2.0 ) + 1.0 );
	float a = cHash2( i ).x;
	float b = cHash2( i + vec2( 1.0, 0.0 ) ).x;
	float c = cHash2( i + vec2( 0.0, 1.0 ) ).x;
	float d = cHash2( i + vec2( 1.0, 1.0 ) ).x;
	float k1 = b - a, k2 = c - a, k3 = a - b - c + d;
	return vec3( a + k1 * u.x + k2 * u.y + k3 * u.x * u.y, du * vec2( k1 + k3 * u.y, k2 + k3 * u.x ) );
}
`;

// Runs right after three has set up `normal`: looks and per-pixel normals from the height field.
const SURFACE_FRAGMENT_LOOK = /* glsl */ `
	float cAo = 1.0;
	float cCoat = 1.0;
	float cCoatRough = 0.1;
	vec3 cSheen = vec3( 0.0 );
	float cSpec = 1.0;
	float cRoomW = 0.0; // how much of the diffuse comes from the bright room instead of the gloss studio
	if ( uStir.x < 1.0 ) {
		vec3 cVertexNormal = normal; // what stir = 1 shades with
		vec4 cm;
		vec4 cmo;
		vec4 ce;
		vec4 ceo;
		float h0 = cSurface( vCxz, cm, ce );
		float hx = cSurface( vCxz + vec2( 0.0012, 0.0 ), cmo, ceo );
		float hz = cSurface( vCxz + vec2( 0.0, 0.0012 ), cmo, ceo );
		vec2 grad = vec2( hx - h0, hz - h0 ) / 0.0012;
		float cr = length( vCxz );
		float fw = max( length( dFdx( vCxz ) ), length( dFdy( vCxz ) ) ); // object units per pixel

		float dryK = smoothstep( 0.15, 0.75, cm.x );
		// 0 on dry powder and its damp halo. The fork's first turns wash the liquid up over the damp margins,
		// so an island loses its dark ring as it shrinks (a ring left round a shrinking island reads as an eye)
		float wash = 0.8 * uPale.x;
		float glossK = 1.0 - smoothstep( - 1.3 + wash, - 0.7 + wash, cm.x );

		// --- powder: crumbs, grain and dust, each faded out before it turns into shimmer
		vec3 powder = C_POWDER;
		vec2 micro = vec2( 0.0 );
		float tone = 0.0;
		float gritty = dryK + ( 1.0 - dryK ) * ( 0.6 * ( 1.0 - glossK ) + 0.4 * glossK * ( 1.0 - cm.y ) ); // wet powder keeps some tooth
		if ( gritty > 0.003 ) {
			float f1 = 1.0 - smoothstep( 0.3, 0.8, fw * 60.0 );
			float f2 = 1.0 - smoothstep( 0.3, 0.8, fw * 190.0 );
			float f3 = 1.0 - smoothstep( 0.3, 0.8, fw * 520.0 );
			vec3 n1 = cValueD( vCxz * 60.0 + 5.0 );
			vec3 n2 = cValueD( vCxz * 190.0 + 17.0 );
			vec3 n3 = cValueD( vCxz * 520.0 + 41.0 );
			micro = n1.yz * ( 60.0 * 0.0032 * f1 ) + n2.yz * ( 190.0 * 0.0015 * f2 ) + n3.yz * ( 520.0 * 0.00045 * f3 );
			// zero-mean, so the powder keeps its tone as the finer octaves fade with distance
			tone = 0.55 * cNoise( vCxz * 4.5 + 2.2 ) + 0.6 * ( n1.x - 0.5 ) * f1 + 0.5 * ( n2.x - 0.5 ) * f2 + 0.4 * ( n3.x - 0.5 ) * f3;
			powder *= 1.0 + 0.42 * tone;
			// a clump stands up out of the shade into more of the sky; only a soft crease where it rests
			powder *= ( 1.0 - 0.12 * ce.w * ce.w ) * ( 1.0 + 0.07 * step( 1e-5, ce.x ) );
			vec2 dust = cFleck( vCxz * 520.0 + 41.0, 0.22, 0.06 + 0.6 * fw * 520.0 );
			vec2 chip = cFleck( vCxz * 170.0 + 17.0, 0.2, 0.05 + 0.6 * fw * 170.0 );
			powder = mix( powder, C_FLECK_PALE, 0.4 * f3 * dust.x );
			powder = mix( powder, chip.y > 0.6 ? C_FLECK_PALE : C_FLECK_DARK, 0.35 * f2 * chip.x );
		}

		// --- wet: damp powder, thin dark liquid, thicker half-mixed patches, and pale paste drawn out along the flow
		vec2 qf = ce.yz;
		float fq = max( length( dFdx( qf ) ), length( dFdy( qf ) ) ); // sheared detail fades out before it can alias
		float fine = cNoise( qf * 26.0 + 3.0 ) * ( 1.0 - smoothstep( 0.2, 0.5, fq * 26.0 ) );
		float hair = cNoise( qf * 67.0 + 11.0 ) * ( 1.0 - smoothstep( 0.2, 0.5, fq * 67.0 ) );
		// ribbons: what is left of the dry islands, frayed into fibres along the flow. Edge widths come
		// from the footprint, not from fwidth(): derivatives of a noisy value flicker in 2 x 2 blocks.
		float jr = cm.z + 0.075 * fine + 0.04 * hair;
		float edge = max( uPale.z, 9.0 * fq );
		float ribbon = smoothstep( uPale.y - edge, uPale.y + edge, jr );
		ribbon *= 0.8 + 0.2 * smoothstep( uPale.y, uPale.y + 0.08, jr ); // thin edges carry less paste than the core
		// around every ribbon, batter it has already clouded paler: the marbling between streak and batter
		ribbon = max( ribbon, 0.3 * smoothstep( uPale.y - 0.15, uPale.y - 0.01, jr ) );
		// veins: threads of paste along the zero lines of two slower fields, thick and thin along their length
		float thick = uWake.w * ( 0.3 + 0.7 * smoothstep( - 0.5, 0.6, cNoise( qf * 2.3 + 13.0 ) ) );
		float va = abs( cNoise( qf * 4.3 + 40.0 ) + 0.3 * cNoise( qf * 9.0 + 71.0 ) * ( 1.0 - smoothstep( 0.2, 0.5, fq * 9.0 ) ) + 0.05 * fine );
		float vb = abs( cNoise( qf * 7.9 + 17.0 ) + 0.05 * fine );
		float aa = 7.0 * fq;
		float ab = 12.0 * fq;
		float vein = ( 1.0 - smoothstep( 0.4 * thick, thick + aa, va ) ) * thick / ( thick + 0.7 * aa );
		vein = max( vein, 0.45 * ( 1.0 - smoothstep( 0.2 * thick, 0.6 * thick + ab, vb ) ) * thick / ( thick + 1.2 * ab ) );
		float pale = max( uPale.x * ribbon, uWake.z * vein ) * ( 0.88 + 0.12 * fine ) * cm.y;
		float mott = uGloss2.w * smoothstep( 0.38, 0.68, cm.w );
		vec3 wet = mix( C_DAMP * ( 1.0 + 0.25 * tone ), mix( uColLiquid, uColThick, mott ), cm.y );
		wet = mix( wet, uColPale, pale );

		// bubbles: hot water traps air as it soaks in. Small domes gather along the shores of the dry islands
		// and against the wall, ride the first turns of the fork, and are dropped before they shrink to a pixel
		vec2 bubble = vec2( 0.0 ); // the dome's slope
		if ( uFlags.y > 0.001 ) {
			float shore = exp( - ( cm.x + 1.7 ) * ( cm.x + 1.7 ) / 0.8 ) + exp( ( cr - C_R ) / 0.02 );
			vec2 bc = qf * 45.0;
			vec2 bi = floor( bc );
			vec2 bh = cHash2( bi + 23.7 );
			vec2 bo = bc - bi - 0.5 - ( bh - 0.5 ) * 0.4;
			float rad = 0.1 + 0.22 * bh.y;
			float d = length( bo ) / rad;
			float keep = step( bh.x, 0.4 * uFlags.y * min( shore, 1.0 ) ) * glossK * cm.y * ( 1.0 - smoothstep( 0.25, 0.5, fq * 45.0 / rad ) );
			float bub = ( 1.0 - smoothstep( 0.8, 1.0, d ) ) * keep;
			bubble = bo / rad * 1.4 * bub;
			// cocoa foam: a thin film full of fine particles scatters light, so a bubble is paler than the
			// liquid under it, with a dark rim where the film meets the surface
			wet = mix( wet, uColPale * 0.7, 0.6 * bub * ( 1.0 - smoothstep( 0.5, 0.9, d ) ) );
			wet *= 1.0 - 0.5 * bub * smoothstep( 0.7, 0.97, d );
		}
		// what is left of the damp powder round each island smears into the same pale paste as the ribbons,
		// once the fork has had time to drag it out
		float smear = uPale.x * uPale.x;
		vec3 col = mix( mix( C_HALO * ( 1.0 + 0.25 * tone ), uColPale, smear ), wet, glossK );
		diffuseColor.rgb = mix( col, powder, dryK );

		// damp powder is dark and dull; only standing liquid shines
		float wetRough = mix( mix( 0.8, uGloss.x + uGloss2.x * mott, cm.y ), uGloss.z, pale );
		roughnessFactor = mix( mix( mix( 0.9, uGloss.z, smear ), wetRough, glossK ), 0.96, dryK );
		cCoat = ( mix( mix( 0.1, uGloss.y * ( 1.0 - 0.5 * mott ), cm.y ), uGloss.w, pale ) * glossK + uGloss.w * smear * ( 1.0 - glossK ) ) * ( 1.0 - dryK );
		cCoatRough = mix( mix( 0.3, uGloss2.y, cm.y ), uGloss2.z, pale );
		cSheen = C_SHEEN * dryK;
		// dry powder barely reflects (the recipe's specularIntensity 0.25); cocoa water (F0 about 0.02) and a
		// half-wetted paste reflect less than the finished batter, so the rough base layer does not veil them grey
		cSpec = ( 1.0 - 0.75 * dryK ) * mix( 1.0, uLook.x, glossK * ( 1.0 - dryK ) );
		// dry and damp powder are matte: lit by the room like every other matte thing, not by the dark gloss
		// studio; so is the flour-pale paste in the ribbons until it melts into the batter
		cRoomW = max( max( dryK, 1.0 - glossK ), pale * uLook.y );

		vec2 gFilm = grad - bubble;
		vec2 gAll = gFilm + micro * gritty;
		normal = normalize( normalMatrix * vec3( - gAll.x, 1.0, - gAll.y ) );
		nonPerturbedNormal = normalize( normalMatrix * vec3( - gFilm.x, 1.0, - gFilm.y ) ); // the wet film ignores the grain
		// the last of the stir hands over to the vertex normals, so stir = 1 (the shared batter) does not pop
		normal = normalize( mix( normal, cVertexNormal, uFlags.z ) );
		nonPerturbedNormal = normalize( mix( nonPerturbedNormal, cVertexNormal, uFlags.z ) );

		// deep inside the mug the walls hide most of the sky; none of it at the fill line
		float deep = 1.0 - smoothstep( 0.2, ${f(LEVEL_FULL)}, h0 );
		cAo = ( 1.0 - deep * ( 0.26 + 0.2 * exp( ( cr - C_R ) / 0.06 ) ) ) * ( 1.0 - 0.22 * ce.w * ce.w ); // less than the sky they hide: the cream walls bounce
	}
`;

const SURFACE_FRAGMENT_MATERIAL = /* glsl */ `
	if ( uStir.x < 1.0 ) {
		material.clearcoat = saturate( cCoat );
		material.clearcoatRoughness = min( max( cCoatRough, 0.0525 ) + geometryRoughness, 1.0 );
		material.sheenColor = cSheen;
		material.sheenRoughness = 0.7;
		material.specularColor *= cSpec;
		material.specularColorBlended *= cSpec; // r185 reads both
		material.specularF90 *= cSpec;
	}
`;

const SURFACE_FRAGMENT_AO = /* glsl */ `
	if ( uStir.x < 1.0 ) {
		#if defined( ENVMAP_TYPE_CUBE_UV )
		if ( uRoom.y > 0.0 && cRoomW > 0.0 ) {
			// swap the gloss studio's diffuse (and the velvet that rides on it) for the room's
			vec3 cRoomIrr = PI * textureCubeUV( uRoomEnv, envMapRotation * inverseTransformDirection( geometryNormal, viewMatrix ), 1.0 ).rgb * uRoom.x;
			vec3 cDelta = ( cRoomIrr - iblIrradiance ) * cRoomW;
			reflectedLight.indirectDiffuse += BRDF_Lambert( material.diffuseColor ) * cDelta;
			sheenSpecularIndirect += cDelta * material.sheenColor * IBLSheenBRDF( geometryNormal, geometryViewDir, material.sheenRoughness ) * RECIPROCAL_PI;
		}
		#endif
		reflectedLight.indirectDiffuse *= cAo;
		reflectedLight.indirectSpecular *= cAo;
		sheenSpecularIndirect *= cAo;
		clearcoatSpecularIndirect *= mix( 1.0, cAo, 0.5 );
	}
`;

const LINER_FRAGMENT_PARS = /* glsl */ `
varying vec3 vCp;
uniform vec4 uDust; // dust amount, contact shade amount, surface line (liquid level), -
#define C_DUST ${powderTone(PALETTE.cocoaPowder)} * 1.3 // a thin film of powder on the bright glaze reads lighter than the heap
#define C_SHADE ${glslColor('#20140E')}
`;

const LINER_FRAGMENT_LOOK = /* glsl */ `
	{
		float lr = length( vCp.xz );
		vec2 lClump;
		float lPile = cPile( vCp.xz, lr, lClump );
		float above = max( vCp.y - max( lPile, uDust.z ), 0.0 ); // above whatever touches the wall here
		float overPile = max( vCp.y - lPile, 0.0 );
		// soft patches: two planar projections on the wall (no seam), drawn out upright where grains slid
		// down the glaze; plain xz on the floor
		vec2 w = vCp.xz * vCp.xz / max( lr * lr, 1e-6 );
		float wall = smoothstep( ${f(FLOOR + 0.02)}, ${f(FLOOR + CORNER)}, vCp.y );
		float nWall = w.x * cNoise( vec2( vCp.z * 26.0, vCp.y * 7.0 ) + 3.0 ) + w.y * cNoise( vec2( vCp.x * 26.0, vCp.y * 7.0 ) + 8.0 );
		float patchy = 0.5 + 0.5 * mix( cNoise( vCp.xz * 14.0 + 5.0 ), nWall, wall );
		float reach = 0.07 + 0.17 * patchy * patchy; // how high the dust clings (7 to 24 mm): a ragged upper edge
		// specks: white noise hides the seam of the unrolled wall; they fade out before they can shimmer
		vec2 sc = mix( vCp.xz, vec2( atan( vCp.z, vCp.x ) * C_R, vCp.y ), wall ) * 230.0;
		float fade = 1.0 - smoothstep( 0.3, 0.7, length( fwidth( vCp ) ) * 230.0 );
		float specks = smoothstep( 0.8, 0.9, cValue( sc ) ) * ( 0.4 + 0.6 * cValue( sc * 0.37 + 9.0 ) ) * fade;
		float band = 1.0 - smoothstep( 0.0, reach, overPile );
		float dust = uDust.x * ( 0.7 * band * ( 0.3 + 0.7 * patchy ) + 0.8 * specks * exp( - overPile / 0.3 ) );
		dust = clamp( dust, 0.0, 0.85 );
		float shade = uDust.y * 0.4 * exp( - above / 0.03 );
		float a = dust + shade * ( 1.0 - dust );
		diffuseColor.rgb = mix( C_SHADE, C_DUST, dust / max( a, 1e-4 ) );
		diffuseColor.a = a;
	}
`;

function patch(src, anchor, add) {
  if (!src.includes(anchor)) throw new Error(`contents: missing shader chunk ${anchor}`);
  return src.replace(anchor, add);
}

// ------------------------------------------------------------ geometry -------
/** Flat polar disc in the xz plane (y is written by the vertex shader). Rings are denser near the wall. */
function polarDisc(rOut, rings, around) {
  const count = 1 + rings * around;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  nor[1] = 1;
  const split = 0.3; // radius where the fine rings start
  const coarse = Math.round(rings * 0.6);
  let v = 1;
  for (let i = 1; i <= rings; i++) {
    const r = i <= coarse ? (i / coarse) * split : split + ((i - coarse) / (rings - coarse)) * (rOut - split);
    for (let j = 0; j < around; j++) {
      const a = (j / around) * TAU;
      pos[v * 3] = Math.cos(a) * r;
      pos[v * 3 + 2] = Math.sin(a) * r;
      nor[v * 3 + 1] = 1;
      v++;
    }
  }
  const idx = new Uint16Array(around * 3 + (rings - 1) * around * 6);
  let k = 0;
  for (let j = 0; j < around; j++) {
    idx[k++] = 0;
    idx[k++] = 1 + ((j + 1) % around);
    idx[k++] = 1 + j;
  }
  for (let i = 0; i < rings - 1; i++) {
    for (let j = 0; j < around; j++) {
      const a = 1 + i * around + j;
      const b = 1 + i * around + ((j + 1) % around);
      const c = a + around;
      const d = b + around;
      idx[k++] = a;
      idx[k++] = b;
      idx[k++] = c;
      idx[k++] = b;
      idx[k++] = d;
      idx[k++] = c;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  // the shader moves the vertices, so give culling a fixed, generous bound
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.4, 0), 0.6);
  return g;
}

/** The mug's inner floor, corner and wall, pulled a hair into the room so it never fights the glaze. */
function linerGeometry(topY) {
  const pts = [];
  const off = 0.005;
  pts.push(new THREE.Vector2(0, FLOOR + off));
  pts.push(new THREE.Vector2(R - CORNER, FLOOR + off));
  for (let i = 1; i <= 12; i++) {
    const a = (i / 12) * Math.PI * 0.5;
    pts.push(new THREE.Vector2(R - CORNER + Math.sin(a) * (CORNER - off), FLOOR + CORNER - Math.cos(a) * (CORNER - off)));
  }
  const wallSteps = 14;
  for (let i = 1; i <= wallSteps; i++) pts.push(new THREE.Vector2(R - off, lerp(FLOOR + CORNER, topY, i / wallSteps)));
  return new THREE.LatheGeometry(pts, 96);
}

// ------------------------------------------------------------- the prop -------
const floorAt = (r) => {
  const d = clamp(r - (R - CORNER), 0, CORNER);
  return FLOOR + CORNER - Math.sqrt(CORNER * CORNER - d * d);
};

/** Apex height of the mound for a poured fraction, so the volume (not the height) grows evenly. */
function buildApexTable(n = 48) {
  const volume = new Float32Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const apex = lerp(FLOOR, APEX, i / n);
    let v = 0;
    for (let k = 0; k < 160; k++) {
      const r = ((k + 0.5) / 160) * R;
      const rr = Math.sqrt(r * r + TIP * TIP) - TIP;
      v += Math.max(0, apex - TAN_REPOSE * rr - floorAt(r)) * r;
    }
    volume[i] = v;
  }
  const table = new Float32Array(n + 1);
  let j = 0;
  for (let i = 0; i <= n; i++) {
    const target = (i / n) * volume[n];
    while (j < n - 1 && volume[j + 1] < target) j++;
    const t = volume[j + 1] > volume[j] ? clamp((target - volume[j]) / (volume[j + 1] - volume[j])) : 0;
    table[i] = lerp(FLOOR, APEX, (j + t) / n);
  }
  return (p) => {
    const x = clamp(p) * n;
    const i = Math.min(n - 1, Math.floor(x));
    return lerp(table[i], table[i + 1], x - i);
  };
}

// Where each clump comes to rest: radius, angle (degrees, atan2(z, x)), size, height, and when it tumbles out.
const CLUMP_LAYOUT = [
  [0.3, -70, 0.04, 0.028, 0.45],
  [0.33, -130, 0.03, 0.022, 0.6],
  [0.22, -25, 0.034, 0.024, 0.7],
  [0.35, -100, 0.022, 0.016, 0.78],
  [0.27, 170, 0.028, 0.021, 0.55],
  [0.31, 60, 0.036, 0.026, 0.5],
  [0.16, -115, 0.024, 0.017, 0.86],
  [0.34, 115, 0.026, 0.019, 0.66],
];

export function create(ctx) {
  const group = new THREE.Group();
  group.name = 'contents';
  const stage = ctx ? ctx.stage : null;

  const C_LIQUID = color('#33180B'); // thin cocoa water
  const C_THICK = color('#42261A'); // where it has started to thicken
  // powder smeared into ribbons: the flour in the premix keeps it paler than the liquid it winds into
  const C_PALE = neutralCompensate('#8A6450', POWDER_GAIN);
  const C_BATTER = color(PALETTE.batter);

  const uniforms = {
    uPile: { value: new THREE.Vector4(FLOOR, TAN_REPOSE, TIP, 0) },
    uClump: { value: CLUMP_LAYOUT.map(() => new THREE.Vector4(0, 0, 0.03, 0)) },
    uLiq: { value: new THREE.Vector4() },
    uWet: { value: new THREE.Vector4() },
    uRaft: { value: new THREE.Vector4() },
    uPale: { value: new THREE.Vector4() },
    uStir: { value: new THREE.Vector4(0, 1, 0, 0) },
    uFork: { value: new THREE.Vector4() },
    uWake: { value: new THREE.Vector4() },
    uFlags: { value: new THREE.Vector4(1, 0, 0, 0.2) },
    uColLiquid: { value: C_LIQUID.clone() },
    uColThick: { value: C_THICK.clone() },
    uColPale: { value: C_PALE.clone() },
    uGloss: { value: new THREE.Vector4() },
    uGloss2: { value: new THREE.Vector4() },
    uDust: { value: new THREE.Vector4() },
    uLook: { value: new THREE.Vector4(1, 0, 0, 0) },
    uRoomEnv: { value: null },
    uRoom: { value: new THREE.Vector2(1, 0) },
  };

  // --- The surface. Its base values ARE the shared stirred batter; the patch only acts while stir < 1.
  const batter = new THREE.MeshPhysicalMaterial({
    color: C_BATTER,
    roughness: 0.2,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.1,
    // the powder's velvet needs the sheen lobe compiled in; black keeps it switched off outside the patch
    sheen: 1,
    sheenColor: color('#000000'),
    sheenRoughness: 0.9,
  });
  applyGloss(batter, GLOSS_BATTER); // wet and stirred, it mirrors the dark studio's softboxes, not the bright room
  batter.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = patch(shader.vertexShader, '#include <common>', `#include <common>\nvarying vec2 vCxz;\n${NOISE_GLSL}${PILE_GLSL}${SURFACE_GLSL}`);
    shader.vertexShader = patch(shader.vertexShader, '#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${SURFACE_VERTEX_NORMAL}`);
    shader.vertexShader = patch(shader.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\n\ttransformed.y = cvH;');
    shader.fragmentShader = patch(shader.fragmentShader, '#include <common>', `#include <common>\n${NOISE_GLSL}${PILE_GLSL}${SURFACE_GLSL}${SURFACE_FRAGMENT_PARS}`);
    shader.fragmentShader = patch(shader.fragmentShader, '#include <normal_fragment_begin>', `#include <normal_fragment_begin>\n${SURFACE_FRAGMENT_LOOK}`);
    shader.fragmentShader = patch(shader.fragmentShader, '#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${SURFACE_FRAGMENT_MATERIAL}`);
    shader.fragmentShader = patch(shader.fragmentShader, '#include <lights_fragment_end>', `#include <lights_fragment_end>\n${SURFACE_FRAGMENT_AO}`);
  };
  batter.customProgramCacheKey = () => 'contents-surface-v11';

  const surface = new THREE.Mesh(polarDisc(R + 0.004, 72, 144), batter);
  surface.name = 'contents-surface';
  surface.receiveShadow = true; // the mug wall shades it; nothing of it can cast outside the mug
  group.add(surface);

  // --- Dust and contact shading on the mug's inner wall.
  const dusting = new THREE.MeshStandardMaterial({
    color: color('#ffffff'),
    roughness: 1,
    metalness: 0,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  dusting.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = patch(shader.vertexShader, '#include <common>', '#include <common>\nvarying vec3 vCp;');
    shader.vertexShader = patch(shader.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\n\tvCp = position;');
    shader.fragmentShader = patch(shader.fragmentShader, '#include <common>', `#include <common>\n${NOISE_GLSL}${PILE_GLSL}${LINER_FRAGMENT_PARS}`);
    shader.fragmentShader = patch(shader.fragmentShader, '#include <color_fragment>', `#include <color_fragment>\n${LINER_FRAGMENT_LOOK}`);
  };
  dusting.customProgramCacheKey = () => 'contents-liner-v2';

  const liner = new THREE.Mesh(linerGeometry(0.7), dusting);
  liner.name = 'contents-liner';
  liner.receiveShadow = true;
  liner.renderOrder = 1;
  group.add(liner);

  const params = {
    powder: 0, // 0..1 dry premix poured in (0 draws nothing)
    water: 0, // 0..1 hot water poured onto the centre
    stir: 0, // 0..1 mixing into batter
    stirAngle: 0, // radians, unbounded: where the fork is (as a pivot's rotation.y; 0 = toward the handle)
  };

  const anchors = {
    surface: new THREE.Object3D(), // top-centre of the contents: aim the streams here
    dimple: new THREE.Object3D(), // where the fork's tines meet the surface while stirring
  };
  group.add(anchors.surface, anchors.dimple);

  const apexAt = buildApexTable();

  function update(time) {
    const P = clamp(params.powder);
    const w = clamp(params.water);
    const s = clamp(params.stir);
    const angle = Number.isFinite(params.stirAngle) ? params.stirAngle : 0;

    // the room the matte powder is lit by: re-read every frame, the stage bakes it again after a lost context
    const room = stage ? stage.scene.environment : null;
    uniforms.uRoomEnv.value = room;
    uniforms.uRoom.value.set(stage ? stage.scene.environmentIntensity : 1, room ? 1 : 0);

    surface.visible = P > 0;
    if (!surface.visible) {
      liner.visible = false;
      anchors.surface.position.set(0, FLOOR, 0);
      anchors.dimple.position.set(STIR_RADIUS, FLOOR, 0);
      return;
    }

    // --- the mound
    const apex = apexAt(P);
    const pouring = smoothstep(0, 0.04, P) * (1 - smoothstep(0.9, 1, P));
    const dent = 0.012 * pouring * (1 - smoothstep(0, 0.05, w));
    uniforms.uPile.value.set(apex, TAN_REPOSE, TIP, dent);
    for (let i = 0; i < CLUMPS; i++) {
      const c = CLUMP_LAYOUT[i];
      // each clump lands at the peak and tumbles down to where it rests
      const roll = ease.outCubic(clamp((P - c[4]) / 0.14));
      const rr = lerp(0.02, c[0], roll);
      const grow = smoothstep(c[4], c[4] + 0.05, P);
      uniforms.uClump.value[i].set(Math.cos(c[1] * DEG) * rr, Math.sin(c[1] * DEG) * rr, c[2], c[3] * grow);
    }

    // --- the liquid
    const full = smoothstep(0.35, 0.95, P);
    const share = 0.3 + 0.7 * P; // less powder, lower fill
    const level0 = lerp(0.045, 0.17, full); // hidden under the mound (or under the floor) until water comes
    const levelWet = FLOOR + (LEVEL_WET - FLOOR) * share;
    const levelFull = FLOOR + (LEVEL_FULL - FLOOR) * share;
    // stir = 1 is the shared batter whatever was poured, so the last of the stir settles at the fill line
    // (a no-op for a full mug: there the level is already LEVEL_FULL)
    const level = lerp(lerp(level0, lerp(levelWet, levelFull, smoothstep(0, 0.85, s)), w), LEVEL_FULL, smoothstep(0.9, 1, s));

    // the crater widens until its rim meets the rising moat (at MERGE), then there is one liquid surface
    const levelAtMerge = lerp(level0, levelWet, MERGE);
    // (the dish's floor rides DISH below the rounded cone at its own radius, so solve that for the merge radius)
    const run = Math.max(0, apex - DISH - levelAtMerge) / TAN_REPOSE + TIP;
    const craterMerge = Math.max(0.03, Math.sqrt(Math.max(0, run * run - TIP * TIP)));
    const crater = craterMerge * Math.pow(w / MERGE, 0.6);
    const coneAtCrater = apex - TAN_REPOSE * (Math.sqrt(crater * crater + TIP * TIP) - TIP);
    // the tip only starts to slump once the first water has landed
    let craterFloor = coneAtCrater - DISH * smoothstep(0, 0.25, w) + 0.03 * (1 - smoothstep(0, 0.03, w));
    if (w > MERGE) craterFloor = Math.min(craterFloor, level - 0.012 * smoothstep(MERGE, MERGE + 0.06, w));
    uniforms.uLiq.value.set(level, MENISCUS * smoothstep(0, 0.2, w), crater, craterFloor);

    const margin = 0.035 * smoothstep(0, 0.12, w) + 0.03 * w;
    const bias = 0.04 * (1 - smoothstep(0, 0.04, w));
    const rise = 0.022 * smoothstep(0, 0.12, w);
    const islands = lerp(0.46, 0.7, smoothstep(0.2, 1, w)) + 0.6 * smoothstep(0.03, 0.45, s);
    uniforms.uWet.value.set(margin, bias, rise, islands);

    const raft = 0.008 * (1 - smoothstep(0.08, 0.3, s));
    const lumps = 0.007 * smoothstep(0.45, 1, w) * (1 - smoothstep(0.03, 0.25, s)); // the fork levels them first
    const ripple = 0.00025 * smoothstep(0, 0.06, w) * (1 - smoothstep(0.85, 1, w)) * (1 - smoothstep(0, 0.2, s));
    uniforms.uRaft.value.set(raft, lumps, ripple, (time * 9 + w * 50) % TAU);

    // --- the stir
    // the dimple lasts as long as the fork turns (0 < s < 1), shallowing as the stir slows to its end;
    // the smoother, glossier batter of the late stir closes in behind the tines sooner
    const stirring = smoothstep(0, 0.07, s) * (1 - smoothstep(0.8, 1, s));
    const dimple = DIMPLE * stirring * (1 - 0.55 * smoothstep(0.45, 0.8, s));
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    uniforms.uStir.value.set(s, ca, sa, WIND * s);
    uniforms.uFork.value.set(dimple, 0.006 * stirring, 0, 0);
    // bubbles come with the hot water and pop once the fork gets going
    const bubbles = smoothstep(0.02, 0.12, w) * (1 - smoothstep(0.04, 0.22, s));
    uniforms.uFlags.value.set(level < apex + 0.06 ? 1 : 0, bubbles, smoothstep(0.94, 0.99, s), craterMerge);

    // dry islands smear into pale ribbons and veins; they thin out, and the dark liquid they melt into
    // lightens to the batter's colour
    // (the ribbons start exactly where the islands were, then thin out as they are drawn into the spiral)
    const ribbonEdge = lerp(lerp(0.05, 0.012, smoothstep(0.05, 0.35, s)), 0.06, smoothstep(0.6, 0.95, s));
    const threshold = lerp(0.72, 0.7, smoothstep(0.05, 0.4, s)) + 0.3 * smoothstep(0.5, 0.95, s);
    uniforms.uPale.value.set(smoothstep(0, 0.25, s), threshold, ribbonEdge, 0.0004 * smoothstep(0, 0.2, s) * (1 - smoothstep(0.3, 0.6, s)));
    // threads only once the shear has drawn them out: unstretched they read as a web of cracks, and once the
    // spiral is wound tight they would read as the grooves of a record, so by then they have melted in
    const veins = smoothstep(0.15, 0.4, s) * (1 - smoothstep(0.55, 0.85, s));
    uniforms.uWake.value.set(0.004 * stirring, 0.55 * stirring, veins, lerp(0.045, 0.022, smoothstep(0.2, 0.9, s)));
    const blend = smoothstep(0.4, 0.96, s);
    const late = smoothstep(0.3, 0.96, s);
    const glossy = smoothstep(0, 0.7, s);
    // fresh hot water shines; as it soaks into the powder the pools thicken to a satin paste (about 0.55),
    // and the stir polishes that to the batter's gloss
    const paste = smoothstep(0.35, 1, w);
    uniforms.uColLiquid.value.copy(C_LIQUID).lerp(C_BATTER, blend);
    uniforms.uColThick.value.copy(C_THICK).lerp(C_BATTER, blend);
    uniforms.uColPale.value.copy(C_PALE).lerp(C_BATTER, smoothstep(0.65, 0.97, s));
    uniforms.uGloss.value.set(lerp(lerp(0.25, 0.5, paste), 0.2, glossy), lerp(lerp(0.8, 0.45, paste), 1, glossy), lerp(0.6, 0.2, late), lerp(0.2, 1, late));
    uniforms.uGloss2.value.set(0.3 * (1 - glossy), lerp(lerp(0.1, 0.3, paste), 0.1, glossy), lerp(0.35, 0.1, late), smoothstep(0.45, 1, w) * (1 - smoothstep(0.1, 0.6, s)));
    // the liquid's base layer reflects like water and wet paste until the stir has made it batter
    uniforms.uLook.value.set(lerp(0.5, 1, smoothstep(0.5, 0.97, s)), 0.85 * (1 - smoothstep(0.55, 0.95, s)), 0, 0);

    // --- the wall: dust settles as the powder pours; the contact shade leaves as the batter comes together
    // (it has to be gone before the swap to the cake, whose mug wall is clean)
    const dust = smoothstep(0.005, 0.15, P) * (1 - smoothstep(0.6, 0.93, s)); // the first puff already dusts the mug
    uniforms.uDust.value.set(dust, 1 - smoothstep(0.4, 0.95, s), level, 0);
    liner.visible = s < 0.95;

    // --- anchors (mirrors cSurface at the centre, where there is no noise)
    const centre = Math.max(Math.min(apex - dent, craterFloor), level - 0.006 * stirring, FLOOR);
    anchors.surface.position.set(0, centre, 0);
    // the bottom of the dimple, back from the fork's frame (cSurface: pf = R(angle) p)
    anchors.dimple.position.set(
      ca * STIR_RADIUS + sa * DIMPLE_TRAIL,
      level - dimple - 0.006 * (1 - (STIR_RADIUS / R) ** 2) * stirring,
      -sa * STIR_RADIUS + ca * DIMPLE_TRAIL,
    );
  }

  update(0);

  return {
    group,
    params,
    anchors,
    update,
    dispose() {
      surface.geometry.dispose();
      liner.geometry.dispose();
      batter.dispose();
      dusting.dispose();
    },
  };
}
