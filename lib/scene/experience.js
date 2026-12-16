// The 3D experience: owns the renderer and the frame loop, reads the story
// position from the scroll controller, smooths it, and hands it to the story
// (story.js) which poses every prop and the camera.

import { createStage } from './core/stage.js';
import { detectQuality, createGovernor } from './core/quality.js';
import { fontsReady } from './core/textures.js';
import { clamp, damp } from './core/math.js';
import { createStory } from './story.js';

/**
 * canvas: a fresh <canvas> (see story/boot.js). stage: the pinned stage element.
 * controller: the scroll controller. onFatal(err): the WebGL context was lost and did not come back.
 */
export async function createExperience({ canvas, stage: stageEl, controller, onFatal }) {
  const query = new URLSearchParams(location.search);
  const quality = detectQuality(query.get('tier') || undefined);

  // Throws if a WebGL2 context cannot be created: boot.js then falls back to the plain layout.
  const stage = createStage({ canvas, quality });
  let disposed = false;
  const ctx = {
    renderer: stage.renderer,
    quality,
    stage,
    maxAnisotropy: stage.renderer.capabilities.getMaxAnisotropy(),
    hop: () => controller.hop(), // the giant word jumps when the fork presses in during the load-in
  };

  await fontsReady();
  const story = await createStory(ctx);

  // --- Sizing -----------------------------------------------------------------
  // The stage element is 100lvh tall, so it does not change when mobile browser
  // bars slide away. `visible` is the part of it the person can actually see now.
  let lastW = 0;
  let lastH = 0;
  function resize(force) {
    const w = stageEl.clientWidth || window.innerWidth;
    const h = stageEl.clientHeight || window.innerHeight;
    if (!force && w === lastW && h === lastH) return;
    lastW = w;
    lastH = h;
    stage.resize(w, h, quality.dpr);
  }
  resize(true);

  // A new size is applied inside the next frame, right before it renders: resizing the canvas
  // clears it, and a cleared canvas must never reach the screen.
  let needResize = false;
  let resizeTimer = 0;
  const askResize = (delay) => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!needResize) needResize = true;
      wake();
    }, delay);
  };
  const onResize = () => askResize(100);
  const onTurn = () => askResize(300);
  window.addEventListener('resize', onResize, { passive: true });
  window.addEventListener('orientationchange', onTurn, { passive: true });
  // The story controller locks the stage's height a moment after the window changes (and grows it when
  // an in-app browser's bars hide), so also follow the element itself: after a rotation the canvas
  // must not keep the old height.
  const sizeWatch = 'ResizeObserver' in window ? new ResizeObserver(() => askResize(0)) : null;
  if (sizeWatch) sizeWatch.observe(stageEl);

  // --- Pointer parallax (mouse only; phones stay still, no motion permission prompts) ---
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  const onPointer = (e) => {
    wake();
    if (e.pointerType && e.pointerType !== 'mouse') return;
    pointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.ty = (e.clientY / window.innerHeight) * 2 - 1;
  };
  window.addEventListener('pointermove', onPointer, { passive: true });

  // --- Sleep when nobody is doing anything ----------------------------------------------
  // Five seconds after the last scroll, touch, key or mouse move (and never during the load-in)
  // the film's idle life (steam, ooze) slows to a still over 1.5 s and rendering stops. Any input
  // wakes it, and time picks up again over 0.4 s. Saves battery on phones that sit on one scene.
  const IDLE_AFTER = 5;
  let lastInput = performance.now();
  let timeRate = 1;
  let asleep = false;
  const onInput = () => wake();
  const INPUTS = ['scroll', 'wheel', 'touchstart', 'touchmove', 'keydown'];
  for (const type of INPUTS) window.addEventListener(type, onInput, { passive: true });

  // --- Adaptive quality ---------------------------------------------------------
  const governor = createGovernor(quality, (q, reason) => {
    if (reason === 'dpr') needResize = 'force'; // same size, new pixel ratio
    else if (reason === 'shadows') {
      // Switching shadows off would recompile every shader mid-scroll: a smaller map instead.
      const shadow = stage.key && stage.key.shadow;
      if (shadow && shadow.mapSize.x > 512) {
        shadow.mapSize.set(512, 512);
        if (shadow.map) {
          shadow.map.dispose();
          shadow.map = null;
        }
      }
    }
    if (story.setQuality) story.setQuality(q);
  });

  // --- ?debug=1: a small readout for checking real phones (in-app browsers included) -------
  let debugEl = null;
  let debugAt = 0;
  let debugFrames = 0;
  if (query.get('debug') === '1') {
    debugEl = document.createElement('pre');
    debugEl.style.cssText =
      'position:fixed;left:4px;bottom:4px;z-index:9999;margin:0;padding:4px 6px;font:11px/1.35 ui-monospace,monospace;color:#fff;background:rgba(0,0,0,.6);border-radius:4px;pointer-events:none;white-space:pre';
    document.body.appendChild(debugEl);
  }
  function debugTick(now) {
    debugFrames++;
    if (now - debugAt < 500) return;
    const fps = (debugFrames * 1000) / Math.max(1, now - debugAt);
    debugAt = now;
    debugFrames = 0;
    const info = stage.renderer.info.render;
    const cs = getComputedStyle(document.documentElement);
    debugEl.textContent =
      `${fps.toFixed(0)} fps  ${quality.tier}  dpr ${quality.dpr}  T ${T.toFixed(3)}${asleep ? '  asleep' : ''}\n` +
      `calls ${info.calls}  tris ${info.triangles}  canvas ${lastW}x${lastH}\n` +
      `inner ${window.innerWidth}x${window.innerHeight}  stage-h ${cs.getPropertyValue('--stage-h').trim()}  view-h ${cs.getPropertyValue('--view-h').trim()}`;
  }

  // --- Frame loop -----------------------------------------------------------------
  const frozenTime = query.has('time') ? Number(query.get('time')) : null;
  let T = controller.state.T + controller.state.exit;
  let last = performance.now();
  let clock = 0; // seconds of visible, running time (the load-in uses this)
  let lifeTime = 0; // the clock the idle life runs on: it slows to a stop before the film sleeps
  let liveAt = -1;
  let raf = 0;
  let running = false;
  let lost = false;

  const view = { T: 0, time: 0, dt: 0, aspect: 1, intro: 1, pointer, visibleFrac: 1, quality, w: 1, h: 1, viewH: 1, wide: false, heroAimY: 0.64 };
  // Layout facts the story needs to frame its shots: canvas size, the always-visible height, which layout.
  function readLayout() {
    view.w = lastW;
    view.h = lastH;
    view.viewH = Math.min(controller.state.viewH || lastH, lastH);
    view.wide = controller.state.wide;
    view.heroAimY = controller.state.heroAimY;
    view.aspect = stage.size.aspect;
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    clock += dt;
    if (needResize) {
      resize(needResize === 'force');
      needResize = false;
    }

    const target = controller.state.T + controller.state.exit;
    // Critically damped follow: direct enough to feel attached to the finger, soft enough to hide scroll steps.
    T = damp(T, target, 13, dt);
    const settled = Math.abs(T - target) < 0.0004;
    if (settled) T = target;

    pointer.x = damp(pointer.x, pointer.tx, 4, dt);
    pointer.y = damp(pointer.y, pointer.ty, 4, dt);

    if (liveAt < 0) liveAt = clock;
    const intro = frozenTime !== null ? 1 : clamp((clock - liveAt) / 2.2);
    const idle = frozenTime === null && intro >= 1 && settled && (now - lastInput) / 1000 > IDLE_AFTER;
    timeRate = idle ? Math.max(0, timeRate - dt / 1.5) : Math.min(1, timeRate + dt / 0.4);
    const rate = timeRate * timeRate * (3 - 2 * timeRate); // eased, so the life settles instead of stopping dead
    lifeTime += dt * rate;

    view.T = T;
    view.time = frozenTime !== null ? frozenTime : lifeTime;
    view.dt = dt * rate;
    readLayout();
    view.intro = intro;
    // how much of the (large-viewport) stage is really on screen right now
    view.visibleFrac = clamp(window.innerHeight / Math.max(1, lastH), 0.6, 1);

    story.update(view); // poses the props, the lights and the camera
    // The backdrop, giant words and paper edge move on the same frame, from the same smoothed T.
    controller.paint(T, story.overlay ? story.overlay(view) : null);
    canvas.style.opacity = String(clamp((clock - liveAt) / 0.3) * (story.alpha ? story.alpha(view) : 1));
    stage.render();
    governor.tick(dt);
    if (debugEl) debugTick(now);
    if (idle && timeRate === 0) {
      asleep = true; // the last frame stays on screen; the next input wakes the loop
      stop();
      if (debugEl) {
        debugAt = 0;
        debugTick(now);
      }
    }
  }

  function start() {
    if (running || lost || disposed) return;
    running = true;
    controller.setDriven(true);
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    if (!running) return;
    running = false;
    controller.setDriven(false);
    cancelAnimationFrame(raf);
  }

  // Only render while the stage is on screen, the tab is visible and someone is doing something.
  let onScreen = true;
  const sync = () => {
    if (onScreen && document.visibilityState === 'visible' && !asleep) start();
    else stop();
  };
  function wake() {
    lastInput = performance.now();
    if (!asleep) return;
    asleep = false;
    sync();
  }
  let io = null;
  if ('IntersectionObserver' in window) {
    io = new IntersectionObserver(
      ([entry]) => {
        onScreen = entry.isIntersecting;
        sync();
      },
      { threshold: 0 },
    );
    io.observe(stageEl);
  }
  document.addEventListener('visibilitychange', sync);

  // --- Context loss (backgrounded tabs, memory pressure on phones) -------------------
  // The browser usually hands the context back within a moment. If it does not,
  // give up on 3D and let the page fall back to the plain layout.
  let lostTimer = 0;
  const onLost = (e) => {
    e.preventDefault();
    lost = true;
    stop();
    clearTimeout(lostTimer);
    lostTimer = setTimeout(() => {
      if (lost && !disposed && onFatal) onFatal(new Error('WebGL context lost'));
    }, 5000);
  };
  const onRestored = () => {
    clearTimeout(lostTimer);
    lost = false;
    stage.rebuildEnvironment();
    resize(true);
    sync();
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  // Warm up: compile shaders off the critical path where the browser supports it, then draw one frame.
  readLayout();
  view.T = T;
  story.update(view);
  try {
    if (stage.renderer.compileAsync) await stage.renderer.compileAsync(stage.scene, stage.camera);
  } catch {
    /* fall through to a normal first render */
  }
  stage.render();
  sync();

  return {
    stage,
    story,
    quality,
    get T() {
      return T;
    },
    /** True while the loop sleeps because nobody is doing anything (tests and ?debug=1). */
    get asleep() {
      return asleep;
    },
    /** Jump the story (dev tools and tests): scrolls the page to story position t. */
    goto(t) {
      window.scrollTo(0, controller.scrollForT(t));
      controller.update();
      T = controller.state.T + controller.state.exit;
    },
    renderNow() {
      readLayout();
      view.T = T;
      story.update(view);
      stage.render();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stop();
      clearTimeout(resizeTimer);
      clearTimeout(lostTimer);
      if (io) io.disconnect();
      if (sizeWatch) sizeWatch.disconnect();
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onTurn);
      window.removeEventListener('pointermove', onPointer);
      for (const type of INPUTS) window.removeEventListener(type, onInput);
      if (debugEl) debugEl.remove();
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      story.dispose();
      stage.dispose();
    },
  };
}
