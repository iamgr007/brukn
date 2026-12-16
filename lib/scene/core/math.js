// Small, dependency-free maths + timeline helpers shared by every scene module.
// Everything here is pure: same input, same output. That is what makes the
// whole story scrubbable forwards and backwards by scroll.

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, x) => (a === b ? 0 : (x - a) / (b - a));
/** Map x from [a,b] to [c,d], clamped. */
export const remap = (x, a, b, c = 0, d = 1) => lerp(c, d, clamp(invLerp(a, b, x)));
export const smoothstep = (a, b, x) => {
  const t = clamp(invLerp(a, b, x));
  return t * t * (3 - 2 * t);
};
export const smootherstep = (a, b, x) => {
  const t = clamp(invLerp(a, b, x));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
/** Frame-rate independent exponential smoothing. lambda ~ 6 is soft, ~14 is snappy. */
export const damp = (current, target, lambda, dt) => lerp(current, target, 1 - Math.exp(-lambda * dt));
export const fract = (x) => x - Math.floor(x);
export const mod = (x, n) => ((x % n) + n) % n;

// --- Easing -----------------------------------------------------------------
const c1 = 1.70158;
const c3 = c1 + 1;
export const ease = {
  linear: (t) => t,
  inQuad: (t) => t * t,
  outQuad: (t) => 1 - (1 - t) * (1 - t),
  inOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  inCubic: (t) => t * t * t,
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  inQuart: (t) => t * t * t * t,
  outQuart: (t) => 1 - Math.pow(1 - t, 4),
  inOutQuart: (t) => (t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2),
  outQuint: (t) => 1 - Math.pow(1 - t, 5),
  inOutQuint: (t) => (t < 0.5 ? 16 * t * t * t * t * t : 1 - Math.pow(-2 * t + 2, 5) / 2),
  inExpo: (t) => (t === 0 ? 0 : Math.pow(2, 10 * t - 10)),
  outExpo: (t) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  outSine: (t) => Math.sin((t * Math.PI) / 2),
  inSine: (t) => 1 - Math.cos((t * Math.PI) / 2),
  inBack: (t) => c3 * t * t * t - c1 * t * t,
  /** Overshoots past 1 then settles. Good for things landing or popping in. */
  outBack: (t) => 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2),
  inOutBack: (t) => {
    const c2 = c1 * 1.525;
    return t < 0.5
      ? (Math.pow(2 * t, 2) * ((c2 + 1) * 2 * t - c2)) / 2
      : (Math.pow(2 * t - 2, 2) * ((c2 + 1) * (t * 2 - 2) + c2) + 2) / 2;
  },
  /** Soft spring settle (one small overshoot). */
  outSpring: (t) => 1 - Math.exp(-6.5 * t) * Math.cos(9.5 * t) * (1 - t),
};

/** Local 0..1 progress of x through [a,b], eased. */
export function seg(x, a, b, easing = ease.inOutCubic) {
  return easing(clamp(invLerp(a, b, x)));
}

/** 0 -> 1 over [a,b], hold, then 1 -> 0 over [c,d]. */
export function pulse(x, a, b, c, d, easing = ease.inOutCubic) {
  if (x <= a || x >= d) return 0;
  if (x < b) return easing(invLerp(a, b, x));
  if (x <= c) return 1;
  return 1 - easing(invLerp(c, d, x));
}

/**
 * Keyframe track. keys: [[x, value, easeIntoThisKey?], ...] sorted by x.
 * value may be a number or an array of numbers (vec3, colour, ...).
 * Returns a function f(x, out?) -> value (arrays are written into `out` if given).
 */
export function track(keys) {
  const n = keys.length;
  const isArr = Array.isArray(keys[0][1]);
  const size = isArr ? keys[0][1].length : 0;
  return function evalTrack(x, out) {
    let i = 0;
    if (x <= keys[0][0]) i = -1;
    else if (x >= keys[n - 1][0]) i = n - 1;
    else {
      // tracks are short; linear scan is fine and branch-predictable
      while (i < n - 2 && x >= keys[i + 1][0]) i++;
    }
    if (i === -1 || i === n - 1) {
      const v = keys[i === -1 ? 0 : n - 1][1];
      if (!isArr) return v;
      const o = out || new Array(size);
      for (let k = 0; k < size; k++) o[k] = v[k];
      return o;
    }
    const a = keys[i];
    const b = keys[i + 1];
    const e = b[2] || ease.inOutCubic;
    const t = e(clamp(invLerp(a[0], b[0], x)));
    if (!isArr) return lerp(a[1], b[1], t);
    const o = out || new Array(size);
    for (let k = 0; k < size; k++) o[k] = lerp(a[1][k], b[1][k], t);
    return o;
  };
}

// --- Deterministic randomness ------------------------------------------------
/** Small seeded PRNG: returns a function producing floats in [0,1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer hash -> [0,1). */
export function hash2(x, y, seed = 0) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function hash3(x, y, z, seed = 0) {
  let h =
    (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 2147483647) + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const fade = (t) => t * t * (3 - 2 * t);

/** Smooth value noise in 2D, returns [0,1]. */
export function noise2(x, y, seed = 0) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = fade(x - xi);
  const yf = fade(y - yi);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return lerp(lerp(a, b, xf), lerp(c, d, xf), yf);
}

/** Smooth value noise in 3D, returns [0,1]. */
export function noise3(x, y, z, seed = 0) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = fade(x - xi);
  const yf = fade(y - yi);
  const zf = fade(z - zi);
  const n000 = hash3(xi, yi, zi, seed);
  const n100 = hash3(xi + 1, yi, zi, seed);
  const n010 = hash3(xi, yi + 1, zi, seed);
  const n110 = hash3(xi + 1, yi + 1, zi, seed);
  const n001 = hash3(xi, yi, zi + 1, seed);
  const n101 = hash3(xi + 1, yi, zi + 1, seed);
  const n011 = hash3(xi, yi + 1, zi + 1, seed);
  const n111 = hash3(xi + 1, yi + 1, zi + 1, seed);
  return lerp(
    lerp(lerp(n000, n100, xf), lerp(n010, n110, xf), yf),
    lerp(lerp(n001, n101, xf), lerp(n011, n111, xf), yf),
    zf,
  );
}

/** Fractal noise (sum of octaves), returns roughly [0,1]. */
export function fbm2(x, y, octaves = 4, seed = 0, lacunarity = 2, gain = 0.5) {
  let amp = 0.5;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2(x * freq, y * freq, seed + i * 17);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

export function fbm3(x, y, z, octaves = 4, seed = 0, lacunarity = 2, gain = 0.5) {
  let amp = 0.5;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3(x * freq, y * freq, z * freq, seed + i * 17);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}
