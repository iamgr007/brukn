// The film's beat sheet as code: every moving thing as a pure function of the
// story position T (scene index + progress, see story/beats.js). story.js turns
// this "rig" into poses for the actual props. Scrolling back plays it in reverse.
//
// Scenes: 0 hero, 1 craving, 2 tear, 3 pour, 4 stir, 5 microwave, 6 gooey; 7..8 hand-off.
// Unless noted, values run 0..1.

import { clamp, ease, lerp, pulse, seg, smoothstep } from './core/math.js';
import { tearProgress, stirTurns, lampLight, pourFill } from '../story/beats.js';

const io = ease.inOutCubic;
const lin = ease.linear;
const out = ease.outCubic;

/** How many of the given moments have passed (strands snapping, taps...). */
const count = (T, moments) => {
  let n = 0;
  for (const m of moments) if (T >= m) n++;
  return n;
};
/** 0 -> 1 -> 0 around a moment. */
const blip = (T, start, peak, end) => pulse(T, start, peak, peak, end, ease.inOutSine);

export function createRig() {
  return {
    // contents of the mug
    fill: 0, // level as a share of the inner depth: 0 empty, 0.42 powder mound, 0.70 batter
    slump: 0, // powder mound relaxes
    wet: 0, // water soaking the powder
    stir: 0, // turns of the fork so far (0..3)
    mix: 0, // streaks and islands -> uniform batter
    gloss: 0, // batter turns glossy
    rise: 0, // 0 batter level, 1 settled dome, 1.35 the peak before it settles
    set: 0, // top goes matte from the edge in
    crack: 0, // crackle opens
    dent: 0, // dimple under the tines
    well: 0, // molten centre wells up
    tongue: 0, // molten creeps over the crater lip
    snapped: 0, // strands snapped so far (0..5)
    drip: 0,
    // mug
    lift: 0, // raised onto the microwave's turntable
    spin: 0, // degrees, with the turntable
    dip: 0, // tiny dip under the fork press
    // sachet
    sachetIn: 0, // dropped in / standing by the mug
    sachetLift: 0, // rest pose -> held up square to the camera
    notch: 0, // anticipation before the tear
    tear: 0, // tear front, left to right
    strip: 0, // the strip flies off
    open: 0, // mouth puffs open
    sachetPour: 0, // arcs over the mug and rolls over
    full: 1, // how inflated the pouch is (1 .. 0.15)
    taps: 0, // 0..2, each a little jerk
    tapKick: 0, // the jerk itself (0 -> 1 -> 0 at each tap)
    sachetRest: 0, // rights itself, back behind-left
    sachetOut: 0, // slides out left
    // cocoa in the air
    powderHead: 0,
    powderFlow: 0,
    haze: 0,
    puffLand: 0, // age (0..1) of each one-off burst
    puffMouth: 0,
    // kettle and water
    kettleIn: 0,
    kettleTilt: 0, // degrees: -4 back-tilt .. 30 pouring
    waterHead: 0,
    waterTail: 0,
    waterDrop: 0,
    kettleSteam: 0,
    // fork
    forkIn: 0,
    forkDip: 0, // tines into the batter
    ribbon: 0, // batter ribbon as it lifts out
    press: 0, // tines sink into the crust
    lever: 0,
    forkLift: 0, // lifts with the bite
    forkOut: 0, // exits right
    // microwave
    mwIn: 0,
    swallow: 0, // the unit advances over the mug
    door: 1, // 0 shut, 1 open
    mwGlow: 0, // interior light
    dial: 0,
    ding: 0,
    mwOut: 0,
    // steam
    steam: 0,
    burst: 0,
    // light and lens
    lampLight: 0, // 0 day key, 1 the lamp at night
    key: 1, // key light level (the dive dims it)
    reflect: 1, // the studio's reflections (they go out with the key at the end of the dive)
    folds: 1, // the molten pool's folds (the dive smooths them, see the cake's params.folds)
    oven: 0, // the microwave's glow is the main light
    back: 0, // key swings behind the cake for the gooey shot
    envRot: 0, // degrees: turns the studio so the window highlight slides
    alpha: 1, // whole-canvas opacity (the match cut on the dark)
    shake: 0,
    dim: 0, // the hand-off dims the scene a little
  };
}

/** Fill `r` with the pose at story position T. */
export function poseAt(T, r) {
  const hero = T < 1.02; // the finished cake; swapped for the empty mug in the dark at the end of the dive
  const baked = T >= 5.4; // from the rise onwards

  // --- contents ---------------------------------------------------------------------
  r.fill = hero ? 0.7 : 0.42 * pourFill(T) + 0.28 * seg(T, 4.19, 4.44, lin);
  r.slump = seg(T, 3.7, 3.8, io);
  r.wet = seg(T, 4.19, 4.44, lin);
  r.stir = stirTurns(T);
  r.mix = seg(T, 4.66, 4.88, io);
  r.gloss = seg(T, 4.7, 4.9, io);
  // The rise overshoots and settles, the way a real mug cake does.
  r.rise = hero ? 1 : T < 5.58 ? 1.35 * seg(T, 5.4, 5.58, ease.outQuad) : lerp(1.35, 1, seg(T, 5.58, 5.62, io));
  r.set = hero ? 1 : seg(T, 5.46, 5.62, io);
  r.crack = hero ? 1 : seg(T, 5.54, 5.62, io);
  r.dent = hero ? 1 : seg(T, 6.04, 6.14, io);
  r.well = hero ? 0.6 : seg(T, 6.26, 6.5, io);
  r.tongue = seg(T, 6.5, 6.62, io);
  r.snapped = hero ? 2 + count(T, [0.08, 0.14, 0.2]) : count(T, [6.4, 6.52, 6.64]);
  r.drip = seg(T, 6.66, 6.72, ease.inQuad);

  // --- microwave (needed by the mug) ---------------------------------------------------
  r.mwIn = seg(T, 5.0, 5.14, out);
  r.swallow = seg(T, 5.12, 5.24, io);
  r.mwOut = seg(T, 5.74, 5.9, io);
  // It arrives shut, opens wide as it reaches the mug, gulps it and slams; then opens with the ding.
  r.door = T < 5.2 ? seg(T, 5.08, 5.15, ease.outBack) : T < 5.5 ? 1 - seg(T, 5.24, 5.32, ease.inQuad) : seg(T, 5.66, 5.76, ease.outBack);
  r.dial = seg(T, 5.34, 5.62, lin);
  r.ding = blip(T, 5.63, 5.645, 5.7);
  // Interior light: a soft glow as it arrives, out with the door thud, flickers on, drops after the ding.
  const flicker = T > 5.34 && T < 5.37 ? 0.55 + 0.45 * Math.sin((T - 5.34) * 900) : 1;
  r.mwGlow =
    T < 5.24
      ? 0.5 * seg(T, 5.0, 5.14, io)
      : T < 5.34
        ? 0.5 * (1 - seg(T, 5.24, 5.32, io))
        : T < 5.64
          ? smoothstep(5.34, 5.38, T) * flicker
          : lerp(1, 0.4, seg(T, 5.64, 5.7, io)) * (1 - 0.6 * r.mwOut);

  // --- mug ---------------------------------------------------------------------------------
  r.lift = r.swallow * (1 - r.mwOut);
  r.spin = 360 * seg(T, 5.34, 5.62, ease.inOutSine);
  r.dip = blip(T, 6.04, 6.1, 6.16);

  // --- sachet ------------------------------------------------------------------------------
  // Behind-left of the finished cake in the hero; drops in beside the empty mug at 10 pm.
  r.sachetIn = hero ? 1 : seg(T, 1.72, 1.82, ease.inQuad);
  r.sachetLift = seg(T, 2.0, 2.14, io);
  r.notch = seg(T, 2.14, 2.24, io);
  r.tear = tearProgress(T);
  r.strip = seg(T, 2.7, 2.84, out);
  r.open = seg(T, 2.8, 2.92, ease.outBack);
  r.sachetPour = seg(T, 3.0, 3.2, io);
  r.full = lerp(1, 0.15, seg(T, 3.24, 3.7, lin));
  r.taps = count(T, [3.72, 3.77]);
  r.tapKick = Math.max(blip(T, 3.71, 3.725, 3.75), blip(T, 3.76, 3.775, 3.8));
  r.sachetRest = seg(T, 3.8, 3.92, io);
  r.sachetOut = seg(T, 4.48, 4.6, ease.inCubic);

  // --- cocoa in the air ------------------------------------------------------------------------
  r.powderHead = seg(T, 3.2, 3.24, ease.inQuad); // a real fall: it accelerates
  r.powderFlow = seg(T, 3.2, 3.24, lin) * (1 - seg(T, 3.7, 3.8, lin));
  if (r.tapKick > 0) r.powderFlow = Math.max(r.powderFlow, 0.55 * r.tapKick); // each tap knocks out a last burst
  r.haze = T < 3.7 ? seg(T, 3.24, 3.7, lin) : T < 4 ? lerp(1, 0.3, seg(T, 3.7, 3.8, lin)) : 0.3 * (1 - seg(T, 4.19, 4.44, lin));
  r.puffLand = seg(T, 1.82, 1.96, lin);
  r.puffMouth = seg(T, 2.8, 2.96, lin);

  // --- kettle and water ------------------------------------------------------------------------
  r.kettleIn = T < 4.3 ? 0.3 * seg(T, 3.88, 4.0, io) + 0.7 * seg(T, 4.0, 4.12, out) : 1 - seg(T, 4.48, 4.6, ease.inCubic);
  r.kettleTilt = T < 4.12 ? -4 * seg(T, 4.0, 4.12, io) : T < 4.3 ? lerp(-4, 30, seg(T, 4.12, 4.18, ease.outBack)) : lerp(30, 0, seg(T, 4.44, 4.5, io));
  r.waterHead = seg(T, 4.15, 4.19, (k) => k * (0.5 + 0.5 * k)); // leaves the spout already moving, then falls faster
  r.waterTail = seg(T, 4.44, 4.47, ease.inQuad);
  r.waterDrop = seg(T, 4.47, 4.5, ease.inQuad);
  r.kettleSteam = seg(T, 4.0, 4.12, io) * (1 - seg(T, 4.44, 4.5, io));

  // --- fork ------------------------------------------------------------------------------------
  // It holds the bite in the hero, stirs in scene 4, and comes back to dig in after the microwave.
  if (hero) {
    r.forkIn = 1;
    r.forkDip = 0;
    r.ribbon = 0;
    r.press = 1;
    r.lever = 1;
    r.forkLift = lerp(0.73, 1, seg(T, 0, 0.22, lin)); // the thumb pulls the bite
    r.forkOut = seg(T, 0.12, 0.32, ease.inCubic);
  } else if (T < 5.5) {
    r.forkIn = seg(T, 4.5, 4.6, out);
    r.forkDip = seg(T, 4.5, 4.6, io) * (1 - seg(T, 4.88, 4.96, io));
    r.ribbon = seg(T, 4.88, 4.96, lin);
    r.press = 0;
    r.lever = 0;
    r.forkLift = 0;
    r.forkOut = seg(T, 4.9, 4.98, ease.inCubic);
  } else {
    r.forkIn = seg(T, 5.86, 5.96, out);
    r.forkDip = 0;
    r.ribbon = 0;
    r.press = seg(T, 6.04, 6.14, io);
    r.lever = seg(T, 6.14, 6.2, io);
    r.forkLift = seg(T, 6.2, 6.56, out);
    r.forkOut = 0;
  }

  // --- steam ---------------------------------------------------------------------------------
  // The plume clears before the camera dives through it, and thins for the macro of the dig.
  r.steam = hero
    ? 1 - seg(T, 0.25, 0.6, io)
    : !baked
      ? 0.6 * seg(T, 4.19, 4.44, io) * (1 - r.swallow * 0.6) * (1 - 0.5 * seg(T, 4.52, 4.64, io) * (1 - seg(T, 4.84, 4.98, io))) // thinner while the fork draws the swirl
      : lerp(0.6, 1, seg(T, 5.4, 5.62, io)) * lerp(1, 0.28, seg(T, 5.9, 6.1, io));
  r.burst = Math.max(blip(T, 5.66, 5.71, 5.8), blip(T, 6.2, 6.23, 6.3));

  // --- light and lens --------------------------------------------------------------------------
  r.lampLight = lampLight(T);
  r.key = T < 1.5 ? lerp(1, 0.08, seg(T, 0.55, 0.92, io)) + 0.92 * seg(T, 1.04, 1.24, io) : 1;
  // The pool's highlights fade with it before the cut, or a lone window glint floats in the dark.
  r.reflect = T < 1.02 ? 1 - 0.8 * seg(T, 0.8, 0.95, io) : 1;
  r.folds = T < 1.02 ? 1 - seg(T, 0.4, 0.68, io) : 1;
  r.oven = T < 5.6 ? seg(T, 5.26, 5.38, io) : T < 6 ? lerp(1, 0.3, seg(T, 5.78, 6.0, io)) : 0.3 * (1 - seg(T, 6.0, 6.1, io));
  // The dig's lamp (story.js setLight) switches on as the oven starts to back away, so the mug never
  // sits unlit between the oven's lamp leaving it and this one arriving.
  r.back = T < 6 ? 0.5 * seg(T, 5.76, 5.96, ease.outQuad) : lerp(0.5, 1, seg(T, 6.0, 6.1, io));
  // The studio turns under the camera so a window highlight keeps sliding over gloss.
  r.envRot = 12 + 40 * seg(T, 0.2, 1.0, lin) + (T > 1.02 ? -52 : 0) + 20 * seg(T, 4.12, 4.18, io) * (1 - seg(T, 4.44, 4.5, io)) + 30 * seg(T, 6.0, 7.0, lin);
  r.alpha = T < 1.5 ? 1 - seg(T, 0.92, 1.0, lin) + seg(T, 1.04, 1.1, lin) : 1;
  r.shake = blip(T, 5.31, 5.322, 5.36);
  r.dim = 0.3 * clamp(T - 7);
  return r;
}

/**
 * The load-in: a still dessert wakes up. `s` is seconds since the first 3D frame;
 * `k` (0..1) fades the load-in out (scrolling ends it early). Only touches what
 * the wake-up animates; everything else stays at its T = 0 pose.
 */
export const INTRO_SECONDS = 2.2;
export function introPose(s, k, r) {
  if (k >= 1 || s >= INTRO_SECONDS) return r;
  const mix = (introValue, restValue) => lerp(introValue, restValue, k);
  r.forkIn = mix(seg(s, 0.2, 0.7, out), r.forkIn);
  r.press = mix(seg(s, 0.7, 0.95, io), r.press);
  r.lever = mix(seg(s, 0.8, 0.95, io), r.lever);
  r.dent = mix(seg(s, 0.7, 0.95, io), r.dent);
  r.dip = mix(blip(s, 0.7, 0.82, 0.98), r.dip);
  r.forkLift = mix(0.73 * seg(s, 0.95, 1.6, ease.outBack), r.forkLift);
  r.snapped = mix(count(s, [1.25, 1.45]), r.snapped);
  r.well = mix(0.6 * seg(s, 0.95, 1.6, io), r.well);
  r.steam = mix(0.8 * seg(s, 0, 0.3, lin) + 0.2 * seg(s, 1.2, 2.2, io), r.steam);
  r.envRot = mix(12 * seg(s, 0.95, 1.6, io), r.envRot);
  return r;
}
