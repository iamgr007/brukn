// Scroll controller for the pinned story.
//
// Turns the scroll position into the story position T and drives everything that
// is plain DOM: which scene's copy is showing, the giant background words, the
// day/night backdrop, the tear that rips the night off, and the header colour.
//
// Two halves:
//   update()  scroll -> T -> on/off flags (data attributes). Runs on scroll.
//   paint(T)  continuous values (CSS variables). While the 3D scene is running it
//             calls paint() itself every frame with its own smoothed T, so the
//             backdrop and the 3D move as one; otherwise update() calls it.
//
// All state is written as data attributes / CSS variables (never classes), so
// React re-renders cannot wipe it.

import { clamp } from '../scene/core/math.js';
import * as beats from './beats.js';

const flag = (el, name, on) => {
  if (on) el.dataset[name] = '1';
  else delete el.dataset[name];
};

const STAGE_VARS = ['--night', '--edge', '--lamp', '--glow', '--light', '--scrim', '--drift', '--mark', '--swell', '--split', '--fill', '--rock', '--rock2', '--mx', '--my'];

/**
 * onScene(name): called the first time each scene starts showing, and once with "end" when the
 * visitor scrolls past the film (the page counts how far people watch).
 */
export function createStoryController(root, { onScene } = {}) {
  const html = document.documentElement;
  const stage = root.querySelector('[data-stage]');
  const header = document.querySelector('[data-header]');
  const sheet = stage.querySelector('[data-night]');
  const heroAnchor = root.querySelector('[data-hero-anchor]');
  const heroCue = root.querySelector('[data-hero-cue]');
  const stillsHost = stage.querySelector('[data-stills]');
  const wideQuery = window.matchMedia('(min-width: 860px)');

  const numbers = (text) =>
    (text || '')
      .split(',')
      .map(Number)
      .filter((n) => !Number.isNaN(n) && n > 0);

  const scenes = Array.from(root.querySelectorAll('[data-scene]')).map((el, index) => ({
    el,
    index,
    name: el.dataset.scene,
    cues: numbers(el.dataset.cues),
    cuesEnd: numbers(el.dataset.cuesEnd)[0] || Infinity,
    top: 0,
    len: 1,
    active: null,
    past: null,
    cue: null,
  }));
  if (scenes.length !== beats.SCENES.length) console.warn('[story] scene count differs from beats.js');
  const heroScene = scenes[0];

  // Each giant word exists twice: printed on the day backdrop and on the night sheet.
  const ghosts = Object.keys(beats.GHOSTS).map((name) => ({
    name,
    window: beats.GHOSTS[name],
    els: [stage.querySelector(`[data-ghost="${name}"]`), stage.querySelector(`[data-ghost="night-${name}"]`)].filter(Boolean),
    on: null,
  }));

  const state = {
    T: 0, // story position (raw: follows the finger exactly)
    exit: 0, // 0..1 while the next section slides over the stage after the last scene
    pinned: true, // the story still owns the screen (waitlist buttons jump instead of scrolling)
    overStage: true, // the header is still over the stage
    visible: true, // any part of the stage is still uncovered
    vh: 1, // stage height in px (the large viewport, locked)
    trackH: 1, // one screen of scrolling in px (--track-h: on touch devices it does not grow with the toolbars)
    viewH: 1, // always-visible height in px (browser bars showing, locked)
    width: 1,
    wide: wideQuery.matches, // desktop layout: copy in a left column
    heroAimY: 0.64, // where the hero dessert stands, as a fraction of viewH (phones: just under the hero copy)
    N: scenes.length,
    edge: beats.EDGE_COVER,
    night: 0,
  };

  let pinEnd = 0;
  let lastW = -1;
  let destroyed = false;
  let driven = false;
  const cache = {};

  // --- Height locks -----------------------------------------------------------------
  // The stage and every scene length are multiples of --stage-h, and the copy is laid
  // out inside --view-h. In Safari and Chrome the large and small viewport units never
  // change while the toolbars move, but inside in-app browsers (Instagram, Facebook)
  // every viewport unit follows the bars, which would change the length of the scroll
  // track mid-gesture. So both are locked to pixels. On touch devices, for a given
  // width, the stage height only ever grows (bars hiding) and the visible height only
  // ever shrinks (bars showing), and both ignore the on-screen keyboard.
  // The story's scroll length is a third lock, --track-h: on touch devices it is set once per width.
  // When the bars hide, the stage grows to fill the screen but the story does not get longer, so the
  // page below it (the waitlist form, after a tap on a "Join the waitlist" button) never moves.
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;top:0;left:0;width:0;height:100lvh;visibility:hidden;pointer-events:none';
  const probeSmall = document.createElement('div');
  probeSmall.style.cssText = 'position:absolute;top:0;left:0;width:0;height:100svh;visibility:hidden;pointer-events:none';
  root.append(probe, probeSmall);
  let lockW = 0;
  let lockH = 0;
  let lockView = 0;
  let lockTrack = 0;

  function lockHeights() {
    const w = html.clientWidth;
    const now = window.innerHeight;
    const large = Math.max(now, probe.offsetHeight); // the probes are 0 where the units are unsupported
    const small = Math.min(now, probeSmall.offsetHeight || now);
    if (!w || !large) return false;
    if (w !== lockW) {
      lockW = w;
      lockH = 0; // rotation or a real resize: start again
      lockView = 0;
      lockTrack = 0;
    }
    const active = document.activeElement;
    const typing = !!active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName);
    const bigShrink = large < lockH * 0.75 && !typing; // split screen and the like
    let changed = false;
    if (coarse ? large > lockH + 1 || bigShrink : large !== lockH) {
      lockH = large;
      root.style.setProperty('--stage-h', `${large}px`);
      changed = true;
    }
    const shrink = small < lockView - 1 && small > lockView * 0.75 && !typing;
    if (coarse ? !lockView || shrink || bigShrink : small !== lockView) {
      lockView = Math.min(small, lockH);
      root.style.setProperty('--view-h', `${lockView}px`);
      changed = true;
    }
    if (coarse ? !lockTrack || bigShrink : lockTrack !== lockH) {
      lockTrack = lockH;
      root.style.setProperty('--track-h', `${lockTrack}px`);
      changed = true;
    }
    return changed;
  }

  function measure() {
    if (destroyed) return;
    // A new width (a rotation) gives every scene a new length, so the same scroll offset would be a
    // different moment of the film: keep the visitor at the same T. Past the story, keep what they
    // are reading where it is instead.
    const turned = lastW > 0 && window.innerWidth !== lastW;
    const at = state.T >= scenes.length ? scenes.length + state.exit : state.T; // 7..8: the hand-off
    const keepT = turned && at > 0 && at < scenes.length + 1 ? at : null;
    const after = turned && at >= scenes.length + 1 ? root.getBoundingClientRect().bottom : null;
    lockHeights();
    const sy = window.scrollY || 0;
    state.vh = stage.offsetHeight || window.innerHeight;
    state.trackH = lockTrack || state.vh; // one screen of scrolling (the hand-off after the last scene is one)
    state.viewH = lockView || window.innerHeight;
    state.width = stage.offsetWidth || html.clientWidth;
    state.wide = wideQuery.matches;
    for (const s of scenes) {
      const r = s.el.getBoundingClientRect();
      s.top = r.top + sy;
      s.len = Math.max(1, r.height - state.vh);
    }
    const last = scenes[scenes.length - 1];
    pinEnd = last.top + last.len;
    if (heroAnchor) {
      // The hero dessert stands under the last line of hero copy: 16% of the visible height, but never
      // less than the fork and the sachet rise above the rim (0.385 of the width: phone sizes follow
      // the width), so on short screens they stay clear of the copy. app/globals.css places the
      // poster with the same rule (.hero__anchor .scene__still).
      const y = heroAnchor.getBoundingClientRect().top + sy - heroScene.top;
      state.heroAimY = (y + Math.max(0.16 * state.viewH, 0.385 * state.width)) / state.viewH;
    }
    lastW = window.innerWidth;
    if (keepT !== null) window.scrollTo(0, scrollForT(keepT));
    else if (after !== null) window.scrollBy(0, root.getBoundingClientRect().bottom - after);
    update(true);
  }

  /** Scroll offset (px) at which story position T happens (7..8 is the hand-off). */
  function scrollForT(T) {
    if (T >= scenes.length) return pinEnd + clamp(T - scenes.length) * state.trackH;
    const i = Math.min(scenes.length - 1, Math.max(0, Math.floor(T)));
    const s = scenes[i];
    return s.top + clamp(T - i) * s.len;
  }

  function computeT(sy) {
    if (sy <= scenes[0].top) return 0;
    for (const s of scenes) {
      if (sy < s.top + s.len) return s.index + clamp((sy - s.top) / s.len);
    }
    return scenes.length;
  }

  const setVar = (name, value, digits = 3) => {
    const text = value.toFixed(digits);
    if (cache[name] === text) return;
    cache[name] = text;
    stage.style.setProperty(name, text);
  };

  /**
   * Continuous values. extra (optional, from the 3D scene):
   *   tearX  screen x (0..1) of the tear front on the sachet, so the paper edge sits exactly on it
   *   mug    { x, y } screen position (fractions of width / visible height) for the lamp pool and glow
   */
  function paint(T, extra) {
    if (destroyed) return;
    const night = beats.night(T);
    const tear = beats.tearProgress(T);
    const front = extra && extra.tearX != null ? extra.tearX : beats.tearFrontDefault(T, state.wide);
    const edge = beats.sheetEdge(T, front);
    state.edge = edge;
    state.night = night;

    setVar('--night', night);
    setVar('--edge', edge, 4);
    setVar('--lamp', beats.lamp(T));
    setVar('--glow', beats.glow(T));
    setVar('--light', beats.streaks(T));
    setVar('--scrim', beats.scrim(T));
    setVar('--drift', T / state.N, 4);
    setVar('--mark', beats.markAlpha(T));
    setVar('--swell', beats.markSwell(T), 4);
    setVar('--split', tear, 4);
    setVar('--fill', beats.pourFill(T));
    const rock = beats.stirRock(T);
    setVar('--rock', rock[0]);
    setVar('--rock2', rock[1]);
    if (extra && extra.mug) {
      setVar('--mx', extra.mug.x, 4);
      setVar('--my', extra.mug.y, 4);
    }

    const hero = beats.heroCopy(T).toFixed(3);
    if (cache.hero !== hero) {
      cache.hero = hero;
      heroScene.el.style.setProperty('--hero', hero);
    }

    if (sheet) {
      const on = night > 0.001;
      if (cache.sheetOn !== on) {
        cache.sheetOn = on;
        flag(sheet, 'on', on);
      }
      const wiping = on && T >= beats.TEAR.runIn[0] && T < beats.TEAR.exit[1];
      if (cache.wiping !== wiping) {
        cache.wiping = wiping;
        flag(sheet, 'wiping', wiping);
      }
    }

    // Header: transparent over the stage, cream text while it sits on the night sheet.
    if (header) {
      const tone = state.overStage ? beats.headerTone(night, edge) : '';
      if (cache.tone !== tone) {
        cache.tone = tone;
        if (tone) header.dataset.tone = tone;
        else delete header.dataset.tone;
      }
    }
  }

  // "Scroll to make one": only after a few seconds of doing nothing at the very top.
  let cueTimer = 0;
  function armCue() {
    if (!heroCue) return;
    clearTimeout(cueTimer);
    if (cache.cueOn) {
      cache.cueOn = false;
      flag(heroCue, 'on', false);
    }
    if (state.T > 0.02) return;
    cueTimer = setTimeout(() => {
      if (destroyed || state.T > 0.02) return;
      cache.cueOn = true;
      flag(heroCue, 'on', true);
    }, 4000);
  }

  const reached = new Set();
  function reach(name) {
    if (reached.has(name)) return;
    reached.add(name);
    if (onScene) onScene(name);
  }

  function update(force) {
    if (destroyed) return;
    const sy = window.scrollY || 0;
    const T = computeT(sy);
    const headerH = header ? header.offsetHeight : 0;
    state.T = T;
    state.exit = clamp((sy - pinEnd) / state.trackH);
    state.pinned = sy < pinEnd + state.trackH * 0.4;
    state.overStage = sy < pinEnd + state.trackH - headerH;
    state.visible = sy < pinEnd + state.trackH;

    for (const s of scenes) {
      const local = T - s.index;
      const w = beats.COPY[s.name] || [0, 1];
      const active = beats.inWindow(local, w);
      const past = local >= w[1];
      if (force || active !== s.active) {
        s.active = active;
        flag(s.el, 'active', active);
      }
      if (active) reach(s.name);
      if (force || past !== s.past) {
        s.past = past;
        flag(s.el, 'past', past);
      }
      if (s.cues.length) {
        // data-cue: how many of the scene's extra pieces are showing, or "x" once they have left again
        let cue = 0;
        for (const c of s.cues) if (local >= c) cue++;
        const text = local >= s.cuesEnd ? 'x' : String(cue);
        if (force || text !== s.cue) {
          s.cue = text;
          s.el.dataset.cue = text;
        }
      }
    }

    if (state.exit > 0.5) reach('end');

    for (const g of ghosts) {
      const on = beats.inWindow(T, g.window);
      if (force || on !== g.on) {
        g.on = on;
        for (const el of g.els) flag(el, 'on', on);
      }
    }

    // Stills standing in for the 3D (see boot.js): show the one for the current scene.
    if (stillsHost && stillsHost.childElementCount) {
      const current = Math.min(scenes.length - 1, Math.floor(T));
      if (force || cache.still !== current) {
        cache.still = current;
        Array.from(stillsHost.children).forEach((img, i) => flag(img, 'on', i === current));
      }
    }

    if (header) {
      const locked = state.overStage ? '1' : '0';
      // The frosted bar comes back as soon as the story hands over to the page: from there the
      // last scene's copy scrolls up under the header and must not collide with its button.
      const stuck = !state.overStage || state.exit > 0 ? '1' : '0';
      if (force || header.dataset.locked !== locked || header.dataset.stuck !== stuck) {
        header.dataset.locked = locked;
        header.dataset.stuck = stuck;
      }
    }
    const pin = state.pinned ? 'pinned' : 'released';
    if (html.dataset.story !== pin) html.dataset.story = pin;

    if (!driven || force) paint(T, null);
  }

  let ticking = false;
  const onScroll = () => {
    armCue();
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      update(false);
    });
  };
  let resizeTimer = 0;
  let turnTimer = 0;
  const onResize = () => {
    // Mobile browsers fire resize when their bars hide. Re-measure only when the width
    // changed (rotation, desktop resize) or a locked height actually moved.
    if (window.innerWidth === lastW && !lockHeights()) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(measure, 120);
  };
  const onTurn = () => {
    clearTimeout(turnTimer);
    turnTimer = setTimeout(measure, 250);
  };

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize, { passive: true });
  window.addEventListener('orientationchange', onTurn, { passive: true });
  window.addEventListener('load', measure, { once: true });
  window.addEventListener('pageshow', measure);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize, { passive: true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure).catch(() => {});
  measure();
  armCue();

  return {
    state,
    scenes,
    measure,
    update: () => update(false),
    paint,
    /** The 3D scene says whether it is painting every frame (true) or asleep / gone (false). */
    setDriven(on) {
      driven = !!on;
      if (!driven) paint(state.T, null);
    },
    /** One-shot effects triggered by the 3D scene (the hero letters hop when the fork presses the crust). */
    hop() {
      const el = ghosts[0] && ghosts[0].els[0];
      if (!el) return;
      delete el.dataset.hop;
      void el.offsetWidth; // restart the animation
      el.dataset.hop = '1';
    },
    /** Scroll offset (px) at which story position T happens. Used by the dev tools and tests. */
    scrollForT,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearTimeout(resizeTimer);
      clearTimeout(turnTimer);
      clearTimeout(cueTimer);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onTurn);
      window.removeEventListener('load', measure);
      window.removeEventListener('pageshow', measure);
      if (window.visualViewport) window.visualViewport.removeEventListener('resize', onResize);
      probe.remove();
      probeSmall.remove();
      root.style.removeProperty('--stage-h');
      root.style.removeProperty('--view-h');
      root.style.removeProperty('--track-h');
      // Leave the markup the way the server sent it: every scene readable.
      for (const s of scenes) {
        delete s.el.dataset.past;
        delete s.el.dataset.cue;
        if (s.index === 0) s.el.dataset.active = '1';
        else delete s.el.dataset.active;
      }
      heroScene.el.style.removeProperty('--hero');
      for (const g of ghosts) for (const el of g.els) flag(el, 'on', g.name === 'hero' && el === g.els[0]);
      if (ghosts[0] && ghosts[0].els[0]) delete ghosts[0].els[0].dataset.hop;
      if (heroCue) delete heroCue.dataset.on;
      if (sheet) {
        delete sheet.dataset.on;
        delete sheet.dataset.wiping;
      }
      for (const name of STAGE_VARS) stage.style.removeProperty(name);
      if (header) {
        header.dataset.locked = '0';
        delete header.dataset.tone;
        header.dataset.stuck = window.scrollY > 12 ? '1' : '0';
      }
      delete html.dataset.story;
    },
  };
}
