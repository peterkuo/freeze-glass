'use strict';

(() => {
  const el = id => document.getElementById(id);
  const Optics = globalThis.FreezeOptics;

  const STORAGE_LANG = 'freeze-glass.language';
  const STORAGE_PREFS = 'freeze-glass.prefs';
  const ARC_CIRCUMFERENCE = 213.63; // 2 * Math.PI * 34
  const SAMPLE_W = 192;
  const SAMPLE_H = 144;
  const ANALYZE_INTERVAL_MS = 48; // ~20Hz regardless of 60Hz/120Hz display refresh rate

  // --- Safe persistence helpers (only getItem/setItem/removeItem for archive isolation) ---
  function readStorage(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function writeStorage(key, value) {
    try { localStorage.setItem(key, value); } catch {}
  }
  function removeStorage(key) {
    try { localStorage.removeItem(key); } catch {}
  }

  function loadPrefs() {
    const defaults = {
      autoFreeze: true,
      sensitivity: 'balanced',
      contrast: 'standard',
      showMetrics: false,
      filter: 'natural',
      polarity: 'dark-on-light'
    };
    const raw = readStorage(STORAGE_PREFS);
    if (!raw) return defaults;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return defaults;
      return {
        autoFreeze: typeof parsed.autoFreeze === 'boolean' ? parsed.autoFreeze : defaults.autoFreeze,
        sensitivity: Object.hasOwn(Optics.SENSITIVITY_PRESETS, parsed.sensitivity) ? parsed.sensitivity : defaults.sensitivity,
        contrast: Object.hasOwn(Optics.FILTER_STRENGTHS, parsed.contrast) ? parsed.contrast : defaults.contrast,
        showMetrics: typeof parsed.showMetrics === 'boolean' ? parsed.showMetrics : defaults.showMetrics,
        filter: ['natural', 'bw', 'yellow'].includes(parsed.filter) ? parsed.filter : defaults.filter,
        polarity: ['dark-on-light', 'light-on-dark'].includes(parsed.polarity) ? parsed.polarity : defaults.polarity
      };
    } catch {
      return defaults;
    }
  }

  function savePrefs() {
    try {
      writeStorage(STORAGE_PREFS, JSON.stringify(prefs));
    } catch {}
  }

  // --- DOM refs ---
  const mainEl = el('app');
  const languageSelect = el('language');
  const dialog = document.querySelector('dialog');
  const stageEl = el('stage');
  const videoEl = el('video');
  const frozenCanvas = el('frozenCanvas');
  const frozenCtx = frozenCanvas.getContext('2d');
  const shutterFlash = el('shutterFlash');
  const reticleEl = el('reticle');
  const reticleArc = el('reticleArc');
  const statusDot = el('statusDot');
  const statusLabel = el('statusLabel');
  const metricValue = el('metricValue');
  const zoomResetBtn = el('zoomReset');
  const fallbackCard = el('fallbackCard');
  const fallbackTitle = el('fallbackTitle');
  const fallbackHint = el('fallbackHint');
  const startCameraBtn = el('startCamera');
  const openImageBtn = el('openImage');
  const subOpenImageBtn = el('subOpenImage');
  const frozenOpenImageBtn = el('frozenOpenImage');
  const fileInput = el('fileInput');
  const controlsDock = el('controlsDock');
  const switchCamBtn = el('switchCam');
  const stopCamBtn = el('stopCam');
  const liveSub = el('liveSub');
  const frozenSub = el('frozenSub');
  const liveLeftSlot = el('liveLeftSlot');
  const frozenLeftSlot = el('frozenLeftSlot');
  const autoToggleBtn = el('autoToggle');
  const shutterBtn = el('shutterBtn');
  const shutterText = el('shutterText');
  const lightBtn = el('lightBtn');
  const zoomOutBtn = el('zoomOut');
  const zoomInBtn = el('zoomIn');
  const polarityBtn = el('polarityBtn');
  const rotateBtn = el('rotateBtn');
  const filterBtns = [el('filterNatural'), el('filterBw'), el('filterYellow')];
  const copyShareBtn = el('copyShare');
  const sensitivitySelect = el('sensitivitySelect');
  const contrastSelect = el('contrastSelect');
  const showMetricsToggle = el('showMetricsToggle');
  const toastEl = el('toast');

  // --- App state ---
  let choice = matchLanguage(new URLSearchParams(location.search).get('lang'));
  if (!choice) choice = matchLanguage(readStorage(STORAGE_LANG));
  let currentLang = 'en';
  const prefs = loadPrefs();

  let stream = null;
  let videoTrack = null;
  let facingMode = 'environment';
  let torchSupported = false;
  let torchOn = false;
  let torchBeforeFreeze = false;
  let screenLightOn = false;
  let hasMultipleCameras = false;
  let isFrozen = false;
  let isPhotoSource = false;
  let cameraStatusKey = 'stateReady';
  let cameraStateKind = 'idle';
  let lastSharpness = 0;

  let rafId = 0;
  let lastAnalyzeAt = 0;
  let prevGray = null;
  let curGray = new Uint8Array(SAMPLE_W * SAMPLE_H);
  const tracker = Optics.createStabilityTracker(prefs.sensitivity);

  // Offscreen sampling & dedicated two-slot best/recent frame buffers (kept purely in RAM)
  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = SAMPLE_W;
  sampleCanvas.height = SAMPLE_H;
  const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });

  function createFrameSlot() {
    const canvas = document.createElement('canvas');
    return { canvas, ctx: canvas.getContext('2d'), sharpness: 0, at: 0 };
  }
  const bestFrame = createFrameSlot();
  const recentFrame = createFrameSlot();

  // Source frame (original pixels, unrotated) & cached filtered bitmap
  const rawCanvas = document.createElement('canvas');
  const rawCtx = rawCanvas.getContext('2d', { willReadFrequently: true });
  const filteredCanvas = document.createElement('canvas');
  const filteredCtx = filteredCanvas.getContext('2d');
  let filteredModeCache = '';
  let filteredStrengthCache = '';
  let filteredPolarityCache = '';
  let filteredVersion = 0;
  let rawVersion = 0;

  // View transform in frozen reading mode
  let rotationDeg = 0;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let lastTapTime = 0;

  // Active pointers for pinch-to-zoom & pan
  const pointers = new Map();
  let pinchStartDist = 0;
  let pinchStartZoom = 1;
  let pinchMidX = 0;
  let pinchMidY = 0;
  let panStartX = 0;
  let panStartY = 0;
  let dragLastX = 0;
  let dragLastY = 0;

  let toastTimer = 0;

  // Guard for manual update reload in site.js
  window.__freezeGlassBusy = () => Boolean(stream) || isFrozen;

  // --- Display version with Beta badge (version.js stays strictly 'v001') ---
  el('version').textContent = RELEASE + ' · Beta';

  // --- Language setup ---
  languageSelect.add(new Option('', 'auto'));
  for (const [code, text] of Object.entries(messages)) {
    languageSelect.add(new Option(text.name, code));
  }

  function t(key) {
    return messages[currentLang]?.[key] || messages.en[key] || key;
  }

  function showToast(keyOrText, isRaw) {
    const text = isRaw ? keyOrText : t(keyOrText);
    toastEl.textContent = text;
    try {
      if (typeof toastEl.showPopover === 'function') {
        if (toastEl.matches(':popover-open')) toastEl.hidePopover();
        toastEl.showPopover();
      }
    } catch {}
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('show');
      try {
        if (typeof toastEl.hidePopover === 'function' && toastEl.matches(':popover-open')) {
          toastEl.hidePopover();
        }
      } catch {}
      toastTimer = 0;
    }, 1800);
  }

  function translate() {
    currentLang = choice || detectLanguage(navigator.languages, navigator.language);
    document.documentElement.lang = currentLang;
    document.documentElement.dir = currentLang === 'ar' ? 'rtl' : 'ltr';
    document.title = t('appTitle');
    languageSelect.options[0].textContent = t('auto');
    languageSelect.value = choice || 'auto';

    for (const id of ['language', 'help', 'close']) {
      const node = el(id);
      if (node) node.setAttribute('aria-label', t(id));
    }
    polarityBtn.setAttribute('aria-label', t('polarityLabel'));
    polarityBtn.title = t('polarityLabel');
    rotateBtn.setAttribute('aria-label', t('rotateLabel'));
    frozenOpenImageBtn.setAttribute('aria-label', t('loadPhoto'));
    frozenOpenImageBtn.title = t('loadPhoto');
    zoomInBtn.setAttribute('aria-label', t('zoomIn'));
    zoomOutBtn.setAttribute('aria-label', t('zoomOut'));
    zoomResetBtn.setAttribute('aria-label', t('zoomReset'));

    for (const node of document.querySelectorAll('[data-text]')) {
      const key = node.dataset.text;
      if (key) node.textContent = t(key);
    }

    const fb = el('feedback');
    if (fb) {
      const params = new URLSearchParams({
        app: 'freeze-glass',
        v: typeof RELEASE === 'string' ? RELEASE : '',
        lang: currentLang
      });
      fb.setAttribute('href', 'https://peterkuo.github.io/webApps/feedback/?' + params.toString());
    }

    updateUIState();
  }

  languageSelect.onchange = () => {
    choice = matchLanguage(languageSelect.value);
    if (choice) writeStorage(STORAGE_LANG, choice);
    else removeStorage(STORAGE_LANG);
    if (location.protocol !== 'file:') {
      const url = new URL(location.href);
      url.searchParams.delete('lang');
      history.replaceState(null, '', url);
    }
    translate();
  };

  window.addEventListener('languagechange', () => {
    if (!choice) translate();
  });

  // --- Camera capability detection & cleanup ---
  async function checkCameraCount() {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const list = await navigator.mediaDevices.enumerateDevices();
      const cams = list.filter(d => d.kind === 'videoinput');
      hasMultipleCameras = cams.length > 1;
      switchCamBtn.hidden = !hasMultipleCameras || !stream;
    } catch {
      hasMultipleCameras = false;
    }
  }

  function stopAnalysisLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function setTorch(on) {
    if (!videoTrack || !torchSupported) return Promise.resolve(false);
    return videoTrack.applyConstraints({ advanced: [{ torch: Boolean(on) }] })
      .then(() => {
        torchOn = Boolean(on);
        return true;
      })
      .catch(() => {
        torchSupported = false;
        torchOn = false;
        return false;
      });
  }

  function clearFrameSlot(slot, releaseMemory) {
    slot.sharpness = 0;
    slot.at = 0;
    if (releaseMemory) {
      slot.canvas.width = 0;
      slot.canvas.height = 0;
    }
  }

  function stopCamera(keepFrozen) {
    stopAnalysisLoop();
    if (torchOn && videoTrack) {
      videoTrack.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {});
    }
    torchOn = false;
    torchBeforeFreeze = false;
    torchSupported = false;
    if (stream) {
      for (const track of stream.getTracks()) {
        try { track.stop(); } catch {}
      }
      stream = null;
    }
    videoTrack = null;
    try { videoEl.srcObject = null; } catch {}
    prevGray = null;
    clearFrameSlot(bestFrame, true);
    clearFrameSlot(recentFrame, true);

    if (!keepFrozen) {
      isFrozen = false;
      isPhotoSource = false;
      cameraStatusKey = 'statePaused';
      cameraStateKind = 'idle';
    }
    updateUIState();
  }

  async function startCamera() {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      const insecure = location.protocol === 'http:' && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname);
      cameraStatusKey = insecure ? 'stateInsecure' : 'stateNoCam';
      cameraStateKind = 'warn';
      isFrozen = false;
      updateUIState();
      return;
    }

    stopCamera(false);
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        },
        audio: false
      });
      stream = media;
      videoTrack = media.getVideoTracks()[0] || null;
      videoEl.srcObject = media;
      await videoEl.play().catch(() => {});

      if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
        try {
          const caps = videoTrack.getCapabilities();
          torchSupported = Boolean(caps && caps.torch);
          if (caps && Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            videoTrack.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
          }
        } catch {
          torchSupported = false;
        }
      }

      isFrozen = false;
      isPhotoSource = false;
      cameraStatusKey = 'stateLive';
      cameraStateKind = 'live';
      tracker.reset(performance.now(), 600);
      checkCameraCount();
      updateUIState();
      startAnalysisLoop();
    } catch (err) {
      const name = err && err.name ? err.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        cameraStatusKey = 'stateDenied';
      } else {
        cameraStatusKey = 'stateNoCam';
      }
      cameraStateKind = 'warn';
      updateUIState();
    }
  }

  // --- Dedicated two-slot frame cache & time-throttled Laplacian sharpness loop ---
  function captureVideoToSlot(slot, sharpness, now) {
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    if (!vw || !vh) return;
    if (slot.canvas.width !== vw || slot.canvas.height !== vh) {
      slot.canvas.width = vw;
      slot.canvas.height = vh;
    }
    slot.ctx.drawImage(videoEl, 0, 0, vw, vh);
    slot.sharpness = sharpness;
    slot.at = now;
  }

  function updateReticle(progress, state) {
    const offset = ARC_CIRCUMFERENCE * (1 - Math.max(0, Math.min(1, progress)));
    reticleArc.style.strokeDashoffset = offset.toFixed(2);
    reticleEl.classList.toggle('is-sharp', state === 'holding' || state === 'locked');
  }

  function startAnalysisLoop() {
    stopAnalysisLoop();
    lastAnalyzeAt = 0;

    const loop = now => {
      if (!stream || isFrozen || document.hidden) {
        rafId = 0;
        return;
      }
      rafId = requestAnimationFrame(loop);

      // Time-based throttle (~20Hz) so 120Hz displays do not burn battery
      if (lastAnalyzeAt && (now - lastAnalyzeAt) < ANALYZE_INTERVAL_MS) return;
      lastAnalyzeAt = now;

      const vw = videoEl.videoWidth;
      const vh = videoEl.videoHeight;
      if (!vw || !vh) return;

      // Center crop (70% central region) gives more reliable text focus scoring than noisy edges
      const cropW = vw * 0.7;
      const cropH = vh * 0.7;
      const sx = (vw - cropW) / 2;
      const sy = (vh - cropH) / 2;
      sampleCtx.drawImage(videoEl, sx, sy, cropW, cropH, 0, 0, SAMPLE_W, SAMPLE_H);
      const imageData = sampleCtx.getImageData(0, 0, SAMPLE_W, SAMPLE_H);

      const metrics = Optics.analyzeFrame(imageData.data, SAMPLE_W, SAMPLE_H, prevGray, curGray);
      // Swap double-buffer references without GC churn
      if (!prevGray) prevGray = new Uint8Array(SAMPLE_W * SAMPLE_H);
      const tmp = prevGray;
      prevGray = curGray;
      curGray = tmp;

      lastSharpness = Math.round(metrics.sharpness);
      if (prefs.showMetrics) {
        metricValue.textContent = String(lastSharpness);
      }

      if (!prefs.autoFreeze) {
        if ((now - recentFrame.at) >= 160 && metrics.sharpness > 20) {
          captureVideoToSlot(recentFrame, metrics.sharpness, now);
        }
        updateReticle(0, 'manual');
        cameraStatusKey = 'stateLive';
        cameraStateKind = 'live';
        statusDot.className = 'status-dot live';
        statusLabel.textContent = t(cameraStatusKey);
        return;
      }

      const res = tracker.step(metrics, now, 0);

      if (res.state === 'holding' || res.state === 'locked') {
        // Dedicated bestFrame slot is ONLY overwritten when sharpness sets a new peak
        if (res.isNewBest || bestFrame.at === 0) {
          captureVideoToSlot(bestFrame, metrics.sharpness, now);
        }
      } else {
        clearFrameSlot(bestFrame, false);
        if ((now - recentFrame.at) >= 160 && metrics.sharpness > 20) {
          captureVideoToSlot(recentFrame, metrics.sharpness, now);
        }
      }

      updateReticle(res.progress, res.state);

      if (res.state === 'holding') {
        cameraStatusKey = 'stateSteady';
        cameraStateKind = 'steady';
      } else if (res.state === 'moving') {
        cameraStatusKey = 'stateMoving';
        cameraStateKind = 'live';
      } else if (res.state === 'soft') {
        cameraStatusKey = 'stateSoft';
        cameraStateKind = 'live';
      } else if (res.state === 'dark') {
        cameraStatusKey = 'stateDark';
        cameraStateKind = 'warn';
      } else {
        cameraStatusKey = 'stateAiming';
        cameraStateKind = 'live';
      }

      statusDot.className = 'status-dot ' + cameraStateKind;
      statusLabel.textContent = t(cameraStatusKey);

      if (res.shouldFreeze) {
        triggerFreeze(true);
      }
    };

    rafId = requestAnimationFrame(loop);
  }

  function triggerShutterEffects() {
    shutterFlash.classList.remove('active');
    void shutterFlash.offsetWidth;
    shutterFlash.classList.add('active');
    try {
      if (typeof navigator.vibrate === 'function') navigator.vibrate(25);
    } catch {}
  }

  function copyIntoRaw(sourceCanvasOrVideo, w, h) {
    rawCanvas.width = w;
    rawCanvas.height = h;
    rawCtx.drawImage(sourceCanvasOrVideo, 0, 0, w, h);
    rawVersion++;
    filteredModeCache = '';
    filteredStrengthCache = '';
    filteredPolarityCache = '';
  }

  function triggerFreeze(fromAuto) {
    if (!stream && !isPhotoSource) return;

    let source = null;
    let w = 0;
    let h = 0;

    if (fromAuto && bestFrame.at > 0 && bestFrame.canvas.width > 0) {
      source = bestFrame.canvas;
      w = source.width;
      h = source.height;
    } else if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      // For manual tap, pick sharpest recent candidate if captured within last 380ms
      const now = performance.now();
      let best = null;
      for (const slot of [bestFrame, recentFrame]) {
        if (slot.at > 0 && slot.canvas.width > 0 && (now - slot.at) < 380) {
          if (!best || slot.sharpness > best.sharpness) best = slot;
        }
      }
      if (best) {
        source = best.canvas;
        w = best.canvas.width;
        h = best.canvas.height;
      } else {
        source = videoEl;
        w = videoEl.videoWidth;
        h = videoEl.videoHeight;
      }
    }

    if (!source || !w || !h) return;

    copyIntoRaw(source, w, h);
    stopAnalysisLoop();
    // Temporarily turn off glaring rear LED while reading; restored on retake
    if (torchOn) {
      torchBeforeFreeze = true;
      setTorch(false).then(() => updateUIState());
    } else {
      torchBeforeFreeze = false;
    }
    isFrozen = true;
    isPhotoSource = false;
    rotationDeg = 0;
    zoom = 1;
    panX = 0;
    panY = 0;
    cameraStatusKey = 'stateFrozen';
    cameraStateKind = 'frozen';
    triggerShutterEffects();
    updateUIState();
    renderFrozen();
  }

  function unfreeze() {
    if (!isFrozen) return;
    isFrozen = false;
    zoom = 1;
    panX = 0;
    panY = 0;
    rotationDeg = 0;
    prevGray = null;
    clearFrameSlot(bestFrame, false);
    clearFrameSlot(recentFrame, false);
    updateReticle(0, 'aiming');

    if (stream) {
      cameraStatusKey = 'stateLive';
      cameraStateKind = 'live';
      tracker.reset(performance.now(), 650);
      if (torchBeforeFreeze && torchSupported) {
        torchBeforeFreeze = false;
        setTorch(true).then(() => updateUIState());
      } else {
        torchBeforeFreeze = false;
      }
      updateUIState();
      startAnalysisLoop();
    } else {
      torchBeforeFreeze = false;
      isPhotoSource = false;
      startCamera();
    }
  }

  // --- Local photo loading (strictly in RAM, zero upload, never saved) ---
  function loadLocalImage(file) {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        // Limit oversized photos to keep filtering snappy on older phones
        const maxSide = 2200;
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        stopCamera(true);
        copyIntoRaw(img, w, h);
        isFrozen = true;
        isPhotoSource = true;
        rotationDeg = 0;
        zoom = 1;
        panX = 0;
        panY = 0;
        cameraStatusKey = 'statePhoto';
        cameraStateKind = 'frozen';
        updateUIState();
        renderFrozen();
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      showToast('photoError');
    };
    img.setAttribute('src', url);
  }

  // --- Adaptive high-contrast filter rendering ---
  function ensureFilteredCanvas() {
    const rw = rawCanvas.width;
    const rh = rawCanvas.height;
    if (!rw || !rh) return false;
    if (
      filteredVersion === rawVersion &&
      filteredModeCache === prefs.filter &&
      filteredStrengthCache === prefs.contrast &&
      filteredPolarityCache === prefs.polarity &&
      filteredCanvas.width === rw &&
      filteredCanvas.height === rh
    ) {
      return true;
    }

    filteredCanvas.width = rw;
    filteredCanvas.height = rh;

    if (prefs.filter === 'natural') {
      filteredCtx.drawImage(rawCanvas, 0, 0);
    } else {
      const srcData = rawCtx.getImageData(0, 0, rw, rh);
      const dstData = filteredCtx.createImageData(rw, rh);
      Optics.applyReadingFilter(srcData.data, dstData.data, rw, rh, prefs.filter, prefs.contrast, prefs.polarity);
      filteredCtx.putImageData(dstData, 0, 0);
    }

    filteredVersion = rawVersion;
    filteredModeCache = prefs.filter;
    filteredStrengthCache = prefs.contrast;
    filteredPolarityCache = prefs.polarity;
    return true;
  }

  function renderFrozen() {
    if (!isFrozen || !ensureFilteredCanvas()) return;

    const rect = stageEl.getBoundingClientRect();
    const cssW = Math.max(1, Math.round(rect.width));
    const cssH = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (frozenCanvas.width !== targetW || frozenCanvas.height !== targetH) {
      frozenCanvas.width = targetW;
      frozenCanvas.height = targetH;
    }

    const rotated = rotationDeg === 90 || rotationDeg === 270;
    const imgW = rotated ? filteredCanvas.height : filteredCanvas.width;
    const imgH = rotated ? filteredCanvas.width : filteredCanvas.height;

    const clamped = Optics.clampView(zoom, panX, panY, cssW, cssH, imgW, imgH);
    zoom = clamped.zoom;
    panX = clamped.panX;
    panY = clamped.panY;

    const fitScale = Math.min(cssW / imgW, cssH / imgH);
    const scale = fitScale * zoom;

    frozenCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    frozenCtx.fillStyle = prefs.filter === 'bw' ? '#fcfbf6' : '#0b0c0d';
    frozenCtx.fillRect(0, 0, cssW, cssH);

    frozenCtx.save();
    frozenCtx.translate(cssW / 2 + panX, cssH / 2 + panY);
    frozenCtx.scale(scale, scale);
    if (rotationDeg) frozenCtx.rotate((rotationDeg * Math.PI) / 180);
    frozenCtx.imageSmoothingEnabled = zoom < 4;
    frozenCtx.drawImage(filteredCanvas, -filteredCanvas.width / 2, -filteredCanvas.height / 2);
    frozenCtx.restore();

    zoomResetBtn.textContent = zoom.toFixed(1) + '×';
    zoomResetBtn.hidden = false;
  }

  // --- UI state sync ---
  function updateUIState() {
    const mode = isFrozen ? 'frozen' : 'live';
    mainEl.dataset.mode = mode;

    const liveRunning = Boolean(stream) && !isFrozen;
    const isIdle = !liveRunning && !isFrozen;
    videoEl.hidden = !liveRunning;
    frozenCanvas.hidden = !isFrozen;
    reticleEl.hidden = !liveRunning || !prefs.autoFreeze;
    fallbackCard.hidden = !isIdle;
    controlsDock.hidden = isIdle;

    liveSub.hidden = isFrozen;
    frozenSub.hidden = !isFrozen;
    liveLeftSlot.hidden = isFrozen;
    frozenLeftSlot.hidden = !isFrozen;
    switchCamBtn.hidden = !hasMultipleCameras || !stream || isFrozen;
    subOpenImageBtn.hidden = !liveRunning;
    stopCamBtn.hidden = !stream || isFrozen;
    frozenOpenImageBtn.hidden = !(isFrozen && isPhotoSource);

    const lightPolarity = prefs.polarity === 'light-on-dark' && prefs.filter !== 'natural';
    polarityBtn.classList.toggle('active', lightPolarity);
    polarityBtn.setAttribute('aria-pressed', String(lightPolarity));

    zoomResetBtn.hidden = !isFrozen;
    metricValue.hidden = !prefs.showMetrics || isFrozen || !liveRunning;
    if (prefs.showMetrics && !isFrozen) {
      metricValue.textContent = String(lastSharpness);
    }

    autoToggleBtn.classList.toggle('active', prefs.autoFreeze);
    autoToggleBtn.setAttribute('aria-pressed', String(prefs.autoFreeze));

    const lightActive = torchOn || screenLightOn;
    lightBtn.classList.toggle('active', lightActive);
    lightBtn.setAttribute('aria-pressed', String(lightActive));
    document.body.classList.toggle('fill-light-on', screenLightOn);

    for (const btn of filterBtns) {
      const active = btn.dataset.filter === prefs.filter;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    shutterText.textContent = t(isFrozen ? 'retake' : 'freeze');
    shutterBtn.setAttribute('aria-label', t(isFrozen ? 'retake' : 'freeze'));

    // Shutter stays disabled only while idle with no camera & no photo
    shutterBtn.disabled = !isFrozen && !stream;

    statusDot.className = 'status-dot ' + cameraStateKind;
    statusLabel.textContent = t(cameraStatusKey);

    if (!liveRunning && !isFrozen) {
      if (cameraStateKind === 'warn') {
        fallbackTitle.textContent = t(cameraStatusKey);
        fallbackHint.textContent = t('cameraHint');
      } else {
        fallbackTitle.textContent = t('cameraPrompt');
        fallbackHint.textContent = t('cameraHint');
      }
    }

    sensitivitySelect.value = prefs.sensitivity;
    contrastSelect.value = prefs.contrast;
    showMetricsToggle.checked = prefs.showMetrics;
  }

  // --- Interaction handlers ---
  startCameraBtn.onclick = () => startCamera();

  openImageBtn.onclick = () => fileInput.click();
  subOpenImageBtn.onclick = () => fileInput.click();
  frozenOpenImageBtn.onclick = () => fileInput.click();
  fileInput.onchange = () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (file) loadLocalImage(file);
  };

  switchCamBtn.onclick = () => {
    facingMode = facingMode === 'environment' ? 'user' : 'environment';
    startCamera();
  };

  stopCamBtn.onclick = () => stopCamera(false);

  autoToggleBtn.onclick = () => {
    prefs.autoFreeze = !prefs.autoFreeze;
    savePrefs();
    tracker.reset(performance.now(), 250);
    updateReticle(0, 'aiming');
    updateUIState();
  };

  shutterBtn.onclick = () => {
    if (isFrozen) unfreeze();
    else if (stream) triggerFreeze(false);
  };

  lightBtn.onclick = async () => {
    if (torchOn) {
      await setTorch(false);
      screenLightOn = false;
      updateUIState();
      return;
    }
    if (screenLightOn) {
      screenLightOn = false;
      updateUIState();
      return;
    }
    // Prefer hardware LED torch during live preview; fallback gracefully to screen bezel fill light
    if (!isFrozen && stream && torchSupported) {
      const ok = await setTorch(true);
      if (ok) {
        updateUIState();
        showToast('torchActive');
        return;
      }
    }
    screenLightOn = true;
    updateUIState();
    showToast('screenLightActive');
  };

  for (const btn of filterBtns) {
    btn.onclick = () => {
      prefs.filter = btn.dataset.filter;
      savePrefs();
      updateUIState();
      renderFrozen();
    };
  }

  function togglePolarity() {
    if (!isFrozen) return;
    if (prefs.filter === 'natural') {
      prefs.filter = 'yellow';
      prefs.polarity = 'light-on-dark';
    } else {
      prefs.polarity = prefs.polarity === 'light-on-dark' ? 'dark-on-light' : 'light-on-dark';
    }
    savePrefs();
    updateUIState();
    renderFrozen();
    showToast(prefs.polarity === 'light-on-dark' ? 'polarityLightOnDark' : 'polarityDarkOnLight');
  }

  polarityBtn.onclick = togglePolarity;

  rotateBtn.onclick = () => {
    if (!isFrozen) return;
    rotationDeg = (rotationDeg + 90) % 360;
    panX = 0;
    panY = 0;
    renderFrozen();
  };

  function adjustZoom(factor) {
    if (!isFrozen) return;
    zoom = Math.max(1, Math.min(8, zoom * factor));
    renderFrozen();
  }

  zoomInBtn.onclick = () => adjustZoom(1.35);
  zoomOutBtn.onclick = () => adjustZoom(1 / 1.35);
  zoomResetBtn.onclick = () => {
    zoom = 1;
    panX = 0;
    panY = 0;
    renderFrozen();
  };

  // --- Pointer pinch-zoom & pan on frozenCanvas ---
  frozenCanvas.addEventListener('pointerdown', e => {
    if (!isFrozen) return;
    frozenCanvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
      dragLastX = e.clientX;
      dragLastY = e.clientY;
      // Double-tap quick toggle 1x <-> 2.5x pinned to tapped point
      const now = performance.now();
      if (now - lastTapTime < 280) {
        if (zoom < 1.3) {
          const rect = stageEl.getBoundingClientRect();
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          const anchored = Optics.computeZoomAtAnchor(zoom, panX, panY, e.clientX, e.clientY, 2.5, e.clientX, e.clientY, cx, cy);
          zoom = anchored.zoom;
          panX = anchored.panX;
          panY = anchored.panY;
        } else {
          zoom = 1;
          panX = 0;
          panY = 0;
        }
        lastTapTime = 0;
        renderFrozen();
      } else {
        lastTapTime = now;
      }
    } else if (pointers.size === 2) {
      const pts = [...pointers.values()];
      pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      pinchStartZoom = zoom;
      pinchMidX = (pts[0].x + pts[1].x) / 2;
      pinchMidY = (pts[0].y + pts[1].y) / 2;
      panStartX = panX;
      panStartY = panY;
    }
  });

  frozenCanvas.addEventListener('pointermove', e => {
    if (!isFrozen || !pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
      const dx = e.clientX - dragLastX;
      const dy = e.clientY - dragLastY;
      dragLastX = e.clientX;
      dragLastY = e.clientY;
      if (zoom > 1.001) {
        panX += dx;
        panY += dy;
        renderFrozen();
      }
    } else if (pointers.size === 2) {
      const pts = [...pointers.values()];
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const rect = stageEl.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const targetZoom = pinchStartZoom * (dist / pinchStartDist);
      const anchored = Optics.computeZoomAtAnchor(pinchStartZoom, panStartX, panStartY, pinchMidX, pinchMidY, targetZoom, midX, midY, cx, cy);
      zoom = anchored.zoom;
      panX = anchored.panX;
      panY = anchored.panY;
      renderFrozen();
    }
  });

  function releasePointer(e) {
    pointers.delete(e.pointerId);
    if (pointers.size === 1) {
      const [only] = pointers.values();
      dragLastX = only.x;
      dragLastY = only.y;
    }
  }
  frozenCanvas.addEventListener('pointerup', releasePointer);
  frozenCanvas.addEventListener('pointercancel', releasePointer);

  frozenCanvas.addEventListener('wheel', e => {
    if (!isFrozen) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const rect = stageEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const anchored = Optics.computeZoomAtAnchor(zoom, panX, panY, e.clientX, e.clientY, zoom * factor, e.clientX, e.clientY, cx, cy);
    zoom = anchored.zoom;
    panX = anchored.panX;
    panY = anchored.panY;
    renderFrozen();
  }, { passive: false });

  // --- Desktop keyboard shortcuts ---
  document.addEventListener('keydown', e => {
    if (dialog.open || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

    if ((e.key === ' ' || e.key === 'Enter') && tag !== 'BUTTON' && tag !== 'A') {
      if (isFrozen) {
        e.preventDefault();
        unfreeze();
      } else if (stream) {
        e.preventDefault();
        triggerFreeze(false);
      }
      return;
    }
    if (!isFrozen) return;
    if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      adjustZoom(1.35);
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      adjustZoom(1 / 1.35);
    } else if (e.key === '0') {
      e.preventDefault();
      zoom = 1;
      panX = 0;
      panY = 0;
      renderFrozen();
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      rotateBtn.click();
    } else if (e.key === '1') {
      e.preventDefault();
      filterBtns[0].click();
    } else if (e.key === '2') {
      e.preventDefault();
      filterBtns[1].click();
    } else if (e.key === '3') {
      e.preventDefault();
      filterBtns[2].click();
    } else if (e.key === 'i' || e.key === 'I') {
      e.preventDefault();
      togglePolarity();
    }
  });

  // --- Help & preferences ---
  el('help').onclick = () => dialog.showModal();

  sensitivitySelect.onchange = () => {
    prefs.sensitivity = sensitivitySelect.value;
    tracker.setPreset(prefs.sensitivity);
    savePrefs();
  };

  contrastSelect.onchange = () => {
    prefs.contrast = contrastSelect.value;
    savePrefs();
    if (isFrozen) renderFrozen();
  };

  showMetricsToggle.onchange = () => {
    prefs.showMetrics = showMetricsToggle.checked;
    savePrefs();
    updateUIState();
  };

  copyShareBtn.onclick = async () => {
    const shareUrl = location.protocol === 'file:'
      ? 'https://peterkuo.github.io/freeze-glass/'
      : location.origin + location.pathname;
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(shareUrl);
        copied = true;
      }
    } catch {}
    if (!copied) {
      try {
        const tmp = document.createElement('textarea');
        tmp.value = shareUrl;
        tmp.style.position = 'fixed';
        tmp.style.opacity = '0';
        document.body.appendChild(tmp);
        tmp.select();
        copied = document.execCommand('copy');
        tmp.remove();
      } catch {}
    }
    showToast(copied ? 'copied' : 'copyFailed');
  };

  // --- Lifecycle hygiene: release hardware camera & animation frames on hide/exit ---
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopAnalysisLoop();
      if (stream) {
        stopCamera(isFrozen);
      }
    }
  });
  window.addEventListener('pagehide', () => stopCamera(false));
  window.addEventListener('resize', () => {
    if (isFrozen) renderFrozen();
  });

  // Boot
  translate();
})();
