/* pipix_xl — PC-Only Air Gesture Interaction Engine (Self-Hosted MediaPipe HandLandmarker) */
(() => {
  "use strict";

  const params = new URLSearchParams(window.location.search);
  const IS_SCREENSHOT = params.get("screenshot") === "1";

  // Strict PC-only guard: require fine pointer, hover support, wide viewport, and camera API
  const IS_DESKTOP_CAPABLE =
    window.matchMedia("(hover: hover) and (pointer: fine) and (min-width: 900px)").matches;

  if (!IS_DESKTOP_CAPABLE) return;

  const HAND_CONNECTIONS = [
    [0, 1], [1, 2], [2, 3], [3, 4],
    [0, 5], [5, 6], [6, 7], [7, 8],
    [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16],
    [13, 17], [17, 18], [18, 19], [19, 20],
    [0, 17],
  ];

  // DOM elements
  const hintEl = document.getElementById("gesture-hint");
  const hintOpenBtn = document.getElementById("gesture-hint-open");
  const hintDismissBtn = document.getElementById("gesture-hint-dismiss");
  const headerGestureBtn = document.getElementById("open-gesture-btn");
  const guideDialog = document.getElementById("gesture-dialog");
  const enableBtn = document.getElementById("gesture-enable-btn");
  const statusMsgEl = document.getElementById("gesture-dialog-status");

  const hudEl = document.getElementById("gesture-hud");
  const hudVideo = document.getElementById("gesture-video");
  const hudCanvas = document.getElementById("gesture-canvas");
  const hudCtx = hudCanvas ? hudCanvas.getContext("2d") : null;
  const hudStateLabel = document.getElementById("gesture-hud-state");
  const hudGuideBtn = document.getElementById("gesture-hud-guide");
  const hudCloseBtn = document.getElementById("gesture-hud-close");

  const cursorEl = document.getElementById("gesture-cursor");
  const cursorRing = document.getElementById("gesture-cursor-ring");
  const cursorLabel = document.getElementById("gesture-cursor-label");

  let handLandmarker = null;
  let mediaStream = null;
  let isActive = false;
  let isLoading = false;
  let detectRaf = null;
  let lastVideoTime = -1;

  // Smoothed cursor & gesture state
  let cursorX = window.innerWidth * 0.5;
  let cursorY = window.innerHeight * 0.5;
  let hoveredEl = null;
  let isPinched = false;
  let lastClickAt = 0;
  let lastSwipeAt = 0;
  let lastHoldAt = 0;
  let holdStartAt = 0;
  const palmHistory = [];

  function getLang() {
    return window.PIPIX_APP ? window.PIPIX_APP.getLang() : "zh";
  }

  function gt(zh, en) {
    return getLang() === "en" ? en : zh;
  }

  function setStatusText(zh, en) {
    if (hudStateLabel) hudStateLabel.textContent = gt(zh, en);
  }

  function showDialogStatus(msg, isError = false) {
    if (!statusMsgEl) return;
    statusMsgEl.textContent = msg;
    statusMsgEl.hidden = !msg;
    statusMsgEl.classList.toggle("is-error", isError);
  }

  function updateToggleLabels() {
    if (headerGestureBtn) {
      headerGestureBtn.classList.toggle("is-gesture-on", isActive);
      headerGestureBtn.textContent = isActive
        ? gt("手势运行中", "Gestures On")
        : gt("手势", "Gestures");
    }
    if (enableBtn) {
      if (isLoading) {
        enableBtn.textContent = gt("正在载入本地模型…", "Loading local model...");
        enableBtn.disabled = true;
      } else {
        enableBtn.disabled = false;
        enableBtn.textContent = isActive
          ? gt("关闭手势交互", "Disable Air Gestures")
          : gt("开启摄像头体验", "Enable Camera");
      }
    }
  }

  // Subtle first-entry hint (PC only, hidden in screenshot mode or if dismissed)
  function initEntryHint() {
    if (!hintEl || IS_SCREENSHOT) return;
    try {
      if (sessionStorage.getItem("pipix_gesture_hint_dismissed") === "1") return;
    } catch {}
    setTimeout(() => {
      if (!isActive && !guideDialog.open) {
        hintEl.classList.add("is-visible");
      }
    }, 1100);
  }

  function dismissHint(persist = true) {
    if (!hintEl) return;
    hintEl.classList.remove("is-visible");
    if (persist) {
      try {
        sessionStorage.setItem("pipix_gesture_hint_dismissed", "1");
      } catch {}
    }
  }

  function openGuideDialog() {
    dismissHint(false);
    showDialogStatus("");
    updateToggleLabels();
    if (!guideDialog.open) guideDialog.showModal();
  }

  // Lazy-load self-hosted MediaPipe Vision bundle + WASM + float16 hand model (Zero external CDN)
  async function ensureLandmarker() {
    if (handLandmarker) return handLandmarker;
    const wasmDir = new URL("./assets/mediapipe/wasm", window.location.href).href;
    const modelUrl = new URL("./assets/mediapipe/hand_landmarker.task", window.location.href).href;
    const mod = await import("./assets/mediapipe/vision_bundle.mjs");
    const { FilesetResolver, HandLandmarker } = mod;
    const vision = await FilesetResolver.forVisionTasks(wasmDir);

    try {
      handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: modelUrl,
          delegate: "GPU",
        },
        runningMode: "VIDEO",
        numHands: 1,
        minHandDetectionConfidence: 0.58,
        minHandPresenceConfidence: 0.55,
        minTrackingConfidence: 0.55,
      });
    } catch {
      // Fallback to CPU delegate if WebGL GPU is unavailable
      handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: modelUrl,
          delegate: "CPU",
        },
        runningMode: "VIDEO",
        numHands: 1,
        minHandDetectionConfidence: 0.58,
        minHandPresenceConfidence: 0.55,
        minTrackingConfidence: 0.55,
      });
    }
    return handLandmarker;
  }

  async function acquireCameraStream() {
    const attempts = [
      { video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: false },
      { video: true, audio: false },
    ];
    let lastErr = null;
    for (const constraints of attempts) {
      try {
        return await navigator.mediaDevices.getUserMedia(constraints);
      } catch (e) {
        lastErr = e;
        if (e && (e.name === "NotAllowedError" || e.name === "PermissionDeniedError")) {
          throw e;
        }
      }
    }
    throw lastErr;
  }

  async function startGestures() {
    if (isActive || isLoading) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showDialogStatus(
        gt("当前浏览器不支持摄像头访问，请使用新版 Chrome / Safari / Edge。", "Camera API is unavailable in this browser."),
        true
      );
      return;
    }

    isLoading = true;
    updateToggleLabels();
    showDialogStatus(gt("1/2 正在请求摄像头权限…", "1/2 Requesting camera access..."));

    let step = "camera";
    try {
      const stream = await acquireCameraStream();
      mediaStream = stream;

      step = "model";
      showDialogStatus(gt("2/2 摄像头已连接，正在载入手势模型（首次约需 5-15 秒）…", "2/2 Camera connected, loading hand model (5-15s first time)..."));
      await ensureLandmarker();

      isActive = true;
      isLoading = false;
      dismissHint(true);
      showDialogStatus("");
      if (guideDialog.open) guideDialog.close();

      hudEl.hidden = false;
      cursorEl.hidden = false;
      hudVideo.srcObject = stream;
      try {
        await hudVideo.play();
      } catch {}

      setStatusText("已就绪 · 请举起一只手", "Ready - raise one hand");
      updateToggleLabels();
      if (window.PIPIX_APP) {
        window.PIPIX_APP.showToast(gt("手势交互已开启：左右挥手翻幕，食指移动，轻捏点击", "Air gestures enabled: wave to flip, point & pinch to click"));
      }

      lastVideoTime = -1;
      detectLoop();
    } catch (err) {
      console.error("[pipix gesture]", step, err);
      isLoading = false;
      stopGestures();
      const name = (err && err.name) || "Error";
      const msg = (err && err.message) || String(err || "");
      const detail = `${name}${msg ? `: ${msg}` : ""}`;

      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        showDialogStatus(
          gt(
            `摄像头权限被拒绝（${detail}）。请检查浏览器地址栏摄像头图标，及 Mac 系统设置 → 隐私与安全性 → 摄像头 中是否允许 Chrome。`,
            `Camera permission denied (${detail}). Check browser and macOS Camera privacy settings.`
          ),
          true
        );
      } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        showDialogStatus(
          gt(
            `浏览器暂未检测到摄像头（${detail}）。如刚开启 Iriun 扩展，请按 Command+Q 完全退出并重启 Chrome 后重试。`,
            `No camera detected by browser (${detail}). If you just enabled Iriun Extension, fully quit (Cmd+Q) and reopen Chrome.`
          ),
          true
        );
      } else if (name === "NotReadableError" || name === "TrackStartError") {
        showDialogStatus(
          gt(
            `摄像头正被其他软件占用（${detail}）。请先关闭 Photo Booth / 会议软件后重试。`,
            `Camera is busy in another app (${detail}). Close Photo Booth or other video apps and retry.`
          ),
          true
        );
      } else {
        showDialogStatus(
          gt(
            `启动${step === "camera" ? "摄像头" : "手势模型"}失败（${detail}）。`,
            `Failed to start ${step} (${detail}).`
          ),
          true
        );
      }
      updateToggleLabels();
    }
  }

  function stopGestures() {
    isActive = false;
    isLoading = false;
    if (detectRaf) {
      cancelAnimationFrame(detectRaf);
      detectRaf = null;
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((tr) => tr.stop());
      mediaStream = null;
    }
    if (hudVideo) hudVideo.srcObject = null;
    if (hudEl) hudEl.hidden = true;
    if (cursorEl) {
      cursorEl.hidden = true;
      cursorEl.classList.remove("is-visible", "is-pinching", "is-hover");
    }
    clearHover();
    palmHistory.length = 0;
    holdStartAt = 0;
    setHoldProgress(0);
    updateToggleLabels();
  }

  // ---------- Geometry & Gesture Classifiers ----------
  function dist2D(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function countExtendedFingers(lm) {
    // Compare fingertip-to-wrist distance vs PIP-to-wrist distance (rotation-tolerant)
    const wrist = lm[0];
    const pairs = [
      [8, 6],   // index
      [12, 10], // middle
      [16, 14], // ring
      [20, 18], // pinky
    ];
    let count = 0;
    const states = [];
    for (const [tip, pip] of pairs) {
      const ext = dist2D(lm[tip], wrist) > dist2D(lm[pip], wrist) * 1.14;
      states.push(ext);
      if (ext) count++;
    }
    return { count, index: states[0], middle: states[1], ring: states[2], pinky: states[3] };
  }

  function clearHover() {
    if (hoveredEl) {
      hoveredEl.classList.remove("gesture-hover");
      hoveredEl = null;
    }
  }

  function findInteractiveAt(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    if (el.closest("#gesture-hud")) return el.closest("button");
    return el.closest("button, a, .work-card, .chip, .sheet-tab, .upload-dropzone, input, select");
  }

  function spawnRipple(x, y) {
    const r = document.createElement("span");
    r.className = "gesture-ripple";
    r.style.left = `${x}px`;
    r.style.top = `${y}px`;
    document.body.appendChild(r);
    setTimeout(() => r.remove(), 520);
  }

  function triggerPinchClick(x, y) {
    const target = findInteractiveAt(x, y);
    spawnRipple(x, y);
    if (target) {
      target.click();
      setStatusText("已捏合点击", "Pinch Clicked");
    } else {
      setStatusText("轻捏（请对准按钮或照片）", "Pinch over a button or photo");
    }
  }

  function triggerSwipe(dir) {
    // dir = +1 (next: right-to-left wave) or -1 (prev: left-to-right wave)
    if (!window.PIPIX_APP) return;
    if (window.PIPIX_APP.isLightboxOpen()) {
      window.PIPIX_APP.stepLightbox(dir);
      setStatusText(dir > 0 ? "挥手 · 下一张作品" : "挥手 · 上一张作品", dir > 0 ? "Swipe - Next Frame" : "Swipe - Prev Frame");
      return;
    }
    // If another dialog (Archive/Booking) is open, ignore stage swipe so it doesn't scroll behind modal
    if (document.querySelector("dialog[open]")) return;
    window.PIPIX_APP.stepBeat(dir);
    setStatusText(dir > 0 ? "挥手 · 下一幕" : "挥手 · 上一幕", dir > 0 ? "Swipe - Next Scene" : "Swipe - Prev Scene");
  }

  function triggerPalmHold() {
    if (!window.PIPIX_APP) return;
    const closed = window.PIPIX_APP.closeTopDialog();
    if (closed) {
      setStatusText("张掌 · 已关闭弹窗", "Palm Hold - Closed Sheet");
    } else {
      window.PIPIX_APP.openArchive();
      setStatusText("张掌 · 打开作品库", "Palm Hold - Opened Archive");
    }
  }

  function setHoldProgress(ratio) {
    if (!cursorRing) return;
    const r = Math.max(0, Math.min(1, ratio));
    const circumference = 113.1; // 2 * pi * 18
    cursorRing.style.strokeDashoffset = String((circumference * (1 - r)).toFixed(2));
  }

  function drawSkeleton(lm) {
    if (!hudCtx || !hudCanvas) return;
    const w = hudCanvas.width;
    const h = hudCanvas.height;
    hudCtx.clearRect(0, 0, w, h);
    if (!lm) return;

    hudCtx.lineWidth = 1.6;
    hudCtx.strokeStyle = "rgba(246, 239, 226, 0.72)";
    for (const [a, b] of HAND_CONNECTIONS) {
      const pa = lm[a];
      const pb = lm[b];
      hudCtx.beginPath();
      hudCtx.moveTo((1 - pa.x) * w, pa.y * h);
      hudCtx.lineTo((1 - pb.x) * w, pb.y * h);
      hudCtx.stroke();
    }

    for (let i = 0; i < lm.length; i++) {
      const p = lm[i];
      const isKey = i === 4 || i === 8;
      hudCtx.beginPath();
      hudCtx.arc((1 - p.x) * w, p.y * h, isKey ? 3.4 : 2.1, 0, Math.PI * 2);
      hudCtx.fillStyle = isKey ? "#e5b87a" : "#f6efe2";
      hudCtx.fill();
    }
  }

  function processLandmarks(lm, now) {
    drawSkeleton(lm);

    if (!lm) {
      cursorEl.classList.remove("is-visible", "is-pinching", "is-hover");
      clearHover();
      palmHistory.length = 0;
      holdStartAt = 0;
      setHoldProgress(0);
      setStatusText("等待手部进入画面", "Show one hand to camera");
      return;
    }

    // 1. Mirrored index fingertip -> smooth viewport reticle cursor
    const tip = lm[8];
    const thumb = lm[4];
    const palm = lm[9];
    const wrist = lm[0];

    const rawX = Math.max(0, Math.min(1, ((1 - tip.x) - 0.12) / 0.76)) * window.innerWidth;
    const rawY = Math.max(0, Math.min(1, (tip.y - 0.12) / 0.76)) * window.innerHeight;
    cursorX += (rawX - cursorX) * 0.28;
    cursorY += (rawY - cursorY) * 0.28;

    cursorEl.classList.add("is-visible");
    cursorEl.style.transform = `translate3d(${cursorX.toFixed(1)}px, ${cursorY.toFixed(1)}px, 0)`;

    // Feed gentle parallax tilt to 2.5D stage
    if (window.PIPIX_APP) {
      window.PIPIX_APP.setGesturePointer(
        (cursorX / window.innerWidth - 0.5) * 2,
        (cursorY / window.innerHeight - 0.5) * 2
      );
    }

    // Highlight hovered interactive target
    const target = findInteractiveAt(cursorX, cursorY);
    if (target !== hoveredEl) {
      clearHover();
      hoveredEl = target;
      if (hoveredEl) hoveredEl.classList.add("gesture-hover");
    }
    cursorEl.classList.toggle("is-hover", !!hoveredEl);

    // 2. Scale-invariant pinch click detection
    const palmScale = Math.max(0.06, dist2D(wrist, palm));
    const pinchRatio = dist2D(thumb, tip) / palmScale;
    const fingers = countExtendedFingers(lm);

    if (!isPinched && pinchRatio < 0.29 && now - lastClickAt > 480) {
      isPinched = true;
      lastClickAt = now;
      holdStartAt = 0;
      setHoldProgress(0);
      cursorEl.classList.add("is-pinching");
      triggerPinchClick(cursorX, cursorY);
      return;
    } else if (isPinched && pinchRatio > 0.42) {
      isPinched = false;
      cursorEl.classList.remove("is-pinching");
    }

    if (isPinched) return;

    // 3. Open-hand wave swipe detection (require >= 3 extended fingers so pointing doesn't swipe)
    const pmx = 1 - palm.x;
    const pmy = palm.y;
    palmHistory.push({ t: now, x: pmx, y: pmy });
    while (palmHistory.length > 0 && now - palmHistory[0].t > 290) {
      palmHistory.shift();
    }

    if (fingers.count >= 3 && palmHistory.length >= 4 && now - lastSwipeAt > 850) {
      const oldest = palmHistory[0];
      const dx = pmx - oldest.x;
      const dy = pmy - oldest.y;
      if (Math.abs(dx) > 0.23 && Math.abs(dx) > Math.abs(dy) * 1.55) {
        lastSwipeAt = now;
        palmHistory.length = 0;
        holdStartAt = 0;
        setHoldProgress(0);
        // Right-to-left wave (dx < 0) advances to Next scene/photo; left-to-right returns Prev
        triggerSwipe(dx < 0 ? 1 : -1);
        return;
      }
    }

    // 4. Open-palm steady hold (0.85s) -> open Archive or close top modal
    const isSteady =
      palmHistory.length >= 3 &&
      Math.hypot(pmx - palmHistory[0].x, pmy - palmHistory[0].y) < 0.045;

    if (fingers.count === 4 && pinchRatio > 0.55 && isSteady && now - lastHoldAt > 1600) {
      if (!holdStartAt) holdStartAt = now;
      const elapsed = now - holdStartAt;
      const prog = Math.min(1, elapsed / 850);
      setHoldProgress(prog);
      if (cursorLabel) {
        const hasModal = !!document.querySelector("dialog[open]");
        cursorLabel.textContent = hasModal ? gt("关闭", "Close") : gt("作品库", "Archive");
      }
      setStatusText("保持张掌…", "Hold open palm...");
      if (prog >= 1) {
        lastHoldAt = now;
        holdStartAt = 0;
        setHoldProgress(0);
        if (cursorLabel) cursorLabel.textContent = "";
        triggerPalmHold();
      }
      return;
    } else {
      holdStartAt = 0;
      setHoldProgress(0);
      if (cursorLabel) cursorLabel.textContent = "";
    }

    // Idle status readout
    if (hoveredEl) {
      setStatusText("轻捏即可点击", "Pinch to click");
    } else if (fingers.count >= 3) {
      setStatusText("左右挥手翻幕 · 张掌停顿开合", "Wave to flip · Hold palm");
    } else {
      setStatusText("移动食指瞄准目标", "Point index to aim");
    }
  }

  function detectLoop() {
    if (!isActive) return;
    detectRaf = requestAnimationFrame(detectLoop);
    if (!hudVideo || hudVideo.readyState < 2 || !handLandmarker) return;
    if (hudVideo.currentTime === lastVideoTime) return;
    lastVideoTime = hudVideo.currentTime;

    const now = performance.now();
    try {
      const res = handLandmarker.detectForVideo(hudVideo, now);
      const lm = res && res.landmarks && res.landmarks[0] ? res.landmarks[0] : null;
      processLandmarks(lm, now);
    } catch {}
  }

  // ---------- Event Bindings ----------
  if (hintOpenBtn) hintOpenBtn.addEventListener("click", openGuideDialog);
  if (hintDismissBtn) hintDismissBtn.addEventListener("click", () => dismissHint(true));
  if (headerGestureBtn) headerGestureBtn.addEventListener("click", openGuideDialog);
  if (hudGuideBtn) hudGuideBtn.addEventListener("click", openGuideDialog);
  if (hudCloseBtn) hudCloseBtn.addEventListener("click", stopGestures);

  if (enableBtn) {
    enableBtn.addEventListener("click", () => {
      if (isActive) {
        stopGestures();
        if (guideDialog.open) guideDialog.close();
      } else {
        startGestures();
      }
    });
  }

  if (window.PIPIX_APP && window.PIPIX_APP.onLangChange) {
    window.PIPIX_APP.onLangChange(() => updateToggleLabels());
  }

  // Expose deterministic QA test hook for Playwright verification
  window.__PIPIX_GESTURE_TEST__ = {
    openGuide: openGuideDialog,
    simulateSwipe: (dir) => triggerSwipe(dir),
    simulatePalmHold: () => triggerPalmHold(),
    simulatePinchAt: (x, y) => triggerPinchClick(x, y),
    isDesktopCapable: IS_DESKTOP_CAPABLE,
  };

  updateToggleLabels();
  initEntryHint();
})();
