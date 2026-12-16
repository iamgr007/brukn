// Brand palette + shared material recipes. Props should start from these so
// every object in the scene feels lit by the same warm kitchen.
//
// The recipes are calibrated for the stage rig (stage.js): a matte white card
// reads about 1.25 on its lit side and 0.55 in shadow, so albedos are the
// colours you want to SEE. Do not darken them to fight the light.

import * as THREE from '../three.js';

/** Brand colours from the brief, plus the working colours the 3D needs. */
export const PALETTE = {
  // brief
  kraft: '#EFE4D2', // page background
  cream: '#FBF6EE', // cards and panels
  walnut: '#2E2017', // text, footer, dark bands
  caramel: '#A55E31', // buttons and accents
  honey: '#D9A06B', // highlights on dark
  cocoa: '#5C4535', // secondary text
  // 3D working colours (derived, stay inside the same warm family)
  kraftPaper: '#C9A47A', // the sachet's paper (renders about #CC9F6F): must stay clearly darker than the page
  kraftPaperDark: '#A98458',
  ceramic: '#F6EEDF', // glazed stoneware. Do not go darker than about #EDE4D3 or the mug dissolves into kraft
  ceramicFoot: '#C6A27C', // unglazed clay foot ring
  steel: '#D6D1CB', // measured stainless, linear (0.669, 0.639, 0.598); its warmth comes from what it reflects
  wood: '#8A5A36',
  cocoaPowder: '#4A2E20', // Neutral tone mapping sinks dark browns: darker than this reads as soot
  batter: '#3A1D10', // wet, stirred batter
  cake: '#4E2C1A', // baked crumb
  cakeEdge: '#2A160C',
  molten: '#4A2412', // a visibly brown body: near-black chocolate shows only its highlights and looks like engine oil
  water: '#F4FAFF',
  steam: '#FFFFFF',
  almond: '#C99B66',
  chocolate: '#3A2013',
  // Anything alpha-blended over the page needs one tint per backdrop: a shadow tint lighter than what
  // is behind it shows as a pale, glowing patch. Cross-fade with stage.light.backdrop (0 kraft, 1 walnut).
  shadow: '#5A3A24', // cast shadow on kraft (the stage's catcher, at 0.30)
  shadowWalnut: '#0F0B08', // cast shadow on walnut (at 0.60)
  blob: '#3B2415', // contact blob on kraft (at 0.50)
  blobWalnut: '#000000', // contact blob on walnut (at 0.55)
};

export const color = (hex) => new THREE.Color(hex);

// --- Quality tier ---------------------------------------------------------------
// Clearcoat, sheen and anisotropy are separate shader programs, so the tier has to be known before
// the first compile. createStage() sets it from quality.tier; factories called earlier get 'high'.
let tier = 'high';

/** Stage only: the quality tier the factories build for ('high' | 'mid' | 'low'). */
export function setMaterialTier(next) {
  if (next === 'high' || next === 'mid' || next === 'low') tier = next;
}

// --- Gloss environment --------------------------------------------------------------
// Steel, chocolate, batter and water look wrong in the bright studio that lights everything else
// (pale, milky, low contrast). They reflect a second, dark studio with the same softboxes instead.
// three ignores material.envMapIntensity while a material uses scene.environment; an explicit
// material.envMap makes it live, and is also what lets one material see a different room.
//
// The registry is module-level so applyGloss() works before a stage exists. Each entry remembers the
// stage that was live when it registered: a stage binds its texture to its own entries and to the
// unclaimed ones, and its dispose() forgets only its own (React can create the next stage before the
// previous one is disposed).

const glossEntries = new Map(); // material -> { k, owner }
let glossOwner = 0; // id of the stage that drives the registry, 0 = none
let glossTexture = null; // that stage's dark-studio PMREM texture
let glossLevel = 1; // the stage's env multiplier (stage.light.env)

/** The gloss studio's rotation, shared by every gloss material. The stage writes .y (radians); do not write it from a prop. */
export const glossRotation = new THREE.Euler();

function forgetGloss(event) {
  const material = event.target;
  material.removeEventListener('dispose', forgetGloss);
  glossEntries.delete(material);
}

/**
 * Make a MeshStandardMaterial / MeshPhysicalMaterial reflect the dark gloss studio at intensity k
 * (steel and batter 1.5, water 1.6, molten chocolate and strands 1.7). Returns the material.
 * Works before or after the stage exists: the stage binds the texture and scales the intensity with
 * stage.light.env and turns the studio with stage.light.envRot. Call it again to change k (cheap, fine
 * per frame); do not write envMapIntensity directly, the stage rewrites it. A material.clone() is not
 * registered: call applyGloss on the clone. The gloss studio also lights the material's DIFFUSE, so keep
 * it to metals and near-black surfaces (never cream ceramic).
 */
export function applyGloss(material, k = 1.5) {
  let entry = glossEntries.get(material);
  if (entry === undefined) {
    entry = { k, owner: glossOwner };
    glossEntries.set(material, entry);
    material.addEventListener('dispose', forgetGloss);
  }
  entry.k = k;
  entry.owner = glossOwner;
  material.envMap = glossTexture; // before the first render, so the program is built with it
  material.envMapIntensity = k * glossLevel;
  material.envMapRotation = glossRotation; // read-only for three (WebGLMaterials), so sharing one Euler is safe
  return material;
}

function bindEntry(entry, material) {
  if (entry.owner !== 0 && entry.owner !== glossOwner) return; // another live stage's material
  entry.owner = glossOwner;
  material.envMap = glossTexture;
  material.envMapIntensity = entry.k * glossLevel;
}

/**
 * Stage only: hand the gloss materials a freshly baked gloss PMREM. `owner` is the id of the stage
 * that drives the registry from now on (default: the current one); it takes its own materials and the
 * unclaimed ones. Re-binding a texture of the same size (both studios are 128) changes no shader program.
 */
export function bindGlossEnvironment(texture, owner = glossOwner) {
  glossTexture = texture;
  glossOwner = owner;
  glossEntries.forEach(bindEntry);
}

function levelEntry(entry, material) {
  material.envMapIntensity = entry.k * glossLevel;
}

/** Stage only: scale every gloss material's envMapIntensity (it mirrors scene.environmentIntensity). */
export function setGlossLevel(multiplier) {
  if (multiplier === glossLevel) return;
  glossLevel = multiplier;
  glossEntries.forEach(levelEntry);
}

let releasing = 0;
function releaseEntry(entry, material) {
  if (entry.owner !== releasing) return;
  material.removeEventListener('dispose', forgetGloss);
  material.envMap = null; // its texture dies with that stage's context: never leave it bound
  glossEntries.delete(material);
}

/**
 * Stage only, on dispose: forget the materials registered while stage `owner` was live, and, if that
 * stage drives the registry, its texture, level and rotation as well. Default: the driving stage.
 */
export function resetMaterialRegistry(owner = glossOwner) {
  releasing = owner;
  if (owner !== 0) glossEntries.forEach(releaseEntry);
  releasing = 0;
  if (owner === glossOwner) {
    glossOwner = 0;
    glossTexture = null;
    glossLevel = 1;
    glossRotation.set(0, 0, 0);
  }
}

/** A caller's own envMap wins; otherwise join the gloss studio at the caller's envMapIntensity or the recipe's. */
function glossy(material, opts, k) {
  return opts.envMap !== undefined ? material : applyGloss(material, opts.envMapIntensity ?? k);
}

// --- Colour -----------------------------------------------------------------------

/**
 * The albedo that RENDERS as `hex` under Neutral tone mapping, for a matte surface receiving
 * `gain` x unit white light per channel. The default gain is the rig's lit side (a white card turned
 * half-way between the key and the camera reads about 1.11, 1.05, 0.97). Neutral's toe deepens dark
 * saturated colours (caramel, walnut, cocoa); this inverts it, then divides by the light. Use it for
 * flat things that must match a CSS swatch (label inks, the caramel dials); it holds only for the
 * orientation whose gain you pass. Anything that must match exactly: MeshBasicMaterial, toneMapped false.
 * Returns a new THREE.Color (linear).
 */
export function neutralCompensate(hex, gain = [1.11, 1.05, 0.97]) {
  const c = new THREE.Color(hex);
  const min = Math.min(c.r, c.g, c.b);
  const before = min < 0.04 ? Math.sqrt(min / 6.25) : min + 0.04; // inverse of the toe, on the smallest channel
  const off = before - min;
  return new THREE.Color().setRGB((c.r + off) / gain[0], (c.g + off) / gain[1], (c.b + off) / gain[2]);
}

// --- Recipes ----------------------------------------------------------------------
// Every factory takes the same option overrides as a three.js constructor (...opts wins).

/**
 * Glazed cream stoneware. Pass { map, roughnessMap, normalMap } to add speckle, and
 * { vertexColors: true } if the geometry carries a colour attribute (glaze break on the lip, raw
 * clay foot); without that attribute vertex colours render black, so it is off by default.
 * High tier: a satin body (0.52) under a clear glaze coat. Mid and low: no coat, a glossier body (0.21)
 * with ior 2 (2.8x the glaze reflection for no extra lobe). The roughness here is the body's final
 * value and a roughnessMap multiplies it: with the brief's speckle map (G about 0.26) pass roughness 2.0
 * (high) or 0.8 (mid/low).
 */
export function ceramicMaterial(opts = {}) {
  const coat = tier === 'high';
  return new THREE.MeshPhysicalMaterial({
    color: color(PALETTE.ceramic),
    roughness: coat ? 0.52 : 0.21,
    metalness: 0,
    clearcoat: coat ? 1 : 0,
    clearcoatRoughness: 0.1,
    ior: coat ? 1.5 : 2.0,
    ...opts,
  });
}

/**
 * Brushed stainless steel in the gloss studio (envMapIntensity 1.5). Anisotropy 0.65 rotated 90 degrees
 * stretches the highlight across the brushing, which runs along U: the geometry needs UVs with u around
 * the body (lathe, tube, cylinder and sphere geometry have them; without UVs anisotropy renders garbage).
 * With a streak roughnessMap pass roughness: 1 (the map holds about 0.30).
 * Polished steel (cutlery): pass { anisotropy: 0, roughness: 0.16 }. Low tier: MeshStandardMaterial,
 * no anisotropy. Pass { envMap } to opt out of the gloss studio.
 */
export function steelMaterial(opts = {}) {
  const base = {
    color: new THREE.Color().setRGB(0.669, 0.639, 0.598), // measured stainless, linear
    roughness: 0.3,
    metalness: 1,
  };
  let material;
  if (tier === 'low') {
    const plain = { ...opts };
    delete plain.anisotropy; // not properties of MeshStandardMaterial
    delete plain.anisotropyRotation;
    delete plain.anisotropyMap;
    material = new THREE.MeshStandardMaterial({ ...base, ...plain });
  } else {
    material = new THREE.MeshPhysicalMaterial({ ...base, anisotropy: 0.65, anisotropyRotation: Math.PI / 2, ...opts });
  }
  return glossy(material, opts, 1.5);
}

/** Oiled wood for handles. */
export function woodMaterial(opts = {}) {
  return new THREE.MeshStandardMaterial({
    color: color(PALETTE.wood),
    roughness: 0.58,
    metalness: 0,
    ...opts,
  });
}

/**
 * Uncoated kraft paper (the sachet). Sheen gives the soft paper fuzz at grazing angles (off on the
 * low tier). Front faces only: a double-sided shadow caster shadows itself into a dirty haze under the
 * soft shadow map, so model the paper's thickness (a closed pillow). With a roughnessMap pass roughness 1
 * (paper about 0.91, label stock 0.73, pressed seals 0.59 in the map).
 */
export function kraftMaterial(opts = {}) {
  return new THREE.MeshPhysicalMaterial({
    color: color('#ffffff'), // tinted by the label map
    roughness: 0.91,
    metalness: 0,
    sheen: tier === 'low' ? 0 : 0.2,
    sheenRoughness: 0.85,
    sheenColor: color('#F0DCC0'),
    ...opts,
  });
}

/** Dry cocoa powder: fully rough, with a velvety sheen at grazing angles (the "powder" cue; off on the low tier). */
export function powderMaterial(opts = {}) {
  return new THREE.MeshPhysicalMaterial({
    color: color(PALETTE.cocoaPowder),
    roughness: 1,
    metalness: 0,
    specularIntensity: 0.25,
    sheen: tier === 'low' ? 0 : 0.5,
    sheenRoughness: 0.7,
    sheenColor: color('#8A6248'),
    ...opts,
  });
}

/**
 * Glossy wet chocolate (molten centre, gooey strands) in the gloss studio (envMapIntensity 1.7).
 * A visibly brown body with hot highlights; the faint emissive stops the darks crushing and reads as
 * "warm from inside". Low tier: no clearcoat, roughness 0.12, ior 1.8. Stirred batter: build your own
 * MeshStandardMaterial (white base, roughness 0.2) and call applyGloss(material, 1.5).
 */
export function moltenMaterial(opts = {}) {
  const coat = tier !== 'low';
  const material = new THREE.MeshPhysicalMaterial({
    color: color(PALETTE.molten),
    roughness: coat ? 0.16 : 0.12,
    metalness: 0,
    clearcoat: coat ? 1 : 0,
    clearcoatRoughness: 0.06,
    ior: coat ? 1.5 : 1.8,
    emissive: color('#3A1406'),
    emissiveIntensity: 0.2,
    ...opts,
  });
  return glossy(material, opts, 1.7);
}

/** Baked chocolate cake crumb. With crumb maps use colour white and a roughnessMap (crumb 0.88, pores 0.36). */
export function cakeMaterial(opts = {}) {
  return new THREE.MeshStandardMaterial({
    color: color(PALETTE.cake),
    roughness: 0.88,
    metalness: 0,
    ...opts,
  });
}

/**
 * Soft contact shadow blob: PALETTE.blob at 0.5 (measured on kraft). three reads an alphaMap from its
 * GREEN channel, so draw it as greys on black, white = full shadow (textures.blobShadowCanvas is black
 * with an alpha gradient: that one works as a `map`, not as an alphaMap). The stage does not touch this
 * material: on walnut cross-fade it yourself with stage.light.backdrop, towards PALETTE.blobWalnut at 0.55.
 */
export function blobShadowMaterial(alphaMap, opacity = 0.5) {
  return new THREE.MeshBasicMaterial({
    color: color(PALETTE.blob),
    alphaMap,
    transparent: true,
    opacity,
    depthWrite: false,
    toneMapped: false,
  });
}
