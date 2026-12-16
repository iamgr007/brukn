// Camera rig: frames a subject by lens shift.
//
// The film is shot on one long lens. On phones the horizontal field of view is
// fixed (16 degrees), so props are sized against the screen WIDTH and a shorter
// screen never rescales them. On wide screens the vertical field is fixed (26
// degrees) against a reference height. The subject is then placed anywhere on
// screen by shifting the lens (a view offset) instead of turning the camera, so
// a mug low in the frame keeps upright sides.

import * as THREE from './three.js';
import { DEG } from './core/math.js';

const TAN_PHONE = Math.tan(8 * DEG); // half of the 16 degree horizontal field
const TAN_WIDE = Math.tan(13 * DEG); // half of the 26 degree vertical field

export function createCameraRig(camera) {
  const view = {
    w: 1, // canvas size, CSS px
    h: 1,
    visibleH: 1, // the part of the canvas that is always on screen (browser bars showing)
    wide: false, // desktop layout
    ref: 1, // the length sizes are measured against: the width on phones, a height on wide screens
  };
  const point = new THREE.Vector3();

  return {
    view,

    setView(w, h, visibleH, wide) {
      view.w = Math.max(1, w);
      view.h = Math.max(1, h);
      view.visibleH = Math.min(Math.max(1, visibleH || h), view.h);
      view.wide = !!wide;
      view.ref = view.wide ? Math.min(view.visibleH, 0.7 * view.w) : view.w;
      const tanV = view.wide ? TAN_WIDE * (view.h / view.ref) : TAN_PHONE * (view.h / view.w);
      camera.fov = (2 * Math.atan(tanV)) / DEG;
      camera.aspect = view.w / view.h;
    },

    /**
     * az, el  degrees right of the subject's front, and up.
     * zoom    how big things are: one world unit covers zoom x ref pixels at the target.
     * tx,ty,tz  the world point being framed.
     * aimX, aimY  where that point lands on screen: fractions of the width and of the visible height.
     * roll, tiltX, tiltY  small extra rotations in degrees (camera shake).
     */
    frame(az, el, zoom, tx, ty, tz, aimX, aimY, roll = 0, tiltX = 0, tiltY = 0) {
      const dist = 1 / (2 * zoom * (view.wide ? TAN_WIDE : TAN_PHONE));
      const a = az * DEG;
      const e = Math.min(el, 89.5) * DEG;
      camera.position.set(tx + dist * Math.sin(a) * Math.cos(e), ty + dist * Math.sin(e), tz + dist * Math.cos(a) * Math.cos(e));
      camera.lookAt(tx, ty, tz);
      if (roll) camera.rotateZ(roll * DEG);
      if (tiltX) camera.rotateX(tiltX * DEG);
      if (tiltY) camera.rotateY(tiltY * DEG);
      // Keep the clip planes snug round the subject: better depth precision for the shadow catcher.
      camera.near = Math.max(0.05, dist - 12);
      camera.far = dist + 40;
      const px = aimX * view.w;
      const py = aimY * view.visibleH;
      camera.setViewOffset(view.w, view.h, view.w / 2 - px, view.h / 2 - py, view.w, view.h); // also rebuilds the projection
      camera.updateMatrixWorld();
      return dist;
    },

    /** World point -> screen: out.x in widths, out.y in visible heights (the units the page's CSS uses). */
    project(x, y, z, out) {
      point.set(x, y, z).project(camera);
      out.x = point.x * 0.5 + 0.5;
      out.y = ((1 - (point.y * 0.5 + 0.5)) * view.h) / view.visibleH;
      return out;
    },
  };
}
