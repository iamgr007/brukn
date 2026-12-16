// Shared dimensions for every prop, so separately built pieces fit together
// (the cake sits inside the mug, the mug sits on the microwave's turntable...).
//
// Units: 1 unit = 10 cm. Y is up. Each prop's origin is given below.

// ---------------------------------------------------------------- Mug -------
// Origin: centre of the base, on the table. The handle points to +X.
export const MUG = {
  height: 0.96, // top of the rim
  rOuter: 0.43, // outer radius of the body
  rInner: 0.39, // inner radius of the body (wall 0.04)
  rFoot: 0.3, // radius of the unglazed foot ring
  cornerOuter: 0.13, // rounding where the wall meets the base (outside)
  floorY: 0.08, // inner floor
  cornerInner: 0.11, // rounding where the wall meets the floor (inside)
  rimRound: 0.02, // radius of the rounded lip
  fillY: 0.6, // surface of the stirred batter (how full the mug is before baking)
  domeY: 1.1, // peak of the settled, baked cake (0.14 above the rim)
  handleReach: 0.3, // how far the handle sticks out past the body
};

/** Radius of the mug's INSIDE wall at height y (0 below the inner floor). */
export function mugInnerRadius(y) {
  const { floorY, cornerInner: c, rInner } = MUG;
  if (y <= floorY) return 0;
  if (y >= floorY + c) return rInner;
  const d = floorY + c - y; // 0 at the top of the rounded corner .. c at the floor
  return rInner - c + Math.sqrt(Math.max(0, c * c - d * d));
}

/** Radius of the mug's OUTSIDE wall at height y. */
export function mugOuterRadius(y) {
  const { cornerOuter: c, rOuter } = MUG;
  if (y >= c) return rOuter;
  const d = c - Math.max(0, y);
  return rOuter - c + Math.sqrt(Math.max(0, c * c - d * d));
}

// ------------------------------------------------------------- Sachet -------
// A flat kraft pillow pouch standing upright. Origin: centre of the bottom edge.
// The printed front faces +Z. Width along X, height along Y.
export const SACHET = {
  width: 1.0,
  height: 1.45,
  depth: 0.2, // thickness at the fullest point (it is a pillow: thin at the sealed edges)
  seal: 0.1, // height of the crimped, heat-sealed band at top and bottom
  tearY: 1.27, // height of the tear line (just under the top seal); the mouth opens here
};

// --------------------------------------------------------------- Fork -------
// Origin: the tips of the tines (centre of the four tips). The handle runs along +Y.
// The bowl of the fork (the side food sits on) faces +Z.
export const FORK = {
  length: 1.75,
  tineLength: 0.44,
  headWidth: 0.24,
};

// ------------------------------------------------------------- Kettle -------
// Gooseneck pour-over kettle. Origin: centre of the base, on the table.
// The spout points to -X (so it pours toward a mug on its left); the handle is on +X.
export const KETTLE = {
  bodyRadius: 0.62, // at the base
  bodyHeight: 1.05, // to the shoulder
  height: 1.3, // to the top of the lid knob
  spoutTip: [-1.42, 1.02, 0], // where the water leaves (kettle upright)
};

// ---------------------------------------------------------- Microwave -------
// Origin: centre of the TOP surface of the turntable (so a mug placed at the
// microwave's position stands on the turntable). The door faces +Z.
export const MICROWAVE = {
  width: 4.6,
  height: 2.7,
  depth: 3.4,
  floorDrop: 0.3, // from the turntable top down to the underside of the unit (its feet)
  cavity: { width: 3.0, height: 1.95, depth: 2.9 }, // inner space; the door window is in front of it
  cavityOffsetX: -0.55, // cavity centre relative to the unit centre (control panel is on the right)
  turntableRadius: 1.2,
};
