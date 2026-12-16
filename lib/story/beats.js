// Story timing shared by the page chrome (backdrop, giant words, copy) and the 3D scene.
//
// T is the story position: the whole part is the scene index, the fraction is how
// far that scene has been scrolled (T 2.24 is 24% of the way through "tear").
// Everything here is a pure function of T, so the DOM and the WebGL scene can
// never drift apart, and scrolling back plays everything in reverse.

import { clamp, ease, lerp, pulse, seg, smoothstep } from '../scene/core/math.js';

export const SCENES = ['hero', 'craving', 'tear', 'pour', 'stir', 'microwave', 'gooey'];
export const S = Object.freeze({ hero: 0, craving: 1, tear: 2, pour: 3, stir: 4, microwave: 5, gooey: 6, end: 7 });

// --- Copy ---------------------------------------------------------------------------

/** When each scene's main copy is on screen, in that scene's own progress (can run past 1 into the next scene). */
export const COPY = {
  hero: [-1, 9], // part of the page: it scrolls away on its own (see heroCopy)
  craving: [0.1, 0.92],
  tear: [0.56, 1],
  pour: [0.02, 1],
  stir: [0.02, 1],
  microwave: [0.38, 1.02], // arrives in cream once the lights are out
  gooey: [0, 9], // its captions and button come in on cues (data-cues in Story.tsx)
};

/** The hero copy fades as it scrolls off, so it never crosses the dive. */
export const heroCopy = (T) => 1 - smoothstep(0.1, 0.4, T);

// --- Giant words --------------------------------------------------------------------

/** When each giant word is up, in story position. */
export const GHOSTS = {
  hero: [-1, 0.72],
  tear: [2.02, 3.02],
  pour: [3.02, 4.5],
  stir: [4.5, 5.08],
  dig: [5.74, 6.17],
  outro: [6.72, 99],
};

/** The wordmark behind the hero swells and goes as the camera dives. */
export const markAlpha = (T) => 1 - seg(T, 0.3, 0.7, ease.inOutQuad);
export const markSwell = (T) => 1 + 0.5 * seg(T, 0.3, 0.7, ease.inQuad);

// --- The tear -----------------------------------------------------------------------

export const TEAR = Object.freeze({ runIn: [2.18, 2.24], rip: [2.24, 2.7], exit: [2.7, 2.78] });

/** How far the sachet is torn open (0..1): a slow start, then a fast rip. Also splits the word TEAR. */
export const tearProgress = (T) => seg(T, TEAR.rip[0], TEAR.rip[1], ease.inQuad);

export const EDGE_COVER = -0.08; // the night sheet covers the whole stage
export const EDGE_GONE = 1.08; // pulled right off

/** Where the tear front is on screen (0 left .. 1 right) when the 3D scene is not there to say. */
export const tearFrontDefault = (T, wide) => lerp(wide ? 0.53 : 0.19, wide ? 0.79 : 0.81, tearProgress(T));

/**
 * Screen x of the night sheet's torn edge. It runs in from the left to the sachet's
 * notch, rides the tear front across the pack, then leaves with the strip.
 * front: screen x of the tear front right now (from the 3D scene, or tearFrontDefault).
 */
export function sheetEdge(T, front) {
  if (T < TEAR.runIn[0] || T >= TEAR.exit[1]) return EDGE_COVER; // after the tear the sheet is invisible again, back in place for the next night
  if (T < TEAR.runIn[1]) return lerp(EDGE_COVER, front, seg(T, TEAR.runIn[0], TEAR.runIn[1], ease.outCubic));
  if (T < TEAR.exit[0]) return front;
  return lerp(front, EDGE_GONE, seg(T, TEAR.exit[0], TEAR.exit[1], ease.inCubic));
}

// --- Backdrop -----------------------------------------------------------------------

/**
 * Opacity of the night sheet. Night falls during the dive, holds through the craving
 * until the tear has ripped it off, and falls again when the microwave door shuts.
 */
export function night(T) {
  if (T < TEAR.exit[1]) return smoothstep(0.55, 0.92, T);
  return smoothstep(S.microwave + 0.26, S.microwave + 0.38, T);
}

/** Lamp pool under the mug at 10 pm: warms up like a filament, gone before the tear starts. */
export function lamp(T) {
  const t = clamp((T - (S.craving + 0.04)) / 0.2);
  const warm = 1 - Math.pow(1 - t, 3) - 0.22 * pulse(t, 0.1, 0.17, 0.19, 0.3, ease.inOutSine);
  return clamp(warm) * (1 - smoothstep(S.tear + 0.05, S.tear + 0.24, T));
}

/** Honey glow behind the mug: a touch while the water goes in, a pool of it for the gooey shot. */
export function glow(T) {
  if (T < S.gooey) return 0.1 * smoothstep(S.stir, S.stir + 0.12, T) * (1 - smoothstep(S.microwave, S.microwave + 0.18, T));
  return smoothstep(S.gooey, S.gooey + 0.1, T);
}

/** Window-light streaks on the day backdrop. */
export function streaks(T) {
  if (T < S.tear) return 1 - smoothstep(0.55, 0.92, T);
  if (T < S.microwave) return smoothstep(S.tear + 0.34, S.tear + 0.6, T);
  return 1 - smoothstep(S.microwave + 0.26, S.microwave + 0.38, T);
}

/** Walnut scrim under the last button. */
export const scrim = (T) => smoothstep(S.gooey + 0.7, S.gooey + 0.78, T);

/** 3D light: 0 = day key from the upper left, 1 = the lamp at night. Swapped in the dark, back with the tear. */
export const lampLight = (T) => smoothstep(S.craving, S.craving + 0.04, T) * (1 - smoothstep(S.tear + 0.34, S.tear + 0.6, T));

/** Header colours over the stage: '' walnut on kraft, 'dark' cream on the night sheet, 'split' while the sheet is half torn off. */
export function headerTone(nightNow, edge) {
  if (nightNow < 0.5 || edge > 0.9) return '';
  return edge > 0.2 ? 'split' : 'dark';
}

// --- Things the giant words copy from the 3D ------------------------------------------

/** POUR fills from the bottom as the powder mound grows. */
export const pourFill = (T) => seg(T, S.pour + 0.24, S.pour + 0.7, ease.linear);

/** Turns of the fork so far (0..3), slow-fast-slow. Scroll is the stir. */
export const stirTurns = (T) => 3 * seg(T, S.stir + 0.6, S.stir + 0.88, ease.inOutSine);

/** STIR letters rock with the fork: returns [sin, cos] of the stir phase, faded in and out with the stir. */
export function stirRock(T) {
  const env = pulse(T, S.stir + 0.58, S.stir + 0.64, S.stir + 0.84, S.stir + 0.9, ease.inOutSine);
  const phase = stirTurns(T) * Math.PI * 2;
  return [env * Math.sin(phase), env * Math.cos(phase)];
}

export const inWindow = (x, w) => x >= w[0] && x < w[1];
