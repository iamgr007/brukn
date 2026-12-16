// The stage: renderer, camera, lighting rig, environment and the shadow-catching
// ground. Shared by the real page (story.js) and the prop lab so every prop is
// judged under exactly the light it will ship with.
//
// The rig is calibrated with a matte white card (MeshStandardMaterial, white,
// roughness 1), read back in linear light. Day targets, and what this rig gives:
//   facing the key   1.2 to 1.3     (1.27, 1.20, 1.11)
//   facing up        about 1.1      (1.12, 1.06, 0.99)
//   facing camera    0.75 to 0.9    (0.79, 0.74, 0.68)
//   shadow side      0.5 to 0.56    (0.56, 0.53, 0.48)     lit : shadow about 2.3 : 1, R/B about 1.15
// Neutral tone mapping reproduces a base colour 1:1 only under unit white light, so brand colours
// stay put at these levels; cream still lands lighter than the kraft page on its lit side and
// clearly darker in shadow. About 60 % of the lit side comes from the environment, 40 % from the key.
//
// One light: a shadow-casting directional key with its specular removed (all highlights come from
// the softboxes in the environment). Every light state is uniforms only (setLight / setMood): no
// light is ever added or removed and nothing recompiles.

import * as THREE from '../three.js';
import { createStudioEnvironment } from './env.js';
import { PALETTE, bindGlossEnvironment, glossRotation, resetMaterialRegistry, setGlossLevel, setMaterialTier } from './materials.js';
import { clamp, lerp, DEG } from './math.js';

const KEY_INTENSITY = 1.6; // DirectionalLight intensity at stage.light.key = 1 (a white card facing it gets 1.6 / pi)
const KEY_DISTANCE = 12; // units from its target; constant, so the shadow camera's depth range always fits
const KEY_DAY = '#FFF6EC'; // linear (1, 0.92, 0.84): a mild warm white. Hex colours on lights act in linear
const KEY_LAMP = '#FFC48A'; // the "10 pm" lamp
const SHADOW_EXTENT = 3.2; // half-size of the key's shadow frustum: tight around the props
const CATCHER_RADIUS = 4.2;
const CATCHER_OPACITY_KRAFT = 0.3;
const CATCHER_OPACITY_WALNUT = 0.6;

// stage.light: every field setLight() accepts, and the six that setMood() drives (it never touches envRot).
const FIELDS = ['key', 'keyAz', 'keyEl', 'warmth', 'env', 'envRot', 'backdrop'];
const MOOD_FIELDS = ['key', 'keyAz', 'keyEl', 'warmth', 'env', 'backdrop'];
const DAY = { key: 1, keyAz: -42, keyEl: 48, warmth: 0, env: 1, backdrop: 0 };
// 10 pm: one warm lamp from high above, the studio turned down to a faint fill, the walnut page behind.
// Tuned by eye on walnut with a cream mug from the story's craving camera (az 12, el 16). Straight
// overhead (el 78, az +10) the lamp only grazes the mug wall and the neutral studio wins there: the mug
// reads as a grey ghost with no shadow side. Lower, from camera-left, and brighter, it lights the wall
// warm and leaves a clear shadow side and a short shadow. White card: up 1.49, 0.90, 0.50; facing the
// lamp 1.61, 0.97, 0.53; facing the camera 0.78, 0.49, 0.29; shadow side 0.15, 0.14, 0.13 (about 8 : 1).
const NIGHT = { key: 2.8, keyAz: -30, keyEl: 66, warmth: 1, env: 0.25, backdrop: 1 };

// --- Diffuse-only key ---------------------------------------------------------
// A directional light is a point at infinity: on gloss it leaves a hard pin highlight on top of
// the soft window reflection. Strip its specular lobes from the physical shader and keep its diffuse
// and its shadow; every highlight then comes from a softbox in the environment. It also saves two
// LUT fetches and a GGX evaluation per fragment. A material that wants the analytic highlight back
// (the water stream) sets material.defines.KEEP_DIRECT_SPECULAR = '' before its first render.
let keyPatched = false;

function patchDiffuseOnlyKey() {
  if (keyPatched) return;
  keyPatched = true;
  const name = 'lights_physical_pars_fragment';
  let source = THREE.ShaderChunk[name] || '';
  if (source.includes('KEEP_DIRECT_SPECULAR')) return; // patched by an earlier load of this module (hot reload)
  const lobes = [
    'reflectedLight.directSpecular += irradiance * BRDF_GGX_Multiscatter( directLight.direction, geometryViewDir, geometryNormal, material );',
    'clearcoatSpecularDirect += ccIrradiance * BRDF_GGX_Clearcoat( directLight.direction, geometryViewDir, geometryClearcoatNormal, material );',
  ];
  let missing = 0;
  for (const lobe of lobes) {
    if (source.includes(lobe)) source = source.replace(lobe, `#ifdef KEEP_DIRECT_SPECULAR\n${lobe}\n#endif`);
    else missing++;
  }
  THREE.ShaderChunk[name] = source;
  // Still renders, with pin highlights from the key: the strings moved in a three.js upgrade.
  if (missing) console.warn(`stage: ${missing} of ${lobes.length} direct-specular anchors not found in ShaderChunk.${name}; the key light keeps its specular highlight`);
}

// Here, when the module loads: before any renderer exists, so before any material can compile.
patchDiffuseOnlyKey();

// The material registry (materials.applyGloss) is shared by the whole page and driven by the newest
// live stage. Ids keep a late dispose() of an older stage (React re-mounts) from touching a newer one;
// if the driving stage goes first, the newest one still alive takes the registry back.
let stageIds = 0;
let activeId = 0;
const liveStages = []; // { id, claim }, newest last

/** The shadow catcher: invisible except for a tinted shadow that fades out before the disc (and the shadow frustum) ends. */
function createCatcher() {
  // depthWrite off: a depth-writing ground hides anything animated slightly below y = 0 and fights the contact blobs.
  // toneMapped off: the tint is exactly the colour typed.
  const material = new THREE.ShadowMaterial({ color: PALETTE.shadow, opacity: CATCHER_OPACITY_KRAFT, depthWrite: false, toneMapped: false });
  material.onBeforeCompile = (shader) => {
    const vertexAnchor = '#include <begin_vertex>';
    const fragmentAnchor = 'gl_FragColor = vec4( color, opacity * ( 1.0 - getShadowMask() ) );';
    const common = '#include <common>';
    if (!shader.vertexShader.includes(vertexAnchor) || !shader.vertexShader.includes(common) || !shader.fragmentShader.includes(fragmentAnchor) || !shader.fragmentShader.includes(common)) {
      console.warn('stage: ShadowMaterial shader changed; the shadow catcher will not fade at its edge');
      return;
    }
    // The fade is measured in the disc's own plane, so it follows the mesh if the story moves it.
    shader.vertexShader = shader.vertexShader
      .replace(common, `${common}\nvarying vec2 vCatcher;`)
      .replace(vertexAnchor, `${vertexAnchor}\n\tvCatcher = position.xy;`);
    const fade = `float catcherFade = 1.0 - smoothstep( ${(CATCHER_RADIUS * 0.55).toFixed(3)}, ${CATCHER_RADIUS.toFixed(3)}, length( vCatcher ) );`;
    shader.fragmentShader = shader.fragmentShader
      .replace(common, `${common}\nvarying vec2 vCatcher;`)
      .replace(fragmentAnchor, `${fade}\n\tgl_FragColor = vec4( color, opacity * ( 1.0 - getShadowMask() ) * catcherFade );`);
  };
  material.customProgramCacheKey = () => 'stage-catcher-1';
  // A tight disc, not a screen-filling plane: only these pixels pay for the shadow taps and the blend.
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(CATCHER_RADIUS, 48), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  mesh.renderOrder = -10;
  return mesh;
}

function markForRecompile(object) {
  if (!object.material) return;
  if (Array.isArray(object.material)) for (const material of object.material) material.needsUpdate = true;
  else object.material.needsUpdate = true;
}

export function createStage({ canvas, quality }) {
  patchDiffuseOnlyKey(); // already done at load; kept here so the order can never regress
  setMaterialTier(quality.tier);
  const id = ++stageIds;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: quality.antialias,
    alpha: true,
    powerPreference: 'high-performance',
    stencil: false,
  });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Neutral keeps brand colours close to their authored values (ACES and AgX turn cream crockery grey).
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = quality.shadows;
  renderer.shadowMap.type = THREE.PCFShadowMap; // r185: Vogel-disk PCF, softness via light.shadow.radius

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 80);
  camera.position.set(0, 2.2, 9);

  // Two baked studios: the high-key one lights the scene, the dark one is what gloss materials reflect.
  let env;
  try {
    env = createStudioEnvironment(renderer);
  } catch (err) {
    renderer.dispose();
    throw err;
  }
  scene.environment = env.texture;
  scene.environmentIntensity = 1;

  // --- Key: window light from upper camera-left, the only light and the only shadow caster ------
  // Fill, rim and top light all come from the environment, at no per-fragment cost.
  const shadowSize = quality.shadowSize || 1024;
  const key = new THREE.DirectionalLight(KEY_DAY, KEY_INTENSITY);
  key.target.position.set(0, 0.6, 0);
  key.castShadow = quality.shadows;
  key.shadow.mapSize.set(shadowSize, shadowSize);
  const shadowCamera = key.shadow.camera;
  shadowCamera.near = 2;
  shadowCamera.far = 24;
  shadowCamera.left = -SHADOW_EXTENT;
  shadowCamera.right = SHADOW_EXTENT;
  shadowCamera.top = SHADOW_EXTENT;
  shadowCamera.bottom = -SHADOW_EXTENT;
  shadowCamera.updateProjectionMatrix();
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  // shadow.radius counts texels, so it follows the map this stage really has, also when someone shrinks it
  // later (experience.js's frame-rate governor drops it to 512): the soft edge stays the calibrated one.
  // High tier: radius 5 per 1024 texels, about 3 mm. Others, and any 512 map: radius 5 on 512, about 6 mm,
  // soft window light whose stipple is too fine to see on a phone. A uniform: changing it never recompiles.
  let radiusFor = 0;
  function fitShadowRadius() {
    const texels = key.shadow.mapSize.x;
    if (texels === radiusFor) return;
    radiusFor = texels;
    key.shadow.radius = (5 * texels) / (quality.tier === 'high' && texels > 512 ? 1024 : 512);
  }
  fitShadowRadius();
  scene.add(key, key.target);

  const ground = createCatcher();
  ground.visible = quality.shadows;
  scene.add(ground);
  const catcher = ground.material;

  const size = { w: 1, h: 1, dpr: 1, aspect: 1 };
  const light = { ...DAY, envRot: 0 };
  const keyDay = new THREE.Color(KEY_DAY);
  const keyLamp = new THREE.Color(KEY_LAMP);
  const shadowKraft = new THREE.Color(PALETTE.shadow);
  const shadowWalnut = new THREE.Color(PALETTE.shadowWalnut);
  let disposed = false;
  // After a lost context the old PMREMs are already gone with it; deleting them again only logs GL warnings.
  let envLost = false;
  const onContextLost = () => {
    envLost = true;
  };
  renderer.domElement.addEventListener?.('webglcontextlost', onContextLost);

  /** Push stage.light to the scene. Uniforms and plain property writes only: nothing here recompiles or allocates. */
  function applyLight() {
    if (!(light.key >= 0 && light.key < Infinity)) light.key = 0; // also catches NaN written straight into stage.light
    if (!(light.env >= 0 && light.env < Infinity)) light.env = 0;
    if (!Number.isFinite(light.keyAz)) light.keyAz = DAY.keyAz;
    if (!Number.isFinite(light.envRot)) light.envRot = 0;
    light.keyEl = Number.isFinite(light.keyEl) ? clamp(light.keyEl, 1, 89) : DAY.keyEl;
    light.warmth = clamp(light.warmth) || 0;
    light.backdrop = clamp(light.backdrop) || 0;

    // The key stays KEY_DISTANCE from its target; the shadow camera sits at the light and looks at the
    // target, so it follows on its own.
    const az = light.keyAz * DEG;
    const el = light.keyEl * DEG;
    const t = key.target.position;
    const x = t.x + KEY_DISTANCE * Math.sin(az) * Math.cos(el);
    const y = t.y + KEY_DISTANCE * Math.sin(el);
    const z = t.z + KEY_DISTANCE * Math.cos(az) * Math.cos(el);
    if (x !== key.position.x || y !== key.position.y || z !== key.position.z) {
      key.position.set(x, y, z);
      renderer.shadowMap.needsUpdate = true; // only matters if shadowMap.autoUpdate has been turned off
    }
    key.intensity = KEY_INTENSITY * light.key;
    key.color.copy(keyDay).lerp(keyLamp, light.warmth);

    scene.environmentIntensity = light.env;
    scene.environmentRotation.y = light.envRot * DEG;
    if (activeId === id) {
      setGlossLevel(light.env);
      glossRotation.y = light.envRot * DEG;
    }

    catcher.color.copy(shadowKraft).lerp(shadowWalnut, light.backdrop);
    catcher.opacity = lerp(CATCHER_OPACITY_KRAFT, CATCHER_OPACITY_WALNUT, light.backdrop);
  }

  /** Become the stage that drives the shared gloss registry (bind its studio, push its level and rotation). */
  function claim() {
    activeId = id;
    bindGlossEnvironment(env.glossTexture, id);
    applyLight();
  }
  liveStages.push({ id, claim });
  claim();

  const stage = {
    renderer,
    scene,
    camera,
    key,
    ground,
    size,
    quality,
    /** The current light state. Read it freely (props: light.backdrop for their own tints); change it through setLight. */
    light,

    resize(w, h, dpr) {
      size.w = w;
      size.h = h;
      size.dpr = dpr;
      size.aspect = w / Math.max(1, h);
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h, false);
      camera.aspect = size.aspect;
      camera.updateProjectionMatrix();
    },

    /**
     * Merge into stage.light and apply. Every field is optional, a plain number, and free to animate per frame:
     *   key       1     key intensity, as a multiple of the calibrated 1.6
     *   keyAz   -42     key azimuth in degrees (0 = +Z towards the default camera, positive towards +X)
     *   keyEl    48     key elevation in degrees (1 to 89)
     *   warmth    0     key colour: 0 = day #FFF6EC, 1 = warm lamp #FFC48A
     *   env       1     scene.environmentIntensity, and every gloss material's level with it
     *   envRot    0     turns both studios about Y, in degrees: positive moves every softbox (and so every
     *                   reflection) towards larger azimuth, the same sense as keyAz
     *   backdrop  0     what is behind the canvas: 0 = kraft, 1 = walnut. Cross-fades the cast-shadow tint and
     *                   opacity; props read stage.light.backdrop to cross-fade their own blended tints
     */
    setLight(opts) {
      if (opts) {
        for (let i = 0; i < FIELDS.length; i++) {
          const k = FIELDS[i];
          const v = opts[k];
          if (typeof v === 'number' && Number.isFinite(v)) light[k] = v;
        }
      }
      applyLight();
    },

    /**
     * 0 = bright kraft day, 1 = "10 pm" under a warm lamp on the walnut page, interpolated in between.
     * Sets key, keyAz, keyEl, warmth, env and backdrop (not envRot); call setLight after it to override any of them.
     */
    setMood(m) {
      m = Number.isFinite(m) ? clamp(m) : 0;
      for (let i = 0; i < MOOD_FIELDS.length; i++) {
        const k = MOOD_FIELDS[i];
        light[k] = lerp(DAY[k], NIGHT[k], m);
      }
      applyLight();
    },

    /** Recompiles every material: call it once, before the first frame, never from a frame-rate governor. */
    setShadows(on) {
      on = !!on;
      renderer.shadowMap.enabled = on;
      renderer.shadowMap.needsUpdate = true;
      key.castShadow = on;
      ground.visible = on;
      scene.traverse(markForRecompile);
    },

    /** Orbit-style camera placement: azimuth/elevation in degrees around a target. */
    orbit({ az = 0, el = 12, dist = 9, target = [0, 0.8, 0], fov = camera.fov } = {}) {
      const a = az * DEG;
      const e = el * DEG;
      camera.position.set(
        target[0] + dist * Math.sin(a) * Math.cos(e),
        target[1] + dist * Math.sin(e),
        target[2] + dist * Math.cos(a) * Math.cos(e),
      );
      camera.lookAt(target[0], target[1], target[2]);
      if (fov !== camera.fov) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
    },

    render() {
      fitShadowRadius();
      renderer.render(scene, camera);
    },

    /**
     * After a restored WebGL context: the baked studios lived on the GPU, so bake both again and hand the
     * gloss materials the new one. Same sizes as before, so no shader program changes.
     */
    rebuildEnvironment() {
      if (disposed) return;
      const old = env;
      env = createStudioEnvironment(renderer);
      scene.environment = env.texture;
      if (activeId === id) bindGlossEnvironment(env.glossTexture, id);
      renderer.shadowMap.needsUpdate = true;
      if (!envLost) old.dispose();
      envLost = false;
    },

    /** Free everything, including the WebGL context itself (the canvas is thrown away after this). */
    dispose() {
      if (disposed) return;
      disposed = true;
      const at = liveStages.findIndex((s) => s.id === id);
      if (at >= 0) liveStages.splice(at, 1);
      resetMaterialRegistry(id); // this stage's gloss materials, and the shared state if this stage drives it
      if (activeId === id) {
        activeId = 0;
        if (liveStages.length) liveStages[liveStages.length - 1].claim();
      }
      renderer.domElement.removeEventListener?.('webglcontextlost', onContextLost);
      if (!envLost) env.dispose(); // after a lost context its GPU side is already gone (see rebuildEnvironment)
      ground.geometry.dispose();
      catcher.dispose();
      key.dispose(); // its shadow map
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };

  return stage;
}
