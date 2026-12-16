// The product: a single-serve kraft pillow pouch.
//
// Origin: centre of the bottom edge. It stands upright, the printed front faces +Z.
// One mesh carries both plies of the pouch, the fin seal on the back and the tear
// strip; its vertices are re-posed on the CPU from the three params (so the shadow
// follows for free), and only when a param actually changed. A second small mesh is
// the powder seen through the open mouth, a third the soft contact shade on the table.
//
//   tear  0..1   0-0.08 the corner above the notch lifts and bends back, 0.08-0.80 the tear
//                runs left to right and the strip curls up and back off it, 0.80-1 the strip
//                flies off; gone at 1
//   open  0..1   the torn mouth puffs open into an almond about 0.16 deep
//   empty 0..1   plump and full -> limp, flat and creased

import * as THREE from '../three.js';
import { blobShadowMaterial, kraftMaterial, neutralCompensate, powderMaterial, PALETTE, color } from '../core/materials.js';
import { canvasTexture, fontsReady, fontFamilies, makeCanvas } from '../core/textures.js';
import { clamp, lerp, smoothstep, ease, noise2, fbm2 } from '../core/math.js';
import { SACHET } from './dims.js';
import { CONTACT_D, CONTACT_W, CREASES, CRIMP_PITCH, INK, PAPER, contactTile, detailSize, paintDetail, paperTile, powderTile } from './sachet.art.js';

const W = SACHET.width;
const H = SACHET.height;
const HALF_D = SACHET.depth / 2;
const SEAL = SACHET.seal;
const TEAR_Y = SACHET.tearY;

const NX = 80; // quads across each ply (even: the pinked teeth alternate on the columns)
const COLS = NX + 1;
const TOOTH = 0.012; // depth of the zig-zag cut on the end seals
const NOTCH = 0.034; // how far the tear notch cuts in from the left edge
const NOTCH_HALF = 0.017; // half its height at the edge
const BAND = 0.02; // body and strip overlap this far either side of the tear line; the shader cuts the ragged edge inside it
const PLY_GAP = 0.0012; // sealed plies sit this far either side of the mid-plane so they never z-fight
const FIBRE_RELIEF = 0.38; // strength of the paper tile's relief under the soft day studio,
const FIBRE_RELIEF_NIGHT = 0.24; // and under the hard 10 pm lamp
const OPEN_FRONT = 0.07; // how far each lip bows out when the mouth is open;
const OPEN_BACK = 0.06; // with the flare of both lips that is 0.16 between them
const FLARE_FRONT = 0.02; // the torn edges turn outward,
const FLARE_BACK = 0.01;
const SAG_FRONT = 0.05; // and the front lip drops, so the lens sees the inside of the back one
const FIN_COLS = [40, 44, 49]; // back-ply columns under the fin seal's root, middle and free edge
const FIN_LIFT = [0.0012, 0.0034, 0.0056];

// The freed strip peels up and back off the tear, like a page curl: a bend that travels with
// the tear front, a gentle arc behind it and a tight curl at the free end (the paper that has
// been curling longest). Its axis runs through the tear front, nearly upright: curled about a
// leaning axis a straight strip winds into a helix; this slight lean makes the curl rise a little.
const TILT = -3 * (Math.PI / 180);
const AXIS_LX = Math.sin(TILT);
const AXIS_LY = Math.cos(TILT);
const AXIS_NX = -Math.cos(TILT);
const AXIS_NY = Math.sin(TILT);
const RIBBON_MID = 0.09; // centre line of the strip, this far above the tear
const CORE_R = 0.07; // radius of the curl at the free end
const OUTER_R = 0.45; // and of the arc toward the tear front
const CORE_LEN = 0.3; // how much paper it takes to open from one to the other
const PEEL_TURN = 0.5; // the bend right at the tear front, in radians,
const PEEL_LEN = 0.03; // spread over about this much paper
const PEEL_ANTIC = 0.8; // and how far the corner is bent back while the pull takes up
const NOTCH_LIFT = 0.04; // the corner above the notch lifts this far while the pull takes up,
const ROLL_RISE = 0.025; // and the running curl this far off the tear
const ROLL_CONE = -0.07; // the stiff crimped top curls a little tighter than the torn edge
const CURL_DIR = -1; // away from the lens (+1 would roll it toward the lens)
const CURL_N = 200;
const CURL_MAX = 1.4;
const CURL_DS = CURL_MAX / CURL_N;

const PLUG_COLS = 19; // powder surface: every 4th pouch column, skipping the two folds
const PLUG_ROWS = 7;

const CONTACT_CORE = 1; // strength of the tight shade along the foot, as a share of the blob recipe's opacity
const CONTACT_SKIRT = 0.6; // and of the wide soft one around it
const CONTACT_LEAN = 0.2; // the shade sits under this point up the pouch, so a leaning pouch shades behind its foot
const CONTACT_LIFT = 0.6; // gone by this height above the table

/** A param as a number in 0..1 (overshoot clamps, NaN or junk reads as 0). */
const unit = (v) => (v > 0 ? (v < 1 ? +v : 1) : 0);

const smin = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/** Row heights of the two parts. They share the rows around the tear line (plus one ghost row each side, so both shade identically there). */
function rowHeights() {
  const body = [0, 0.035, 0.07, SEAL];
  for (const d of [0.012, 0.028, 0.05, 0.08, 0.115, 0.155, 0.2]) body.push(SEAL + d);
  for (let i = 1; i <= 26; i++) body.push(0.3 + (0.7 * i) / 26);
  const shared = [TEAR_Y - BAND - 0.015, TEAR_Y - BAND, TEAR_Y, TEAR_Y + BAND, TEAR_Y + BAND + 0.015];
  for (let i = 1; i <= 9; i++) body.push(1 + ((shared[0] - 1) * i) / 9);
  body.push(shared[1], shared[2], shared[3], shared[4]);
  const strip = shared.concat([1.32, 1.335, H - SEAL, 1.375, 1.4, 1.425, H]);
  return { body, strip };
}

/** How strongly fold `c` shows at (x, y): 1 on the line, falling to 0 at its width and toward both ends. */
function creaseAt(c, x, y) {
  let best = Infinity;
  let bestT = 0;
  let walked = 0;
  for (let i = 0; i < c.pts.length - 1; i++) {
    const ax = c.pts[i][0];
    const ay = c.pts[i][1];
    const bx = c.pts[i + 1][0] - ax;
    const by = c.pts[i + 1][1] - ay;
    const len = Math.hypot(bx, by);
    const t = clamp(((x - ax) * bx + (y - ay) * by) / (len * len));
    const d = Math.hypot(x - ax - bx * t, y - ay - by * t);
    if (d < best) {
      best = d;
      bestT = (walked + t * len) / c.length;
    }
    walked += len;
  }
  if (best >= c.width) return 0;
  const p = 1 - best / c.width;
  return p * p * smoothstep(0, 0.22, bestT) * smoothstep(1, 0.78, bestT);
}

const FOLDS = CREASES.map((c) => {
  let length = 0;
  for (let i = 0; i < c.pts.length - 1; i++) length += Math.hypot(c.pts[i + 1][0] - c.pts[i][0], c.pts[i + 1][1] - c.pts[i][1]);
  return { ...c, length };
});

function patch(src, anchor, add) {
  if (!src.includes(anchor)) throw new Error(`sachet: missing shader chunk ${anchor}`);
  return src.replace(anchor, add);
}

const glsl = (n) => n.toFixed(5);

const paperTone = color(PAPER).g; // mean brightness of the paper tile, to read its texture as a relative tone

/** Kraft paper that knows about the print, the torn edge, the tear notch and the inside of the pouch. */
function makePaperMaterial(maps, uniforms) {
  // Both faces render: the open mouth shows the inside, the rolled strip its back. Only the faces
  // turned away from the light go into the shadow map, so the lit paper never shades itself.
  const mat = kraftMaterial({ map: maps.color, normalMap: maps.normal, normalScale: new THREE.Vector2(FIBRE_RELIEF, FIBRE_RELIEF), side: THREE.DoubleSide });
  mat.shadowSide = THREE.BackSide;
  mat.name = 'sachetPaper';
  mat.defines.USE_UV = '';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = patch(shader.vertexShader, '#include <common>', '#include <common>\nattribute vec2 aTag;\nattribute float aShade;\nvarying vec2 vTag;\nvarying float vShade;');
    shader.vertexShader = patch(shader.vertexShader, '#include <uv_vertex>', '#include <uv_vertex>\nvTag = aTag;\nvShade = aShade;');

    shader.fragmentShader = patch(
      shader.fragmentShader,
      '#include <common>',
      /* glsl */ `#include <common>
uniform sampler2D uDetail;
uniform vec3 uTear; // x: tear front (u), y: limpness, z: mouth open
uniform vec3 uInk;
uniform vec3 uFibre;
uniform vec3 uCocoa;
uniform float uNight; // stage.light.warmth
varying vec2 vTag; // x: 0 body, 1 strip. y: 1 printed front ply, 0 back ply, 2 fin seal
varying float vShade; // baked occlusion: valleys of the bent paper are darker

float sHash( float n ) { return fract( sin( n * 12.9898 ) * 43758.5453 ); }
float sNoise( float x ) {
	float i = floor( x );
	float f = fract( x );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( sHash( i ), sHash( i + 1.0 ), f );
}
// Where the paper parts, as a height above the nominal tear line. Each ply rips its own way.
float sTearLine( float u, float ply ) {
	float o = ply * 31.7;
	return ( sNoise( u * 3.3 + o ) - 0.5 ) * 0.011
		+ abs( sNoise( u * 17.0 + o * 1.7 + 4.0 ) - 0.5 ) * 0.011 - 0.003
		+ ( sNoise( u * 71.0 + o * 0.3 + 9.0 ) - 0.5 ) * 0.0034
		+ ( sNoise( u * 290.0 + o * 0.7 + 2.0 ) - 0.5 ) * 0.0016
		+ ( 0.5 - ply ) * 0.012 * sin( u * 3.14159 );
}
float sNoise2( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	float n = i.x + i.y * 57.0;
	return mix( mix( sHash( n ), sHash( n + 1.0 ), f.x ), mix( sHash( n + 57.0 ), sHash( n + 58.0 ), f.x ), f.y );
}
// Relief in pouch units, measured outward. The folds of the emptied pouch go through both
// plies together, so what is a ridge on the front is a groove on the back.
float sHeight( vec4 d, float ply ) {
	return d.g * 0.0072 + ( d.b - 0.5 ) * 0.008 * uTear.y * ( 2.0 * ply - 1.0 ) - d.r * ply * 0.0003;
}
// Bend the normal by a height difference to the next pixel in x and y (in pouch units, so it holds at any distance).
vec3 sBump( vec3 N, vec2 dH ) {
	vec3 sx = dFdx( - vViewPosition );
	vec3 sy = dFdy( - vViewPosition );
	vec3 r1 = cross( sy, N );
	vec3 r2 = cross( N, sx );
	float det = dot( sx, r1 );
	return normalize( abs( det ) * N - sign( det ) * ( dH.x * r1 + dH.y * r2 ) );
}`,
    );

    shader.fragmentShader = patch(
      shader.fragmentShader,
      '#include <map_fragment>',
      /* glsl */ `#include <map_fragment>
	vec4 sDet = texture2D( uDetail, vUv );
	float sKind = vTag.y;
	float sX = vUv.x * ${glsl(W)};
	float sY = vUv.y * ${glsl(H)};
	bool sInside = ! gl_FrontFacing;
	float sPly = step( 0.5, sKind ) * step( sKind, 1.5 );
	// die-cut tear notch
	if ( sX < ${glsl(NOTCH)} * ( 1.0 - abs( sY - ${glsl(TEAR_Y)} ) / ${glsl(NOTCH_HALF)} ) ) discard;
	// the body keeps the paper below the ragged line, the strip the paper above it
	float sAbove = sY - ${glsl(TEAR_Y)} - sTearLine( vUv.x, sPly );
	float sKeep = vTag.x > 0.5 ? sAbove : - sAbove;
	if ( sKeep < 0.0 ) discard;
	// sealed plies and the folded fin never show their inner face
	if ( sInside && ( sKind > 1.5 || sY < ${glsl(SEAL)} || sY > ${glsl(H - SEAL)} ) ) discard;
	float sTorn = smoothstep( uTear.x + 0.006, uTear.x - 0.006, vUv.x );
	// torn fibres: a pale feathery band along the rip, its depth changing from fibre to fibre
	float sFibre = 0.45 * sNoise( vUv.x * 47.0 + sPly * 5.0 + vTag.x * 11.0 ) + 0.55 * sNoise( vUv.x * 460.0 + sPly * 3.0 + vTag.x * 7.0 );
	float sFringeW = 0.0035 + 0.02 * sFibre * sFibre;
	float sFringe = sTorn * ( 1.0 - smoothstep( 0.0, sFringeW, sKeep ) );
	float sInk = 0.0;
	float sPressed = 0.0;
	if ( sInside ) {
		// bare kraft dusted with cocoa: patchy at the lip, heavier further in, falling into shadow with depth
		float sDeep = max( ${glsl(TEAR_Y)} - sY, 0.0 );
		float sGrain = sampledDiffuseColor.g * ${glsl(1 / paperTone)};
		float sDust = 0.32 + 0.8 * smoothstep( 0.0, 0.12, sDeep ) + 0.9 * ( sNoise2( vUv * vec2( 9.0, 13.0 ) ) - 0.5 ) + 0.5 * ( sNoise2( vUv * vec2( 31.0, 45.0 ) ) - 0.5 ) + 0.4 * ( 1.0 - sGrain );
		// a narrow bag: the light dies within a couple of centimetres of the lip
		float sShade = mix( 0.82, 0.08, smoothstep( 0.0, 0.12 + 0.12 * uTear.z, sDeep ) );
		diffuseColor.rgb = mix( sampledDiffuseColor.rgb * 1.1, uCocoa * ( 0.55 + 0.6 * sGrain ), clamp( sDust, 0.0, 1.0 ) ) * sShade;
	} else {
		// the sealing jaws press the paper denser and smoother; the ribs are baked in a little
		// too, because mip-mapping flattens their relief at a distance
		sPressed = ( sY < ${glsl(SEAL)} || sY > ${glsl(H - SEAL)} ) ? 1.0 : 0.0;
		diffuseColor.rgb *= vShade * mix( 1.0, 0.97 + 0.25 * ( sDet.g - 0.5 ), sPressed );
		sInk = min( sDet.r * sPly * 1.1, 1.0 );
		// ink soaks in: the paper's own fibres still show through it
		diffuseColor.rgb = mix( diffuseColor.rgb, uInk * ( 0.62 + 0.9 * sampledDiffuseColor.g ), sInk );
		if ( sKind < 0.5 ) {
			// contact shadow under the free edge of the fin seal
			float sFin = sX - ${glsl(FIN_COLS[2] / NX)};
			diffuseColor.rgb *= 1.0 - 0.3 * step( 0.0, sFin ) * exp( - sFin / 0.012 );
		}
	}
	diffuseColor.rgb = mix( diffuseColor.rgb, uFibre, sFringe * 0.9 );
	// the warm lamp would turn tan kraft neon orange: keep it reading as paper
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) ), 0.3 * uNight );`,
    );

    shader.fragmentShader = patch(
      shader.fragmentShader,
      '#include <roughnessmap_fragment>',
      /* glsl */ `#include <roughnessmap_fragment>
	roughnessFactor = mix( roughnessFactor, 0.64, sInk * 0.6 ) - 0.14 * sPressed;
	roughnessFactor = mix( roughnessFactor, 1.0, max( sFringe, sInside ? 1.0 : 0.0 ) );`,
    );

    shader.fragmentShader = patch(
      shader.fragmentShader,
      '#include <normal_fragment_maps>',
      /* glsl */ `#include <normal_fragment_maps>
	{
		vec2 sDx = dFdx( vUv );
		vec2 sDy = dFdy( vUv );
		float sH0 = sHeight( sDet, sPly );
		vec2 sDh = vec2( sHeight( texture2D( uDetail, vUv + sDx ), sPly ) - sH0, sHeight( texture2D( uDetail, vUv + sDy ), sPly ) - sH0 );
		if ( sKind > 1.5 ) {
			// the fin seal's wheels press ribs across it
			float sRidge = 0.0014 * sin( sY * ${glsl((2 * Math.PI) / CRIMP_PITCH)} );
			sDh = vec2( dFdx( sRidge ), dFdy( sRidge ) );
		}
		// the sealing jaws never press evenly: the crimp runs deeper and shallower along the band
		sDh *= mix( 1.0, 0.35 + 0.65 * sNoise( vUv.x * 19.0 + step( 0.5, vUv.y ) * 7.0 ), sPressed );
		normal = sBump( normal, sDh * ( sInside ? 0.0 : 1.0 - sFringe ) );
	}`,
    );
  };
  mat.customProgramCacheKey = () => 'sachet-paper-2';
  return mat;
}

/** Normals of one regular grid of vertices from its neighbours (cheap, and exact enough for bent paper). */
function gridNormals(pos, nor, start, cols, rows, sign) {
  for (let j = 0; j < rows; j++) {
    const jd = j > 0 ? j - 1 : j;
    const ju = j < rows - 1 ? j + 1 : j;
    for (let i = 0; i < cols; i++) {
      const il = i > 0 ? i - 1 : i;
      const ir = i < cols - 1 ? i + 1 : i;
      const a = (start + j * cols + il) * 3;
      const b = (start + j * cols + ir) * 3;
      const c = (start + jd * cols + i) * 3;
      const d = (start + ju * cols + i) * 3;
      const ux = pos[b] - pos[a];
      const uy = pos[b + 1] - pos[a + 1];
      const uz = pos[b + 2] - pos[a + 2];
      const vx = pos[d] - pos[c];
      const vy = pos[d + 1] - pos[c + 1];
      const vz = pos[d + 2] - pos[c + 2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const inv = sign / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      nx *= inv;
      ny *= inv;
      nz *= inv;
      const o = (start + j * cols + i) * 3;
      nor[o] = nx;
      nor[o + 1] = ny;
      nor[o + 2] = nz;
    }
  }
}

/**
 * Cheap ambient occlusion for bent paper: how far each point sits below (or above) its four
 * neighbours along the normal. Valleys darken, ridges lift a touch. Border points stay neutral.
 */
function gridCavity(pos, nor, out, start, cols, rows) {
  for (let j = 1; j < rows - 1; j++) {
    for (let i = 1; i < cols - 1; i++) {
      const k = start + j * cols + i;
      const o = k * 3;
      const nx = nor[o];
      const ny = nor[o + 1];
      const nz = nor[o + 2];
      let bend = 0;
      for (let axis = 0; axis < 2; axis++) {
        const step = axis === 0 ? 3 : cols * 3;
        const a = o - step;
        const b = o + step;
        const ax = pos[a] - pos[o];
        const ay = pos[a + 1] - pos[o + 1];
        const az = pos[a + 2] - pos[o + 2];
        const bx = pos[b] - pos[o];
        const by = pos[b + 1] - pos[o + 1];
        const bz = pos[b + 2] - pos[o + 2];
        const la = Math.sqrt(ax * ax + ay * ay + az * az) || 1e-6;
        const lb = Math.sqrt(bx * bx + by * by + bz * bz) || 1e-6;
        // second derivative of the surface along its normal (1 / radius of the bend)
        bend += (2 * ((ax * nx + ay * ny + az * nz) / la + (bx * nx + by * ny + bz * nz) / lb)) / (la + lb);
      }
      const v = bend / 22;
      out[k] = bend > 0 ? 1 - (0.26 * v) / (1 + v) : 1 - (0.07 * v) / (1 - v);
    }
  }
}

export function create(ctx) {
  const quality = ctx.quality || {};
  const light = ctx.stage ? ctx.stage.light : null; // the stage's live light state (read only)
  const textureScale = quality.textureScale || 1;
  const group = new THREE.Group();
  group.name = 'sachet';

  const params = { tear: 0, open: 0, empty: 0 };

  // --- Textures ---------------------------------------------------------------
  const anisotropy = Math.min(8, ctx.maxAnisotropy || 1);
  const tile = paperTile(Math.round(512 * textureScale));
  const repeat = [2, (2 * H) / W]; // square tiles, two across the pack
  const paperColor = canvasTexture(tile.color, { srgb: true, repeat, anisotropy });
  const paperNormal = canvasTexture(tile.normal, { srgb: false, repeat, anisotropy });
  const [detailW, detailH] = detailSize(textureScale);
  const detailCanvas = makeCanvas(detailW, detailH);
  paintDetail(detailCanvas);
  const detail = canvasTexture(detailCanvas, { srgb: false, anisotropy });

  // The label needs the brand fonts. The page waits for them before building props; if
  // it did not, print again when they arrive.
  let disposed = false;
  const fonts = fontFamilies();
  const haveFonts =
    typeof document !== 'undefined' &&
    !!document.fonts &&
    document.fonts.check(`900 64px ${fonts.serif}`) &&
    document.fonts.check(`italic 700 64px ${fonts.serifItalic}`) &&
    document.fonts.check(`600 32px ${fonts.sans}`);
  const ready = haveFonts
    ? Promise.resolve()
    : fontsReady().then(() => {
        if (disposed) return;
        paintDetail(detailCanvas);
        detail.needsUpdate = true;
      });

  const uniforms = {
    uDetail: { value: detail },
    uTear: { value: new THREE.Vector3(-1, 0, 0) },
    uInk: { value: neutralCompensate(INK) }, // so the print reads as the brand's walnut on the lit side
    uFibre: { value: color('#F1E2C8') },
    uCocoa: { value: color(PALETTE.cocoaPowder) },
    uNight: { value: 0 },
  };
  const paper = makePaperMaterial({ color: paperColor, normal: paperNormal }, uniforms);

  // --- Geometry ---------------------------------------------------------------
  const rows = rowHeights();
  const sheets = [];
  let count = 0;
  const addSheet = (part, side, ys) => {
    const sheet = { part, side, start: count, rows: ys.length, y: ys };
    count += COLS * ys.length;
    sheets.push(sheet);
    return sheet;
  };
  const bodyFront = addSheet(0, 1, rows.body);
  const bodyBack = addSheet(0, -1, rows.body);
  const stripFront = addSheet(1, 1, rows.strip);
  const stripBack = addSheet(1, -1, rows.strip);
  const fins = [
    { back: bodyBack, start: count, rows: rows.body.length, part: 0 },
    { back: stripBack, start: count + 3 * rows.body.length, rows: rows.strip.length, part: 1 },
  ];
  count += 3 * (rows.body.length + rows.strip.length);

  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const tag = new Float32Array(count * 2);
  const shade = new Float32Array(count).fill(1);
  const restX = new Float32Array(count);
  const restY = new Float32Array(count);
  // Baked relief, blended by how empty the pouch is. "mid": where the two plies sit as a
  // pair (twist, leaning seals, folds). "own": each ply's relief on top of the pillow,
  // outward positive (gathers, dents, corner tucks). "x": sideways drift of the outline.
  const midFull = new Float32Array(count);
  const midLimp = new Float32Array(count);
  const ownFull = new Float32Array(count);
  const ownLimp = new Float32Array(count);
  const xFull = new Float32Array(count);
  const xLimp = new Float32Array(count);
  const yLimp = new Float32Array(count); // how far each point sags once emptied

  for (const sheet of sheets) {
    const last = sheet.rows - 1;
    for (let j = 0; j < sheet.rows; j++) {
      for (let i = 0; i < COLS; i++) {
        const k = sheet.start + j * COLS + i;
        let y = sheet.y[j];
        // pinked ends: every other column is a valley of the zig-zag
        if (i % 2 === 1) {
          if (sheet.part === 0 && j === 0) y = TOOTH;
          if (sheet.part === 1 && j === last) y = H - TOOTH;
        }
        restX[k] = (i / NX - 0.5) * W;
        restY[k] = y;
        uv[k * 2] = i / NX;
        uv[k * 2 + 1] = y / H;
        tag[k * 2] = sheet.part;
        tag[k * 2 + 1] = sheet.side > 0 ? 1 : 0;
      }
    }
  }
  for (const fin of fins) {
    for (let j = 0; j < fin.rows; j++) {
      for (let c = 0; c < 3; c++) {
        const k = fin.start + j * 3 + c;
        const from = fin.back.start + j * COLS + FIN_COLS[c];
        uv[k * 2] = uv[from * 2];
        uv[k * 2 + 1] = uv[from * 2 + 1];
        tag[k * 2] = fin.part;
        tag[k * 2 + 1] = 2;
      }
    }
  }

  // Bake the relief once. Everything here is a function of the rest position and the
  // ply only, so the body and the strip agree exactly on the rows they share.
  // Pleats where the full pouch pulls on a seal: rounded bulges with tighter valleys between
  // them, fanning a little, some stretches almost smooth.
  const gather = (x, d, seed) => {
    const strength = noise2(x * 6.1, seed + 7);
    return (2 * Math.abs(Math.sin(x * 30 + 7 * noise2(x * 2.7, seed) + d * 14 * (noise2(x * 1.9, seed + 3) - 0.5))) - 1.1) * (0.1 + 1.25 * strength * strength);
  };
  // They grow out of the seal edge (d = distance from it), peak at `reach` and are gone by three times that.
  const pleat = (d, reach) => (d <= 0 ? 0 : (d / reach) * Math.exp(0.5 - (0.5 * d * d) / (reach * reach)));
  for (const sheet of sheets) {
    const seed = sheet.side > 0 ? 0 : 40;
    for (let k = sheet.start; k < sheet.start + sheet.rows * COLS; k++) {
      const x = restX[k];
      const y = restY[k];
      const t = x / (W / 2);
      const v = y / H;
      const edge = 1 - t * t * t * t * t * t;
      const loose = smoothstep(SEAL - 0.02, SEAL + 0.05, y) * smoothstep(H - SEAL + 0.02, H - SEAL - 0.05, y);

      // The pouch as a whole. The end seals are never dead flat: the top one waves and leans
      // back, the bottom one kicks back a little. Emptied, it twists, leans and buckles.
      const below = 1 - smoothstep(0, SEAL + 0.1, y);
      const above = smoothstep(H - SEAL - 0.1, H, y);
      const ends = 0.004 * Math.sin(x * 7.3 + 0.8) * smoothstep(1.15, H, y) - 0.016 * above * above - (0.01 + 0.012 * x) * below * below;
      const up = smoothstep(0.45, H, y);
      midFull[k] = 0.02 * x * (v - 0.35) + ends;
      let limp = 0.07 * x * (v - 0.3) + ends * 1.5 - 0.06 * up * Math.sqrt(up) + 0.02 * Math.sin(v * 5);
      limp += edge * 0.05 * (fbm2(x * 1.7 + 5, y * 1.4 + 3, 3, 9) - 0.5);

      // This ply's own surface.
      const pullBottom = pleat(y - SEAL, 0.03 + 0.05 * noise2(x * 4.3, 11 + seed));
      const pullTop = pleat(H - SEAL - y, 0.03 + 0.06 * noise2(x * 4.3, 12 + seed));
      const gathers = edge * (0.0085 * pullBottom * gather(x, y - SEAL, 1 + seed) + 0.007 * pullTop * gather(x + 3, H - SEAL - y, 2 + seed));
      let own = gathers + edge * loose * 0.014 * (fbm2(x * 2.4 + 20 + seed, y * 2.1, 3, 5) - 0.55);
      ownLimp[k] = gathers * 0.4 + edge * loose * 0.008 * (fbm2(x * 6 + seed, y * 5, 2, 13) - 0.5);

      for (const c of FOLDS) {
        const a = creaseAt(c, x, y);
        if (a > 0) {
          own += c.full * a;
          limp += c.limp * a;
        }
      }
      ownFull[k] = own;
      midLimp[k] = limp;

      // The outline: each side fold wanders a little on its own; emptied, they pull in and wave.
      const free = smoothstep(0, SEAL + 0.06, y) * smoothstep(H, H - SEAL - 0.06, y);
      const left = 0.25 * (1 - t) * (1 - t);
      const right = 0.25 * (1 + t) * (1 + t);
      xFull[k] = free * 0.012 * (left * (noise2(y * 3.1, 3) - 0.5) + right * (noise2(y * 2.7, 17) - 0.5));
      xLimp[k] = free * (left * (0.012 + 0.012 * Math.sin(y * 5.1 + 0.4) + 0.006 * Math.sin(y * 12.3 + 1.1)) - right * (0.01 + 0.012 * Math.sin(y * 4.3 + 2) + 0.006 * Math.sin(y * 11.1 + 0.3)));
      yLimp[k] = -0.012 * v * v - 0.03 * smoothstep(0.8, H, y) * (x / W + 0.5) + 0.007 * Math.sin(x * 9 + 1) * smoothstep(0.9, TEAR_Y, y);
    }
  }

  const index = [];
  const quads = (start, cols, nRows, front) => {
    for (let j = 0; j < nRows - 1; j++) {
      for (let i = 0; i < cols - 1; i++) {
        const a = start + j * cols + i;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        if (front) index.push(a, b, d, a, d, c);
        else index.push(a, d, b, a, c, d);
      }
    }
  };
  quads(bodyFront.start, COLS, bodyFront.rows, true);
  quads(bodyBack.start, COLS, bodyBack.rows, false);
  quads(fins[0].start, 3, fins[0].rows, false);
  const bodyIndexCount = index.length;
  quads(stripFront.start, COLS, stripFront.rows, true);
  quads(stripBack.start, COLS, stripBack.rows, false);
  quads(fins[1].start, 3, fins[1].rows, false);

  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const norAttr = new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('normal', norAttr);
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('aTag', new THREE.BufferAttribute(tag, 2));
  const shadeAttr = new THREE.BufferAttribute(shade, 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aShade', shadeAttr);
  geometry.setIndex(index);

  const pouch = new THREE.Mesh(geometry, paper);
  pouch.name = 'sachetPouch';
  pouch.castShadow = true;
  pouch.receiveShadow = true;
  pouch.frustumCulled = false; // the strip flies well outside the rest bounds
  group.add(pouch);

  // --- Powder seen through the mouth ----------------------------------------------
  const plugCount = PLUG_COLS * PLUG_ROWS;
  const plugPos = new Float32Array(plugCount * 3);
  const plugNor = new Float32Array(plugCount * 3);
  const plugUv = new Float32Array(plugCount * 2);
  const plugLump = new Float32Array(plugCount);
  const plugIndex = [];
  for (let j = 0; j < PLUG_ROWS; j++) {
    for (let i = 0; i < PLUG_COLS; i++) {
      const k = j * PLUG_COLS + i;
      plugLump[k] = 0.03 * (fbm2(i * 0.55 + 3, j * 0.8, 2, 8) - 0.5);
      plugUv[k * 2] = (i / (PLUG_COLS - 1)) * 4.5; // the powder tile is about 2 cm across
      plugUv[k * 2 + 1] = (j / (PLUG_ROWS - 1)) * 0.8;
      if (i < PLUG_COLS - 1 && j < PLUG_ROWS - 1) plugIndex.push(k, k + PLUG_COLS + 1, k + 1, k, k + PLUG_COLS, k + PLUG_COLS + 1);
    }
  }
  const plugGeometry = new THREE.BufferGeometry();
  const plugPosAttr = new THREE.BufferAttribute(plugPos, 3).setUsage(THREE.DynamicDrawUsage);
  const plugNorAttr = new THREE.BufferAttribute(plugNor, 3).setUsage(THREE.DynamicDrawUsage);
  plugGeometry.setAttribute('position', plugPosAttr);
  plugGeometry.setAttribute('normal', plugNorAttr);
  plugGeometry.setAttribute('uv', new THREE.BufferAttribute(plugUv, 2));
  plugGeometry.setIndex(plugIndex);
  const powder = powderTile(Math.round(256 * textureScale));
  const powderColor = canvasTexture(powder.color, { srgb: true, wrap: true, anisotropy });
  const powderNormal = canvasTexture(powder.normal, { srgb: false, wrap: true, anisotropy });
  // White: the tile carries the cocoa tone, the colour only dims the powder as it sinks into the pouch.
  const plugMaterial = powderMaterial({
    color: color('#ffffff'),
    map: powderColor,
    normalMap: powderNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    side: THREE.DoubleSide,
  });
  const plug = new THREE.Mesh(plugGeometry, plugMaterial);
  plug.name = 'sachetPowder';
  plug.receiveShadow = true; // the lips shade it
  plug.frustumCulled = false;
  plug.visible = false;
  group.add(plug);

  // --- Contact shade on the table ---------------------------------------------------
  // Independent of the shadow map, so the pouch sits on every quality tier. It lives in the
  // group but is placed in world space each frame: flat on the table under the foot.
  const contactMap = canvasTexture(contactTile(Math.round(256 * textureScale)), { srgb: false, anisotropy: 1 });
  const contactMaterial = blobShadowMaterial(contactMap);
  // one tint per backdrop, cross-faded like the stage's own shadow (a kraft tint shows pale on walnut)
  const contactKraft = color(PALETTE.blob);
  const contactWalnut = color(PALETTE.blobWalnut);
  const contactUniforms = { uCore: { value: CONTACT_CORE }, uSkirt: { value: CONTACT_SKIRT } };
  contactMaterial.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, contactUniforms);
    const alpha = patch(
      THREE.ShaderChunk.alphamap_fragment,
      'diffuseColor.a *= texture2D( alphaMap, vAlphaMapUv ).g;',
      'vec2 sShade = texture2D( alphaMap, vAlphaMapUv ).rg;\n\tdiffuseColor.a *= min( 1.0, sShade.g * uCore + sShade.r * uSkirt );',
    );
    const fs = patch(shader.fragmentShader, '#include <common>', '#include <common>\nuniform float uCore;\nuniform float uSkirt;');
    shader.fragmentShader = patch(fs, '#include <alphamap_fragment>', alpha);
  };
  contactMaterial.customProgramCacheKey = () => 'sachet-contact-1';
  const contact = new THREE.Mesh(new THREE.PlaneGeometry(CONTACT_W, CONTACT_D).rotateX(-Math.PI / 2), contactMaterial);
  contact.name = 'sachetContact';
  contact.matrixAutoUpdate = false;
  contact.renderOrder = -5; // right after the stage's shadow catcher, under everything else transparent
  group.add(contact);

  // --- Anchors ------------------------------------------------------------------
  const anchors = { mouth: new THREE.Object3D(), notch: new THREE.Object3D() };
  anchors.mouth.name = 'sachetMouth';
  anchors.notch.name = 'sachetNotch';
  group.add(anchors.mouth, anchors.notch);

  // --- Posing -------------------------------------------------------------------
  const colG = new Float32Array(COLS); // lens across the width: 1 in the middle, 0 at the side folds
  const colEdge = new Float32Array(COLS);
  const colAlmond = new Float32Array(COLS);
  const colOpen = new Float32Array(COLS);
  const colPinch = new Float32Array(COLS);
  for (let i = 0; i < COLS; i++) {
    const t = (i / NX) * 2 - 1;
    colG[i] = Math.pow(1 - t * t, 0.8);
    colEdge[i] = 1 - Math.pow(t, 8);
    colAlmond[i] = Math.pow(1 - t * t, 0.9) * (1 - 0.12 * t);
  }
  const curlN = new Float32Array(CURL_N + 1);
  const curlZ = new Float32Array(CURL_N + 1);
  const curlT = new Float32Array(CURL_N + 1);
  const rollAt = { n: 0, z: 0 };

  /**
   * Tabulate the curled strip's profile, from the tear front (s = 0) toward its free end, `freed`
   * of paper away. Each bit of paper keeps the curvature it was curled with: tight at the free
   * end, opening toward the front. `relax` scales it (0 = flat), `peel` the bend at the front.
   * Also finds the middle of the curl.
   */
  function buildCurl(freed, relax, peel) {
    const kOut = 1 / OUTER_R;
    // a short flap only bends back; the free end curls up tight once there is paper to curl
    const kCore = (1 / CORE_R - kOut) * smoothstep(0.02, 0.3, freed);
    const kPeel = peel / PEEL_LEN;
    let n = 0;
    let z = 0;
    let th = 0;
    let sumN = 0;
    let sumZ = 0;
    let used = 0;
    curlN[0] = 0;
    curlZ[0] = 0;
    curlT[0] = 0;
    for (let k = 1; k <= CURL_N; k++) {
      const s = (k - 0.5) * CURL_DS;
      const u = Math.max(0, freed - s);
      const turn = (relax * (kOut + kCore * Math.exp(-u / CORE_LEN)) + kPeel * Math.exp(-s / PEEL_LEN)) * CURL_DS;
      const mid = th + turn / 2;
      th += turn;
      n += Math.cos(mid) * CURL_DS;
      z += Math.sin(mid) * CURL_DS;
      curlN[k] = n;
      curlZ[k] = z;
      curlT[k] = th;
      if (k * CURL_DS <= freed) {
        sumN += n;
        sumZ += z;
        used++;
      }
    }
    rollAt.n = used ? sumN / used : 0;
    rollAt.z = used ? sumZ / used : 0;
  }

  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  let lastTear = -1;
  let lastOpen = -1;
  let lastEmpty = -1;
  let lastTip = -9;
  let lastTime = -1;

  function pose(tear, open, empty, tip, time) {
    const limp = empty * empty * (3 - 2 * empty);
    const run = clamp((tear - 0.08) / 0.72);
    // the notch tears a few millimetres as the pull takes up, holds, then the rip runs away
    const frontX = -W / 2 + NOTCH + 0.03 * ease.outCubic(clamp(tear / 0.08)) + (W - NOTCH - 0.01) * Math.pow(run, 1.75);
    const flight = clamp((tear - 0.8) / 0.2);
    const reach = frontX + 0.5 * smoothstep(0.78, 0.9, tear); // the lips can only part behind the tear
    for (let i = 0; i < COLS; i++) {
      const cx = (i / NX - 0.5) * W;
      colOpen[i] = open * smoothstep(0, 0.35, reach - cx);
      // torn and not yet puffed open, the two lips spring together
      colPinch[i] = (1 - open) * smoothstep(0, 0.08, frontX - cx);
    }
    const skew = 0.6 - 0.85 * Math.sin(Math.PI * empty); // the powder slides toward the mouth as it pours

    const stripLive = tear < 0.999;
    let rot00 = 1, rot01 = 0, rot02 = 0, rot10 = 0, rot11 = 1, rot12 = 0, rot20 = 0, rot21 = 0, rot22 = 1;
    let moveX = 0, moveY = 0, moveZ = 0, shrink = 1, pivX = 0, pivY = 0, pivZ = 0, twist = 0, rise = 0, riseLen = 1;
    if (stripLive) {
      const flutter = flight > 0 ? Math.sin(flight * 15 + time * 6) * flight * (1 - flight) : 0;
      // paper between the fold and the strip's free end, along its centre line
      const freed = Math.max(0, (frontX + W / 2) * AXIS_LY + RIBBON_MID * AXIS_LX);
      // While the pull takes up, the corner above the notch is bent back and lifted on a short
      // hinge; once the rip runs that settles into the travelling peel and the curl closes; it
      // springs half open as the strip flies.
      const antic = smoothstep(0, 0.08, tear);
      const runIn = smoothstep(0.06, 0.3, tear);
      const relax = (0.28 * antic + 0.72 * smoothstep(0.08, 0.24, tear)) * (1 - 0.4 * ease.outCubic(flight)) + 0.6 * flutter;
      buildCurl(freed, relax, antic * lerp(PEEL_ANTIC, PEEL_TURN, runIn) * (1 - ease.outCubic(flight)));
      rise = antic * lerp(NOTCH_LIFT, ROLL_RISE, runIn);
      riseLen = lerp(0.07, 0.35, runIn);
      twist = -0.2 * smoothstep(0.08, 0.3, tear);
      if (flight > 0) {
        // snapped free: thrown up and to the right, tumbling end over end and away from the lens
        const f2 = flight * flight;
        moveX = 0.45 * flight + 1.7 * f2;
        moveY = 0.5 * flight + 1.0 * f2;
        moveZ = 0.05 * flight - 1.8 * f2;
        shrink = 1 - smoothstep(0.6, 1, flight);
        const angle = 1.4 * flight + 5.2 * f2 + 0.5 * flutter;
        const ax = 0.36, ay = 0.48, az = 0.8; // unit-length tumble axis
        const c = Math.cos(angle), sn = Math.sin(angle), ic = 1 - c;
        rot00 = c + ax * ax * ic; rot01 = ax * ay * ic - az * sn; rot02 = ax * az * ic + ay * sn;
        rot10 = ay * ax * ic + az * sn; rot11 = c + ay * ay * ic; rot12 = ay * az * ic - ax * sn;
        rot20 = az * ax * ic - ay * sn; rot21 = az * ay * ic + ax * sn; rot22 = c + az * az * ic;
        // pivot: the middle of the roll
        pivX = frontX + AXIS_LX * RIBBON_MID + AXIS_NX * rollAt.n;
        pivY = TEAR_Y + AXIS_LY * RIBBON_MID + AXIS_NY * rollAt.n;
        pivZ = CURL_DIR * rollAt.z;
      }
    }

    for (let n = 0; n < sheets.length; n++) {
      const sheet = sheets[n];
      const body = sheet.part === 0;
      if (!body && !stripLive) continue;
      const s = sheet.side;
      for (let j = 0; j < sheet.rows; j++) {
        const yRow = sheet.y[j];
        const q = (yRow - SEAL) / (H - 2 * SEAL);
        let P = 0;
        if (q > 0 && q < 1) {
          const wq = q + skew * q * (1 - q);
          P = lerp(Math.pow(Math.sin(Math.PI * wq), 0.75), 0.2 * Math.pow(Math.sin(Math.PI * q), 0.45), limp);
        }
        const waist = 0.034 * P * P;
        let M;
        if (body) M = yRow >= TEAR_Y ? 1 : Math.pow(smoothstep(TEAR_Y - 0.6, TEAR_Y, yRow), 1.6);
        else M = 1 - smoothstep(TEAR_Y, H - SEAL - 0.01, yRow);
        // the lips of the open mouth flare, and the front one sags so the lens can look in
        const lip = body ? Math.pow(smoothstep(TEAR_Y - 0.18, TEAR_Y + 0.02, yRow), 2) : 0;
        const sag = (s > 0 ? SAG_FRONT : -0.008) * lip;
        const flare = (s > 0 ? FLARE_FRONT : FLARE_BACK) * lip;
        const pinch = body ? smoothstep(TEAR_Y - 0.12, TEAR_Y, yRow) : 0;

        for (let i = 0; i < COLS; i++) {
          const k = sheet.start + j * COLS + i;
          const G = colG[i];
          let half = HALF_D * Math.max(0, 0.55 * P * G + 0.45 * smin(P, G * 1.15, 0.3));
          half *= 1 - pinch * colPinch[i];
          const m = M * colOpen[i];
          let x = restX[k] * (1 - waist - 0.018 * m) + xFull[k] + (xLimp[k] - xFull[k]) * limp;
          let y = restY[k] + yLimp[k] * limp;
          if (m > 0) {
            const almond = colAlmond[i];
            const target = (s > 0 ? OPEN_FRONT : OPEN_BACK) * almond * (1 - 0.45 * limp);
            if (target > half) half += m * (target - half);
            half += m * flare * almond;
            y -= m * sag * almond;
          }
          // each ply keeps to its own side of the pair's mid-surface, however deep its dents
          const gap = PLY_GAP * colEdge[i];
          let thick = half + ownFull[k] + (ownLimp[k] - ownFull[k]) * limp;
          if (thick < gap) thick = gap;
          let z = midFull[k] + (midLimp[k] - midFull[k]) * limp + s * thick;

          if (!body) {
            const rx = x - frontX;
            const ry = y - TEAR_Y;
            const sd = rx * AXIS_NX + ry * AXIS_NY;
            if (sd > 0) {
              const along = rx * AXIS_LX + ry * AXIS_LY;
              // freed paper is no longer held apart by the powder
              const off = lerp(z, s * gap, smoothstep(0, 0.05, sd));
              const f = Math.min(sd / CURL_DS, CURL_N - 0.001);
              const k0 = f | 0;
              const ft = f - k0;
              const wide = along - RIBBON_MID;
              // a torn strip never rolls true: it rolls a little conical, twists a little about
              // its centre line, and lifts off the tear
              const cone = 1 + ROLL_CONE * (wide / RIBBON_MID);
              const cn = (curlN[k0] + (curlN[k0 + 1] - curlN[k0]) * ft) * cone;
              const cz = (curlZ[k0] + (curlZ[k0 + 1] - curlZ[k0]) * ft) * cone;
              const th = curlT[k0] + (curlT[k0 + 1] - curlT[k0]) * ft;
              const phi = twist * sd;
              const cp = Math.cos(phi);
              const sp = Math.sin(phi);
              const out = wide * sp + off * cp;
              const alongT = RIBBON_MID + wide * cp - off * sp + rise * smoothstep(0, riseLen, sd);
              const reachN = cn - CURL_DIR * Math.sin(th) * out;
              x = frontX + AXIS_LX * alongT + AXIS_NX * reachN;
              y = TEAR_Y + AXIS_LY * alongT + AXIS_NY * reachN;
              z = CURL_DIR * cz + Math.cos(th) * out;
            }
            if (flight > 0) {
              const px = (x - pivX) * shrink;
              const py = (y - pivY) * shrink;
              const pz = (z - pivZ) * shrink;
              x = pivX + moveX + rot00 * px + rot01 * py + rot02 * pz;
              y = pivY + moveY + rot10 * px + rot11 * py + rot12 * pz;
              z = pivZ + moveZ + rot20 * px + rot21 * py + rot22 * pz;
            }
          }
          pos[k * 3] = x;
          pos[k * 3 + 1] = y;
          pos[k * 3 + 2] = z;
        }
      }
      gridNormals(pos, nor, sheet.start, COLS, sheet.rows, s);
      gridCavity(pos, nor, shade, sheet.start, COLS, sheet.rows);
    }

    // The fin seal rides on the back ply, lifting a little toward its free edge.
    for (let n = 0; n < fins.length; n++) {
      const fin = fins[n];
      if (fin.part === 1 && !stripLive) continue;
      for (let j = 0; j < fin.rows; j++) {
        const y = fin.back.y[j];
        const pressed = y < SEAL || y > H - SEAL ? 0.35 : 1;
        for (let c = 0; c < 3; c++) {
          const k = (fin.start + j * 3 + c) * 3;
          const from = (fin.back.start + j * COLS + FIN_COLS[c]) * 3;
          const lift = FIN_LIFT[c] * pressed * (fin.part === 1 ? 1 - 0.5 * flight : 1);
          pos[k] = pos[from] + nor[from] * lift;
          pos[k + 1] = pos[from + 1] + nor[from + 1] * lift;
          pos[k + 2] = pos[from + 2] + nor[from + 2] * lift;
          nor[k] = nor[from];
          nor[k + 1] = nor[from + 1];
          nor[k + 2] = nor[from + 2];
          shade[k / 3] = shade[from / 3];
        }
      }
    }
    posAttr.needsUpdate = true;
    norAttr.needsUpdate = true;
    shadeAttr.needsUpdate = true;
    geometry.setDrawRange(0, stripLive ? index.length : bodyIndexCount);

    uniforms.uTear.value.set(tear > 0 ? (frontX + W / 2) / W : -1, limp, open);

    // Anchors ride on the posed paper.
    const tearRow = bodyFront.rows - 3;
    const lowRow = tearRow - 5;
    const mid = NX / 2;
    const fa = (bodyFront.start + tearRow * COLS + mid) * 3;
    const ba = (bodyBack.start + tearRow * COLS + mid) * 3;
    const fb = (bodyFront.start + lowRow * COLS + mid) * 3;
    const bb = (bodyBack.start + lowRow * COLS + mid) * 3;
    anchors.mouth.position.set((pos[fa] + pos[ba]) / 2, (pos[fa + 1] + pos[ba + 1]) / 2, (pos[fa + 2] + pos[ba + 2]) / 2);
    dir.set(pos[fa] + pos[ba] - pos[fb] - pos[bb], pos[fa + 1] + pos[ba + 1] - pos[fb + 1] - pos[bb + 1], pos[fa + 2] + pos[ba + 2] - pos[fb + 2] - pos[bb + 2]).normalize();
    anchors.mouth.quaternion.setFromUnitVectors(up, dir);
    const na = (bodyFront.start + tearRow * COLS) * 3;
    anchors.notch.position.set(pos[na], pos[na + 1], pos[na + 2]);

    posePlug(open, empty, tip);
  }

  /** The powder inside: a lumpy surface between the two plies, a little below the lips (right at them when tipped). */
  function posePlug(open, empty, tip) {
    plug.visible = open > 0.03 && empty < 0.97 && lastTear > 0.5;
    if (!plug.visible) return;
    const upright = lerp(0.1, 0.62, empty);
    const tipped = lerp(0.03, 0.4, empty * empty);
    // a barely parted mouth shows only the dark: the powder comes into view as the lips part
    const depth = lerp(upright, tipped, tip) + 0.2 * (1 - smoothstep(0.03, 0.3, open));
    const yLevel = TEAR_Y - depth;
    // rows of the body just below and above that level
    let r0 = 0;
    while (r0 < bodyFront.rows - 2 && bodyFront.y[r0 + 1] < yLevel) r0++;
    const rt = clamp((yLevel - bodyFront.y[r0]) / (bodyFront.y[r0 + 1] - bodyFront.y[r0]));
    for (let j = 0; j < PLUG_ROWS; j++) {
      const w = 0.035 + 0.93 * (j / (PLUG_ROWS - 1));
      for (let i = 0; i < PLUG_COLS; i++) {
        const col = (i + 1) * 4;
        const f0 = (bodyFront.start + r0 * COLS + col) * 3;
        const f1 = f0 + COLS * 3;
        const b0 = (bodyBack.start + r0 * COLS + col) * 3;
        const b1 = b0 + COLS * 3;
        const k = j * PLUG_COLS + i;
        const heap = 0.035 * Math.sin(Math.PI * w) * Math.sin((Math.PI * i) / (PLUG_COLS - 1)) + plugLump[k];
        for (let a = 0; a < 3; a++) {
          const front = pos[f0 + a] + (pos[f1 + a] - pos[f0 + a]) * rt;
          const back = pos[b0 + a] + (pos[b1 + a] - pos[b0 + a]) * rt;
          plugPos[k * 3 + a] = back + (front - back) * w;
        }
        plugPos[k * 3 + 1] += heap * (1 - empty);
      }
    }
    gridNormals(plugPos, plugNor, 0, PLUG_COLS, PLUG_ROWS, -1);
    plugPosAttr.needsUpdate = true;
    plugNorAttr.needsUpdate = true;
    // deeper powder sits in the pouch's own shadow
    plugMaterial.color.setScalar(lerp(0.95, 0.35, smoothstep(0.02, 0.3, depth)));
  }

  const shadeAt = new THREE.Vector3();
  const shadeTurn = new THREE.Quaternion();
  const shadeSize = new THREE.Vector3();
  const shadeWorld = new THREE.Matrix4();

  /** Lay the contact shade on the table (world y = 0) under the foot; it spreads and fades as the pouch lifts or tips over. */
  function placeContact(e, upright) {
    const height = Math.max(0, e[13]);
    const fade = Math.max(0, 1 - height / CONTACT_LIFT) * smoothstep(0.5, 0.85, upright);
    contact.visible = fade > 0.002;
    if (!contact.visible) return;
    const spread = 1 + 1.5 * height;
    const size = Math.hypot(e[0], e[1], e[2]) * spread;
    shadeAt.set(e[12] + e[4] * CONTACT_LEAN, 0.003, e[14] + e[6] * CONTACT_LEAN);
    shadeTurn.setFromAxisAngle(up, Math.atan2(-e[2], e[0]));
    shadeSize.set(size, 1, size);
    shadeWorld.compose(shadeAt, shadeTurn, shadeSize);
    contact.matrix.copy(group.matrixWorld).invert().multiply(shadeWorld);
    contact.matrixWorldNeedsUpdate = true;
    contactUniforms.uCore.value = CONTACT_CORE * (1 - smoothstep(0, 0.03, height));
    contactUniforms.uSkirt.value = (CONTACT_SKIRT * Math.pow(fade, 1.2)) / spread;
    const backdrop = light ? unit(light.backdrop) : 0;
    contactMaterial.color.copy(contactKraft).lerp(contactWalnut, backdrop);
    contactMaterial.opacity = lerp(0.5, 0.55, backdrop);
  }

  function update(time) {
    const tear = unit(params.tear);
    const open = unit(params.open);
    const empty = unit(params.empty);
    group.updateWorldMatrix(true, false);
    const e = group.matrixWorld.elements;
    const upright = e[5] / (Math.hypot(e[4], e[5], e[6]) || 1);
    placeContact(e, upright);
    // Under the hard night lamp the fibre relief would read as hammered metal.
    const warmth = light ? unit(light.warmth) : 0;
    uniforms.uNight.value = warmth;
    paper.normalScale.setScalar(lerp(FIBRE_RELIEF, FIBRE_RELIEF_NIGHT, warmth));
    // Which way is down for the pouch: powder comes to the mouth when it is tipped over.
    const tip = smoothstep(-0.3, 0.4, -upright);
    const flying = tear > 0.8 && tear < 0.999;
    if (tear === lastTear && open === lastOpen && empty === lastEmpty && Math.abs(tip - lastTip) < 1e-4 && (!flying || time === lastTime)) return;
    lastTear = tear;
    lastOpen = open;
    lastEmpty = empty;
    lastTip = tip;
    lastTime = time;
    pose(tear, open, empty, tip, flying && Number.isFinite(time) ? time % 64 : 0);
  }
  update(0);

  return {
    group,
    params,
    anchors,
    ready,
    update,
    dispose() {
      disposed = true;
      geometry.dispose();
      plugGeometry.dispose();
      paper.dispose();
      plugMaterial.dispose();
      paperColor.dispose();
      paperNormal.dispose();
      detail.dispose();
      powderColor.dispose();
      powderNormal.dispose();
      contact.geometry.dispose();
      contactMaterial.dispose();
      contactMap.dispose();
    },
  };
}
