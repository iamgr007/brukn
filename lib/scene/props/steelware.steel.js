// Polished stainless shared by the steelware props (kettle and fork).
//
// Steel joins the stage's dark gloss studio (env.js ENV_B, through steelMaterial / applyGloss), but that
// studio is a 128 px PMREM baked with a 2 degree blur: right for glaze and chocolate, too soft for a
// mirror (its window bars are blurred away), and seen from one point. So the steel draws the studio
// itself, per pixel from the reflected ray: the dark room, its softboxes and windows where env.js puts
// them, warm lit walls, and the lit table round the set. The panels sit at their real distance from
// where the studio was captured, so reflections slide as the steel moves, not only as it turns. At
// night it catches the warm lamp (the stage's key at 10 pm) and a warm rim from behind.
//
// Everything scales with the material's envMapIntensity (the stage drives it: 1.5 x light.env) and
// turns with the studio (envMapRotation), so it stays in step with the rig.

import * as THREE from '../three.js';
import { steelMaterial } from '../core/materials.js';
import { clamp, smoothstep } from '../core/math.js';

const DEG = Math.PI / 180;
const DIST = 15; // env.js: every softbox sits this far from the capture point
const CAPTURE = [0, 0.8, 0]; // env.js: where the studios are captured from

// The studio's softboxes, as env.js ENV_B places them (keep in step with it). L is the radiance at the
// hot core, edge the brightness left at the rim. Windows are glass rather than softboxes: even, a little
// brighter towards the top, crossed by glazing bars (panes: columns, rows). The key window comes lower
// than ENV_B's, down to the horizon: a kettle wall leaning back 7 to 15 degrees mirrors the band just
// above it. back: behind the subject; at night those turn warm (the lit kitchen behind: the steel's rim)
// while the ones in front dim (the window is black at 10 pm).
const PANELS = [
  // The warm room: lit walls with crisp corners and a ceiling line, so a side that faces the lens or
  // turns away from it reads as stainless in a kraft kitchen rather than in a black studio. edge: how
  // much darker the wall gets away from the window (the sign picks the side).
  { az: 8, el: 12, w: 24, h: 13, L: 0.75, edge: 0.25, wall: true, tint: '#EFE4D2' }, // behind the camera
  { az: -100, el: 14, w: 16, h: 12, L: 0.45, edge: -0.35, wall: true, tint: '#EFE4D2' }, // the window wall, beyond the window
  { az: -45, el: 20, w: 10, h: 14, L: 5, panes: [3, 3] }, // the key window
  { az: 190, el: 26, w: 5.5, h: 11, L: 4.4, panes: [2, 3], back: true }, // the back window: what level faces (the lid) see
  { az: 160, el: 78, w: 9, h: 5, L: 6, edge: 0.16, back: true }, // overhead
  { az: -140, el: 22, w: 1.6, h: 11, L: 14, edge: 0.5, back: true }, // back-left edge strip
  { az: 125, el: 25, w: 1.2, h: 11, L: 10, edge: 0.5, back: true }, // back-right edge strip
  { az: -50, el: -22, w: 2.4, h: 9, L: 9, edge: 0.15 }, // floor strip, key side: the highlight line down a vertical wall
  { az: 75, el: -25, w: 2.4, h: 9, L: 9, edge: 0.15 }, // floor strip, camera right: the thinner second line
];
const BAR = 0.26; // half-width of a glazing bar (units at DIST): about 2 degrees, so it survives a curved mirror

// ENV_B's dark room: walls from the horizon up (in its white balance), and its floor (x the page colour).
const WALL_LOW = 0.05;
const WALL_HIGH = 0.14;
const WALL_TINT = [1, 0.965, 0.915];
const FLOOR = 0.15;
const POOL = 0.36; // the table round the set, against the table right under the object

// The 10 pm lamp as the steel sees it: a small warm disc where the key light is. Only the warmth of the
// rig turns it on, so by day the window alone is the key.
const LAMP_RADIUS = 6 * DEG;
const LAMP_RADIANCE = 2.2;
const NIGHT_FRONT = 0.3; // what is left of the softboxes in front at night
const NIGHT_BACK = 1.8; // the warm rim behind, against the rig's dimmed studio
const KEY_DAY = new THREE.Color('#FFF6EC');
const KEY_LAMP = new THREE.Color('#FFC48A');

// The table under the props, lit: the page's albedo times what an upward-facing card receives.
const PAGE_KRAFT = new THREE.Color('#EFE4D2');
const PAGE_WALNUT = new THREE.Color('#2E2017');
const DAY = { key: 1, keyAz: -42, keyEl: 48, warmth: 0, env: 1, backdrop: 0 }; // stage.light by day, for a stage without one

const f = (x) => {
  const text = String(+x.toFixed(6));
  return text.includes('.') ? text : `${text}.0`; // always a GLSL float literal
};
const v3 = (v) => `vec3( ${f(v[0])}, ${f(v[1])}, ${f(v[2])} )`;

function panelCall(p) {
  const a = p.az * DEG;
  const e = p.el * DEG;
  const c = [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
  const l = Math.hypot(c[2], c[0]);
  const ex = [c[2] / l, 0, -c[0] / l]; // across the panel (level)
  const ey = [c[1] * ex[2] - c[2] * ex[1], c[2] * ex[0] - c[0] * ex[2], c[0] * ex[1] - c[1] * ex[0]]; // up the panel
  const [cols, rows] = p.panes || [0, 0];
  const tint = p.tint ? new THREE.Color(p.tint) : new THREE.Color().setRGB(1, 0.965, 0.915); // env.js white balance
  const L = `${v3([tint.r * p.L, tint.g * p.L, tint.b * p.L])} * envMapIntensity * ${p.back ? 'steelBack' : 'steelFront'}`;
  // kind: 0 softbox, 1 window, 2 lit wall
  const kind = p.wall ? 2 : cols > 0 ? 1 : 0;
  return `room = steelPanel( room, o, dir, ${v3(c)}, ${v3(ex)}, ${v3(ey)}, vec2( ${f(p.w / 2)}, ${f(p.h / 2)} ), ${L}, ${f(p.edge ?? 0)}, vec2( ${f(cols)}, ${f(rows)} ), ${f(kind)}, blur );`;
}

const STUDIO_GLSL = /* glsl */ `
#ifdef USE_ENVMAP

	uniform vec4 steelLamp; // xyz: towards the key light (world), w: its angular radius
	uniform vec3 steelLampColor; // its radiance: black by day
	uniform vec3 steelTable; // the lit table top's radiance
	uniform vec3 steelPage; // the page colour (linear): the studio floor beyond the table
	uniform vec3 steelFront; // tint of the softboxes in front of the subject (dims at night)
	uniform vec3 steelBack; // and behind it (warms at night)

	// How much of [ lo, hi ] a footprint of half-width w centred on x covers: a 1D box filter, so edges never alias.
	float steelCover( float x, float lo, float hi, float w ) {

		return clamp( ( min( x + w, hi ) - max( x - w, lo ) ) / ( 2.0 * w ), 0.0, 1.0 );

	}

	// One panel of the studio, a plane ${f(DIST)} units from the capture point and facing it, laid over what
	// is behind it. o: the shaded point, relative to the capture point; c: unit vector to the panel's centre;
	// ex, ey: its axes; size: half width and height; panes: columns and rows of a window; kind: 0 a softbox,
	// 1 a window, 2 a lit wall; blur: the pixel's spread of directions plus the mirror's own (radians).
	vec3 steelPanel( vec3 room, vec3 o, vec3 dir, vec3 c, vec3 ex, vec3 ey, vec2 size, vec3 L, float edge, vec2 panes, float kind, float blur ) {

		float t = dot( dir, c );
		float s = max( ${f(DIST)} - dot( o, c ), 0.0 ) / max( t, 0.05 ); // along the ray to the panel's plane
		vec3 hit = o + s * dir;
		vec2 p = vec2( dot( hit, ex ), dot( hit, ey ) );
		vec2 w = vec2( blur * s / max( t, 0.25 ) ); // the footprint on the panel: the box filter's width
		float cover = smoothstep( 0.05, 0.15, t ) * steelCover( p.x, - size.x, size.x, w.x ) * steelCover( p.y, - size.y, size.y, w.y );

		// a softbox: hot core falling to its rim (the gradient env.js draws on its panels)
		float r = length( p / size ) * 0.5 / 0.62;
		float a = r < 0.35 ? mix( 1.0, 0.72, r / 0.35 ) : r < 0.75 ? mix( 0.72, 0.22, ( r - 0.35 ) / 0.4 ) : mix( 0.22, 0.0, min( ( r - 0.75 ) / 0.25, 1.0 ) );
		float soft = edge + ( 1.0 - edge ) * a;
		vec3 lit = L * soft * soft * ( 0.6 + 0.4 * soft ); // the canvas is sRGB: roughly back to linear

		// a window: even glass, brighter towards the top, crossed by glazing bars
		float pane = mix( 0.78, 1.0, smoothstep( - size.y, size.y, p.y ) );
		vec2 cell = 2.0 * size / max( panes, vec2( 1.0 ) );
		vec2 g = abs( fract( ( p + size ) / cell + 0.5 ) - 0.5 ) * cell; // distance to the nearest bar
		float bars = max( steelCover( g.x, - ${f(BAR)}, ${f(BAR)}, w.x ), steelCover( g.y, - ${f(BAR)}, ${f(BAR)}, w.y ) );
		if ( kind > 0.5 ) lit = mix( L * pane, room * 0.35, bars );

		// a wall lit from the window side: even, a little darker away from the window and towards the ceiling
		float across = smoothstep( - size.x, size.x, p.x );
		if ( kind > 1.5 ) lit = L * ( 1.0 - abs( edge ) * ( edge > 0.0 ? across : 1.0 - across ) ) * ( 1.0 - 0.3 * smoothstep( 0.0, size.y, p.y ) );

		return mix( room, lit, cover );

	}

	vec3 steelStudio( vec3 viewDir, vec3 normal, float roughness ) {

		vec3 world = transformDirectionByInverseViewMatrix( reflect( - viewDir, normal ), viewMatrix );
		vec3 dir = envMapRotation * world;
		float lobe = roughness * roughness * 2.0; // angular blur of the mirror itself
		float blur = 0.8 * length( fwidth( world ) ) + lobe;
		vec3 position = cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz;
		vec3 o = envMapRotation * ( position - ${v3(CAPTURE)} ); // turns with the studio, about its centre

		// the dark room: warm walls brightening towards the ceiling, the studio floor below the horizon
		float horizon = smoothstep( - blur - 0.004, blur + 0.004, dir.y );
		vec3 room = mix( steelPage * ${f(FLOOR)} * ( 1.0 - 0.4 * dir.y * dir.y ), ${v3(WALL_TINT)} * mix( ${f(WALL_LOW)}, ${f(WALL_HIGH)}, pow( max( dir.y, 0.0 ), 0.6 ) ), horizon ) * envMapIntensity;
		${PANELS.map(panelCall).join('\n\t\t')}

		// The table: lit where a ray lands close by (right at the foot on the object's own contact shadow), and
		// half lit in the pool of light round the set; further out and towards the horizon the studio's dark
		// floor stays. A wall standing on the table gets a bright band at its foot over a dark lower half (its
		// shape against the page); a kettle or a fork held up over the set a warm face instead of a black one.
		float reach = max( position.y, 0.0 ) / max( - dir.y, 1e-3 ); // along the ray to the table top
		float spread = length( ( o + reach * dir ).xz ); // where it lands, from the middle of the set
		float table = smoothstep( 0.02, 0.2, - dir.y ) * max( 1.0 - smoothstep( 0.12, 0.7, reach ), ${f(POOL)} * ( 1.0 - smoothstep( 2.0, 6.0, spread ) ) );
		room = mix( room, steelTable * ( 1.0 - 0.8 * exp( - reach / 0.1 ) ), table );

		// the lamp: a small warm disc with a little glow round it (black by day)
		float d = length( world - steelLamp.xyz ); // about the angle, and smooth everywhere
		float lamp = 1.0 - smoothstep( steelLamp.w - blur, steelLamp.w + blur, d );
		room += steelLampColor * ( lamp + 0.08 * exp( - d * d / 0.04 ) );

		return room;

	}

#endif
`;

export function patchShader(source, anchor, replacement, who = 'steelware') {
  if (!source.includes(anchor)) throw new Error(`${who}: missing shader chunk ${anchor}`);
  return source.replace(anchor, replacement);
}

/** A param or a time as a number. core clamp() lets NaN through, and a NaN would reach the pose. */
export function finite(x, fallback) {
  const v = Number(x);
  return Number.isNaN(v) ? fallback : v;
}

/**
 * Free what a steelware prop owns: its geometries, its materials and their textures. Never
 * material.envMap: on a gloss material that is the stage's shared studio (core disposeTree disposes it too).
 */
export function disposeSteelware(root) {
  const done = new Set();
  root.traverse((o) => {
    if (o.geometry && !done.has(o.geometry)) {
      done.add(o.geometry);
      o.geometry.dispose();
    }
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      if (done.has(m)) continue;
      done.add(m);
      for (const k in m) {
        const val = m[k];
        if (k !== 'envMap' && val && val.isTexture) val.dispose();
      }
      m.dispose();
    }
  });
}

/**
 * Mirror-polished stainless that reflects the crisp studio in place of the blurred one.
 * vertexColors: the geometry carries a baked shade that darkens the reflection where the object would
 * mirror itself (the kettle does; the fork is too thin to need it).
 * stage: the rig, for the night lamp and the table colour (optional; without it the steel stays at day).
 * Returns { material, update() }: call update() once a frame so the steel follows the light.
 */
export function polishedSteel({ roughness = 0.07, vertexColors = false, stage = null } = {}) {
  // polished, not brushed: no anisotropy (that also means the geometry's UVs do not matter)
  const material = steelMaterial({ roughness, vertexColors, anisotropy: 0 });
  const uniforms = {
    steelLamp: { value: new THREE.Vector4(0, 1, 0, LAMP_RADIUS) },
    steelLampColor: { value: new THREE.Color(0, 0, 0) },
    steelTable: { value: new THREE.Color() },
    steelPage: { value: new THREE.Color() },
    steelFront: { value: new THREE.Color(1, 1, 1) },
    steelBack: { value: new THREE.Color(1, 1, 1) },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = patchShader(shader.fragmentShader, '#include <envmap_physical_pars_fragment>', `#include <envmap_physical_pars_fragment>\n${STUDIO_GLSL}`);
    shader.fragmentShader = patchShader(
      shader.fragmentShader,
      '#include <lights_fragment_maps>',
      `#include <lights_fragment_maps>
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
	radiance = steelStudio( geometryViewDir, geometryNormal, material.roughness );
#endif`,
    );
  };
  material.customProgramCacheKey = () => 'steelware-studio-4';

  const light = stage && stage.light;

  function update() {
    const l = light || DAY;
    const az = (l.keyAz ?? -42) * DEG;
    const el = (l.keyEl ?? 48) * DEG;
    uniforms.steelLamp.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el), LAMP_RADIUS);
    const warmth = clamp(l.warmth || 0);
    const keyColor = uniforms.steelLampColor.value.copy(KEY_DAY).lerp(KEY_LAMP, warmth);
    const page = uniforms.steelPage.value.copy(PAGE_KRAFT).lerp(PAGE_WALNUT, clamp(l.backdrop || 0));
    // a white card facing up: about 60 % from the studio, the rest from the key (1.12 by day)
    const up = 0.62 * (l.env ?? 1) + 0.67 * (l.key ?? 1) * Math.sin(el);
    uniforms.steelTable.value.copy(page).multiplyScalar(up).multiply(keyColor);
    const night = smoothstep(0.2, 1, warmth);
    uniforms.steelFront.value.setScalar(1 - (1 - NIGHT_FRONT) * night);
    uniforms.steelBack.value.setRGB(1, 1, 1).lerp(KEY_LAMP, night).multiplyScalar(1 + (NIGHT_BACK - 1) * night);
    keyColor.multiplyScalar(LAMP_RADIANCE * night * ((l.key ?? 1) / 2.8));
  }
  update();

  return { material, update };
}
