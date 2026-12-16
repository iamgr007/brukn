// The mug: the visitor's own mug, so a plain cream stoneware mug with no branding.
// It is the one object that never leaves the screen.
//
// Origin: centre of the base. Handle toward +X. Dimensions come from dims.js so
// the contents (powder, batter, cake) fit the inside exactly.
//
// Two draw calls: the mug (body and handle are one mesh, see mug.geo.js, with one
// glaze material, see mug.glaze.js) and a soft contact shadow on the table.

import * as THREE from '../three.js';
import { PALETTE, blobShadowMaterial } from '../core/materials.js';
import { makeCanvas, canvasTexture } from '../core/textures.js';
import { clamp, hash2, lerp, smoothstep } from '../core/math.js';
import { MUG } from './dims.js';
import { mugGeometry } from './mug.geo.js';
import { glazeMaterial } from './mug.glaze.js';

const BLOB_HALF = 1; // half the size of the shadow quad: the skirt is gone well before its edge
const CORE = 0.5; // strength of the tight contact shade around the foot
const SKIRT = 0.32; // strength of the wide soft shade (the room's light the body hides from the table)
// An alpha-blended shade needs a tint per backdrop (one lighter than the page behind it glows):
// cross-faded with stage.light.backdrop, 0 kraft .. 1 walnut.
const TINT_KRAFT = new THREE.Color(PALETTE.blob);
const TINT_WALNUT = new THREE.Color(PALETTE.blobWalnut);
const WALNUT_GAIN = 1.1; // the walnut tint is laid on a little thicker (0.55 against 0.5)

function patch(src, anchor, replacement) {
  if (!src.includes(anchor)) throw new Error(`mug shadow: shader anchor not found: ${anchor}`);
  return src.replace(anchor, replacement);
}

/**
 * Soft shade under the base, independent of the shadow maps so the mug is grounded on every
 * quality tier. Two profiles share one texture: green is the tight contact core around the foot
 * ring, red the wide skirt plus a faint lobe under the handle. Lifting off the table loses the
 * core first; the skirt spreads and fades after it.
 */
function contactShadow(textureScale) {
  const size = Math.round(256 * textureScale);
  const canvas = makeCanvas(size);
  const g = canvas.getContext('2d');
  const image = g.createImageData(size, size);
  const foot = MUG.rFoot;
  let p = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = ((x + 0.5) / size - 0.5) * 2 * BLOB_HALF; // +X: the handle side
      const v = ((y + 0.5) / size - 0.5) * 2 * BLOB_HALF;
      const r = Math.hypot(u, v);
      const out = Math.max(0, r - foot);
      const edge = 1 - smoothstep(0.72, 0.98, r);
      const core = Math.exp(-Math.pow(out / 0.075, 1.25)) * edge;
      const handle = 0.22 * Math.exp(-((u - 0.6) ** 2) / 0.035 - (v * v) / 0.012);
      const skirt = Math.min(1, Math.exp(-Math.pow(out / 0.3, 1.1)) + handle) * edge;
      // +-1.5/255 of noise so the long tails do not band in 8 bits
      const dither = (hash2(x, y, 517) - 0.5) * 3;
      image.data[p++] = clamp(skirt * 255 + dither, 0, 255);
      image.data[p++] = clamp(core * 255 + dither, 0, 255);
      image.data[p++] = 0;
      image.data[p++] = 255;
    }
  }
  g.putImageData(image, 0, 0);

  const material = blobShadowMaterial(canvasTexture(canvas, { srgb: false, anisotropy: 1 }), 1);
  const uniforms = { uCore: { value: CORE }, uSkirt: { value: SKIRT } };
  material.onBeforeCompile = (shader) => {
    // Faded out (a lift), the skirt is a few 8-bit levels deep and would show as rings: a fixed
    // screen-space dither of +-half a level on the page breaks them up (none where the shade is 0).
    const alpha = patch(
      THREE.ShaderChunk.alphamap_fragment,
      'diffuseColor.a *= texture2D( alphaMap, vAlphaMapUv ).g;',
      `vec2 mugShade = texture2D( alphaMap, vAlphaMapUv ).rg;
\tdiffuseColor.a *= min( 1.0, mugShade.g * uCore + mugShade.r * uSkirt );
\tfloat mugDither = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) - 0.5;
\tdiffuseColor.a = max( 0.0, diffuseColor.a + mugDither * 0.005 * smoothstep( 0.0, 0.01, diffuseColor.a ) );`,
    );
    Object.assign(shader.uniforms, uniforms);
    let fs = patch(shader.fragmentShader, '#include <common>', '#include <common>\nuniform float uCore;\nuniform float uSkirt;');
    fs = patch(fs, '#include <alphamap_fragment>', alpha);
    shader.fragmentShader = fs;
  };
  material.customProgramCacheKey = () => 'mug-contact-2';

  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(BLOB_HALF * 2, BLOB_HALF * 2).rotateX(-Math.PI / 2), material);
  mesh.position.y = 0.002;
  mesh.renderOrder = -5; // right after the stage's shadow catcher, under everything else transparent
  return { mesh, uniforms };
}

export function create(ctx) {
  const group = new THREE.Group();
  group.name = 'mug';

  const glaze = glazeMaterial();
  const geometry = mugGeometry();
  const body = new THREE.Mesh(geometry, glaze.material);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const blob = contactShadow(ctx.quality.textureScale);
  group.add(blob.mesh);
  const light = ctx.stage.light; // the rig's live light state: read, never written

  const anchors = { rim: new THREE.Object3D() }; // centre of the mouth, at the top of the rim
  anchors.rim.position.set(0, MUG.height, 0);
  group.add(anchors.rim);

  const params = {
    // 0..1, default 1: contact shadow under the base. 1 = standing on the table, 0 = gone.
    // Fade it out as the mug lifts: the tight shade at the foot goes first (by 0.45), the wide
    // soft one spreads out and thins after it, so a linear fade already reads as a lift.
    shadow: 1,
  };

  return {
    group,
    params,
    anchors,
    update() {
      const shadow = Number.isFinite(params.shadow) ? clamp(params.shadow) : 1;
      const contact = smoothstep(0.45, 1, shadow);
      const spread = lerp(1.3, 1, smoothstep(0, 1, shadow));
      const backdrop = clamp(light.backdrop);
      const gain = lerp(1, WALNUT_GAIN, backdrop);
      blob.mesh.material.color.copy(TINT_KRAFT).lerp(TINT_WALNUT, backdrop);
      blob.mesh.scale.set(spread, 1, spread);
      blob.uniforms.uCore.value = CORE * contact * gain;
      blob.uniforms.uSkirt.value = (SKIRT * Math.pow(shadow, 1.4) * gain) / spread;
      blob.mesh.visible = shadow > 0.002;
      glaze.uniforms.uShadow.value = contact;
      glaze.uniforms.uLamp.value = clamp(light.warmth);
    },
    dispose() {
      geometry.dispose();
      glaze.material.dispose();
      blob.mesh.geometry.dispose();
      blob.mesh.material.alphaMap.dispose();
      blob.mesh.material.dispose();
    },
  };
}
