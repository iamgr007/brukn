// Picks a starting quality tier for the device, then watches real frame times
// and steps quality down if the device cannot hold a smooth frame rate.
// It never steps back up, so quality cannot oscillate.

const TIERS = {
  high: { tier: 'high', dprCap: 2, shadows: true, shadowSize: 2048, particles: 1, antialias: true, textureScale: 1 },
  mid: { tier: 'mid', dprCap: 1.75, shadows: true, shadowSize: 1024, particles: 0.7, antialias: true, textureScale: 1 },
  low: { tier: 'low', dprCap: 1.25, shadows: false, shadowSize: 512, particles: 0.4, antialias: false, textureScale: 0.5 },
};

export function detectQuality(forceTier) {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const ua = nav.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && (nav.maxTouchPoints || 0) > 1);
  const isAndroid = /Android/i.test(ua);
  const mobile = isIOS || isAndroid;
  const cores = nav.hardwareConcurrency || 4;
  const mem = nav.deviceMemory || (mobile ? 4 : 8);
  const saveData = !!(nav.connection && nav.connection.saveData);

  let tier = 'high';
  if (isAndroid) tier = cores >= 8 && mem >= 6 ? 'mid' : cores >= 6 && mem >= 4 ? 'mid' : 'low';
  if (isAndroid && cores >= 8 && mem >= 8) tier = 'high';
  if (saveData) tier = 'low';
  if (forceTier && TIERS[forceTier]) tier = forceTier;

  const q = { ...TIERS[tier], mobile, isIOS, isAndroid };
  // Phones never need 2048 shadow maps; the softness hides the difference.
  if (mobile && q.shadowSize > 1024) q.shadowSize = 1024;
  q.dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, q.dprCap);
  return q;
}

/**
 * Frame-time governor. Call tick(dtSeconds) every rendered frame.
 * onChange(quality, reason) fires when it lowers a setting.
 */
export function createGovernor(quality, onChange) {
  const WINDOW = 45; // frames per decision
  const BAD = 1 / 40; // slower than 40fps on average is "struggling"
  const SETTLE = 90; // frames to ignore after start or after a change (shader compiles, texture uploads)
  let acc = 0;
  let n = 0;
  let ignore = SETTLE;
  let strikes = 0;
  let done = false;

  return {
    tick(dt) {
      if (done) return;
      if (dt > 0.25) return; // tab was hidden or the page stalled: not a rendering cost
      if (ignore > 0) {
        ignore--;
        return;
      }
      acc += dt;
      n++;
      if (n < WINDOW) return;
      const avg = acc / n;
      acc = 0;
      n = 0;
      if (avg <= BAD) {
        strikes = 0;
        return;
      }
      strikes++;
      if (strikes < 2) return; // need two bad windows in a row
      strikes = 0;
      ignore = SETTLE;
      if (quality.dpr > 1.51) {
        quality.dpr = Math.max(1.5, quality.dpr - 0.5);
        onChange(quality, 'dpr');
      } else if (quality.dpr > 1.01) {
        quality.dpr = 1;
        onChange(quality, 'dpr');
      } else if (quality.shadows) {
        quality.shadows = false;
        onChange(quality, 'shadows');
      } else if (quality.particles > 0.4) {
        quality.particles = 0.4;
        onChange(quality, 'particles');
      } else {
        done = true; // nothing left to trade
      }
    },
  };
}
