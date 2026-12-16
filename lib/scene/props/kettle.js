// The gooseneck pour-over kettle: polished stainless, walnut knob and grip.
//
// Origin: centre of the base, on the table. Spout toward -X, handle toward +X.
// Dimensions come from dims.js (KETTLE).

import * as THREE from '../three.js';
import { PALETTE, woodMaterial, blobShadowMaterial } from '../core/materials.js';
import { makeCanvas, canvasTexture } from '../core/textures.js';
import { clamp, hash2, lerp, smoothstep, mulberry32, DEG } from '../core/math.js';
import { KETTLE } from './dims.js';
import { buildKettle } from './kettle.geo.js';
import { polishedSteel, finite, disposeSteelware } from './steelware.steel.js';

const POUR_ANGLE = 32 * DEG;

/**
 * Walnut drawn along U: long straight grain, darker figure bands, short open pores. Tiles both ways.
 * The colours are what oiled walnut looks like under the stage's calibrated light (an albedo is the colour you see).
 */
function walnutCanvas(size) {
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  const rand = mulberry32(1107);
  g.fillStyle = '#6B4631';
  g.fillRect(0, 0, size, size);

  const stroke = (y0, amp, waves, phase, width, style) => {
    g.strokeStyle = style;
    g.lineWidth = width;
    for (const wrap of [-size, 0, size]) {
      g.beginPath();
      for (let i = 0; i <= 32; i++) {
        const x = (i / 32) * size;
        const y = y0 + wrap + amp * Math.sin((i / 32) * Math.PI * 2 * waves + phase);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
  };
  const px = size / 512;
  for (let i = 0; i < 22; i++) {
    const dark = rand() < 0.7;
    stroke(rand() * size, (2 + rand() * 8) * px, 1 + Math.floor(rand() * 2), rand() * 6.3, (8 + rand() * 40) * px, dark ? `rgba(44,25,15,${0.1 + rand() * 0.18})` : `rgba(156,112,76,${0.06 + rand() * 0.1})`);
  }
  for (let i = 0; i < 260; i++) {
    const dark = rand() < 0.75;
    stroke(rand() * size, (1 + rand() * 4) * px, 1 + Math.floor(rand() * 3), rand() * 6.3, (0.5 + rand() * 1.6) * px, dark ? `rgba(38,21,12,${0.12 + rand() * 0.26})` : `rgba(170,124,86,${0.06 + rand() * 0.12})`);
  }
  g.strokeStyle = 'rgba(26,14,8,0.5)';
  g.lineWidth = px;
  for (let i = 0; i < 900; i++) {
    const x = rand() * size;
    const y = rand() * size;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (3 + rand() * 12) * px, y + (rand() - 0.5) * px);
    g.stroke();
  }
  return c;
}

/**
 * Contact shadow, as an alphaMap (three reads its green channel: white = full shade, on black).
 * Dense under the base ring (64 % of the radius), a tight dark edge at the foot, gone a short way outside.
 */
function contactCanvas(size) {
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  const image = g.createImageData(size, size);
  const foot = 0.64;
  let p = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot((x + 0.5) / size - 0.5, (y + 0.5) / size - 0.5) * 2;
      const out = Math.max(0, r - foot);
      const shade = (0.82 + 0.18 * smoothstep(foot - 0.25, foot, r)) * Math.exp(-((out / 0.11) ** 1.4)) * (1 - smoothstep(0.9, 1, r));
      const value = clamp(shade * 255 + (hash2(x, y, 211) - 0.5) * 3, 0, 255); // +-1.5/255 so the tail does not band
      image.data[p++] = value;
      image.data[p++] = value;
      image.data[p++] = value;
      image.data[p++] = 255;
    }
  }
  g.putImageData(image, 0, 0);
  return c;
}

export function create(ctx) {
  const group = new THREE.Group();
  group.name = 'kettle';
  const texScale = ctx.quality.textureScale;
  const anisotropy = Math.min(8, ctx.maxAnisotropy || 1);

  const parts = buildKettle();

  // Everything that tips with the pour lives under `body`.
  const body = new THREE.Group();
  group.add(body);

  // the baked vertex shade darkens the reflection where the kettle would mirror itself
  const steel = polishedSteel({ roughness: 0.07, vertexColors: true, stage: ctx.stage });
  const steelMesh = new THREE.Mesh(parts.steel, steel.material);
  steelMesh.castShadow = true;
  steelMesh.receiveShadow = true;
  body.add(steelMesh);

  const walnut = canvasTexture(walnutCanvas(512 * texScale), { srgb: true, wrap: true, anisotropy });
  const wood = woodMaterial({ color: new THREE.Color('#ffffff'), map: walnut, roughness: 0.46 });
  const woodMesh = new THREE.Mesh(parts.wood, wood);
  woodMesh.castShadow = true;
  woodMesh.receiveShadow = true;
  body.add(woodMesh);

  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    blobShadowMaterial(canvasTexture(contactCanvas(Math.round(128 * texScale)), { srgb: false, anisotropy: 1 }), 0),
  );
  contact.scale.setScalar((KETTLE.bodyRadius * 2) / 0.64);
  contact.position.y = 0.004;
  contact.renderOrder = -5;
  group.add(contact);
  // an alpha-blended shade needs its own tint per backdrop: PALETTE.blob at 0.5 on kraft, blobWalnut at 0.55 on walnut
  const tintKraft = new THREE.Color(PALETTE.blob);
  const tintWalnut = new THREE.Color(PALETTE.blobWalnut);
  const light = ctx.stage && ctx.stage.light;

  // Water leaves here: local -Y runs along the last bit of the spout.
  const spout = new THREE.Object3D();
  spout.position.fromArray(parts.tip.position);
  spout.rotation.z = Math.atan2(parts.tip.direction[0], -parts.tip.direction[1]);
  body.add(spout);

  const [gx, gy] = parts.grip; // the pour pivots where a hand would hold it

  const params = {
    tilt: 0, // 0 upright .. 1 tipped ~32 degrees toward the spout (-0.2 .. 1.15 accepted for anticipation and overshoot)
    shadow: 1, // contact blob opacity 0..1
  };

  return {
    group,
    params,
    anchors: { spout },
    update(time) {
      const t = finite(time, 0);
      const tilt = clamp(finite(params.tilt, 0), -0.2, 1.15);
      const pour = smoothstep(0, 1, tilt);
      // a held kettle is never perfectly still: a slow breath in the wrist, only while pouring
      const life = pour * (Math.sin(t * 1.7) * 0.6 + Math.sin(t * 2.9 + 1.3) * 0.4);
      const angle = tilt * POUR_ANGLE + life * 0.35 * DEG;

      // The wrist rolls about the grip while the arm does the rest: it lifts early (the weight comes
      // off the table first) and reaches forward late, so the tip dips and travels toward the cup.
      const lift = 0.32 * (1 - (1 - tilt) * (1 - tilt));
      const reach = -0.4 * Math.sign(tilt) * Math.abs(tilt) ** 1.5;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      body.rotation.z = angle;
      body.position.set(gx - (c * gx - s * gy) + reach, gy - (s * gx + c * gy) + lift + life * 0.003, 0);

      // the blob only makes sense while the base is on the table
      const backdrop = light ? clamp(light.backdrop || 0) : 0;
      const blob = lerp(0.5, 0.55, backdrop) * clamp(finite(params.shadow, 1)) * (1 - smoothstep(0.02, 0.3, Math.abs(tilt)));
      contact.material.color.copy(tintKraft).lerp(tintWalnut, backdrop);
      contact.material.opacity = blob;
      contact.visible = blob > 0.002;

      steel.update();
    },
    dispose() {
      disposeSteelware(group);
    },
  };
}
