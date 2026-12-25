import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const Optics = createRequire(import.meta.url)('../optics.js');

function makePatternRGBA(width, height, kind) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let v = 128;
      if (kind === 'flat') {
        v = 220;
      } else if (kind === 'dark') {
        v = 4;
      } else if (kind === 'sharp') {
        // High-frequency crisp checkerboard + text-like bars
        v = ((x >> 1) + (y >> 1)) % 2 === 0 ? 24 : 236;
      } else if (kind === 'blur') {
        // Smooth low-frequency sine gradient
        v = Math.round(128 + 60 * Math.sin(x * 0.14) * Math.cos(y * 0.14));
      } else if (kind === 'sharp-shifted') {
        v = (((x + 12) >> 1) + ((y + 6) >> 1)) % 2 === 0 ? 24 : 236;
      }
      const p = (y * width + x) * 4;
      rgba[p] = v;
      rgba[p + 1] = v;
      rgba[p + 2] = v;
      rgba[p + 3] = 255;
    }
  }
  return rgba;
}

test('Laplacian sharpness strongly separates crisp text from blur and blank paper', () => {
  const w = 64, h = 48;
  const flat = Optics.analyzeFrame(makePatternRGBA(w, h, 'flat'), w, h, null);
  const blur = Optics.analyzeFrame(makePatternRGBA(w, h, 'blur'), w, h, null);
  const sharp = Optics.analyzeFrame(makePatternRGBA(w, h, 'sharp'), w, h, null);

  assert.ok(flat.sharpness < 1, 'blank wall must score near zero');
  assert.ok(sharp.sharpness > blur.sharpness * 10, 'crisp edges must score much higher than blur');
  assert.ok(sharp.sharpness > Optics.SENSITIVITY_PRESETS.balanced.minSharpness);
});

test('MAD motion detects stillness versus shake', () => {
  const w = 64, h = 48;
  const frameA = Optics.analyzeFrame(makePatternRGBA(w, h, 'sharp'), w, h, null);
  const frameSame = Optics.analyzeFrame(makePatternRGBA(w, h, 'sharp'), w, h, frameA.gray);
  const frameMoved = Optics.analyzeFrame(makePatternRGBA(w, h, 'sharp-shifted'), w, h, frameA.gray);

  assert.equal(frameSame.motion, 0);
  assert.ok(frameMoved.motion > 15, 'shifted pattern should report high motion');
});

test('stability tracker holds for 500ms and picks the sharpest slot in rolling window', () => {
  const tracker = Optics.createStabilityTracker('balanced');
  tracker.reset(0, 0);

  // Blank paper never triggers auto-freeze
  const blank = tracker.step({ sharpness: 0.2, motion: 0, meanLuma: 220 }, 600, 0);
  assert.equal(blank.shouldFreeze, false);
  assert.equal(blank.state, 'soft');

  // Too dark prompts light
  const dark = tracker.step({ sharpness: 100, motion: 0, meanLuma: 5 }, 700, 0);
  assert.equal(dark.state, 'dark');
  assert.equal(dark.shouldFreeze, false);

  // Stable sharp sequence picks slot 2 (sharpest)
  const r0 = tracker.step({ sharpness: 120, motion: 1, meanLuma: 140 }, 1000, 0);
  assert.equal(r0.state, 'holding');
  assert.equal(r0.shouldFreeze, false);

  const r1 = tracker.step({ sharpness: 240, motion: 1.5, meanLuma: 140 }, 1200, 1);
  assert.equal(r1.bestSlot, 1);

  const r2 = tracker.step({ sharpness: 390, motion: 1.2, meanLuma: 140 }, 1350, 2);
  assert.equal(r2.bestSlot, 2);
  assert.equal(r2.shouldFreeze, false);

  const r3 = tracker.step({ sharpness: 260, motion: 1.1, meanLuma: 140 }, 1510, 3);
  assert.equal(r3.shouldFreeze, true);
  assert.equal(r3.state, 'locked');
  assert.equal(r3.bestSlot, 2, 'must pick the peak sharpness slot from the hold window');

  // Shake resets progress
  tracker.reset(2000, 0);
  tracker.step({ sharpness: 200, motion: 1, meanLuma: 140 }, 2100, 0);
  const shook = tracker.step({ sharpness: 200, motion: 25, meanLuma: 140 }, 2300, 1);
  assert.equal(shook.state, 'moving');
  assert.equal(shook.progress, 0);
});

test('adaptive reading filters handle uneven shadow without blacking out text', () => {
  const w = 64, h = 48;
  const src = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Paper bright on left (210) and shadowed on right (90), with darker ink stroke at y=20..24
      const paper = x < w / 2 ? 210 : 95;
      const isInk = y >= 20 && y <= 24 && x >= 10 && x <= 54;
      const v = isInk ? Math.round(paper * 0.35) : paper;
      const p = (y * w + x) * 4;
      src[p] = src[p + 1] = src[p + 2] = v;
      src[p + 3] = 255;
    }
  }

  const bw = new Uint8ClampedArray(src.length);
  Optics.applyReadingFilter(src, bw, w, h, 'bw', 'standard');
  const brightPaper = bw[(10 * w + 12) * 4];
  const brightInk = bw[(22 * w + 15) * 4];
  const shadowPaper = bw[(10 * w + 50) * 4];
  const shadowInk = bw[(22 * w + 48) * 4];
  assert.ok(brightPaper > 220 && brightInk < 40, 'left side B/W contrast');
  assert.ok(shadowPaper > 220 && shadowInk < 40, 'right shadowed side B/W contrast');

  const amber = new Uint8ClampedArray(src.length);
  Optics.applyReadingFilter(src, amber, w, h, 'yellow', 'standard');
  const amberBgIdx = (10 * w + 12) * 4;
  const amberInkIdx = (22 * w + 15) * 4;
  assert.ok(amber[amberBgIdx] < 30 && amber[amberBgIdx + 1] < 30, 'amber mode background is near black');
  assert.ok(amber[amberInkIdx] > 230 && amber[amberInkIdx + 1] > 190 && amber[amberInkIdx + 2] < 100, 'amber mode text is vivid yellow');
});

test('clampView constrains zoom and resets pan at 1x', () => {
  assert.deepEqual(Optics.clampView(0.4, 50, -30, 400, 600, 800, 600), { zoom: 1, panX: 0, panY: 0 });
  assert.equal(Optics.clampView(15, 0, 0, 400, 600, 800, 600).zoom, 8);
  const panned = Optics.clampView(2, 9999, -9999, 400, 600, 400, 600);
  assert.equal(panned.panX, 300);
  assert.equal(panned.panY, -450);
});
