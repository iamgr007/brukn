// The dinner fork: polished stainless, and a coat of glossy chocolate on the tines when it has been
// in the batter or the cake.
//
// Origin: the centre of the four tine tips. The handle runs along +Y; the food side (the concave
// face of the head) faces +Z. Dimensions come from dims.js (FORK); geometry from fork.geo.js.

import * as THREE from '../three.js';
import { moltenMaterial } from '../core/materials.js';
import { clamp, smoothstep } from '../core/math.js';
import { buildFork, Drip } from './fork.geo.js';
import { polishedSteel, finite, disposeSteelware } from './steelware.steel.js';

// The drops forming on the points: which tine, how big the bulb gets, how far it hangs, its pulse.
const DRIPS = [
  { tine: 1, bulb: 0.0125, reach: 1.9, phase: 0.4 },
  { tine: 3, bulb: 0.0095, reach: 1.3, phase: 2.1 },
];
const LIMIT = Math.cos(65 * (Math.PI / 180)); // a drop never swings further than this from its tine
const DOWN = new THREE.Vector3(0, -1, 0);

export function create(ctx) {
  const group = new THREE.Group();
  group.name = 'fork';

  const parts = buildFork();

  // a touch softer than the kettle: cutlery is polished, then handled
  const polish = polishedSteel({ roughness: 0.12, stage: ctx && ctx.stage });
  const steel = new THREE.Mesh(parts.steel, polish.material);
  steel.castShadow = true;
  steel.receiveShadow = true;
  group.add(steel);

  // the rig's molten chocolate (a visibly brown body in the gloss studio), a little wetter
  const chocolate = moltenMaterial({ roughness: 0.12, clearcoatRoughness: 0.04 });
  const coat = new THREE.Mesh(parts.coat.geometry, chocolate);
  coat.castShadow = true;
  coat.receiveShadow = true;
  group.add(coat);

  const drips = DRIPS.map((spec) => {
    const drip = new Drip();
    const mesh = new THREE.Mesh(drip.geometry, chocolate);
    mesh.castShadow = true;
    mesh.position.fromArray(parts.coat.tips[spec.tine]);
    mesh.frustumCulled = false; // it changes shape every frame; it is tiny and always next to the tines
    group.add(mesh);
    return { ...spec, drip, mesh };
  });

  const params = {
    coat: 0, // 0..1: chocolate on the lower two-thirds of the tines; it climbs from the points, drips form near 1
  };

  let posed = -1;
  const q = new THREE.Quaternion();
  const down = new THREE.Vector3();
  const side = new THREE.Vector3();

  return {
    group,
    params,
    anchors: {},
    update(time) {
      const t = finite(time, 0);
      const amount = clamp(finite(params.coat, 0));
      if (amount !== posed) {
        parts.coat.pose(amount);
        posed = amount;
      }
      coat.visible = amount > 0.001;

      // Drops hang toward the floor whatever the fork is doing, but never further than LIMIT from the tine.
      group.getWorldQuaternion(q);
      down.copy(DOWN).applyQuaternion(q.invert());
      const along = -down.y; // cosine between world-down and the tine's own -Y
      if (along < LIMIT) {
        side.set(down.x, 0, down.z);
        if (side.lengthSq() < 1e-8) side.set(1, 0, 0);
        side.normalize().multiplyScalar(Math.sqrt(1 - LIMIT * LIMIT));
        down.set(side.x, -LIMIT, side.z);
      }
      const grow = smoothstep(0.55, 1, amount);
      for (let i = 0; i < drips.length; i++) {
        const d = drips[i];
        d.mesh.visible = grow > 0.002;
        if (!d.mesh.visible) continue;
        // a slow pulse, as if it is about to let go
        const pulse = 1 + 0.07 * grow * (0.5 + 0.5 * Math.sin(t * 0.8 + d.phase));
        const bulb = d.bulb * (0.45 + 0.55 * grow);
        d.drip.shape(bulb * (1.15 + d.reach * grow * grow) * pulse, bulb);
        d.mesh.quaternion.setFromUnitVectors(DOWN, down);
      }

      polish.update();
    },
    dispose() {
      disposeSteelware(group);
    },
  };
}
