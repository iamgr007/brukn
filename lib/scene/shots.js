// The camera's path through the film: one continuous move, never a cut.
//
// Keys are [T, value, easing into this key]. T is the story position (scene index
// + progress, see story/beats.js); 7..8 is the hand-off after the last scene.
// Two framings share one path: phones (sized against the screen width) and wide
// screens (copy in a left column, the subject around 2/3 across).
//
//   az, el   degrees right of the mug's front, and up
//   zoom     size on screen: one world unit covers zoom x (screen width on phones,
//            reference height on wide screens). Phone values are written as the
//            mug body's share of the width; wide values as a share of the height.
//   aim      where the target lands on screen (fractions of width, visible height)
//   target   the world point being framed

import { ease, track, smoothstep } from './core/math.js';
import { MUG, SACHET } from './props/dims.js';

const io = ease.inOutCubic;
const sine = ease.inOutSine;

const BODY = MUG.rOuter * 2; // 0.86: mug body width
const body = (share) => share / BODY; // phone: "the mug body is this much of the screen width"
const tall = (share, height = MUG.height) => share / height; // wide: "this tall, as a share of the reference height"

// World points the camera frames.
const RIM = [0, MUG.height, 0];
const CENTRE = [0, 0.5, 0];
const POOL = [0.01, 0.9, 0.04]; // the molten pool in the crater the bite leaves (props/cake.js: the crater sits a touch toward the camera)
const PULL = [0.06, 1.08, 0.02]; // between the pool and the bite lifting out of it
const STIR = [0, 0.74, 0]; // looking into the mug at the batter
const ON_TURNTABLE = [0, 0.6, 0]; // the mug while it stands in the microwave

const log = (keys) => track(keys.map(([t, v, e]) => [t, Math.log(v), e]));

const PHONE_TALL = 844 / 390; // the phone screen the shots are framed on (visible height over width)

function path(sachet, wide) {
  // The hot water: it starts low, on the arc of the stream, then one long crane up (4.22 .. 4.6) shows the
  // water turning the powder dark and carries on into the look down at the stir.
  const hero = wide ? { az: 24, el: 18 } : { az: 18, el: 22 };
  const az = track([[0, hero.az], [0.2, hero.az], [1, 0, io], [1.24, 0], [1.46, 12, io], [2, 12], [2.14, 0, io], [3, 0], [3.2, 20, io], [4, 20], [4.12, 8, io], [5, 8], [5.18, 0, io], [5.78, 0], [6, 10, io], [7, -12, sine], [8, -12]]);
  const el = track([[0, hero.el], [0.2, hero.el], [1, 86, io], [1.04, 86], [1.24, 80, io], [1.46, 16, io], [2, 16], [2.14, 10, io], [3, 10], [3.2, 12, io], [3.5, 12], [3.8, 32, io], [4, 32], [4.12, 20, io], [4.22, 20], [4.6, 62, io], [5, 62], [5.18, 10, io], [5.36, 10], [5.56, 14, io], [5.78, 14], [6, 28, io], [7, 36, sine], [8, 36]]);

  if (!wide) {
    return {
      az,
      el,
      // The dive (0.2 .. 1) is an exponential push: the last fifth of the scroll is most of the travel.
      zoom: log([[0, body(0.42)], [0.2, body(0.42)], [1, body(4), ease.inQuad], [1.04, body(4)], [1.24, body(0.75), ease.outCubic], [1.46, body(0.28), io], [2, body(0.28)], [2.14, body(0.56), io], [3, body(0.56)], [3.2, body(0.42), io], [4.48, body(0.42)], [4.6, body(0.8), io], [5, body(0.8)], [5.18, body(0.17), io], [5.36, body(0.17)], [5.56, body(0.36), io], [5.66, body(0.36)], [5.76, body(0.26), io], [5.78, body(0.26)], [6, body(0.56), io], [6.1, body(1), io], [6.7, body(1)], [7, body(0.8), io], [8, body(0.75), ease.linear]]),
      aim: track([[0, [0.54, 0.64]], [0.2, [0.54, 0.64]], [1, [0.5, 0.5], io], [1.24, [0.5, 0.57], ease.outCubic], [1.46, [0.52, 0.47], io], [2, [0.52, 0.47]], [2.14, [0.5, 0.57], io], [3, [0.5, 0.57]], [3.2, [0.52, 0.76], io], [4, [0.52, 0.76]], [4.12, [0.46, 0.76], io], [4.48, [0.46, 0.76]], [4.6, [0.5, 0.57], io], [5, [0.5, 0.57]], [5.18, [0.5, 0.58], io], [5.36, [0.5, 0.58]], [5.56, [0.5, 0.56], io], [5.78, [0.5, 0.56]], [6, [0.5, 0.6], io], [6.1, [0.5, 0.5], io], [6.7, [0.5, 0.5]], [7, [0.5, 0.45], io], [8, [0.5, 0.45]]]),
      target: track([[0, RIM], [0.2, RIM], [1, POOL, io], [1.04, CENTRE], [2, CENTRE], [2.14, sachet, io], [3, sachet], [3.2, CENTRE, io], [4.48, CENTRE], [4.6, STIR, io], [5, STIR], [5.18, ON_TURNTABLE, io], [5.78, ON_TURNTABLE], [6, CENTRE, io], [6.1, PULL, io], [8, PULL]]),
    };
  }
  return {
    az,
    el,
    zoom: log([[0, tall(0.4)], [0.2, tall(0.4)], [1, body(4), ease.inQuad], [1.04, body(4)], [1.24, body(0.75), ease.outCubic], [1.46, tall(0.26), io], [2, tall(0.26)], [2.14, tall(0.6, SACHET.height), io], [3, tall(0.6, SACHET.height)], [3.2, tall(0.3), io], [4.48, tall(0.3)], [4.6, tall(0.5, BODY), io], [5, tall(0.5, BODY)], [5.18, 0.153, io], [5.36, 0.153], [5.56, 0.216, io], [5.66, 0.216], [5.76, 0.18, io], [5.78, 0.18], [6, tall(0.44), io], [6.1, tall(0.58, BODY), io], [6.7, tall(0.58, BODY)], [7, tall(0.5, BODY), io], [8, tall(0.47, BODY), ease.linear]]),
    aim: track([[0, [0.68, 0.62]], [0.2, [0.68, 0.62]], [1, [0.6, 0.5], io], [1.24, [0.6, 0.5]], [1.46, [0.66, 0.58], io], [2, [0.66, 0.58]], [2.14, [0.66, 0.52], io], [3, [0.66, 0.52]], [3.2, [0.66, 0.76], io], [4, [0.66, 0.76]], [4.12, [0.62, 0.76], io], [4.48, [0.62, 0.76]], [4.6, [0.66, 0.54], io], [5, [0.66, 0.54]], [5.18, [0.61, 0.58], io], [5.36, [0.61, 0.58]], [5.56, [0.61, 0.56], io], [5.78, [0.61, 0.56]], [6, [0.66, 0.6], io], [6.1, [0.66, 0.52], io], [6.7, [0.66, 0.52]], [7, [0.66, 0.5], io], [8, [0.66, 0.5]]]),
    target: track([[0, CENTRE], [0.2, CENTRE], [1, POOL, io], [1.04, CENTRE], [2, CENTRE], [2.14, sachet, io], [3, sachet], [3.2, CENTRE, io], [4.48, CENTRE], [4.6, STIR, io], [5, STIR], [5.18, ON_TURNTABLE, io], [5.78, ON_TURNTABLE], [6, CENTRE, io], [6.1, PULL, io], [8, PULL]]),
  };
}

/**
 * sachetCentre: world position of the middle of the sachet while it is being torn
 * (the camera frames the pack for that scene).
 */
export function createShots(sachetCentre) {
  const phone = path(sachetCentre, false);
  const wide = path(sachetCentre, true);
  const aim = [0, 0];
  const target = [0, 0, 0];

  /**
   * The shot at story position T. heroAimY: where the hero dessert stands on a phone
   * (it sits a fixed distance under the hero copy, so it depends on the screen).
   * tallness: the visible height over the width (phones).
   */
  return function shotAt(T, isWide, heroAimY, out, tallness = PHONE_TALL) {
    const p = isWide ? wide : phone;
    p.aim(T, aim);
    p.target(T, target);
    out.az = p.az(T);
    out.el = p.el(T);
    out.zoom = Math.exp(p.zoom(T));
    out.aimX = aim[0];
    out.aimY = aim[1];
    if (!isWide && heroAimY) out.aimY += (heroAimY - 0.64) * (1 - smoothstep(0.2, 0.6, T));
    // Phone sizes follow the width, so a short screen (an in-app browser between its bars) has less
    // height for the same picture. Every scene after the hero has its copy at the top of the screen,
    // so there the picture sits a little lower. The pour is the tallest shot (the pack held high over
    // the mug, under the step's heading): there the camera also steps back to keep it whole.
    if (!isWide && tallness < PHONE_TALL) {
      const fit = Math.max(0.72, tallness / PHONE_TALL);
      out.aimY += 0.25 * (1 - fit) * smoothstep(0.2, 0.6, T);
      const k = smoothstep(2.9, 3.1, T) * (1 - smoothstep(3.8, 4.0, T));
      if (k > 0) out.zoom *= 1 - k * (1 - fit);
    }
    out.tx = target[0];
    out.ty = target[1];
    out.tz = target[2];
    return out;
  };
}
