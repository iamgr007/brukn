// Boots the pinned story: the scroll controller starts straight away (so the copy
// and backdrop respond from the first scroll), then the 3D scene is loaded
// without blocking the first paint.

import { createStoryController } from './controller.js';
import { SCENES } from './beats.js';

/**
 * Ragged vertical edge as a CSS polygon: the torn left edge of the night sheet.
 * x is in px from the left of the sheet (the sheet element starts 12 px left of
 * where its edge is meant to be, see .stage__night), y in % of its height.
 */
function raggedEdge(seed, { at = 12, amp = 4.5, points = 44 } = {}) {
  let a = seed >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pts = [];
  for (let i = 0; i <= points; i++) {
    const y = (i / points) * 100;
    // a slow lean plus sharp little teeth, like torn paper
    const lean = Math.sin(i * 0.37 + 1.3) * amp * 0.8;
    const tooth = (rand() - 0.5) * amp * 1.5;
    pts.push(`${(at + lean + tooth).toFixed(1)}px ${y.toFixed(2)}%`);
  }
  return `polygon(${pts.join(', ')}, 100% 100%, 100% 0%)`;
}

/**
 * Start the pinned story inside `root` (the [data-story] element).
 * Returns a function that tears everything down again: the scroll controller,
 * the WebGL context and the canvas. Safe to call more than once.
 *
 * onReady: the 3D scene has drawn its first frame (or stills have taken its place).
 * onFallback: the 3D could not run; the page should switch to the plain layout.
 * onScene(name): the first time each scene shows (see controller.js).
 */
export function mountStory(root, { onReady, onFallback, onScene } = {}) {
  const stage = root.querySelector('[data-stage]');
  const host = root.querySelector('[data-canvas-host]');
  const stillsHost = root.querySelector('[data-stills]');
  let stopped = false;
  let experience = null;
  let canvas = null;

  // The pale fibre shows as a thin, uneven fringe along the torn edge of the dark paper.
  const fibre = stage.querySelector('[data-night-fibre]');
  const dark = stage.querySelector('[data-night-dark]');
  if (fibre) fibre.style.clipPath = raggedEdge(3, { at: 7.5 });
  if (dark) dark.style.clipPath = raggedEdge(11, { at: 12.5, amp: 5 });

  const controller = createStoryController(root, { onScene });

  function dropScene() {
    if (experience) experience.dispose();
    experience = null;
    if (canvas) canvas.remove();
    canvas = null;
    delete stage.dataset.live;
    delete root.dataset.live;
    if (window.__brukn && window.__brukn.controller === controller) delete window.__brukn;
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    dropScene();
    controller.destroy();
    delete stage.dataset.fallback;
    if (stillsHost) stillsHost.replaceChildren();
  }

  /** Keep the pinned layout, with one still image per scene standing in for the 3D. */
  function showStills() {
    dropScene();
    controller.setDriven(false);
    if (stillsHost && !stillsHost.childElementCount) {
      for (const name of SCENES) {
        const img = document.createElement('img');
        img.src = `/img/still-${name}.webp`;
        img.alt = '';
        img.decoding = 'async';
        stillsHost.appendChild(img);
      }
    }
    stage.dataset.fallback = 'stills';
    controller.measure();
    if (onReady) onReady();
  }

  function fail(err) {
    if (stopped) return;
    console.warn('[brukn] 3D unavailable', err);
    // Someone already scrolling must not have the page rearranged under their thumb:
    // the pinned layout stays and stills take over. At the top of the page the plain
    // layout is the better read.
    if ((window.scrollY || 0) > 24) {
      showStills();
      return;
    }
    stop();
    if (onFallback) onFallback();
  }

  (async () => {
    // Let the hero paint first, then bring in the 3D.
    await new Promise((resolve) => {
      if ('requestIdleCallback' in window) requestIdleCallback(() => resolve(), { timeout: 600 });
      else setTimeout(resolve, 120);
    });
    if (stopped) return;
    try {
      const { createExperience } = await import('../scene/experience.js');
      if (stopped) return;
      // The canvas is created here, not by React: a fresh canvas means a fresh WebGL
      // context every time the story starts, and nothing else ever touches it.
      const el = document.createElement('canvas');
      el.className = 'stage__canvas';
      el.setAttribute('aria-hidden', 'true');
      host.appendChild(el);
      canvas = el;
      const made = await createExperience({ canvas: el, stage, controller, onFatal: fail });
      if (stopped) {
        made.dispose();
        el.remove();
        return;
      }
      experience = made;
      stage.dataset.live = '1';
      root.dataset.live = '1';
      window.__brukn = { controller, experience };
      if (onReady) onReady();
    } catch (err) {
      fail(err);
    }
  })();

  return stop;
}
