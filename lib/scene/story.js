// The film. Every prop is created once, up front, and posed each frame from the story
// position T: timeline.js says what happens when, shots.js where the camera is, and this
// file turns both into prop params, placements and light. Nothing accumulates between
// frames, so scrolling back replays the film in reverse.
//
// World: 1 unit = 10 cm, Y up, the mug's base centre is the origin, its handle points to +X,
// the camera starts in front of it (+Z).

import * as THREE from './three.js';
import { DEG, TAU, clamp, ease, lerp, seg, smoothstep } from './core/math.js';
import { createCameraRig } from './camera.js';
import { createShots } from './shots.js';
import { createRig, poseAt, introPose, INTRO_SECONDS } from './timeline.js';
import { night, pourFill, TEAR } from '../story/beats.js';
import { MUG, SACHET, MICROWAVE } from './props/dims.js';
import * as mugProp from './props/mug.js';
import * as contentsProp from './props/contents.js';
import * as cakeProp from './props/cake.js';
import * as sachetProp from './props/sachet.js';
import * as kettleProp from './props/kettle.js';
import * as forkProp from './props/fork.js';
import * as waterProp from './props/water.js';
import * as powderProp from './props/powderfall.js';
import * as steamProp from './props/steam.js';
import * as microwaveProp from './props/microwave.js';

const io = ease.inOutCubic;

// --- Where things stand -------------------------------------------------------------------
const SACHET_REST = { x: -0.9, y: 0, z: -0.72, ry: 16 }; // behind-left of the mug, turned to the camera
const SACHET_CENTRE = [-0.5, 2.05, 0.1]; // held up square to the camera for the tear (the camera frames it)
const SACHET_HELD = { x: SACHET_CENTRE[0], y: SACHET_CENTRE[1] - SACHET.height / 2, z: SACHET_CENTRE[2], ry: 0 };
const MOUTH_AT = new THREE.Vector3(-0.1, 1.62, 0.04); // where the open mouth hangs while it pours (low: the raised pack stays under the phone's heading)
const POUR_ROLL = -120; // degrees about Z: the pack rolls over to the right, mouth down over the mug
const SPOUT_AT = new THREE.Vector3(0.16, 1.5, 0.04); // the kettle's spout tip at full tilt
const KETTLE_FROM = new THREE.Vector3(3.4, 2.4, 0); // where the kettle comes from, relative to its pour position
const FORK_REACH = 3.2; // how far the fork travels along its handle as it arrives or leaves
const FORK_ROLL = 24; // degrees: the arriving fork turns about its handle as it settles; the window glint peaks near 10, while it is on screen
const STIR_HANDLE = new THREE.Vector3(0.42, 0.86, 0.3).normalize(); // the hand stays up and to the right while the tines circle
const LIFT = MICROWAVE.floorDrop; // the mug rises onto the turntable
const MW_BEHIND = -3.7; // the microwave waits behind the mug, then slides forward over it (the cavity is open at the front)
const MW_RIGHT = 7.5;
const MW_PARK = 40; // far off-screen when it is not in the film: it stays in the scene, because its lamp must never be removed

/**
 * ctx: { renderer, quality, stage, maxAnisotropy, hop? }
 * hop() is called once, at the moment the fork presses into the cake during the load-in.
 */
/**
 * How far the tear front has run from the notch along the tear line, for the sachet's `tear` param:
 * the same curve props/sachet.js poses the paper with (pose(): frontX), so the page's paper edge
 * sits on the real rip. The notch is 0.034 deep; the rip runs slow, then fast.
 */
function tearFrontOffset(tear) {
  const run = clamp((tear - 0.08) / 0.72);
  return 0.034 + 0.03 * ease.outCubic(clamp(tear / 0.08)) + (SACHET.width - 0.044) * Math.pow(run, 1.75);
}

export async function createStory(ctx) {
  const { stage } = ctx;
  const root = new THREE.Group();
  root.name = 'film';
  stage.scene.add(root);

  // --- Props ------------------------------------------------------------------------------
  const mugRig = new THREE.Group(); // the mug and everything in it: lifts onto the turntable and spins with it
  root.add(mugRig);
  const mug = mugProp.create(ctx);
  const contents = contentsProp.create(ctx);
  const cake = cakeProp.create(ctx);
  const steam = steamProp.create(ctx); // over the mug
  mugRig.add(mug.group, contents.group, cake.group, steam.group);

  const sachet = sachetProp.create(ctx);
  const kettle = kettleProp.create(ctx);
  const fork = forkProp.create(ctx);
  const water = waterProp.create(ctx);
  const powder = powderProp.create(ctx);
  const puff = steamProp.create(ctx); // the kettle's spout, then the microwave doorway
  const oven = microwaveProp.create(ctx);
  root.add(sachet.group, kettle.group, fork.group, water.group, powder.group, puff.group, oven.group);

  const props = [mug, contents, cake, steam, sachet, kettle, fork, water, powder, puff, oven];
  await Promise.all(props.map((p) => p.ready).filter(Boolean));
  // Props that ride on others: updated after followPose() has placed them.
  const followers = new Set([fork, water, powder, puff]);

  // One prop failing (a bug, a driver quirk on some phone) must not stop the film: it is reported
  // once and left out from then on.
  const broken = new Set();
  function run(p, time, dt) {
    if (broken.has(p)) return;
    try {
      p.update(time, dt);
    } catch (err) {
      broken.add(p);
      p.group.visible = false;
      console.error(`[brukn] the ${p.group.name || 'prop'} failed and is left out`, err);
    }
  }

  // --- Measured once: where the anchors sit inside their props --------------------------
  const v = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const m4 = new THREE.Matrix4();

  // The kettle's pour position: the spout tip lands on SPOUT_AT at full tilt.
  kettle.params.tilt = 1;
  kettle.update(0, 0);
  kettle.group.position.set(0, 0, 0);
  kettle.group.updateMatrixWorld(true);
  kettle.anchors.spout.getWorldPosition(v);
  const kettlePour = SPOUT_AT.clone().sub(v);

  // The sachet's pour position: the open mouth hangs at MOUTH_AT once the pack has rolled over.
  sachet.params.tear = 1;
  sachet.params.open = 1;
  sachet.update(0, 0);
  sachet.group.position.set(0, 0, 0);
  sachet.group.rotation.set(0, 0, POUR_ROLL * DEG);
  sachet.group.updateMatrixWorld(true);
  sachet.anchors.mouth.getWorldPosition(v);
  const sachetPour = { x: MOUTH_AT.x - v.x, y: MOUTH_AT.y - v.y, z: MOUTH_AT.z - v.z };
  sachet.group.rotation.set(0, 0, 0);

  // --- Camera ------------------------------------------------------------------------------
  const rig = createCameraRig(stage.camera);
  const shotAt = createShots(SACHET_CENTRE);
  const shot = {};

  // --- Per-frame state (reused, never reallocated) ----------------------------------------
  const r = createRig();
  const mugPoint = { x: 0.5, y: 0.6 };
  const frontPoint = { x: 0, y: 0 };
  const overlayOut = { mug: mugPoint, tearX: null };
  const light = { key: 1, keyAz: -42, keyEl: 48, warmth: 0, env: 1, envRot: 0, backdrop: 0 };
  const tailFrom = new THREE.Vector3(); // the water's start and direction when the stream was cut
  const tailDir = new THREE.Vector3(0, -1, 0);
  let tailKnown = false;
  const basisX = new THREE.Vector3();
  const basisY = new THREE.Vector3();
  const basisZ = new THREE.Vector3();
  const forkRoll = new THREE.Quaternion();
  const HANDLE_AXIS = new THREE.Vector3(0, 1, 0);
  let alpha = 1;
  let lastIntro = 0;
  let lastT = 0;

  /**
   * Push the fork (already placed by its tine tips and turned) back along its own handle by `back`.
   * `arriving` (1 far away .. 0 landed) also rolls it about the handle as it comes in.
   */
  function placeFork(back, arriving) {
    if (arriving > 0) {
      // The square root keeps it turning while it is on screen (the slide eases out, so most of the travel is off it).
      forkRoll.setFromAxisAngle(HANDLE_AXIS, FORK_ROLL * DEG * Math.sqrt(arriving));
      fork.group.quaternion.multiply(forkRoll);
    }
    basisY.set(0, 1, 0).applyQuaternion(fork.group.quaternion);
    fork.group.position.addScaledVector(basisY, back);
  }

  function stagePose(T, hero) {
    // ---------------------------------------------------------------- the mug and what is in it
    const lift = T < 5.5 ? seg(r.swallow, 0, 0.4, io) : 1 - seg(r.mwOut, 0.45, 0.7, io);
    mugRig.position.set(0, LIFT * lift - 0.012 * r.dip, 0);
    mugRig.rotation.set(0, r.spin * DEG, 0);
    mug.params.shadow = 1 - lift;

    const showCake = hero || T >= 5.4; // the stirred batter and the unbaked cake look identical: the swap is invisible
    cake.group.visible = showCake;
    contents.group.visible = !showCake && T >= 3.19;
    if (showCake) {
      cake.params.rise = r.rise <= 1 ? r.rise : 1 + ((r.rise - 1) * 0.15) / 0.35; // the overshoot, squeezed into the prop's range
      cake.params.crust = clamp(0.8 * r.set + 0.2 * r.crack);
      cake.params.dig = clamp(0.15 * r.press + 0.15 * r.lever + 0.7 * r.forkLift);
      cake.params.ooze = 1;
      if ('carry' in cake.params) cake.params.carry = hero ? r.forkOut : 0; // the bite leaves with the fork before the dive
      if ('folds' in cake.params) cake.params.folds = r.folds;
    } else {
      contents.params.powder = pourFill(T);
      contents.params.water = r.wet;
      contents.params.stir = clamp(r.stir / 3);
      contents.params.stirAngle = r.stir * TAU;
    }

    // ---------------------------------------------------------------- the microwave
    if (T > 4.95 && T < 5.92) {
      let x;
      let z;
      if (T < 5.5) {
        x = MW_RIGHT * (1 - r.mwIn);
        z = MW_BEHIND * (1 - r.swallow);
      } else {
        z = MW_BEHIND * seg(r.mwOut, 0, 0.55, io);
        x = MW_RIGHT * seg(r.mwOut, 0.45, 1, ease.inCubic);
      }
      oven.group.position.set(x, LIFT, z);
    } else {
      oven.group.position.set(MW_PARK, LIFT, MW_BEHIND);
    }
    oven.params.door = r.door;
    oven.params.glow = r.mwGlow;
    oven.params.turn = r.spin * DEG;
    oven.params.dial = r.dial;
    // A little condensation only: the rise behind the glass must stay readable.
    oven.params.fog = 0.35 * seg(T, 5.45, 5.62, io) * (1 - seg(T, 5.7, 5.85, io));
    oven.params.lamp = smoothstep(5.33, 5.35, T) * (1 - smoothstep(5.63, 5.66, T));

    // ---------------------------------------------------------------- the sachet
    let sx = SACHET_REST.x;
    let sy = SACHET_REST.y;
    let sz = SACHET_REST.z;
    let ry = SACHET_REST.ry;
    let rz = 0;
    if (!hero) {
      if (T < 2.0) {
        // Drops in beside the empty mug and rocks once as it lands.
        sy = lerp(3.4, 0, r.sachetIn);
        const land = seg(T, 1.82, 1.95, ease.linear);
        rz = land > 0 && land < 1 ? 4 * Math.sin(land * Math.PI * 3) * (1 - land) : 0;
      } else if (T < 3.0) {
        // Lifted up square to the camera, then torn; it leans into the pull.
        const k = r.sachetLift;
        sx = lerp(SACHET_REST.x, SACHET_HELD.x, k);
        sy = lerp(SACHET_REST.y, SACHET_HELD.y, k) + 0.25 * Math.sin(Math.PI * k);
        sz = lerp(SACHET_REST.z, SACHET_HELD.z, k);
        ry = lerp(SACHET_REST.ry, SACHET_HELD.ry, k);
        rz = -2.5 * Math.sin(Math.PI * r.tear);
      } else if (T < 3.8) {
        // Rolls over the mug and pours; two taps knock out the last of it.
        const k = r.sachetPour;
        sx = lerp(SACHET_HELD.x, sachetPour.x, k);
        sy = lerp(SACHET_HELD.y, sachetPour.y, k) + 0.12 * Math.sin(Math.PI * k) - 0.05 * r.tapKick;
        sz = lerp(SACHET_HELD.z, sachetPour.z, k);
        ry = 0;
        rz = POUR_ROLL * k - 7 * r.tapKick;
      } else {
        // Rights itself behind the mug, then slides out to the left.
        const k = r.sachetRest;
        sx = lerp(sachetPour.x, SACHET_REST.x, k) - 4.5 * r.sachetOut;
        sy = lerp(sachetPour.y, SACHET_REST.y, k) + 0.25 * Math.sin(Math.PI * k);
        sz = lerp(sachetPour.z, SACHET_REST.z, k);
        ry = lerp(0, SACHET_REST.ry, k);
        rz = lerp(POUR_ROLL, 0, k);
      }
    }
    sachet.group.visible = hero || (T >= 1.72 && T < 4.6);
    sachet.group.position.set(sx, sy, sz);
    sachet.group.rotation.set(0, ry * DEG, rz * DEG);
    // The pack in the hero is a fresh, closed one: the product, next to what it makes.
    sachet.params.tear = hero ? 0 : clamp(0.08 * r.notch + 0.72 * r.tear + 0.2 * r.strip);
    sachet.params.open = hero ? 0 : r.open;
    sachet.params.empty = hero ? 0 : clamp((1 - r.full) / 0.85);

    // ---------------------------------------------------------------- the kettle
    kettle.group.visible = T >= 3.88 && T < 4.6;
    kettle.group.position.copy(kettlePour).addScaledVector(KETTLE_FROM, 1 - r.kettleIn);
    kettle.group.position.y += 0.25 * Math.sin(Math.PI * r.kettleIn);
    kettle.params.tilt = r.kettleTilt / 32;
    kettle.params.shadow = 0; // it is held in the air: no contact shadow

    // ---------------------------------------------------------------- steam
    steam.group.position.set(0, showCake ? MUG.domeY - 0.06 : MUG.fillY, 0);
    steam.params.amount = clamp(r.steam + (T > 6 ? 0.4 * r.burst : 0));
    steam.params.lean = -0.2 * r.back; // the dig: the plume drifts left, clear of the bite on the fork
    steam.group.visible = steam.params.amount > 0.003;
  }

  /** After the props have been updated: things that follow other props' anchors. */
  function followPose(T, hero) {
    mugRig.updateMatrixWorld(true);

    // ---------------------------------------------------------------- the fork
    let forkOn = false;
    if (hero ? r.forkOut < 1 : T >= 5.86) {
      // Rides on the cake: the cake moves its fork anchor with the bite.
      forkOn = true;
      cake.anchors.fork.matrixWorld.decompose(fork.group.position, fork.group.quaternion, v);
      placeFork(FORK_REACH * (1 - r.forkIn), 1 - r.forkIn);
      fork.params.coat = hero ? 0.35 : 0.5 * seg(cake.params.dig, 0.25, 0.6, io);
    } else if (T >= 4.5 && T < 4.98) {
      // Stirs: the tines circle in the batter, the hand stays up and to the right.
      forkOn = true;
      contents.anchors.dimple.getWorldPosition(v);
      v.y += 0.45 * (1 - r.forkDip); // above the rim until it dips in
      basisY.copy(STIR_HANDLE);
      basisY.x += 0.08 * Math.sin(r.stir * TAU);
      basisY.z += 0.08 * Math.cos(r.stir * TAU);
      basisY.normalize();
      basisZ.set(0, 0, 1).addScaledVector(basisY, -basisY.z).normalize(); // the food side faces the camera
      basisX.crossVectors(basisY, basisZ).normalize();
      m4.makeBasis(basisX, basisY, basisZ);
      fork.group.quaternion.setFromRotationMatrix(m4);
      fork.group.position.copy(v);
      placeFork(FORK_REACH * (1 - r.forkIn) + 3.5 * r.forkOut, 1 - r.forkIn);
      fork.params.coat = seg(r.stir, 0, 1, io);
    }
    fork.group.visible = forkOn;

    // ---------------------------------------------------------------- powder from the sachet's mouth
    powder.group.visible = T >= 3.19 && T < 4.45;
    if (powder.group.visible) {
      sachet.group.updateMatrixWorld(true);
      sachet.anchors.mouth.getWorldPosition(v);
      contents.anchors.surface.getWorldPosition(v2);
      const p = powder.params;
      p.fromX = v.x;
      p.fromY = v.y;
      p.fromZ = v.z;
      p.toX = v2.x;
      p.toY = v2.y;
      p.toZ = v2.z;
      p.flow = r.powderFlow;
      p.head = r.powderHead;
      p.tail = seg(T, 3.78, 3.86, ease.inQuad);
      p.dust = r.haze;
    }

    // ---------------------------------------------------------------- water from the kettle's spout
    water.group.visible = T >= 4.14 && T < 4.52;
    if (water.group.visible) {
      // From the spout while it pours. Once the stream is cut (the kettle tilting back), the last of it
      // finishes the arc it was on instead of swinging round with the spout.
      if (r.waterTail <= 0 || !tailKnown) {
        kettle.group.updateMatrixWorld(true);
        kettle.anchors.spout.getWorldPosition(v);
        kettle.anchors.spout.getWorldQuaternion(q);
        v2.set(0, -1, 0).applyQuaternion(q);
        tailFrom.copy(v);
        tailDir.copy(v2);
        tailKnown = true;
      } else {
        v.copy(tailFrom);
        v2.copy(tailDir);
      }
      const w = water.params;
      w.fromX = v.x;
      w.fromY = v.y;
      w.fromZ = v.z;
      w.dirX = v2.x;
      w.dirY = v2.y;
      w.dirZ = v2.z;
      // Into the middle of the batter: the stream's own rings and the batter's (props/contents.js) share a centre.
      contents.anchors.surface.getWorldPosition(v);
      w.toX = v.x;
      w.toY = v.y;
      w.toZ = v.z;
      w.flow = 0.55 + 0.45 * seg(T, 4.15, 4.2, io);
      w.head = r.waterHead;
      w.tail = clamp(0.5 * r.waterTail + 0.5 * r.waterDrop);
      w.splash = smoothstep(0, 0.12, r.wet) * (1 - 0.5 * r.waterTail); // no rings on dry powder: they grow with the wet patch
    }

    // ---------------------------------------------------------------- the second plume: the spout, then the doorway
    puff.group.visible = false;
    if (T >= 4.0 && T < 4.52 && r.kettleSteam > 0.003) {
      kettle.group.updateMatrixWorld(true);
      kettle.anchors.spout.getWorldPosition(puff.group.position);
      puff.params.amount = 0.45 * r.kettleSteam;
      puff.params.height = 0.7;
      puff.params.spread = 0.18;
      puff.group.visible = true;
    } else if (T >= 5.64 && T < 5.85 && r.burst > 0.003) {
      oven.group.updateMatrixWorld(true);
      oven.anchors.doorway.getWorldPosition(puff.group.position);
      puff.params.amount = r.burst;
      puff.params.height = 1.6;
      puff.params.spread = 0.7;
      puff.group.visible = true;
    }

    // ---------------------------------------------------------------- the plume's foot
    // Over the batter the plume starts just under the surface, so the batter hides where it begins (no hard
    // edge). Both groups sit at the mug rig's origin, and the batter's surface anchor is current by now.
    if (contents.group.visible) steam.group.position.y = contents.anchors.surface.position.y - 0.02;
  }

  function setLight(T) {
    stage.setMood(r.lampLight); // the day studio .. the lamp at 10 pm
    if (!stage.setLight || !stage.light) return;
    const base = stage.light;
    const dark = night(T); // the page behind the canvas is walnut
    const late = T > 4.9 ? dark : 0; // lights out for the microwave and the dig
    // Out of the microwave, a warm lamp low on the front left takes over for the dig: it rakes the
    // crust, lights the bite, and the studio's softboxes put the gloss on the molten middle.
    const lamp = r.back;
    light.backdrop = dark;
    light.warmth = lerp(Math.max(base.warmth, late), 0.9, lamp);
    light.key = lerp(base.key * r.key * (1 - 0.85 * r.oven), 2.4, lamp) * (1 - r.dim);
    light.keyAz = lerp(base.keyAz, -60, lamp);
    light.keyEl = lerp(base.keyEl, 40, lamp);
    light.env = lerp(base.env * lerp(1, 0.3, late) * (1 - 0.5 * r.oven), 0.6, lamp) * (1 - r.dim) * r.reflect;
    light.envRot = r.envRot;
    stage.setLight(light);
    const warm = Math.max(r.lampLight, late);
    steam.params.warm = warm;
    puff.params.warm = warm;
  }

  return {
    group: root,

    update(view) {
      const T = view.T;
      const hero = T < 1.02;
      lastT = T;
      poseAt(T, r);

      // The load-in: the dessert on the page wakes up (scrolling ends it early).
      if (view.intro < 1 && T < 0.3) {
        const s = view.intro * INTRO_SECONDS;
        introPose(s, smoothstep(0, 0.05, T), r);
        if (lastIntro < 0.8 && s >= 0.8 && T < 0.05 && ctx.hop) ctx.hop();
        lastIntro = s;
      }

      stagePose(T, hero);
      const time = view.time;
      const dt = view.dt;
      for (const p of props) if (!followers.has(p) && p.group.visible) run(p, time, dt);
      followPose(T, hero);
      for (const p of followers) if (p.group.visible) run(p, time, dt);
      for (const p of broken) p.group.visible = false;
      setLight(T);
      alpha = r.alpha;

      // Camera: the shot list, a touch of mouse parallax on desktop, a jolt when the door slams.
      rig.setView(view.w, view.h, view.viewH, view.wide);
      shotAt(T, view.wide, view.heroAimY, shot, view.viewH / Math.max(1, view.w));
      if (view.adjustShot) view.adjustShot(shot, T); // offline renders (stills, share image) reframe the shot here
      const px = view.pointer ? view.pointer.x : 0;
      const py = view.pointer ? view.pointer.y : 0;
      const roll = r.shake ? 0.7 * r.shake * Math.sin(T * 950) : 0;
      rig.frame(shot.az + 1.6 * px, shot.el - 1.1 * py, shot.zoom, shot.tx, shot.ty, shot.tz, shot.aimX, shot.aimY, roll, 0.4 * r.shake);
    },

    /** What the page's backdrop needs from the 3D: where the mug is, and the tear front during the rip. */
    overlay() {
      rig.project(0, mugRig.position.y + 0.5, 0, mugPoint);
      overlayOut.tearX = null;
      // The night sheet's torn edge rides the sachet's tear front while it runs in, rips and leaves.
      if (lastT >= TEAR.runIn[0] && lastT < TEAR.exit[1]) {
        sachet.group.updateMatrixWorld(true);
        sachet.anchors.notch.getWorldPosition(v);
        v2.set(1, 0, 0).applyQuaternion(sachet.group.quaternion);
        v.addScaledVector(v2, tearFrontOffset(sachet.params.tear));
        rig.project(v.x, v.y, v.z, frontPoint);
        overlayOut.tearX = frontPoint.x;
      }
      return overlayOut;
    },

    /** Whole-canvas opacity: the match cut on the dark at the end of the dive. */
    alpha() {
      return alpha;
    },

    setQuality() {},

    dispose() {
      for (const p of props) p.dispose();
      stage.scene.remove(root);
    },
  };
}
