// Materials and canvas textures for the microwave.
//
// Three shader patches live here:
//  - finish: every opaque part. Finish (metal / roughness / clearcoat / occlusion) and the two lamps'
//            glow are read per vertex, so enamel, rubber and the lit cavity share one material, and
//            all the steel a second one (same patch, no clear coat, its own reflections).
//  - screen: the door window. Dark glass over a perforated screen (alphaMap dots) that the eye sees
//            through once the oven lamp is on, with condensation creeping in from the frame.
//  - tray:   the glass turntable.
// Glass keeps its reflections at full strength whatever its alpha (see GLASS_COMPOSITE).

import * as THREE from '../three.js';
import { applyGloss } from '../core/materials.js';
import { makeCanvas, canvasTexture, heightCanvas, heightToNormal, tileFbm2 } from '../core/textures.js';

export const LAMP_WARM = '#FFB86B';
export const LAMP_LOW = '#FF9A4D'; // the same filament run low
const STEEL_GLOSS = 1.5; // the rig's level for steel in the gloss studio

function patch(src, anchor, replacement) {
  if (!src.includes(anchor)) throw new Error(`microwave: shader anchor not found: ${anchor}`);
  return src.replace(anchor, replacement);
}

// ---------------------------------------------------------------- textures ---

/** Soft waviness of sprayed enamel, as a tileable normal map. It only has to wobble the reflections. */
export function peelNormalTexture(scale, anisotropy) {
  const size = Math.round(256 * scale);
  const height = heightCanvas(size, (u, v) => 0.7 * tileFbm2(u, v, 3, 2, 11) + 0.3 * tileFbm2(u, v, 14, 2, 5));
  return canvasTexture(heightToNormal(height, 1.4), { srgb: false, wrap: true, anisotropy: Math.min(4, anisotropy) });
}

/** Tileable grey noise: breaks up the edge of the condensation on the window. */
export function grainTexture(scale) {
  const size = Math.round(128 * scale);
  return canvasTexture(heightCanvas(size, (u, v) => tileFbm2(u, v, 4, 4, 23)), { srgb: false, wrap: true, anisotropy: 1 });
}

/**
 * The perforated screen: white sheet, black holes on a hexagonal pitch, one tile of 8 x 18 holes.
 * The tile is a power of two each way (256 x 512): every mip level is then an exact 2 x 2 average,
 * where a 256 x 222 tile drifted a little more at each level and the screen showed horizontal bands
 * at the distances the film sees it from. 18 rows in 16 pitches makes the lattice 2.6 % taller than
 * a true hexagon, which nobody can see. Returns the texture plus the tile's size in hole pitches.
 */
export function dotScreenTexture(scale, anisotropy) {
  const pitch = Math.round(32 * scale);
  const cols = 8;
  const rows = 18; // even: a hexagonal lattice repeats every two rows
  const tall = 16; // the tile's height in pitches
  const w = pitch * cols;
  const h = pitch * tall;
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#000';
  const rowH = h / rows;
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      g.beginPath();
      g.arc((i + (j % 2 ? 0.5 : 0)) * pitch, j * rowH, pitch * 0.34, 0, Math.PI * 2);
      g.fill();
    }
  }
  const texture = canvasTexture(c, { srgb: false, wrap: true, anisotropy: Math.min(8, anisotropy) });
  return { texture, tileW: cols, tileH: tall };
}

/** Soft rounded-rectangle blob for the contact shadow under the unit. footprint = fraction of the tile the body covers. */
export function contactShadowTexture(scale, aspect, footprint) {
  const w = Math.round(256 * scale);
  const h = Math.round(w / aspect);
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, w, h);
  const bw = w * footprint.x;
  const bh = h * footprint.y;
  // draw the body far off-canvas and let only its blurred shadow land on the tile
  g.shadowColor = '#fff';
  g.shadowBlur = w * 0.07;
  g.shadowOffsetX = w * 2;
  g.fillStyle = '#fff';
  for (let pass = 0; pass < 2; pass++) {
    g.fillRect((w - bw) / 2 - w * 2, (h - bh) / 2, bw, bh);
    g.shadowBlur = w * 0.025; // second pass: a tighter, darker core right under the edges
  }
  return canvasTexture(c, { srgb: false, anisotropy: 1 });
}

// ------------------------------------------------------------------ paint ---

/** The per-vertex finish patch, shared by the enamel and the steel. */
function finishPatch(uniforms) {
  return (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = patch(
      shader.vertexShader,
      '#include <common>',
      `#include <common>
      attribute vec4 aSurf;
      attribute vec3 aGlow;
      uniform mat4 uToBody;
      varying vec4 vSurf;
      varying vec3 vGlow;
      varying vec3 vMwBody;`,
    );
    shader.vertexShader = patch(
      shader.vertexShader,
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vSurf = aSurf;
      vGlow = aGlow;
      vMwBody = ( uToBody * modelMatrix * vec4( transformed, 1.0 ) ).xyz;`,
    );

    let f = shader.fragmentShader;
    f = patch(
      f,
      '#include <common>',
      `#include <common>
      varying vec4 vSurf;
      varying vec3 vGlow;
      varying vec3 vMwBody;
      uniform float uGlow;
      uniform float uLamp;
      uniform float uRoom;
      uniform float uSun;
      uniform float uGlint;
      uniform vec3 uGlowColor;
      uniform vec3 uLampColor;
      uniform vec3 uSweep;
      uniform vec3 uAmbient;
      uniform vec3 uKeyDir;
      uniform vec4 uMouth;`,
    );
    f = patch(f, '#include <roughnessmap_fragment>', 'float roughnessFactor = vSurf.y;');
    f = patch(f, '#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.x;');
    f = patch(
      f,
      '#include <emissivemap_fragment>',
      'totalEmissiveRadiance = uGlowColor * ( vGlow.x * uGlow ) + uLampColor * ( vGlow.y * uLamp );',
    );
    f = patch(
      f,
      '#include <lights_physical_fragment>',
      `#include <lights_physical_fragment>
      #ifdef USE_CLEARCOAT
        material.clearcoat *= vSurf.z;
      #endif`,
    );

    // Inside the cavity the room's key comes in through the mouth only (uSun says how far the door lets
    // it): where the ray toward the key crosses the mouth's plane decides, with a penumbra that widens with
    // the distance travelled, as under a big window. The shadow map cannot do this alone: the film stands
    // the oven beyond the key's shadow frustum, where every lookup says lit, and the key shone through the
    // housing on to the back wall in a hard-edged wedge. The map now only adds what stands inside the open
    // mouth (the mug's shadow), away from its edges. No shadow map gives the same light. The oven lamp is
    // left alone.
    // MW_GLINT (steel): the metal's own highlight from the key, scaled by uGlint. The gloss studio
    // already holds the day window, but not the 10 pm lamp, so the stage's lamp warmth brings it in.
    const info = 'getDirectionalLightInfo( directionalLight, directLight );';
    let lights = patch(
      THREE.ShaderChunk.lights_fragment_begin,
      'IncidentLight directLight;',
      `IncidentLight directLight;
      float mwRun = max( uMouth.w - vMwBody.z, 0.0 ) / max( uKeyDir.z, 0.05 );
      vec2 mwHit = vMwBody.xy + uKeyDir.xy * mwRun;
      float mwOpen = min( uMouth.x - abs( mwHit.x ), min( mwHit.y - uMouth.y, uMouth.z - mwHit.y ) );
      float mwPen = 0.015 + 0.2 * mwRun;
      float mwAperture = smoothstep( - mwPen, mwPen, mwOpen ) * step( 0.0, uKeyDir.z );
      float mwUseMap = mix( 1.0, smoothstep( 0.04, 0.12, mwOpen - mwPen ), vGlow.z );`,
    );
    lights = patch(
      lights,
      info,
      `${info}
      directLight.color *= mix( 1.0, uSun * mwAperture, vGlow.z );
      #ifdef MW_GLINT
        directLight.color *= mix( 1.0, uGlint, vSurf.x );
      #endif`,
    );
    const shadowFrom = 'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ]';
    const shadowTo = 'vDirectionalShadowCoord[ i ] ) : 1.0;';
    lights = patch(lights, shadowFrom, `directLight.color *= mix( 1.0, ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ]`);
    lights = patch(lights, shadowTo, 'vDirectionalShadowCoord[ i ] ) : 1.0, mwUseMap );');
    f = patch(f, '#include <lights_fragment_begin>', lights);

    // MW_SWEEP (enamel): the studio map is a room, grey walls over a page-coloured floor, but a product
    // shot stands on a sweep. Whatever the gloss mirrors low down behind the unit (the top and the
    // ledges from a low camera) is the page curving up, at the floor's own horizon level (uSweep), not
    // a grey wall. Not inside the cavity, which only ever mirrors itself.
    const ibl = 'clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness );';
    const maps = patch(
      THREE.ShaderChunk.lights_fragment_maps,
      ibl,
      `${ibl}
      #ifdef MW_SWEEP
        vec3 mwR = reflect( - geometryViewDir, geometryClearcoatNormal );
        float mwRise = dot( mwR, ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
        float mwBehind = smoothstep( -0.2, 0.35, - mwR.z ) * smoothstep( -0.12, 0.04, mwRise ) *
          ( 1.0 - smoothstep( 0.42, 0.77, mwRise ) ) * ( 1.0 - vGlow.z );
        radiance = mix( radiance, uSweep, mwBehind );
        clearcoatRadiance = mix( clearcoatRadiance, uSweep, mwBehind );
      #endif`,
    );
    f = patch(f, '#include <lights_fragment_maps>', maps);
    f = patch(
      f,
      '#include <aomap_fragment>',
      `float mwOcclusion = vSurf.w * mix( 1.0, uRoom, vGlow.z );
      // outside the cavity the room's ambient takes the colour of the lamp that lights the room
      vec3 mwRoom = mwOcclusion * mix( uAmbient, vec3( 1.0 ), vGlow.z );
      reflectedLight.indirectDiffuse *= mwRoom;
      reflectedLight.indirectSpecular *= mwRoom;
      #ifdef USE_CLEARCOAT
        clearcoatSpecularIndirect *= mwRoom;
      #endif`,
    );
    shader.fragmentShader = f;
  };
}

/**
 * Enamel, rubber, print and the lit cavity: one clear-coated physical material.
 * uniforms (shared with the steel):
 *  uGlow   oven lamp level (bounce light baked per vertex in aGlow.x)
 *  uLamp   indicator lamp level (aGlow.y)
 *  uRoom   how much of the room's ambient light reaches the inside of the cavity (door shut: little)
 *  uSun    how much of the room's shadow-casting light does (it comes in through the doorway)
 *  uGlint  steel only: how much of the key's highlight the metal shows (the night lamp's warmth)
 *  uSweep  enamel only: radiance of the page behind the unit, as its gloss sees it
 *  uAmbient tint of the room's ambient light outside the cavity: white by day, the lamp's colour at night
 *  uToBody  world -> the microwave's own space (the caller keeps it current)
 *  uKeyDir  toward the stage's key light, in the microwave's own space
 *  uMouth   the opening the key reaches the cavity by: half width, bottom, top, and the z of its plane
 */
export function createPaintMaterial({ peel }) {
  const uniforms = {
    uGlow: { value: 0 },
    uLamp: { value: 0 },
    uRoom: { value: 1 },
    uSun: { value: 1 },
    uGlint: { value: 0 },
    uGlowColor: { value: new THREE.Color(LAMP_WARM) },
    uLampColor: { value: new THREE.Color('#FF8126') },
    uSweep: { value: new THREE.Color() },
    uAmbient: { value: new THREE.Color(1, 1, 1) },
    uToBody: { value: new THREE.Matrix4() },
    uKeyDir: { value: new THREE.Vector3(0, 1, 0) },
    uMouth: { value: new THREE.Vector4() },
  };
  const material = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 1,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.1,
    normalMap: peel,
    normalScale: new THREE.Vector2(0.05, 0.05),
    clearcoatNormalMap: peel,
    clearcoatNormalScale: new THREE.Vector2(0.03, 0.03),
  });
  material.name = 'microwavePaint';
  material.defines.MW_SWEEP = '';
  material.onBeforeCompile = finishPatch(uniforms);
  material.customProgramCacheKey = () => 'microwave-paint-v6';
  return { material, uniforms };
}

/**
 * Polished and knurled steel (frame, handle, dial, trim, feet): the same per-vertex patch with no
 * clear coat, reflecting the stage's dark gloss studio, which is what makes metal read as metal
 * against cream enamel. Direct lights keep their highlight here: the oven lamp glints on the chrome
 * round the window, the key on the metal only as far as uGlint lets it. Besides metal only the
 * pointer inlaid in the dial goes here (it turns with it): the gloss studio lights diffuse too.
 */
export function createSteelMaterial(uniforms) {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 1, metalness: 1 });
  material.name = 'microwaveSteel';
  material.defines.KEEP_DIRECT_SPECULAR = ''; // the stage's switch: direct lights keep their highlight
  material.defines.MW_GLINT = '';
  material.onBeforeCompile = finishPatch(uniforms);
  material.customProgramCacheKey = () => 'microwave-steel-v4';
  return applyGloss(material, STEEL_GLOSS);
}

// ------------------------------------------------------------------ glass ---

// Alpha blending would fade a pane's reflections along with its tint. Composite by hand instead:
// the tint is covered by alpha, reflections and glow are added on top at full strength, and the
// alpha is raised just enough where they are bright so they also hide what is behind them.
const GLASS_COMPOSITE = `
  float mwGlint = dot( totalSpecular + totalEmissiveRadiance, vec3( 0.2126, 0.7152, 0.0722 ) );
  float mwCover = clamp( diffuseColor.a + ( 1.0 - diffuseColor.a ) * mwGlint, 0.0, 1.0 );
  outgoingLight = ( totalDiffuse * diffuseColor.a + totalSpecular + totalEmissiveRadiance ) / max( mwCover, 1e-3 );
  diffuseColor.a = mwCover;
  #include <opaque_fragment>`;

/**
 * The door window. size = { w, h } of the pane in scene units; mouth = { hw, y0, y1, z } is the
 * cavity's front opening in the microwave's own space.
 * uniforms:
 *  uSee     0 = lamp off: dark glass. 1 = lamp on: the eye adapts and sees through the screen.
 *  uWarm    lamp level, for the warm veil on the screen and the back-lit condensation
 *  uFog     condensation, 0..1
 *  uToBody  world -> microwave space (the caller keeps it current)
 */
export function createScreenMaterial({ dots, grain, size, mouth }) {
  const uniforms = {
    uSee: { value: 0 },
    uWarm: { value: 0 },
    uFog: { value: 0 },
    uSize: { value: new THREE.Vector2(size.w, size.h) },
    uGrain: { value: grain },
    uWarmColor: { value: new THREE.Color(LAMP_WARM) },
    uToBody: { value: new THREE.Matrix4() },
    uMouth: { value: new THREE.Vector4(mouth.hw, mouth.y0, mouth.y1, mouth.z) },
  };
  const material = new THREE.MeshPhysicalMaterial({
    color: '#0D0907',
    roughness: 0.07,
    metalness: 0,
    ior: 1.62,
    transparent: true,
    alphaMap: dots,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    depthWrite: false,
  });
  material.name = 'microwaveScreen';
  material.defines.USE_UV = '';

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = patch(
      shader.vertexShader,
      '#include <common>',
      `#include <common>
      uniform mat4 uToBody;
      varying vec3 vBodyPos;`,
    );
    shader.vertexShader = patch(
      shader.vertexShader,
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vBodyPos = ( uToBody * modelMatrix * vec4( position, 1.0 ) ).xyz;`,
    );

    let f = shader.fragmentShader;
    f = patch(
      f,
      '#include <common>',
      `#include <common>
      uniform float uSee;
      uniform float uWarm;
      uniform float uFog;
      uniform vec2 uSize;
      uniform sampler2D uGrain;
      uniform vec3 uWarmColor;
      uniform mat4 uToBody;
      uniform vec4 uMouth;
      varying vec3 vBodyPos;`,
    );
    f = patch(
      f,
      '#include <alphamap_fragment>',
      `// Is the lit cavity what lies behind this bit of glass? Follow the eye's ray on to the plane of
      // the cavity mouth. A pane that has swung clear of the oven shows the room, and stays dark.
      vec3 mwEye = ( uToBody * vec4( cameraPosition, 1.0 ) ).xyz;
      vec3 mwRay = vBodyPos - mwEye;
      vec2 mwHit = mwEye.xy + mwRay.xy * ( ( uMouth.w - mwEye.z ) / min( mwRay.z, -1e-4 ) );
      float mwPortal = smoothstep( -0.03, 0.05, min( uMouth.x - abs( mwHit.x ), min( mwHit.y - uMouth.y, uMouth.z - mwHit.y ) ) );
      float mwSee = uSee * mwPortal;

      // 1 on the metal between the holes, 0 in a hole (mipmaps turn it into an even grey veil at a distance)
      float mwScreen = texture2D( alphaMap, vAlphaMapUv ).g;
      float mwAlpha = mix( mix( 0.93, 0.03, mwSee ), mix( 0.975, 0.44, mwSee ), mwScreen );

      // Condensation on the inside of the pane, behind the screen: a milky film that creeps in from
      // the frame, corners first, with a soft cloudy front. Only the holes show it, so it stays soft.
      // The fronts are superellipses: rounded all the way in, with none of the diagonal creases an
      // inset rectangle grows at its corners.
      vec2 mwP = ( vUv - 0.5 ) * uSize;
      vec2 mwN = abs( mwP ) / ( 0.5 * uSize ); // 0 in the middle, 1 at the frame
      float mwRim = pow( pow( mwN.x, 4.0 ) + pow( mwN.y, 4.0 ), 0.25 );
      float mwCloud = texture2D( uGrain, mwP * 0.25 ).g;
      float mwBeads = texture2D( uGrain, mwP * 7.3 + 0.37 ).g;
      float mwEdge = 1.0 - 1.2 * pow( uFog, 1.25 ); // how far in the front has crept: slowly at first, so a light fog leaves the middle clear
      float mwMist = smoothstep( mwEdge - 0.22, mwEdge + 0.12, mwRim + 0.16 * ( mwCloud - 0.5 ) + 0.04 * ( mwBeads - 0.5 ) );
      // the first mist is thin, and thickens as it spreads
      float mwThick = smoothstep( 0.0, 0.08, uFog ) * mix( 0.35, 1.0, smoothstep( 0.05, 0.5, uFog ) );
      float mwFilm = mwThick * mwMist * ( 0.84 + 0.1 * mwCloud + 0.08 * mwBeads );

      // Late in the fog a few drops grow heavy and slide down, each wiping a clear run that mists over
      // again higher up. One candidate per lane, each with its own start, length and wander. The run is
      // widest just behind the drop, and the drop is a tiny lens with the lamp caught low in it.
      float mwLane = mwP.x * 4.0 + 0.5;
      float mwId = floor( mwLane );
      float mwH1 = fract( sin( mwId * 127.1 + 11.3 ) * 43758.5453 );
      float mwH2 = fract( sin( mwId * 269.5 + 3.7 ) * 43758.5453 );
      float mwRun = clamp( ( uFog - 0.55 - 0.3 * mwH1 ) * 3.0, 0.0, 1.0 ) * ( 0.3 + 0.6 * mwH2 ) * uSize.y;
      float mwTop = 0.5 * uSize.y - 0.1 - 0.25 * mwH2;
      float mwHead = mwTop - mwRun;
      float mwDx = ( fract( mwLane ) - 0.5 - 0.4 * ( mwH1 - 0.5 ) ) / 4.0
        + 0.006 * sin( mwP.y * 9.0 + mwH1 * 6.28 ) + 0.002 * sin( mwP.y * 31.0 + mwH2 * 6.28 );
      float mwOn = step( 0.55, mwH2 ) * step( 1e-3, mwRun );
      float mwFresh = 1.0 - smoothstep( mwHead, mwHead + max( mwRun, 1e-3 ), mwP.y );
      float mwWide = mix( 0.012, 0.024, mwFresh );
      float mwTrack = smoothstep( mwHead, mwHead + 0.04, mwP.y ) * ( 1.0 - smoothstep( mwTop - 0.12, mwTop, mwP.y ) )
        * ( 1.0 - smoothstep( mwWide, mwWide + 0.016, abs( mwDx ) ) );
      vec2 mwBead = vec2( mwDx, ( mwP.y - mwHead - 0.024 ) * 0.85 );
      float mwDrop = 1.0 - smoothstep( 0.026, 0.034, length( mwBead ) );
      float mwSpark = mwOn * ( 1.0 - smoothstep( 0.003, 0.011, length( mwBead + vec2( 0.006, 0.01 ) ) ) );
      mwFilm *= 1.0 - mwOn * max( mwTrack * mix( 0.3, 0.75, mwFresh ), 0.85 * mwDrop );
      // Against the lit cavity the film hides what is behind it and glows about as bright as the cavity it
      // diffuses (any brighter and a clear patch in it reads as a dark stain); on dark glass it only catches
      // the room's light through the holes, dimmed by the tinted outer pane.
      float mwBack = mwFilm * 0.86 * ( 1.0 - mwAlpha );
      float mwFront = mwFilm * 0.2 * ( 1.0 - mwScreen ) * ( 1.0 - mwSee ) * mwAlpha;
      diffuseColor.a = mwAlpha + mwBack;
      diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.4, 0.37, 0.33 ), ( mwBack + mwFront ) / max( diffuseColor.a, 1e-3 ) );

      // lamp light caught by the screen itself, and by the mist behind it (a diffuser: it scatters the
      // lamp and the cream walls together, so it glows a paler warm than the lamp itself)
      totalEmissiveRadiance += mix( uWarmColor, vec3( 1.0, 0.86, 0.7 ), 0.3 * mwBack ) * ( uWarm * mwPortal ) * ( 0.03 + 0.34 * mwBack + 1.2 * mwSpark );`,
    );
    f = patch(
      f,
      '#include <aomap_fragment>',
      `#ifdef USE_ENVMAP
        // Window light on the pane: slanted soft bars, fixed in the room, so they slide across
        // the glass as the camera moves or the door swings. They dim with the room (envMapIntensity).
        vec3 mwR = normalize( ( vec4( reflect( - geometryViewDir, geometryNormal ), 0.0 ) * viewMatrix ).xyz );
        float mwT = fract( ( atan( mwR.x, abs( mwR.z ) ) * 0.82 + mwR.y * 0.57 ) / 0.21 + 0.18 );
        float mwBars = smoothstep( 0.0, 0.16, mwT ) * ( 1.0 - smoothstep( 0.34, 0.5, mwT ) )
          + 0.6 * smoothstep( 0.6, 0.66, mwT ) * ( 1.0 - smoothstep( 0.72, 0.78, mwT ) );
        float mwNV = saturate( dot( geometryNormal, geometryViewDir ) );
        reflectedLight.indirectSpecular += vec3( 1.0, 0.95, 0.88 ) * ( mwBars * 1.7 * envMapIntensity )
          * F_Schlick( material.specularColor, material.specularF90, mwNV );
      #endif`,
    );
    f = patch(f, '#include <opaque_fragment>', GLASS_COMPOSITE);
    shader.fragmentShader = f;
  };
  material.customProgramCacheKey = () => 'microwave-screen-v9';
  return { material, uniforms };
}

/**
 * The glass turntable. It shares the paint's uRoom and uGlow uniforms: inside the shut cavity it must
 * not mirror the studio, and with the lamp on its grazing sheen is the lit back wall.
 */
export function createTrayMaterial(paintUniforms) {
  const uniforms = {
    uRoom: paintUniforms.uRoom,
    uGlow: paintUniforms.uGlow,
    uGlowColor: paintUniforms.uGlowColor,
  };
  const material = new THREE.MeshPhysicalMaterial({
    color: '#EEF1EA',
    roughness: 0.05,
    metalness: 0,
    ior: 1.5,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
  });
  material.name = 'microwaveTray';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    let f = shader.fragmentShader;
    f = patch(
      f,
      '#include <common>',
      `#include <common>
      uniform float uRoom;
      uniform float uGlow;
      uniform vec3 uGlowColor;`,
    );
    f = patch(
      f,
      '#include <aomap_fragment>',
      `reflectedLight.indirectDiffuse *= uRoom;
      reflectedLight.indirectSpecular *= uRoom;
      float mwGraze = pow( 1.0 - saturate( dot( geometryNormal, geometryViewDir ) ), 4.0 );
      reflectedLight.indirectSpecular += uGlowColor * ( uGlow * 0.5 * mwGraze );`,
    );
    f = patch(f, '#include <opaque_fragment>', GLASS_COMPOSITE);
    shader.fragmentShader = f;
  };
  material.customProgramCacheKey = () => 'microwave-tray-v1';
  return { material, uniforms };
}

// ------------------------------------------------------------------ spill ---

/**
 * Light that leaves the oven: the warm pool it throws on the counter and the halo round the indicator
 * lamp. Purely additive and it leaves the canvas alpha alone, so over the page it reads as page + light.
 * Geometry: quads with uv, aTint (colour at full strength, display-referred) and aDrive (x: follows
 * uPool and is shaped as a pool running away along v; y: follows uLamp and is a round halo).
 */
export function createSpillMaterial() {
  const uniforms = { uPool: { value: 0 }, uLamp: { value: 0 } };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec3 aTint;
      attribute vec2 aDrive;
      uniform float uPool;
      uniform float uLamp;
      varying vec2 vUv;
      varying vec3 vTint;
      varying float vPool;
      void main() {
        vUv = uv;
        vTint = aTint * ( aDrive.x * uPool + aDrive.y * uLamp );
        vPool = aDrive.x;
        gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vTint;
      varying float vPool;
      void main() {
        vec2 c = vUv - 0.5;
        float halo = pow( max( 1.0 - length( c ) * 2.0, 0.0 ), 2.2 );
        float width = 0.17 + 0.3 * vUv.y;
        float pool = exp( - c.x * c.x / ( width * width ) ) * exp( - vUv.y * 3.2 )
          * smoothstep( 0.0, 0.05, vUv.y ) * ( 1.0 - smoothstep( 0.7, 1.0, vUv.y ) ) * ( 1.0 - smoothstep( 0.36, 0.5, abs( c.x ) ) );
        // a little noise hides 8-bit banding in the long, dark falloff
        float grain = fract( sin( dot( gl_FragCoord.xy, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5;
        gl_FragColor = vec4( max( vTint * mix( halo, pool, step( 0.5, vPool ) ) + grain / 255.0, 0.0 ), 0.0 );
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
  material.name = 'microwaveSpill';
  return { material, uniforms };
}
