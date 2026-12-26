'use strict';

// Pure optical math core for Freeze Glass:
// 1. Grayscale conversion, discrete 4-neighbor Laplacian variance sharpness, and frame MAD motion.
// 2. Stability hold state machine (picks sharpest frame from rolling candidate window).
// 3. Integral-image adaptive high-contrast reading filters (white-paper black ink & black-bg yellow ink).
(function (root) {
  const SENSITIVITY_PRESETS = Object.freeze({
    steady: { holdMs: 700, motionMax: 5.5, minSharpness: 60 },
    balanced: { holdMs: 500, motionMax: 8.0, minSharpness: 48 },
    fast: { holdMs: 350, motionMax: 11.5, minSharpness: 32 }
  });

  const FILTER_STRENGTHS = Object.freeze({
    soft: { threshold: 0.09, band: 26, contrast: 1.45 },
    standard: { threshold: 0.12, band: 16, contrast: 1.85 },
    strong: { threshold: 0.16, band: 9, contrast: 2.2 }
  });

  /**
   * Compute grayscale buffer, Laplacian variance sharpness, mean luminance, and MAD motion.
   * @param {Uint8ClampedArray|Uint8Array} rgba
   * @param {number} width
   * @param {number} height
   * @param {Uint8Array|null} prevGray
   * @param {Uint8Array|null} outGray Optional reusable buffer of length width * height.
   */
  function analyzeFrame(rgba, width, height, prevGray, outGray) {
    const total = width * height;
    const gray = outGray && outGray.length === total ? outGray : new Uint8Array(total);
    let lumaSum = 0;
    let motionSum = 0;
    const hasPrev = prevGray && prevGray.length === total;

    for (let i = 0, p = 0; i < total; i++, p += 4) {
      // Fast integer Rec.601 luminance approximation
      const y = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
      gray[i] = y;
      lumaSum += y;
      if (hasPrev) {
        const diff = y - prevGray[i];
        motionSum += diff < 0 ? -diff : diff;
      }
    }

    // Discrete 4-neighbor Laplacian variance inside 1px border
    let lapSum = 0;
    let lapSqSum = 0;
    let count = 0;
    for (let r = 1; r < height - 1; r++) {
      const row = r * width;
      for (let c = 1; c < width - 1; c++) {
        const idx = row + c;
        const lap = (gray[idx] << 2) - gray[idx - 1] - gray[idx + 1] - gray[idx - width] - gray[idx + width];
        lapSum += lap;
        lapSqSum += lap * lap;
        count++;
      }
    }

    let sharpness = 0;
    if (count > 0) {
      const mean = lapSum / count;
      const variance = lapSqSum / count - mean * mean;
      sharpness = variance > 0 ? variance : 0;
    }

    const meanLuma = total > 0 ? lumaSum / total : 0;
    const motion = hasPrev && total > 0 ? motionSum / total : 255;

    return { gray, sharpness, motion, meanLuma };
  }

  /**
   * Create a pure stability tracker that waits until motion stays low and focus is sharp
   * for preset.holdMs, returning whether to trigger auto-freeze and the best candidate index.
   */
  function createStabilityTracker(presetKey) {
    let preset = SENSITIVITY_PRESETS[presetKey] || SENSITIVITY_PRESETS.balanced;
    let stableSince = null;
    let armAt = 0;
    let bestSharpness = 0;
    let bestSlot = -1;
    let lastProgress = 0;
    let lastMotion = 0;
    let lastSharpness = 0;

    return {
      setPreset(key) {
        preset = SENSITIVITY_PRESETS[key] || SENSITIVITY_PRESETS.balanced;
      },
      getPreset() {
        return preset;
      },
      reset(now, cooldownMs) {
        stableSince = null;
        armAt = (now || 0) + (cooldownMs || 0);
        bestSharpness = 0;
        bestSlot = -1;
        lastProgress = 0;
        lastMotion = 0;
        lastSharpness = 0;
      },
      step(metrics, now, slotIndex) {
        lastMotion = metrics.motion;
        lastSharpness = metrics.sharpness;

        if (now < armAt) {
          return { state: 'cooldown', progress: 0, shouldFreeze: false, bestSlot: -1, bestSharpness: 0, isNewBest: false };
        }

        const tooDark = metrics.meanLuma < 14;
        const steady = !tooDark && metrics.motion <= preset.motionMax;
        const sharpEnough = metrics.sharpness >= preset.minSharpness;

        if (steady && sharpEnough) {
          let isNewBest = false;
          if (stableSince === null) {
            stableSince = now;
            bestSharpness = metrics.sharpness;
            bestSlot = slotIndex;
            isNewBest = true;
          } else if (metrics.sharpness >= bestSharpness) {
            bestSharpness = metrics.sharpness;
            bestSlot = slotIndex;
            isNewBest = true;
          }
          const elapsed = Math.max(0, now - stableSince);
          const progress = Math.min(1, elapsed / preset.holdMs);
          lastProgress = progress;
          if (elapsed >= preset.holdMs) {
            return {
              state: 'locked',
              progress: 1,
              shouldFreeze: true,
              bestSlot,
              bestSharpness,
              isNewBest
            };
          }
          return {
            state: 'holding',
            progress,
            shouldFreeze: false,
            bestSlot,
            bestSharpness,
            isNewBest
          };
        }

        // Brief decay instead of harsh flicker when hand moves slightly
        stableSince = null;
        bestSharpness = 0;
        bestSlot = -1;
        lastProgress = Math.max(0, lastProgress - 0.35);

        let state = 'aiming';
        if (tooDark) state = 'dark';
        else if (!steady) state = 'moving';
        else if (!sharpEnough) state = 'soft';

        return {
          state,
          progress: 0,
          shouldFreeze: false,
          bestSlot: -1,
          bestSharpness: 0,
          isNewBest: false
        };
      },
      snapshot() {
        return { lastProgress, lastMotion, lastSharpness };
      }
    };
  }

  /**
   * Apply optical reading filter directly from src RGBA bytes into dst RGBA bytes.
   * Uses a summed-area table (Bradley-Roth adaptive local threshold) with a soft ramp
   * so unevenly shadowed medicine bags and tiny PCB silkscreen remain crisp.
   * @param {Uint8ClampedArray} src
   * @param {Uint8ClampedArray} dst
   * @param {number} width
   * @param {number} height
   * @param {'natural'|'bw'|'yellow'} mode
   * @param {'soft'|'standard'|'strong'} strengthKey
   * @param {'dark-on-light'|'light-on-dark'} [polarity='dark-on-light']
   */
  function applyReadingFilter(src, dst, width, height, mode, strengthKey, polarity) {
    const total = width * height;
    if (mode === 'natural' || !total) {
      dst.set(src);
      return;
    }

    const params = FILTER_STRENGTHS[strengthKey] || FILTER_STRENGTHS.standard;
    const isLightText = polarity === 'light-on-dark';
    const gray = new Uint8Array(total);
    // Use Float64Array / Uint32Array for integral image; max sum for 4000x3000x255 < 3.1e9 (fits Uint32Array)
    const stride = width + 1;
    const useBig = total * 255 > 4000000000;
    const integral = useBig ? new Float64Array(stride * (height + 1)) : new Uint32Array(stride * (height + 1));

    for (let y = 0; y < height; y++) {
      let rowSum = 0;
      const gRow = y * width;
      const iRow = (y + 1) * stride;
      const prevRow = y * stride;
      let p = gRow * 4;
      for (let x = 0; x < width; x++, p += 4) {
        const luma = (src[p] * 77 + src[p + 1] * 150 + src[p + 2] * 29) >> 8;
        gray[gRow + x] = luma;
        rowSum += luma;
        integral[iRow + x + 1] = integral[prevRow + x + 1] + rowSum;
      }
    }

    // Odd window radius sized proportionally to image dimensions
    const radius = Math.max(9, Math.min(44, Math.round(Math.min(width, height) / 22)));
    const tFactor = isLightText ? (1 + params.threshold) : (1 - params.threshold);
    const invBand = 1 / params.band;
    const isYellow = mode === 'yellow';

    // Warm paper white / deep ink for B&W; matte charcoal / optical amber yellow for low-vision
    const bgR = isYellow ? 11 : 252;
    const bgG = isYellow ? 12 : 251;
    const bgB = isYellow ? 13 : 246;
    const fgR = isYellow ? 255 : 11;
    const fgG = isYellow ? 217 : 12;
    const fgB = isYellow ? 74 : 11;

    const dR = bgR - fgR;
    const dG = bgG - fgG;
    const dB = bgB - fgB;

    for (let y = 0; y < height; y++) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(height - 1, y + radius);
      const r0 = y0 * stride;
      const r1 = (y1 + 1) * stride;
      const gRow = y * width;
      let p = gRow * 4;

      for (let x = 0; x < width; x++, p += 4) {
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(width - 1, x + radius);
        const area = (x1 - x0 + 1) * (y1 - y0 + 1);
        const sum = integral[r1 + x1 + 1] - integral[r0 + x1 + 1] - integral[r1 + x0] + integral[r0 + x0];
        const localMean = sum / area;
        const val = gray[gRow + x];

        let paper;
        if (isLightText) {
          // Bright-on-dark polarity (e.g., laser-etched IC markings / dark PCB silkscreen)
          const cut = localMean * tFactor + 4;
          paper = (cut - val) * invBand + 0.5;
          if (paper <= 0) paper = 0;
          else if (paper >= 1) paper = 1;
          // Suppress dark-field sensor noise without erasing bright markings
          if (val < 22 && (val - localMean) < 10) {
            paper = 1;
          }
        } else {
          // Dark-on-light polarity (e.g., medicine bags / paper print)
          const cut = localMean * tFactor;
          paper = (val - cut) * invBand + 0.5;
          if (paper <= 0) paper = 0;
          else if (paper >= 1) paper = 1;
          // Avoid turning pure dark shadows/flat paper into noisy speckles
          if (localMean < 24 && val < 30) {
            paper = 1;
          }
        }

        dst[p] = fgR + dR * paper;
        dst[p + 1] = fgG + dG * paper;
        dst[p + 2] = fgB + dB * paper;
        dst[p + 3] = 255;
      }
    }
  }

  /**
   * Compute new pan offset so the point under (startAnchorX, startAnchorY) stays pinned
   * to (newAnchorX, newAnchorY) while zooming from startZoom to newZoom around stage center.
   */
  function computeZoomAtAnchor(startZoom, startPanX, startPanY, startAnchorX, startAnchorY, newZoom, newAnchorX, newAnchorY, centerX, centerY) {
    const safeStart = startZoom > 0 ? startZoom : 1;
    const clampedZoom = Math.max(1, Math.min(8, Number.isFinite(newZoom) ? newZoom : safeStart));
    const ratio = clampedZoom / safeStart;
    const panX = (newAnchorX - centerX) - ((startAnchorX - centerX) - startPanX) * ratio;
    const panY = (newAnchorY - centerY) - ((startAnchorY - centerY) - startPanY) * ratio;
    return { zoom: clampedZoom, panX, panY };
  }

  /**
   * Clamp zoom & pan offset so the frozen image stays comfortably reachable inside viewport.
   */
  function clampView(zoom, panX, panY, stageW, stageH, imgW, imgH) {
    const z = Math.max(1, Math.min(8, Number.isFinite(zoom) ? zoom : 1));
    if (z <= 1.001) return { zoom: 1, panX: 0, panY: 0 };
    const fitScale = imgW > 0 && imgH > 0 ? Math.min(stageW / imgW, stageH / imgH) : 1;
    const drawW = imgW * fitScale * z;
    const drawH = imgH * fitScale * z;
    const maxX = Math.max(0, (drawW - stageW) / 2 + stageW * 0.25);
    const maxY = Math.max(0, (drawH - stageH) / 2 + stageH * 0.25);
    const x = Math.max(-maxX, Math.min(maxX, Number.isFinite(panX) ? panX : 0));
    const y = Math.max(-maxY, Math.min(maxY, Number.isFinite(panY) ? panY : 0));
    return { zoom: z, panX: x, panY: y };
  }

  const api = {
    SENSITIVITY_PRESETS,
    FILTER_STRENGTHS,
    analyzeFrame,
    createStabilityTracker,
    applyReadingFilter,
    computeZoomAtAnchor,
    clampView
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FreezeOptics = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
