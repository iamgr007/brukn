// The microwave: the visitor's own counter-top oven, so a friendly cream-enamel
// 1970s box with no branding, no digits and no display. One big knurled dial with
// plain tick marks, one indicator lamp, a steel-framed window with the classic
// perforated screen, and a lit cavity the film looks into.
//
// Origin: centre of the TOP surface of the glass turntable (a mug placed at the
// microwave's position stands on it). The door faces +Z and is hinged on the left.
// The unit's centre sits at x = +0.55 because the control panel is on the right.
//
// Draw calls: body enamel (housing + fascia + cavity), body steel (trim, collars, feet),
// door enamel, door steel (frame + handle), door glass, dial, roller ring, glass tray,
// contact shadow, light spill; the body and both door meshes also cast shadows.

import * as THREE from '../three.js';
import { clamp, lerp, smoothstep, ease, DEG } from '../core/math.js';
import { lathe, disposeTree } from '../core/geo.js';
import { blobShadowMaterial, PALETTE } from '../core/materials.js';
import { MICROWAVE as M } from './dims.js';
import { grow, ring, arcRings, loft, sheet, knobParts, createPaintBuilder } from './microwave.geo.js';
import {
  LAMP_WARM,
  LAMP_LOW,
  peelNormalTexture,
  grainTexture,
  dotScreenTexture,
  contactShadowTexture,
  createPaintMaterial,
  createSteelMaterial,
  createScreenMaterial,
  createTrayMaterial,
  createSpillMaterial,
} from './microwave.mat.js';

const HALF_PI = Math.PI / 2;

// ----------------------------------------------------------------- layout ---
const CX = -M.cavityOffsetX; // unit centre in x (the origin is the turntable, which is the cavity centre)
const X0 = CX - M.width / 2;
const X1 = CX + M.width / 2;
const Y_FEET = -M.floorDrop;
const Y_TOP = Y_FEET + M.height;
const FOOT_H = 0.12;
const Y_BOT = Y_FEET + FOOT_H; // underside of the housing
const Z_BACK = -M.depth / 2;
const Z_FRONT = M.depth / 2; // face of the door and fascia
const TRAY_STACK = 0.11; // cavity floor up to the top of the glass (roller ring + tray)
const Y_FLOOR = -TRAY_STACK;
const Y_CEIL = Y_FLOOR + M.cavity.height;
const Z_MOUTH = M.cavity.depth / 2; // cavity mouth = front edge of the housing wrap
const Z_CAV_BACK = -M.cavity.depth / 2;

const R_BODY = 0.28; // the friendly corner radius, seen from the front
const INSET = 0.025; // fascia parts sit this far inside the wrap's outline
const GAP = 0.03; // shadow gap between door, panel and hood
const BEVEL = 0.035; // rounded front edge of every fascia part
const DENSITY = 0.8; // enamel-wobble tiles per unit

const box = (xa, xb, ya, yb, r) => ({ cx: (xa + xb) / 2, cy: (ya + yb) / 2, hw: (xb - xa) / 2, hh: (yb - ya) / 2, r });
const centre = (rect) => ({ cx: rect.cx, cy: rect.cy, hw: 0, hh: 0, r: 0 });

// corner radii are [bottomRight, topRight, topLeft, bottomLeft]
const BODY = box(X0, X1, Y_BOT, Y_TOP, R_BODY);
const CAVITY = box(-M.cavity.width / 2, M.cavity.width / 2, Y_FLOOR, Y_CEIL, 0.07);
const Y_SPLIT = 1.97; // the seam under the hood
const X_SPLIT = 1.675; // the seam between door and control panel (door = left three-quarters)
const HOOD = box(X0 + INSET, X1 - INSET, Y_SPLIT + GAP / 2, Y_TOP - INSET, [0.02, R_BODY - INSET, R_BODY - INSET, 0.02]);
const DOOR = box(X0 + INSET, X_SPLIT - GAP / 2, Y_BOT + INSET, Y_SPLIT - GAP / 2, [0.05, 0.05, 0.05, R_BODY - INSET]);
const PANEL = box(X_SPLIT + GAP / 2, X1 - INSET, Y_BOT + INSET, Y_SPLIT - GAP / 2, [R_BODY - INSET, 0.05, 0.05, 0.05]);
const WINDOW = { cx: -0.04, cy: DOOR.cy, hw: 1.27, hh: 0.8, r: 0.2 }; // the visible glass
const FRAME_W = 0.1; // steel bezel round the window
const FRAME_H = 0.04;
const Z_GLASS = Z_FRONT - 0.045;

const HINGE_X = DOOR.cx - DOOR.hw;
const HINGE_Z = Z_MOUTH + 0.012;
const DOOR_SWING = 105 * DEG;

const HANDLE_X = DOOR.cx + DOOR.hw - 0.15;
const DIAL_X = PANEL.cx;
const DIAL_Y = 0.74;
const DIAL_START = -150 * DEG; // clockwise from 12 o'clock
const DIAL_SWEEP = 300 * DEG;
const DIAL_TICKS = 30;
const LAMP_Y = 1.53;

const BULB = new THREE.Vector3(M.cavity.width / 2, 1.42, -0.3); // the fitting on the right wall
const LAMP_POWER = 12; // PointLight intensity at glow = 1: in the film the oven is the main light, so it must light the mug as well as the walls
const NIGHT_ENV = 0.25; // stage.light.env at the 10 pm mood (1 by day): how the prop tells day from night
const BLOB = 0.3; // contact shadow opacity on kraft; the rig's walnut blob is 1.1x as strong
const SWEEP = 0.72; // the page as the enamel mirrors it behind the unit: the studio floor's level at the horizon (env.js)
// The room's ambient at 10 pm, linear, about unit luminance. The studio is neutral, so a dim warm lamp over a
// neutral fill left the cream enamel a muddy olive in the film's dark beat; a room lit by a warm lamp bounces
// warm. Red rather than amber: Neutral's toe drains blue from dim cream, so an amber tint reads as mustard.
const AMBIENT_NIGHT = new THREE.Color(1.38, 0.9, 0.82);

// ----------------------------------------------------------------- finishes ---
// Albedos are the colours meant to be seen: the rig is calibrated so they need no darkening.
// Anything with metal > 0 is built into the steel meshes, which reflect the stage's gloss studio.
const PAINT = {
  enamel: { color: '#FFF6E4', rough: 0.36, coat: 0.9 },
  cavity: { color: '#DDD1BA', rough: 0.62, inside: 1 },
  jamb: { color: '#DDD1BA', rough: 0.5, coat: 0.3, glow: 0.03 },
  steel: { color: '#D6D1CB', metal: 1, rough: 0.14 },
  steelSatin: { color: '#CDC8C1', metal: 1, rough: 0.3 },
  pointer: { color: '#F4EBDC', rough: 0.4, coat: 0.3, lamp: 0.05 }, // ivory fill in the knob: reads on dark chrome by day and at night
  rubber: { color: '#2A211B', rough: 0.85 },
  seam: { color: '#17110D', rough: 0.9, ao: 0.3 },
  vent: { color: '#2A221C', rough: 0.8, inside: 1 },
  print: { color: '#4B3728', rough: 0.55, coat: 0.3 },
  inner: { color: '#3B3029', rough: 0.55, coat: 0.25 },
  gasket: { color: '#1C1612', rough: 0.7 },
  lens: { color: '#6B2E0C', rough: 0.25, coat: 1, lamp: 1.7 },
  bulb: { color: '#FFF1D6', rough: 0.35, coat: 0.5, glow: 6, inside: 1 },
  mica: { color: '#C2AD8C', rough: 0.6, coat: 0.1, inside: 1 },
  plastic: { color: '#EDE5D6', rough: 0.45, coat: 0.3, inside: 1 },
};

const move = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
const turned = (profile, segments) => lathe(profile, { segments }).rotateX(HALF_PI); // a lathe about +Z

/** A fascia plate: straight sides from z0, a rounded front edge, a flat face at z1. */
function plateRings(rect, z0, z1) {
  return [
    ring(rect, z0, 1, 0),
    ...arcRings(rect, -BEVEL, z1 - BEVEL, BEVEL, BEVEL, 0, HALF_PI, 3),
    ring(grow(rect, -BEVEL), z1, 0, 1, true),
  ];
}

/** A low rounded bar lying on a face: half-round in section. */
function plateRings2(rect, z0, rise) {
  return arcRings(rect, -rect.hh, z0, rect.hh, rise, 0, HALF_PI, 4);
}

// Ambient light thins out toward the counter and under the unit.
const nearCounter = (p, n, out) => {
  out.ao *= lerp(0.6, 1, smoothstep(Y_BOT - 0.05, Y_BOT + 0.45, p.y));
};

// Inside the cavity: the room's light fades toward the back (the cream walls bounce some of it on),
// and the lamp's bounce is strongest near the fitting.
const inCavity = (p, n, out) => {
  const mouth = smoothstep(Z_CAV_BACK, Z_MOUTH, p.z);
  out.ao = 0.4 + 0.45 * mouth * mouth;
  const d = p.distanceTo(BULB);
  out.glow = 0.04 + 0.16 / (1 + 0.5 * d * d);
};

// ------------------------------------------------------------------- parts ---

function buildBody() {
  const b = createPaintBuilder();
  const opts = { k: 8, density: DENSITY };

  // Housing wrap: flat back, rounded back edge, one run of enamel to the front. The back is a few
  // nested rings, not one fan, so the shade near the counter stays a level band across it.
  const rb = 0.1;
  b.add(
    loft(
      [
        ring(centre(BODY), Z_BACK, 0, -1, true),
        ...[0.9, 0.45, 0.25].map((s) => ring(grow(BODY, -s), Z_BACK, 0, -1, true)),
        ring(grow(BODY, -rb), Z_BACK, 0, -1, true),
        ...arcRings(BODY, -rb, Z_BACK + rb, rb, rb, -HALF_PI, 0, 4),
        ring(BODY, Z_MOUTH, 1, 0),
      ],
      opts,
    ),
    PAINT.enamel,
    { shade: nearCounter },
  );

  // Door jamb: the housing's front face round the cavity mouth (seen when the door is open).
  b.add(loft([ring(BODY, Z_MOUTH, 0, 1, true), ring(CAVITY, Z_MOUTH, 0, 1, true)], opts), PAINT.jamb, { shade: nearCounter });

  // Cavity: five enamel walls with coved corners and a shallow stamped panel on the back wall.
  const cove = 0.07;
  const stamp = { cx: CAVITY.cx, cy: CAVITY.cy, hw: CAVITY.hw - 0.3, hh: CAVITY.hh - 0.3, r: 0.14 };
  const walls = [];
  for (let i = 0; i < 8; i++) walls.push(ring(CAVITY, lerp(Z_MOUTH, Z_CAV_BACK + cove, i / 8), -1, 0));
  b.add(
    loft(
      [
        ...walls,
        ...arcRings(CAVITY, -cove, Z_CAV_BACK + cove, cove, cove, 0, -HALF_PI, 3, -1),
        ring(grow(CAVITY, -cove), Z_CAV_BACK, 0, 1, true),
        ring(stamp, Z_CAV_BACK, 0, 1, true),
        ring(stamp, Z_CAV_BACK, 0.42, 0.9),
        ring(grow(stamp, -0.03), Z_CAV_BACK + 0.014, 0.42, 0.9),
        ring(grow(stamp, -0.03), Z_CAV_BACK + 0.014, 0, 1, true),
        ring(grow(stamp, -0.4), Z_CAV_BACK + 0.014, 0, 1, true),
        ring(centre(stamp), Z_CAV_BACK + 0.014, 0, 1, true),
      ],
      { k: 4, e: 6, density: DENSITY },
    ),
    PAINT.cavity,
    { shade: inCavity },
  );

  // A soft pool of shade on the floor under the tray, so whatever stands on the glass feels planted.
  b.add(new THREE.CircleGeometry(0.8, 32).rotateX(-HALF_PI), PAINT.cavity, {
    matrix: move(0, Y_FLOOR + 0.005, 0),
    uvScale: 0,
    shade: (p, n, out) => {
      inCavity(p, n, out);
      const k = lerp(0.6, 1, smoothstep(0.15, 0.8, Math.hypot(p.x, p.z)));
      out.r *= k;
      out.g *= k;
      out.b *= k;
    },
  });

  // Drive hub in the middle of the floor.
  b.add(new THREE.CylinderGeometry(0.06, 0.1, 0.06, 20), PAINT.plastic, { matrix: move(0, Y_FLOOR + 0.03, 0), uvScale: 0, shade: inCavity });

  // Lamp fitting on the right wall: a pillowed glass lens in a steel collar.
  const lensRect = { cx: 0, cy: 0, hw: 0.17, hh: 0.11, r: 0.05 };
  const onRightWall = move(BULB.x, BULB.y, BULB.z).multiply(new THREE.Matrix4().makeRotationY(-HALF_PI));
  b.add(
    loft([...arcRings(lensRect, -0.03, 0, 0.03, 0.022, 0, HALF_PI, 3), ring(centre(lensRect), 0.03, 0, 1)], { k: 4 }),
    PAINT.bulb,
    { matrix: onRightWall, uvScale: 0 },
  );
  b.add(loft(arcRings(lensRect, 0.02, 0, 0.02, 0.016, 0, Math.PI, 4), { k: 4 }), { ...PAINT.steelSatin, inside: 1, glow: 0.6 }, { matrix: onRightWall, uvScale: 0 });

  // Waveguide cover: the mica plate every microwave has on the wall beside the lamp.
  b.add(new THREE.BoxGeometry(0.012, 0.6, 0.52), PAINT.mica, { matrix: move(BULB.x - 0.006, 0.82, 0.5), uvScale: 0, shade: inCavity });

  // A patch of vent perforations high on the opposite wall, staggered like punched sheet.
  const facingIn = new THREE.Matrix4().makeRotationY(HALF_PI);
  for (let i = 0; i < 12; i++) {
    for (let j = 0; j < 7; j++) {
      const m = move(-M.cavity.width / 2 + 0.004, 1.2 + j * 0.048, -0.95 + i * 0.056 + (j % 2) * 0.028).multiply(facingIn);
      b.add(new THREE.CircleGeometry(0.016, 10), PAINT.vent, { matrix: m, uvScale: 0, shade: inCavity });
    }
  }

  // Fascia: the hood above the door ...
  b.add(loft([...plateRings(HOOD, Z_MOUTH, Z_FRONT), ring(centre(HOOD), Z_FRONT, 0, 1, true)], { k: 6, density: DENSITY }), PAINT.enamel, {
    shade: nearCounter,
  });
  // ... and the control panel on the right. Its face is skinned in to the dial, so the knob can sit
  // in a soft pool of its own shade.
  const round = (r) => ({ cx: DIAL_X, cy: DIAL_Y, hw: r, hh: r, r });
  b.add(
    loft([...plateRings(PANEL, Z_MOUTH, Z_FRONT), ...[0.52, 0.46, 0.41, 0.36, 0.3].map((r) => ring(round(r), Z_FRONT, 0, 1, true))], { k: 8, density: DENSITY }),
    PAINT.enamel,
    {
      shade: (p, n, out) => {
        nearCounter(p, n, out);
        if (p.z > Z_FRONT - 1e-4) out.ao *= lerp(0.5, 1, smoothstep(0.3, 0.52, Math.hypot(p.x - DIAL_X, p.y - DIAL_Y)));
      },
    },
  );

  // A slim half-round steel moulding along the foot of the hood.
  const trim = box(HOOD.cx - HOOD.hw + 0.12, HOOD.cx + HOOD.hw - 0.12, HOOD.cy - HOOD.hh + 0.03, HOOD.cy - HOOD.hh + 0.078, 0.024);
  b.add(loft([...plateRings2(trim, Z_FRONT, 0.022), ring(centre(trim), Z_FRONT + 0.022, 0, 1)], { k: 4 }), PAINT.steel, { uvScale: 0 });

  // Shadow gaps: dark strips on the jamb behind the seams between door, panel and hood.
  const seamZ = Z_MOUTH + 0.004;
  b.add(new THREE.PlaneGeometry(M.width - INSET * 2 - 0.24, GAP + 0.012), PAINT.seam, { matrix: move(CX, Y_SPLIT, seamZ), uvScale: 0 });
  b.add(new THREE.PlaneGeometry(GAP + 0.012, DOOR.hh * 2 - 0.06), PAINT.seam, { matrix: move(X_SPLIT, DOOR.cy, seamZ), uvScale: 0 });
  // Latch slots on the jamb, where the door's two hooks go in.
  for (const dy of [-0.52, 0.52]) {
    b.add(new THREE.PlaneGeometry(0.06, 0.16), PAINT.seam, { matrix: move(DOOR.cx + DOOR.hw - 0.075, DOOR.cy + dy, seamZ), uvScale: 0 });
  }

  // Dial escutcheon and the ring of plain tick marks (no numerals anywhere).
  const face = Z_FRONT + 0.004;
  b.add(
    turned(
      [
        [0.352, 0],
        [0.35, 0.008],
        [0.339, 0.015],
        [0.32, 0.015],
        [0.311, 0.008],
        [0.311, 0],
      ],
      64,
    ),
    PAINT.steel,
    { matrix: move(DIAL_X, DIAL_Y, Z_FRONT), uvScale: 0 },
  );
  for (let i = 0; i <= DIAL_TICKS; i++) {
    const major = i % 5 === 0;
    const len = major ? 0.09 : 0.052;
    const a = DIAL_START + (DIAL_SWEEP * i) / DIAL_TICKS;
    const m = move(DIAL_X, DIAL_Y, face)
      .multiply(new THREE.Matrix4().makeRotationZ(-a))
      .multiply(move(0, 0.395 + len / 2, 0));
    b.add(new THREE.PlaneGeometry(major ? 0.021 : 0.012, len), PAINT.print, { matrix: m, uvScale: 0 });
  }

  // Indicator lamp: an amber jewel in a steel collar, above the dial.
  b.add(
    turned(
      [
        [0.094, 0],
        [0.092, 0.01],
        [0.082, 0.018],
        [0.066, 0.018],
        [0.058, 0.01],
        [0.058, 0],
      ],
      32,
    ),
    PAINT.steel,
    { matrix: move(DIAL_X, LAMP_Y, Z_FRONT), uvScale: 0 },
  );
  b.add(
    turned(
      [
        [0.058, 0],
        [0.056, 0.014],
        [0.045, 0.028],
        [0.025, 0.037],
        [0, 0.04],
      ],
      32,
    ),
    PAINT.lens,
    { matrix: move(DIAL_X, LAMP_Y, Z_FRONT), uvScale: 0 },
  );

  // Vent slots: a row on each side of the housing, toward the back. Each is pressed into the sheet,
  // so a soft rolled lip rings the dark slot and catches the light.
  const slot = { cx: 0, cy: 0, hw: 0.028, hh: 0.26, r: 0.028 };
  for (const side of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      const m = move(side > 0 ? X1 + 0.002 : X0 - 0.002, 1.45, -1.15 + i * 0.14).multiply(new THREE.Matrix4().makeRotationY(side * HALF_PI));
      b.add(loft(arcRings(slot, 0.009, 0, 0.009, 0.008, 0, Math.PI, 5), { k: 4 }), PAINT.enamel, { matrix: m, uvScale: 0, shade: nearCounter });
      b.add(loft([ring(slot, 0.001, 0, 1, true), ring(centre(slot), 0.001, 0, 1, true)], { k: 4 }), PAINT.seam, { matrix: m, uvScale: 0 });
    }
  }

  // Little feet: turned steel studs on rubber pads. The front pair sits close to the fascia so it shows.
  for (const x of [X0 + 0.48, X1 - 0.48]) {
    for (const z of [-1.2, 1.2]) {
      const m = move(x, 0, z);
      b.add(
        lathe(
          [
            [0, Y_FEET],
            [0.118, Y_FEET],
            [0.118, Y_FEET + 0.022],
          ],
          { segments: 24 },
        ),
        PAINT.rubber,
        { matrix: m, uvScale: 0 },
      );
      b.add(
        lathe(
          [
            [0.11, Y_FEET + 0.022],
            [0.124, Y_FEET + 0.05],
            [0.15, Y_BOT + 0.004],
          ],
          { segments: 24 },
        ),
        { ...PAINT.steel, ao: 0.7 },
        { matrix: m, uvScale: 0 },
      );
    }
  }
  return b.build();
}

/** The door, built in body coordinates and then moved so the hinge line is its own Y axis. */
function buildDoor() {
  const b = createPaintBuilder();
  const toHinge = move(-HINGE_X, 0, -HINGE_Z);
  const opts = { k: 8, density: DENSITY };
  const frameOuter = grow(WINDOW, FRAME_W);

  // Enamel slab: sides, rounded front edge, and the face up to the steel frame. The middle ring
  // carries the frame's shade and must stay inside the flat face (the face's top and bottom are 0.12 out).
  b.add(loft([...plateRings(DOOR, HINGE_Z, Z_FRONT), ring(grow(frameOuter, 0.11), Z_FRONT, 0, 1, true), ring(frameOuter, Z_FRONT, 0, 1, true)], opts), PAINT.enamel, {
    matrix: toHinge,
    shade: (p, n, out) => {
      nearCounter(p, n, out);
      // the frame stands proud: the enamel right beside it sits in its shade
      const dx = Math.abs(p.x + HINGE_X - WINDOW.cx) - WINDOW.hw - FRAME_W;
      const dy = Math.abs(p.y - WINDOW.cy) - WINDOW.hh - FRAME_W;
      if (p.z + HINGE_Z > Z_FRONT - 1e-4) out.ao *= lerp(0.6, 1, smoothstep(0, 0.14, Math.max(dx, dy)));
    },
  });

  // Polished steel frame: a half-round bezel. Its inner flank picks up the oven's glow.
  b.add(loft(arcRings(WINDOW, FRAME_W / 2, Z_FRONT, FRAME_W / 2, FRAME_H, 0, Math.PI, 8), opts), PAINT.steel, {
    matrix: toHinge,
    shade: (p, n, out) => {
      const inward = -(n.x * (p.x + HINGE_X - WINDOW.cx)) / WINDOW.hw - (n.y * (p.y - WINDOW.cy)) / WINDOW.hh;
      out.glow = 0.35 * clamp(inward * 1.5);
    },
  });
  // The step down from the frame to the glass: a dark gasket that catches the warm spill.
  b.add(loft([ring(WINDOW, Z_FRONT, -1, 0), ring(WINDOW, Z_GLASS - 0.003, -1, 0)], opts), { ...PAINT.gasket, glow: 0.5 }, { matrix: toHinge });

  // Inside face: the door's metal skin round the edge (it is what seals on the jamb), a dark choke
  // cover standing a little proud of it, and the reveal through the door's thickness to the glass.
  const spillOnLiner = (p, n, out) => {
    // lamp light spilling onto the inside face, strongest round the window
    const dx = Math.max(Math.abs(p.x + HINGE_X - WINDOW.cx) - WINDOW.hw, 0);
    const dy = Math.max(Math.abs(p.y - WINDOW.cy) - WINDOW.hh, 0);
    out.glow = 0.1 / (1 + 6 * Math.hypot(dx, dy));
  };
  const seal = grow(DOOR, -0.1);
  const liner = grow(WINDOW, 0.05);
  const zCover = HINGE_Z - 0.01; // still clear of the jamb when the door is shut
  b.add(loft([ring(DOOR, HINGE_Z, 0, -1, true), ring(seal, HINGE_Z, 0, -1, true)], opts), PAINT.jamb, { matrix: toHinge, shade: spillOnLiner });
  b.add(
    loft(
      [
        ring(seal, HINGE_Z, 1, -0.2),
        ring(grow(seal, -0.004), zCover + 0.003, 0.7, -0.7),
        ring(grow(seal, -0.012), zCover, 0, -1, true),
        ring(liner, zCover, 0, -1, true),
        ring(liner, zCover, -1, -0.26),
        ring(WINDOW, Z_GLASS + 0.003, -1, -0.26),
      ],
      opts,
    ),
    PAINT.inner,
    { matrix: toHinge, shade: spillOnLiner },
  );
  // Latch hooks on the free edge.
  for (const dy of [-0.52, 0.52]) {
    b.add(new THREE.BoxGeometry(0.05, 0.12, 0.09), PAINT.gasket, {
      matrix: toHinge.clone().multiply(move(DOOR.cx + DOOR.hw - 0.075, DOOR.cy + dy, HINGE_Z - 0.04)),
      uvScale: 0,
    });
  }

  // Handle: a vertical steel bar on two posts, on the door's right edge.
  const barZ = Z_FRONT + 0.16;
  b.add(new THREE.CapsuleGeometry(0.05, 1.4, 8, 24), PAINT.steel, {
    matrix: toHinge.clone().multiply(move(HANDLE_X, DOOR.cy, barZ)),
    uvScale: 0,
    shade: (p, n, out) => {
      out.glow = 0.45 * clamp(-n.x) ** 2; // the lit window beside it
    },
  });
  for (const dy of [-0.52, 0.52]) {
    b.add(
      turned(
        [
          [0.062, 0],
          [0.048, 0.012],
          [0.034, 0.04],
          [0.034, barZ - Z_FRONT],
        ],
        20,
      ),
      PAINT.steel,
      { matrix: toHinge.clone().multiply(move(HANDLE_X, DOOR.cy + dy, Z_FRONT)), uvScale: 0 },
    );
  }
  return b.build();
}

/** The dial knob, all steel. */
function buildKnob() {
  const b = createPaintBuilder();
  const k = knobParts();
  b.add(k.skirt, PAINT.steel, { uvScale: 0 });
  b.add(k.face, PAINT.steel, { uvScale: 0 });
  b.add(k.grip, PAINT.steelSatin);
  // The pointer: one filled line across the face and out over the skirt.
  b.add(new THREE.PlaneGeometry(0.034, 0.17), PAINT.pointer, { matrix: move(0, 0.118, k.faceZ), uvScale: 0, layer: 'steel' });
  b.add(new THREE.PlaneGeometry(0.034, 0.04), PAINT.pointer, { matrix: move(0, 0.276, k.skirtZ), uvScale: 0, layer: 'steel' });
  return b.build().steel;
}

/** Roller ring under the tray: a hoop with three little wheels. */
function buildRollers() {
  const b = createPaintBuilder();
  const y = Y_FLOOR + 0.036;
  const shade = (p, n, out) => {
    out.ao = 0.3;
    out.glow = 0.1;
  };
  b.add(new THREE.TorusGeometry(0.8, 0.014, 6, 48).rotateX(HALF_PI), PAINT.plastic, { matrix: move(0, y, 0), uvScale: 0, shade });
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Matrix4().makeRotationY((i / 3) * Math.PI * 2 + 0.5).multiply(move(0.8, y, 0));
    b.add(new THREE.CylinderGeometry(0.035, 0.035, 0.045, 14).rotateZ(HALF_PI), PAINT.plastic, { matrix: m, uvScale: 0, shade });
  }
  return b.build().paint;
}

/** Glass tray: a clear disc with a raised rim. Its flat top is y = 0, the microwave's origin. */
function buildTray() {
  const R = M.turntableRadius;
  return lathe(
    [
      [0, -0.04],
      [0.15, -0.04],
      [0.16, -0.05],
      [0.23, -0.05],
      [0.24, -0.04],
      [R - 0.15, -0.04],
      [R - 0.05, -0.028],
      [R - 0.01, -0.004],
      [R, 0.018],
      [R - 0.008, 0.036],
      [R - 0.028, 0.043],
      [R - 0.05, 0.036],
      [R - 0.08, 0.012],
      [R - 0.13, 0.001],
      [R - 0.3, 0],
      [0, 0],
    ],
    { segments: 72 },
  );
}

/**
 * Light leaving the oven, as two additive quads: the warm pool on the counter in front of the door
 * (uv.y runs away from the unit) and the halo round the indicator lamp.
 */
function buildSpill() {
  const g = new THREE.BufferGeometry();
  const y = Y_FEET + 0.006;
  const zNear = Z_FRONT - 0.15;
  const zFar = Z_FRONT + 4.4;
  const half = 3.3;
  const h = 0.34;
  const hz = Z_FRONT + 0.06;
  // prettier-ignore
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    -half, y, zNear,  half, y, zNear,  half, y, zFar,  -half, y, zFar,
    DIAL_X - h, LAMP_Y - h, hz,  DIAL_X + h, LAMP_Y - h, hz,  DIAL_X + h, LAMP_Y + h, hz,  DIAL_X - h, LAMP_Y + h, hz,
  ], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1], 2));
  const pool = [0.5, 0.27, 0.09];
  const halo = [0.55, 0.2, 0.03];
  g.setAttribute('aTint', new THREE.Float32BufferAttribute([...pool, ...pool, ...pool, ...pool, ...halo, ...halo, ...halo, ...halo], 3));
  g.setAttribute('aDrive', new THREE.Float32BufferAttribute([1, 0, 1, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0, 1], 2));
  g.setIndex([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7]);
  return g;
}

// ---------------------------------------------------------------- motion ---

const POP = 0.022; // share of the swing the latch gives away when the catch lets go
const ARRIVE = 0.45; // the swing's speed at d = 1, relative to an even swing
const OVER_RATE = ((1 - POP) * ARRIVE) / 0.97; // past 1 the door carries on at exactly that speed

/**
 * Door angle from the param: the catch lets go with a small pop, the heavy door gathers speed
 * slowly from rest and is still easing into its stay at 1. A choreographed overshoot past 1
 * carries on at the arrival speed, so the swing never hitches at 105 degrees.
 */
function doorAngle(d) {
  const pop = ease.outBack(clamp(d / 0.045)) * POP;
  const t = clamp((d - 0.03) / 0.97);
  const swing = t * t * (3 - 2 * t) + ARRIVE * (t * t * t - t * t); // Hermite: from rest, arriving at ARRIVE
  return (pop + (1 - POP) * swing + Math.max(d - 1, 0) * OVER_RATE) * DOOR_SWING;
}

/** Dial angle: a clockwork timer creeps with a faint tick at every mark. */
function dialAngle(v) {
  const x = v * DIAL_TICKS;
  const i = Math.floor(x);
  const ticked = (i + smoothstep(0.25, 0.75, x - i)) / DIAL_TICKS;
  return DIAL_START + DIAL_SWEEP * lerp(v, ticked, 0.4);
}

// ------------------------------------------------------------------ create ---

export function create(ctx) {
  const scale = ctx.quality?.textureScale ?? 1;
  const anisotropy = ctx.maxAnisotropy ?? 4;

  const group = new THREE.Group();
  group.name = 'microwave';

  const params = {
    door: 0, // 0 shut .. 1 open about 105 degrees (hinged on the left, swings toward +Z then -X)
    glow: 0, // interior lamp, 0..1
    turn: 0, // turntable rotation, radians (unbounded)
    dial: 0, // pointer along its marked arc, 0..1
    fog: 0, // condensation on the inside of the window, 0..1
    lamp: 0, // indicator lamp on the control panel, 0..1
  };

  // --- materials
  const peel = peelNormalTexture(scale, anisotropy);
  const grain = grainTexture(scale);
  const dots = dotScreenTexture(scale, anisotropy);
  const paint = createPaintMaterial({ peel });
  const steel = createSteelMaterial(paint.uniforms);
  const pane = grow(WINDOW, 0.004);
  const DOT_PITCH = 0.025;
  dots.texture.repeat.set((pane.hw * 2) / (dots.tileW * DOT_PITCH), (pane.hh * 2) / (dots.tileH * DOT_PITCH));
  const screen = createScreenMaterial({
    dots: dots.texture,
    grain,
    size: { w: pane.hw * 2, h: pane.hh * 2 },
    mouth: { hw: CAVITY.hw, y0: Y_FLOOR, y1: Y_CEIL, z: Z_MOUTH },
  });
  const trayGlass = createTrayMaterial(paint.uniforms);

  // --- fixed body
  const bodyParts = buildBody();
  const body = new THREE.Mesh(bodyParts.paint, paint.material);
  body.castShadow = true;
  body.receiveShadow = true;
  const trim = new THREE.Mesh(bodyParts.steel, steel);
  trim.receiveShadow = true;
  group.add(body, trim);

  // --- door
  const doorPivot = new THREE.Group();
  doorPivot.position.set(HINGE_X, 0, HINGE_Z);
  group.add(doorPivot);
  const doorParts = buildDoor();
  const door = new THREE.Mesh(doorParts.paint, paint.material);
  door.castShadow = true;
  door.receiveShadow = true;
  const doorSteel = new THREE.Mesh(doorParts.steel, steel); // frame and handle: the bar's shadow lies on the door
  doorSteel.castShadow = true;
  doorSteel.receiveShadow = true;
  doorPivot.add(door, doorSteel);
  // its origin is the middle of the pane, so three sorts it against the other see-through things by where it really is
  const glass = new THREE.Mesh(sheet(pane, 0).translate(-pane.cx, -pane.cy, 0), screen.material);
  glass.position.set(pane.cx - HINGE_X, pane.cy, Z_GLASS - HINGE_Z);
  doorPivot.add(glass);

  // --- dial
  const knob = new THREE.Mesh(buildKnob(), steel);
  knob.position.set(DIAL_X, DIAL_Y, Z_FRONT);
  knob.receiveShadow = true;
  group.add(knob);

  // --- turntable
  const turntable = new THREE.Object3D();
  group.add(turntable);
  const tray = new THREE.Mesh(buildTray(), trayGlass.material);
  turntable.add(tray);
  const rollers = new THREE.Mesh(buildRollers(), paint.material);
  rollers.receiveShadow = true;
  group.add(rollers);

  const doorway = new THREE.Object3D();
  doorway.position.set(0, CAVITY.cy, Z_MOUTH);
  group.add(doorway);

  // --- the one light: the oven lamp. Always present; only its intensity changes.
  // A filament run low burns redder, so its colour warms toward the bottom of the glow range.
  const lampFull = new THREE.Color(LAMP_WARM);
  const lampLow = new THREE.Color(LAMP_LOW);
  const lampTint = new THREE.Color(LAMP_WARM);
  const light = new THREE.PointLight(LAMP_WARM, 0, 9, 1.5);
  // High, a little right (the lamp's side) and well forward: the walls bounce the lamp's light all
  // round a real cavity, so the mug's front must read as lit, not just its right flank.
  light.position.set(0.3, 1.55, 1.15);
  light.castShadow = false;
  group.add(light);

  // --- contact shadow on the counter
  const pad = 0.7;
  const shadowTex = contactShadowTexture(scale, (M.width + pad * 2) / (M.depth + pad * 2), {
    x: M.width / (M.width + pad * 2),
    y: M.depth / (M.depth + pad * 2),
  });
  const blob = blobShadowMaterial(shadowTex, BLOB);
  // An alpha-blended shadow needs a tint per page: the recipe's colour on kraft, the rig's walnut blob on walnut.
  const blobKraft = blob.color.clone();
  const blobWalnut = new THREE.Color(PALETTE.blobWalnut ?? '#000000');
  const contact = new THREE.Mesh(new THREE.PlaneGeometry(M.width + pad * 2, M.depth + pad * 2).rotateX(-HALF_PI), blob);
  contact.position.set(CX, Y_FEET + 0.004, 0);
  contact.renderOrder = -5;
  group.add(contact);

  // --- light that leaves the oven (counter pool, lamp halo)
  const spill = createSpillMaterial();
  const spillMesh = new THREE.Mesh(buildSpill(), spill.material);
  spillMesh.frustumCulled = false;
  group.add(spillMesh);

  const anchors = { turntable, doorway };
  // The stage's light state (read only): env says how bright the room is, backdrop what page is behind.
  const rig = ctx.stage?.light;
  const sweepKraft = new THREE.Color(PALETTE.kraft ?? '#EFE4D2').multiplyScalar(SWEEP);
  const sweepWalnut = new THREE.Color(PALETTE.walnut ?? '#2E2017').multiplyScalar(SWEEP);

  // The pane and the cavity's patch of daylight work in the oven's own space: where it stands and where
  // the stage's key shines from are taken as each part is drawn, wherever the film has put them this frame.
  const key = ctx.stage?.key;
  const toBody = paint.uniforms.uToBody.value;
  const syncFrame = () => {
    toBody.copy(group.matrixWorld).invert();
    screen.uniforms.uToBody.value.copy(toBody);
    if (key) paint.uniforms.uKeyDir.value.subVectors(key.position, key.target.position).transformDirection(toBody);
  };
  for (const mesh of [body, trim, door, doorSteel, glass, knob, rollers]) mesh.onBeforeRender = syncFrame;

  function update(time) {
    const d = clamp(params.door, 0, 1.08);
    const glow = clamp(params.glow, 0, 1.4);
    const angle = doorAngle(d);
    doorPivot.rotation.y = -angle;

    // a filament is never perfectly steady
    const lit = glow * (1 + 0.012 * Math.sin(time * 11.3) * Math.sin(time * 3.1));
    paint.uniforms.uGlow.value = lit;
    const lamp = clamp(params.lamp, 0, 1.4);
    const open = smoothstep(0, 55 * DEG, angle);
    paint.uniforms.uLamp.value = lamp;
    paint.uniforms.uRoom.value = lerp(0.12, 1, open);
    paint.uniforms.uSun.value = lerp(0.15, 1, open); // shut, only what gets through the screen
    // and it comes in by the window while the door is shut, by the whole mouth once it is open
    paint.uniforms.uMouth.value.set(
      lerp(WINDOW.hw, CAVITY.hw, open),
      lerp(WINDOW.cy - WINDOW.hh, Y_FLOOR, open),
      lerp(WINDOW.cy + WINDOW.hh, Y_CEIL, open),
      Z_MOUTH,
    );
    const warmth = rig ? clamp(rig.warmth) : 0;
    paint.uniforms.uGlint.value = warmth; // the night lamp's highlight on the steel
    paint.uniforms.uAmbient.value.setRGB(1, 1, 1).lerp(AMBIENT_NIGHT, warmth);
    light.intensity = lit * LAMP_POWER;
    lampTint.lerpColors(lampLow, lampFull, smoothstep(0, 0.8, glow));
    light.color.copy(lampTint);
    paint.uniforms.uGlowColor.value.copy(lampTint);
    screen.uniforms.uWarmColor.value.copy(lampTint);

    // The pool on the counter belongs to the night: in daylight a lamp this size barely registers.
    const night = rig ? clamp((1 - rig.env) / (1 - NIGHT_ENV)) : 0;
    spill.uniforms.uPool.value = lit * lerp(0.2, 1, night) * lerp(0.5, 1, open);
    spill.uniforms.uLamp.value = lamp;
    const backdrop = rig ? clamp(rig.backdrop) : 0;
    blob.color.lerpColors(blobKraft, blobWalnut, backdrop);
    blob.opacity = BLOB * lerp(1, 1.1, backdrop);
    paint.uniforms.uSweep.value.lerpColors(sweepKraft, sweepWalnut, backdrop).multiplyScalar(rig ? rig.env : 1);

    const seen = Math.min(glow, 1);
    screen.uniforms.uSee.value = 1 - (1 - seen) * (1 - seen);
    screen.uniforms.uWarm.value = lit;
    screen.uniforms.uFog.value = clamp(params.fog);

    turntable.rotation.y = params.turn;
    rollers.rotation.y = params.turn * 0.5; // the hoop rolls at half the tray's speed
    knob.rotation.z = -dialAngle(clamp(params.dial));
  }
  update(0);

  return {
    group,
    params,
    anchors,
    update,
    dispose() {
      disposeTree(group);
      grain.dispose(); // lives in a shader uniform, which disposeTree does not walk
    },
  };
}
