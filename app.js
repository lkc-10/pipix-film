/* pipix_xl — 2.5D Multi-Plane Parallax Engine + Beijing Film Archive (Static / IndexedDB) */
(() => {
  "use strict";

  const DATA = window.PIPIX_DATA;
  const params = new URLSearchParams(window.location.search);
  const IS_SCREENSHOT = params.get("screenshot") === "1";
  const FORCED_P = params.has("p") ? parseFloat(params.get("p")) : null;
  const REDUCED_MOTION =
    params.get("reducedMotion") === "1" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const FINE_POINTER =
    !REDUCED_MOTION &&
    !IS_SCREENSHOT &&
    window.matchMedia("(pointer: fine)").matches;

  if (IS_SCREENSHOT) {
    document.body.classList.add("screenshot-mode");
  }

  // ---------- Timeline Specification ----------
  // Transitions strictly use opaque spine clip-path with ZERO pre-activation padding.
  const TRANSITIONS = [
    { from: 0, to: 1, start: 0.14, end: 0.21, kind: "pier-rtl", filter: "none" },
    { from: 1, to: 2, start: 0.34, end: 0.41, kind: "ledge-btt", filter: "none" },
    { from: 2, to: 3, start: 0.54, end: 0.61, kind: "pier-ltr", filter: "brightness(0.62) sepia(0.18)" },
    { from: 3, to: 4, start: 0.74, end: 0.81, kind: "ledge-ttb", filter: "brightness(0.95)" },
    { from: 4, to: 5, start: 0.89, end: 0.945, kind: "ledge-btt", filter: "brightness(0.28) contrast(1.12)" },
  ];

  const BEATS = [
    { idx: 0, start: 0.0, end: 0.14, rest: 0.0, theme: "light" },
    { idx: 1, start: 0.21, end: 0.34, rest: 0.27, theme: "light" },
    { idx: 2, start: 0.41, end: 0.54, rest: 0.47, theme: "light" },
    { idx: 3, start: 0.61, end: 0.74, rest: 0.67, theme: "dark" },
    { idx: 4, start: 0.81, end: 0.89, rest: 0.85, theme: "light" },
    { idx: 5, start: 0.945, end: 1.0, rest: 0.98, theme: "dark" },
  ];

  // ---------- DOM References ----------
  const loaderEl = document.getElementById("stage-loader");
  const cornerHeader = document.getElementById("corner-header");
  const brandTopBtn = document.getElementById("brand-top-btn");
  const langToggleBtn = document.getElementById("lang-toggle-btn");
  const dialogLangBtn = document.getElementById("dialog-lang-btn");
  const mobileCoverDock = document.getElementById("mobile-cover-dock");
  const mobileDockLang = document.getElementById("mobile-dock-lang");
  const openArchiveBtn = document.getElementById("open-archive-btn");
  const openBookingBtn = document.getElementById("open-booking-btn");
  const scrollTrack = document.getElementById("scroll-track");
  const coverTitleLayer = document.getElementById("cover-title-layer");
  const wipePier = document.getElementById("wipe-pier");
  const wipeLedge = document.getElementById("wipe-ledge");

  const scenes = Array.from({ length: 6 }, (_, i) => {
    const el = document.getElementById(`scene-${i}`);
    return {
      el,
      sceneImg: el.querySelector(".layer-scene"),
      midImg: el.querySelector(".layer-mid"),
      nearImg: el.querySelector(".layer-near"),
    };
  });

  const beatEls = Array.from({ length: 6 }, (_, i) => document.getElementById(`beat-${i}`));

  // ---------- Math Helpers ----------
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const invLerp = (a, b, v) => (b === a ? 0 : clamp((v - a) / (b - a), 0, 1));
  const smoothstep = (t) => t * t * (3 - 2 * t);

  // ---------- Scroll & Pointer State ----------
  let targetP = Number.isFinite(FORCED_P) ? clamp(FORCED_P, 0, 1) : 0;
  let currentP = targetP;
  let pointerX = 0;
  let pointerY = 0;
  let smoothPointerX = 0;
  let smoothPointerY = 0;
  let rafId = null;

  function getScrollP() {
    if (Number.isFinite(FORCED_P)) return clamp(FORCED_P, 0, 1);
    const maxScroll = Math.max(1, scrollTrack.offsetHeight - window.innerHeight);
    return clamp(window.scrollY / maxScroll, 0, 1);
  }

  function applySceneParallax(idx, localT, px, py) {
    const s = scenes[idx];
    const m = REDUCED_MOTION ? 0 : 1;
    // Normalized local drift u in [-0.5, 0.5]
    const u = (localT - 0.5) * m;

    // Scene-specific grounded asymmetric edge clamps:
    // Bleed borders NEVER pull inward into the viewport; outward tucking is unrestricted.
    if (idx === 0) {
      // Cover: Sunset ridge + olive branches top-left + Z-sandwiched monumental pipix_xl
      const scScale = 1.04 + localT * 0.05 * m;
      const scTx = -u * 1.4 - px * 0.45;
      const scTy = -u * 1.1 - py * 0.35;
      s.sceneImg.style.transform = `translate3d(${scTx}%, ${scTy}%, 0) scale(${scScale})`;

      // Midground ridge anchored bottom/left/right -> clamp upward travel >= 0 (only allow slight downward/scale push)
      const midScale = 1.04 + localT * 0.10 * m;
      const midTx = -u * 2.2 + px * 0.9;
      const midTy = Math.max(-0.5, localT * 5.5 * m) + py * 0.5;
      s.midImg.style.transform = `translate3d(${midTx}%, ${midTy}%, 0) scale(${midScale})`;

      // Near olive branches anchored top-left -> tuck cleanly into outer-left margin so center sky stays open
      const nearScale = 1.05 + localT * 0.16 * m;
      const nearTx = Math.min(-16, -16 - localT * 9.5 * m - px * 1.6);
      const nearTy = Math.min(-6, -6 - localT * 7.5 * m - py * 1.2);
      s.nearImg.style.transform = `translate3d(${nearTx}%, ${nearTy}%, 0) scale(${nearScale})`;
      const blurPx = localT > 0.55 ? (localT - 0.55) * 4.5 * m : 0;
      s.nearImg.style.filter = blurPx > 0.15 ? `blur(${blurPx.toFixed(2)}px)` : "none";

      // Z-Sandwiched Monumental Cover Title drifts upward & fades out smoothly on scroll
      const titleFade = 1 - smoothstep(invLerp(0.18, 0.72, localT));
      const titleTy = -localT * 10.5 * m;
      const titleScale = 1 + localT * 0.04 * m;
      coverTitleLayer.style.opacity = String(titleFade);
      coverTitleLayer.style.transform = `translate3d(${px * 0.35}%, ${titleTy}%, 0) scale(${titleScale})`;
      coverTitleLayer.style.visibility = titleFade > 0.01 ? "visible" : "hidden";
    } else if (idx === 1) {
      // Beat 1: Lakeside Promenade — mid bollard bottom-left, near foliage top-right
      s.sceneImg.style.transform = `translate3d(${-u * 2.0 - px * 0.45}%, ${-u * 0.8 - py * 0.35}%, 0) scale(${1.05 + localT * 0.05 * m})`;
      const midTx = Math.min(0, -localT * 4.5 * m + px * 0.85);
      const midTy = Math.max(0, localT * 3.8 * m + py * 0.5);
      s.midImg.style.transform = `translate3d(${midTx}%, ${midTy}%, 0) scale(${1.04 + localT * 0.08 * m})`;
      const nearTx = Math.max(0, localT * 7.5 * m + px * 1.5);
      const nearTy = Math.min(0, -localT * 5.2 * m - py * 1.1);
      s.nearImg.style.transform = `translate3d(${nearTx}%, ${nearTy}%, 0) scale(${1.05 + localT * 0.12 * m})`;
      s.nearImg.style.filter = "none";
    } else if (idx === 2) {
      // Beat 2: Harbor Skyline — mid timber post bottom-right, near iron lantern left
      s.sceneImg.style.transform = `translate3d(${u * 1.8 - px * 0.45}%, ${-u * 0.9 - py * 0.35}%, 0) scale(${1.05 + localT * 0.05 * m})`;
      const midTx = Math.max(0, localT * 4.8 * m + px * 0.9);
      const midTy = Math.max(0, localT * 4.2 * m + py * 0.5);
      s.midImg.style.transform = `translate3d(${midTx}%, ${midTy}%, 0) scale(${1.04 + localT * 0.08 * m})`;
      const nearTx = Math.min(0, -localT * 7.5 * m - px * 1.6);
      const nearTy = Math.max(0, localT * 3.2 * m + py * 0.9);
      s.nearImg.style.transform = `translate3d(${nearTx}%, ${nearTy}%, 0) scale(${1.05 + localT * 0.12 * m})`;
      s.nearImg.style.filter = "none";
    } else if (idx === 3) {
      // Beat 3: Golden Vaulted Interior — mid walnut balustrade bottom-right, near stone arch top-left
      s.sceneImg.style.transform = `translate3d(${-u * 1.6 - px * 0.4}%, ${u * 1.2 - py * 0.3}%, 0) scale(${1.04 + localT * 0.06 * m})`;
      const midTx = Math.max(0, localT * 4.5 * m + px * 0.85);
      const midTy = Math.max(0, localT * 3.6 * m + py * 0.55);
      s.midImg.style.transform = `translate3d(${midTx}%, ${midTy}%, 0) scale(${1.04 + localT * 0.09 * m})`;
      const nearTx = Math.min(0, -localT * 8.5 * m - px * 1.55);
      const nearTy = Math.min(0, -localT * 4.5 * m - py * 1.0);
      s.nearImg.style.transform = `translate3d(${nearTx}%, ${nearTy}%, 0) scale(${1.05 + localT * 0.14 * m})`;
      s.nearImg.style.filter = "none";
    } else if (idx === 4) {
      // Beat 4: Dawn Valley & Yellow Balloon — mid tuff wall bottom-left, near dry branches bottom-right
      s.sceneImg.style.transform = `translate3d(${u * 1.6 - px * 0.4}%, ${-u * 1.0 - py * 0.35}%, 0) scale(${1.04 + localT * 0.05 * m})`;
      const midTx = Math.min(0, -localT * 4.5 * m + px * 0.85);
      const midTy = Math.max(0, localT * 4.0 * m + py * 0.55);
      s.midImg.style.transform = `translate3d(${midTx}%, ${midTy}%, 0) scale(${1.04 + localT * 0.08 * m})`;
      const nearTx = Math.max(0, localT * 6.5 * m + px * 1.45);
      const nearTy = Math.max(0, localT * 4.5 * m + py * 1.0);
      s.nearImg.style.transform = `translate3d(${nearTx}%, ${nearTy}%, 0) scale(${1.05 + localT * 0.12 * m})`;
      s.nearImg.style.filter = "none";
    } else if (idx === 5) {
      // Beat 5: Finale Night Hillside — mid dark parapet bottom-right, near nocturnal flanking silhouettes
      s.sceneImg.style.transform = `translate3d(${-u * 1.2 - px * 0.35}%, ${-u * 0.9 - py * 0.3}%, 0) scale(${1.04 + localT * 0.04 * m})`;
      const midTx = Math.max(0, localT * 3.2 * m + px * 0.75);
      const midTy = Math.max(0, localT * 3.0 * m + py * 0.5);
      s.midImg.style.transform = `translate3d(${midTx}%, ${midTy}%, 0) scale(${1.04 + localT * 0.06 * m})`;
      s.nearImg.style.transform = `translate3d(${px * 1.3}%, ${Math.max(0, localT * 3.5 * m + py * 0.8)}%, 0) scale(${1.04 + localT * 0.10 * m})`;
      s.nearImg.style.filter = "none";
    }
  }

  function renderStage(p) {
    // 1. Determine active scene(s) and active wipe transition
    let activeTrans = null;
    for (const tr of TRANSITIONS) {
      if (p >= tr.start && p <= tr.end) {
        activeTrans = tr;
        break;
      }
    }

    let primaryIdx = 5;
    if (!activeTrans) {
      for (const b of BEATS) {
        if (p >= b.start && p <= b.end) {
          primaryIdx = b.idx;
          break;
        }
      }
    }

    // Reset both wipes first
    wipePier.style.visibility = "hidden";
    wipePier.style.willChange = "auto";
    wipePier.style.filter = "none";
    wipeLedge.style.visibility = "hidden";
    wipeLedge.style.willChange = "auto";
    wipeLedge.style.filter = "none";

    // Cull all inactive scenes (keep <= 6 textures active at any p)
    for (let i = 0; i < scenes.length; i++) {
      const s = scenes[i];
      const isOut = activeTrans && activeTrans.from === i;
      const isIn = activeTrans && activeTrans.to === i;
      const isSolo = !activeTrans && primaryIdx === i;

      if (isOut || isIn || isSolo) {
        s.el.classList.add("is-active");
        s.el.style.zIndex = isIn ? "20" : "10";
        s.el.style.opacity = "1";
        if (!isIn) {
          s.el.style.clipPath = "none";
        }
      } else {
        s.el.classList.remove("is-active");
        s.el.style.clipPath = "none";
        s.el.style.zIndex = "1";
        s.nearImg.style.filter = "none";
      }
    }

    // Apply parallax transforms & transition clip-paths
    const px = smoothPointerX;
    const py = smoothPointerY;

    if (activeTrans) {
      const t = invLerp(activeTrans.start, activeTrans.end, p);
      applySceneParallax(activeTrans.from, 1.0, px, py);
      applySceneParallax(activeTrans.to, 0.0, px, py);

      const inEl = scenes[activeTrans.to].el;

      if (REDUCED_MOTION) {
        // Clean hard-switch at midpoint without sweeping motion
        inEl.style.clipPath = t >= 0.5 ? "none" : "inset(0 0 0 100%)";
      } else if (activeTrans.kind === "pier-rtl") {
        // Right -> Left sweep; solid spine centered at 50 + tx (width 33%)
        const tx = 68 - 136 * t;
        const revealLeft = clamp(50 + tx, 0, 100);
        inEl.style.clipPath = `inset(0 0 0 ${revealLeft.toFixed(3)}%)`;
        wipePier.style.visibility = "visible";
        wipePier.style.willChange = "transform";
        wipePier.style.filter = activeTrans.filter;
        wipePier.style.transform = `translate3d(${tx.toFixed(3)}%, 0, 0)`;
      } else if (activeTrans.kind === "pier-ltr") {
        // Left -> Right sweep
        const tx = -68 + 136 * t;
        const revealRight = clamp(100 - (50 + tx), 0, 100);
        inEl.style.clipPath = `inset(0 ${revealRight.toFixed(3)}% 0 0)`;
        wipePier.style.visibility = "visible";
        wipePier.style.willChange = "transform";
        wipePier.style.filter = activeTrans.filter;
        wipePier.style.transform = `translate3d(${tx.toFixed(3)}%, 0, 0)`;
      } else if (activeTrans.kind === "ledge-btt") {
        // Bottom -> Top vertical tilt wipe; solid spine centered at 50 + ty (height 33.6%)
        const ty = 68 - 136 * t;
        const revealTop = clamp(50 + ty, 0, 100);
        inEl.style.clipPath = `inset(${revealTop.toFixed(3)}% 0 0 0)`;
        wipeLedge.style.visibility = "visible";
        wipeLedge.style.willChange = "transform";
        wipeLedge.style.filter = activeTrans.filter;
        wipeLedge.style.transform = `translate3d(0, ${ty.toFixed(3)}%, 0)`;
      } else if (activeTrans.kind === "ledge-ttb") {
        // Top -> Bottom vertical tilt wipe
        const ty = -68 + 136 * t;
        const revealBottom = clamp(100 - (50 + ty), 0, 100);
        inEl.style.clipPath = `inset(0 0 ${revealBottom.toFixed(3)}% 0)`;
        wipeLedge.style.visibility = "visible";
        wipeLedge.style.willChange = "transform";
        wipeLedge.style.filter = activeTrans.filter;
        wipeLedge.style.transform = `translate3d(0, ${ty.toFixed(3)}%, 0)`;
      }
    } else {
      const b = BEATS[primaryIdx];
      const localT = invLerp(b.start, b.end, p);
      applySceneParallax(primaryIdx, localT, px, py);
    }

    // 2. Corner Header Visibility & Theme (strictly hidden + inert at p = 0)
    const showHeader = p >= 0.045;
    if (showHeader) {
      cornerHeader.classList.remove("is-hidden");
      cornerHeader.removeAttribute("inert");
    } else {
      cornerHeader.classList.add("is-hidden");
      cornerHeader.setAttribute("inert", "");
    }
    if (mobileCoverDock) {
      mobileCoverDock.classList.toggle("is-hidden", p >= 0.035);
    }
    const isDarkTheme = (p >= 0.575 && p < 0.775) || p >= 0.918;
    cornerHeader.dataset.theme = isDarkTheme ? "dark" : "light";

    // 3. Copy Beat Visibility & Smooth Reversible Fades
    const isMobileViewport = window.innerWidth <= 760;
    for (let i = 0; i < BEATS.length; i++) {
      const b = BEATS[i];
      const el = beatEls[i];
      let op = 0;
      let dy = 0;
      if (i === 0) {
        // Subtle cover tagline fades out cleanly as cover scroll begins
        op = 1 - smoothstep(invLerp(0.025, 0.095, p));
        dy = -invLerp(0, 0.10, p) * 14;
      } else if (i === 5) {
        op = smoothstep(invLerp(0.946, 0.965, p));
        dy = (1 - op) * 16;
      } else {
        const fadeIn = smoothstep(invLerp(b.start + 0.004, b.start + 0.028, p));
        const fadeOut = 1 - smoothstep(invLerp(b.end - 0.024, b.end - 0.002, p));
        op = fadeIn * fadeOut;
        dy = (1 - fadeIn) * 16 - (1 - fadeOut) * 12;
      }
      if (REDUCED_MOTION) dy = 0;

      el.style.opacity = op.toFixed(3);
      if (op > 0.02) {
        el.classList.add("is-visible");
        el.classList.toggle("is-interactive", op > 0.45);
        if (i === 0 || (i === 2 && !isMobileViewport)) {
          el.style.transform = `translate3d(-50%, ${dy.toFixed(1)}px, 0)`;
        } else {
          el.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0)`;
        }
      } else {
        el.classList.remove("is-visible", "is-interactive");
      }
    }
  }

  function tick() {
    rafId = null;
    if (IS_SCREENSHOT || REDUCED_MOTION) {
      currentP = targetP;
      smoothPointerX = 0;
      smoothPointerY = 0;
      renderStage(currentP);
      return;
    }
    const diffP = targetP - currentP;
    const diffX = pointerX - smoothPointerX;
    const diffY = pointerY - smoothPointerY;
    currentP += diffP * 0.16;
    smoothPointerX += diffX * 0.1;
    smoothPointerY += diffY * 0.1;

    if (Math.abs(diffP) < 0.00015) currentP = targetP;
    if (Math.abs(diffX) < 0.001) smoothPointerX = pointerX;
    if (Math.abs(diffY) < 0.001) smoothPointerY = pointerY;

    renderStage(currentP);

    if (
      currentP !== targetP ||
      smoothPointerX !== pointerX ||
      smoothPointerY !== pointerY
    ) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function requestRender() {
    if (!rafId) rafId = requestAnimationFrame(tick);
  }

  window.addEventListener(
    "scroll",
    () => {
      if (Number.isFinite(FORCED_P)) return;
      targetP = getScrollP();
      requestRender();
    },
    { passive: true }
  );

  window.addEventListener("resize", () => {
    targetP = getScrollP();
    requestRender();
  });

  if (FINE_POINTER) {
    window.addEventListener(
      "pointermove",
      (e) => {
        pointerX = (e.clientX / window.innerWidth - 0.5) * 2;
        pointerY = (e.clientY / window.innerHeight - 0.5) * 2;
        requestRender();
      },
      { passive: true }
    );
  }

  // ---------- IndexedDB Local Persistence (Static Vercel / GitHub Pages Ready) ----------
  const DB_NAME = "pipix_xl_archive_db";
  const DB_VER = 1;
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) return resolve(null);
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains("works")) {
          db.createObjectStore("works", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("spots")) {
          db.createObjectStore("spots", { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
    return dbPromise;
  }

  async function dbGetAll(storeName) {
    const db = await openDB();
    if (!db) return [];
    return new Promise((resolve) => {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });
  }

  async function dbPut(storeName, record) {
    const db = await openDB();
    if (!db) return;
    return new Promise((resolve) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  async function dbDelete(storeName, id) {
    const db = await openDB();
    if (!db) return;
    return new Promise((resolve) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  async function dbClear(storeName) {
    const db = await openDB();
    if (!db) return;
    return new Promise((resolve) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  // ---------- Portfolio State & Bilingual Engine ----------
  let lang = params.get("lang") === "en" ? "en" : (localStorage.getItem("pipix_lang") || "zh");
  let userWorks = [];
  let customSpots = [];
  let activeDistrict = "all";
  let activeSpot = "all";
  let activeFilm = "all";
  let pendingUploadDataUrl = null;
  let currentLightboxWork = null;
  let currentFilteredWorks = [];
  const langChangeListeners = [];

  function t(key) {
    return (DATA.i18n[lang] && DATA.i18n[lang][key]) || DATA.i18n.zh[key] || "";
  }

  function getAllWorks() {
    return [...userWorks, ...DATA.initialWorks];
  }

  function getDistrictLabel(districtId) {
    const d = DATA.districts.find((x) => x.id === districtId);
    if (!d) return districtId;
    return lang === "en" ? d.en : d.zh;
  }

  function getAllSpotsForDistrict(districtId) {
    const base = DATA.districts.find((d) => d.id === districtId)?.spots || [];
    const map = new Map();
    base.forEach((s) => map.set(s.zh, { zh: s.zh, en: s.en }));
    customSpots
      .filter((s) => s.district === districtId)
      .forEach((s) => map.set(s.zh, s));
    getAllWorks()
      .filter((w) => w.district === districtId && w.spotZh)
      .forEach((w) => {
        if (!map.has(w.spotZh)) {
          map.set(w.spotZh, { zh: w.spotZh, en: w.spotEn || w.spotZh });
        }
      });
    return Array.from(map.values());
  }

  function showToast(msg) {
    const toast = document.getElementById("toast");
    toast.textContent = msg;
    toast.classList.add("is-shown");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => toast.classList.remove("is-shown"), 2600);
  }

  function applyLanguage() {
    document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
    document.title = t("pageTitle");
    langToggleBtn.textContent = t("langToggle");
    dialogLangBtn.textContent = t("langToggle");
    if (mobileDockLang) mobileDockLang.textContent = t("langToggle");

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const k = el.getAttribute("data-i18n");
      const val = t(k);
      if (typeof val === "string") el.textContent = val;
    });

    const beatsI18n = DATA.i18n[lang].beats;
    document.querySelectorAll("[data-beat-field]").forEach((el) => {
      const [idxStr, field] = el.getAttribute("data-beat-field").split(".");
      const entry = beatsI18n[Number(idxStr)];
      if (entry && entry[field]) el.textContent = entry[field];
    });

    renderBookingDialog();
    renderFormOptions();
    renderArchive();
    renderImportedSpots();
    langChangeListeners.forEach((fn) => fn(lang));
  }

  function toggleLanguage() {
    lang = lang === "zh" ? "en" : "zh";
    try {
      localStorage.setItem("pipix_lang", lang);
    } catch {}
    applyLanguage();
  }

  // ---------- Booking Modal ----------
  function renderBookingDialog() {
    const grid = document.getElementById("booking-packages");
    const pkgs = DATA.i18n[lang].bookingPackages;
    grid.innerHTML = pkgs
      .map(
        (pkg) => `
      <div class="rate-card">
        <div class="rate-head">
          <h3 class="rate-name">${pkg.name}</h3>
          <span class="rate-price">${pkg.price}</span>
        </div>
        <ul class="rate-list">
          ${pkg.items.map((it) => `<li>${it}</li>`).join("")}
        </ul>
      </div>
    `
      )
      .join("");
    const meta = document.getElementById("booking-meta");
    meta.textContent = `${DATA.profile.brand} · ${
      lang === "en" ? DATA.profile.baseEn : DATA.profile.baseZh
    } · ${DATA.profile.email}`;
  }

  // ---------- Archive Filters & Gallery ----------
  function renderArchive() {
    const works = getAllWorks();

    // District Chips
    const districtWrap = document.getElementById("district-chips");
    const districtCounts = new Map();
    works.forEach((w) => districtCounts.set(w.district, (districtCounts.get(w.district) || 0) + 1));

    const dChips = [
      `<button type="button" class="chip ${activeDistrict === "all" ? "is-active" : ""}" data-district="all">${t("filterAll")}<span class="chip-count">${works.length}</span></button>`,
      ...DATA.districts.map((d) => {
        const cnt = districtCounts.get(d.id) || 0;
        const spotCnt = customSpots.filter((s) => s.district === d.id).length;
        if (cnt === 0 && spotCnt === 0 && !["haidian", "xicheng", "dongcheng", "chaoyang"].includes(d.id)) {
          return "";
        }
        return `<button type="button" class="chip ${activeDistrict === d.id ? "is-active" : ""}" data-district="${d.id}">${lang === "en" ? d.en : d.zh}<span class="chip-count">${cnt}</span></button>`;
      }),
    ].join("");
    districtWrap.innerHTML = dChips;

    // Spot Sub-Chips (shown when a specific Beijing district is selected)
    const spotGroup = document.getElementById("spot-filter-group");
    const spotWrap = document.getElementById("spot-chips");
    if (activeDistrict !== "all") {
      const spots = getAllSpotsForDistrict(activeDistrict);
      spotGroup.hidden = spots.length === 0;
      spotWrap.innerHTML = [
        `<button type="button" class="chip ${activeSpot === "all" ? "is-active" : ""}" data-spot="all">${t("filterAll")}</button>`,
        ...spots.map(
          (s) =>
            `<button type="button" class="chip ${activeSpot === s.zh ? "is-active" : ""}" data-spot="${s.zh.replace(/"/g, "&quot;")}">${lang === "en" ? s.en || s.zh : s.zh}</button>`
        ),
      ].join("");
    } else {
      spotGroup.hidden = true;
      activeSpot = "all";
    }

    // Film Stock Chips (preset + any custom stocks uploaded by user)
    const filmWrap = document.getElementById("film-chips");
    const filmMap = new Map();
    DATA.filmStocks.forEach((f) => filmMap.set(f.id, { id: f.id, zh: f.zh, en: f.en }));
    works.forEach((w) => {
      if (!filmMap.has(w.filmId)) {
        filmMap.set(w.filmId, { id: w.filmId, zh: w.filmLabel, en: w.filmLabel });
      }
    });
    const filmCounts = new Map();
    works.forEach((w) => filmCounts.set(w.filmId, (filmCounts.get(w.filmId) || 0) + 1));

    filmWrap.innerHTML = [
      `<button type="button" class="chip ${activeFilm === "all" ? "is-active" : ""}" data-film="all">${t("filterAll")}</button>`,
      ...Array.from(filmMap.values()).map((f) => {
        const cnt = filmCounts.get(f.id) || 0;
        return `<button type="button" class="chip ${activeFilm === f.id ? "is-active" : ""}" data-film="${f.id}">${lang === "en" ? f.en : f.zh}<span class="chip-count">${cnt}</span></button>`;
      }),
    ].join("");

    // Filtered Works
    const filtered = works.filter((w) => {
      if (activeDistrict !== "all" && w.district !== activeDistrict) return false;
      if (activeSpot !== "all" && w.spotZh !== activeSpot) return false;
      if (activeFilm !== "all" && w.filmId !== activeFilm) return false;
      return true;
    });
    currentFilteredWorks = filtered;

    document.getElementById("gallery-count").textContent = `${filtered.length} ${t("countUnit")}`;
    const grid = document.getElementById("gallery-grid");
    const emptyEl = document.getElementById("gallery-empty");

    if (filtered.length === 0) {
      grid.innerHTML = "";
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;
    grid.innerHTML = filtered
      .map((w) => {
        const title = lang === "en" ? w.titleEn || w.titleZh : w.titleZh;
        const spot = lang === "en" ? w.spotEn || w.spotZh : w.spotZh;
        const dist = getDistrictLabel(w.district);
        const badge = w.isDemo ? t("demoBadge") : t("userBadge");
        return `
        <button type="button" class="work-card" data-work-id="${w.id}">
          <div class="work-thumb-wrap">
            <img class="work-thumb" src="${w.src}" alt="${title.replace(/"/g, "&quot;")}" loading="lazy" />
            <span class="work-badge">${badge}</span>
          </div>
          <div class="work-card-body">
            <h3 class="work-card-title">${title}</h3>
            <div class="work-card-meta">
              <span>${dist} · ${spot}</span>
              <span>${w.date || ""}</span>
            </div>
            <div class="work-card-film">${w.filmLabel} · ${w.camera || ""}</div>
          </div>
        </button>`;
      })
      .join("");
  }

  function openLightbox(workId) {
    const w = getAllWorks().find((x) => x.id === workId);
    if (!w) return;
    currentLightboxWork = w;

    const lbImg = document.getElementById("lb-img");
    lbImg.src = w.src;
    lbImg.alt = lang === "en" ? w.titleEn || w.titleZh : w.titleZh;

    const dist = getDistrictLabel(w.district);
    const spot = lang === "en" ? w.spotEn || w.spotZh : w.spotZh;
    document.getElementById("lb-tags").innerHTML = `
      <span class="lb-tag">${dist}</span>
      <span class="lb-tag">${spot}</span>
      <span class="lb-tag">${w.filmLabel}</span>
    `;
    document.getElementById("lb-title").textContent =
      lang === "en" ? w.titleEn || w.titleZh : w.titleZh;
    document.getElementById("lb-note").textContent =
      lang === "en" ? w.noteEn || w.noteZh || "" : w.noteZh || "";

    const specsEl = document.getElementById("lb-specs");
    const labels =
      lang === "en"
        ? { film: "Film / Medium", camera: "Camera", date: "Date", loc: "Location" }
        : { film: "胶卷 / 介质", camera: "相机", date: "日期", loc: "地点" };
    specsEl.innerHTML = `
      <dt>${labels.film}</dt><dd>${w.filmLabel}</dd>
      <dt>${labels.camera}</dt><dd>${w.camera || "-"}</dd>
      <dt>${labels.date}</dt><dd>${w.date || "-"}</dd>
      <dt>${labels.loc}</dt><dd>${dist} · ${spot}</dd>
    `;

    const mapLink = document.getElementById("lb-map-link");
    const matchedSpot = customSpots.find((s) => s.zh === w.spotZh && s.lat && s.lng);
    if (w.mapUrl || matchedSpot) {
      mapLink.href =
        w.mapUrl || `https://www.google.com/maps/search/?api=1&query=${matchedSpot.lat},${matchedSpot.lng}`;
      mapLink.hidden = false;
    } else {
      mapLink.hidden = true;
    }

    const delBtn = document.getElementById("lb-delete-btn");
    delBtn.hidden = !!w.isDemo;

    document.getElementById("lightbox-dialog").showModal();
  }

  // ---------- Upload Form ----------
  function renderFormOptions() {
    const distSel = document.getElementById("up-district");
    const prevDist = distSel.value || "haidian";
    distSel.innerHTML = DATA.districts
      .map((d) => `<option value="${d.id}">${lang === "en" ? d.en : d.zh}</option>`)
      .join("");
    distSel.value = prevDist;
    updateSpotSuggestions();

    const filmSel = document.getElementById("up-film");
    const prevFilm = filmSel.value || "kodak-200";
    filmSel.innerHTML = DATA.filmStocks
      .map((f) => `<option value="${f.id}">${lang === "en" ? f.en : f.zh}</option>`)
      .join("");
    filmSel.value = prevFilm;

    const dateInput = document.getElementById("up-date");
    if (!dateInput.value) {
      dateInput.value = new Date().toISOString().slice(0, 10);
    }
  }

  function updateSpotSuggestions() {
    const distId = document.getElementById("up-district").value;
    const dl = document.getElementById("spot-suggestions");
    const spots = getAllSpotsForDistrict(distId);
    dl.innerHTML = spots.map((s) => `<option value="${s.zh}"></option>`).join("");
  }

  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxSide = 1800;
          let { width, height } = img;
          if (width > maxSide || height > maxSide) {
            if (width >= height) {
              height = Math.round((height * maxSide) / width);
              width = maxSide;
            } else {
              width = Math.round((width * maxSide) / height);
              height = maxSide;
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, width, height);
          let out = canvas.toDataURL("image/webp", 0.86);
          if (!out.startsWith("data:image/webp")) {
            out = canvas.toDataURL("image/jpeg", 0.86);
          }
          resolve(out);
        };
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  // ---------- Google Maps KML / CSV Parser & Beijing District Matcher ----------
  const DISTRICT_KEYWORDS = [
    { id: "haidian", keys: ["海淀", "圆明园", "颐和园", "紫竹院", "香山", "清华", "北大", "玉渊潭", "植物园", "haidian", "summer palace", "yuanmingyuan"] },
    { id: "xicheng", keys: ["西城", "北海", "什刹海", "景山", "后海", "陶然亭", "大观园", "白塔寺", "杨梅竹", "xicheng", "beihai", "shichahai", "jingshan"] },
    { id: "dongcheng", keys: ["东城", "地坛", "五道营", "中山公园", "故宫", "角楼", "南锣", "雍和宫", "天坛", "前门", "dongcheng", "ditan", "hutong"] },
    { id: "chaoyang", keys: ["朝阳", "奥森", "奥林匹克", "亮马河", "798", "三里屯", "团结湖", "朝阳公园", "红领巾", "国贸", "chaoyang", "liangma", "sanlitun"] },
    { id: "shijingshan", keys: ["石景山", "首钢", "模式口", "八大处", "shijingshan", "shougang"] },
    { id: "fengtai", keys: ["丰台", "园博园", "莲花池", "卢沟桥", "fengtai"] },
    { id: "tongzhou", keys: ["通州", "大运河", "绿心", "环球", "tongzhou"] },
    { id: "huairou", keys: ["怀柔", "雁栖湖", "慕田峪", "红螺寺", "huairou", "yanqi"] },
    { id: "changping", keys: ["昌平", "温榆河", "十三陵", "居庸关", "changping"] },
    { id: "shunyi", keys: ["顺义", "罗红", "汉石桥", "shunyi"] },
    { id: "daxing", keys: ["大兴", "南海子", "daxing"] },
    { id: "yanqing", keys: ["延庆", "世园", "野鸭湖", "八达岭", "yanqing"] },
  ];

  function inferBeijingDistrict(name, desc, lat, lng) {
    const text = `${name || ""} ${desc || ""}`.toLowerCase();
    for (const entry of DISTRICT_KEYWORDS) {
      if (entry.keys.some((k) => text.includes(k))) return entry.id;
    }
    // Approximate lat/lng fallback inside Beijing
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      if (lat > 40.32) return lng < 116.25 ? "yanqing" : "huairou";
      if (lat > 40.12) return lng > 116.52 ? "shunyi" : "changping";
      if (lat < 39.82) return "daxing";
      if (lng > 116.58) return "tongzhou";
      if (lng < 116.24) return "shijingshan";
      if (lat > 39.94 && lng < 116.36) return "haidian";
      if (lng > 116.43) return "chaoyang";
      if (lng < 116.395) return "xicheng";
      return "dongcheng";
    }
    return "chaoyang";
  }

  function parseKMLText(xmlText) {
    const doc = new DOMParser().parseFromString(xmlText, "application/xml");
    const placemarks = Array.from(doc.getElementsByTagName("Placemark"));
    const results = [];
    for (const pm of placemarks) {
      const name = (pm.getElementsByTagName("name")[0]?.textContent || "").trim();
      const desc = (pm.getElementsByTagName("description")[0]?.textContent || "").trim();
      const coords = (pm.getElementsByTagName("coordinates")[0]?.textContent || "").trim();
      let lat = null;
      let lng = null;
      if (coords) {
        const parts = coords.split(/\s+/)[0].split(",");
        lng = parseFloat(parts[0]);
        lat = parseFloat(parts[1]);
      }
      if (!name) continue;
      const district = inferBeijingDistrict(name, desc, lat, lng);
      results.push({
        id: `spot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        zh: name,
        en: name,
        district,
        lat: Number.isFinite(lat) ? lat : null,
        lng: Number.isFinite(lng) ? lng : null,
        source: "Google Maps KML",
      });
    }
    return results;
  }

  function parseCSVText(csvText) {
    const lines = csvText.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) return [];
    const results = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].match(/(".*?"|[^",\s]+)(?=\s*,|\s*$)/g) || lines[i].split(",");
      const clean = (s) => (s || "").replace(/^"|"$/g, "").trim();
      const name = clean(cols[0]);
      const note = clean(cols[1]);
      const url = clean(cols[2]);
      if (!name) continue;
      const district = inferBeijingDistrict(name, note, null, null);
      results.push({
        id: `spot-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        zh: name,
        en: name,
        district,
        mapUrl: url && url.startsWith("http") ? url : null,
        source: "Google Maps CSV",
      });
    }
    return results;
  }

  function renderImportedSpots() {
    const list = document.getElementById("imported-spots-list");
    const empty = document.getElementById("imported-spots-empty");
    if (customSpots.length === 0) {
      list.innerHTML = "";
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    list.innerHTML = customSpots
      .map(
        (s) => `
      <li class="imported-spot-item">
        <strong>${s.zh}</strong>
        <span>${getDistrictLabel(s.district)}</span>
        <small>${s.lat && s.lng ? `${s.lat.toFixed(4)}, ${s.lng.toFixed(4)}` : s.source || "Custom"}</small>
      </li>`
      )
      .join("");
  }

  // ---------- Dialog & Event Wiring ----------
  function openArchiveDialog(tabName = "browse") {
    const dlg = document.getElementById("archive-dialog");
    switchArchiveTab(tabName);
    renderArchive();
    if (!dlg.open) dlg.showModal();
  }

  function switchArchiveTab(tabName) {
    document.querySelectorAll(".sheet-tab").forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".sheet-panel").forEach((panel) => {
      const active = panel.id === `panel-${tabName}`;
      panel.classList.toggle("is-active", active);
      panel.hidden = !active;
    });
  }

  brandTopBtn.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: REDUCED_MOTION ? "auto" : "smooth" });
  });

  langToggleBtn.addEventListener("click", toggleLanguage);
  dialogLangBtn.addEventListener("click", toggleLanguage);
  if (mobileDockLang) mobileDockLang.addEventListener("click", toggleLanguage);
  openArchiveBtn.addEventListener("click", () => openArchiveDialog("browse"));
  openBookingBtn.addEventListener("click", () => document.getElementById("booking-dialog").showModal());

  function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function fallbackCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
    } catch {}
    document.body.removeChild(ta);
  }

  document.addEventListener("click", (e) => {
    const closeTarget = e.target.closest("[data-close]");
    if (closeTarget) {
      const dlg = document.getElementById(closeTarget.dataset.close);
      if (dlg && dlg.open) dlg.close();
      return;
    }
    const actionBtn = e.target.closest("[data-action]");
    if (actionBtn) {
      const act = actionBtn.dataset.action;
      if (act === "open-archive") openArchiveDialog("browse");
      else if (act === "open-booking") document.getElementById("booking-dialog").showModal();
      else if (act === "copy-email") {
        copyToClipboard(DATA.profile.email);
        showToast(t("copiedEmail"));
      }
      return;
    }
    const tabBtn = e.target.closest(".sheet-tab");
    if (tabBtn) {
      switchArchiveTab(tabBtn.dataset.tab);
      return;
    }
    const distChip = e.target.closest("#district-chips .chip");
    if (distChip) {
      activeDistrict = distChip.dataset.district;
      activeSpot = "all";
      renderArchive();
      return;
    }
    const spotChip = e.target.closest("#spot-chips .chip");
    if (spotChip) {
      activeSpot = spotChip.dataset.spot;
      renderArchive();
      return;
    }
    const filmChip = e.target.closest("#film-chips .chip");
    if (filmChip) {
      activeFilm = filmChip.dataset.film;
      renderArchive();
      return;
    }
    const workCard = e.target.closest(".work-card");
    if (workCard) {
      openLightbox(workCard.dataset.workId);
      return;
    }
  });

  // Backdrop click closes dialog
  document.querySelectorAll("dialog.sheet-dialog").forEach((dlg) => {
    dlg.addEventListener("click", (e) => {
      if (e.target === dlg) dlg.close();
    });
  });

  // Upload Dropzone
  const dropzone = document.getElementById("upload-dropzone");
  const fileInput = document.getElementById("upload-file-input");
  const previewImg = document.getElementById("upload-preview");
  const dropPrompt = document.getElementById("dropzone-prompt");

  async function handleFileSelect(file) {
    if (!file || !file.type.startsWith("image/")) return;
    pendingUploadDataUrl = await compressImageFile(file);
    previewImg.src = pendingUploadDataUrl;
    previewImg.hidden = false;
    dropPrompt.hidden = true;
  }

  dropzone.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => handleFileSelect(fileInput.files[0]));
  dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("is-dragover");
  });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("is-dragover"));
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("is-dragover");
    handleFileSelect(e.dataTransfer.files[0]);
  });

  document.getElementById("up-district").addEventListener("change", updateSpotSuggestions);

  document.getElementById("upload-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!pendingUploadDataUrl) {
      showToast(t("uploadNeedImg"));
      return;
    }
    const customFilm = document.getElementById("up-film-custom").value.trim();
    const selFilmId = document.getElementById("up-film").value;
    const presetFilm = DATA.filmStocks.find((f) => f.id === selFilmId);
    const filmId = customFilm ? `custom-${customFilm.toLowerCase().replace(/\s+/g, "-")}` : selFilmId;
    const filmLabel = customFilm || (presetFilm ? presetFilm.zh : selFilmId);

    const record = {
      id: `user-${Date.now()}`,
      src: pendingUploadDataUrl,
      district: document.getElementById("up-district").value,
      spotZh: document.getElementById("up-spot-zh").value.trim(),
      spotEn: document.getElementById("up-spot-en").value.trim(),
      filmId,
      filmLabel,
      camera: document.getElementById("up-camera").value.trim(),
      date: document.getElementById("up-date").value,
      titleZh: document.getElementById("up-title-zh").value.trim(),
      titleEn: document.getElementById("up-title-en").value.trim(),
      noteZh: document.getElementById("up-note-zh").value.trim(),
      noteEn: document.getElementById("up-note-en").value.trim(),
      isDemo: false,
    };

    await dbPut("works", record);
    userWorks.unshift(record);
    pendingUploadDataUrl = null;
    e.target.reset();
    previewImg.hidden = true;
    dropPrompt.hidden = false;
    renderFormOptions();
    activeDistrict = record.district;
    activeSpot = "all";
    activeFilm = "all";
    switchArchiveTab("browse");
    renderArchive();
    showToast(t("uploadSuccess"));
  });

  // Delete uploaded work in Lightbox
  document.getElementById("lb-delete-btn").addEventListener("click", async () => {
    if (!currentLightboxWork || currentLightboxWork.isDemo) return;
    await dbDelete("works", currentLightboxWork.id);
    userWorks = userWorks.filter((w) => w.id !== currentLightboxWork.id);
    document.getElementById("lightbox-dialog").close();
    renderArchive();
  });

  // Google Maps KML / CSV Import
  const mapsFileInput = document.getElementById("maps-file-input");
  document.getElementById("maps-pick-btn").addEventListener("click", () => mapsFileInput.click());
  mapsFileInput.addEventListener("change", async () => {
    const f = mapsFileInput.files[0];
    if (!f) return;
    const text = await f.text();
    const parsed = f.name.toLowerCase().endsWith(".csv") ? parseCSVText(text) : parseKMLText(text);
    for (const s of parsed) {
      await dbPut("spots", s);
      customSpots.push(s);
    }
    renderImportedSpots();
    updateSpotSuggestions();
    renderArchive();
    showToast(`Imported ${parsed.length} Google Maps spots`);
    mapsFileInput.value = "";
  });

  document.getElementById("maps-sample-btn").addEventListener("click", async () => {
    const sample = [
      { id: "sample-yuyuantan", zh: "玉渊潭公园樱花堤", en: "Yuyuantan Sakura Bank", district: "haidian", lat: 39.9165, lng: 116.3204, source: "Google Maps Sample" },
      { id: "sample-baitasi", zh: "白塔寺东夹道", en: "Baitasi Red Wall Lane", district: "xicheng", lat: 39.9242, lng: 116.3638, source: "Google Maps Sample" },
      { id: "sample-tuanjiehu", zh: "团结湖公园晚霞", en: "Tuanjiehu Sunset Pond", district: "chaoyang", lat: 39.9336, lng: 116.4694, source: "Google Maps Sample" },
      { id: "sample-jiaolou", zh: "故宫角楼护城河", en: "Forbidden City Corner Moat", district: "dongcheng", lat: 39.9234, lng: 116.3911, source: "Google Maps Sample" },
    ];
    for (const s of sample) {
      await dbPut("spots", s);
      if (!customSpots.some((x) => x.id === s.id)) customSpots.push(s);
    }
    renderImportedSpots();
    updateSpotSuggestions();
    renderArchive();
    showToast(lang === "en" ? "Loaded 4 Beijing park spots" : "已载入 4 个北京拍摄点位");
  });

  // Static Deployment JSON Sync
  document.getElementById("sync-export-btn").addEventListener("click", () => {
    const payload = JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), works: userWorks, spots: customSpots }, null, 2);
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "pipix_xl_archive.json";
    a.click();
    URL.revokeObjectURL(url);
  });

  const syncImportInput = document.getElementById("sync-import-input");
  document.getElementById("sync-import-btn").addEventListener("click", () => syncImportInput.click());
  syncImportInput.addEventListener("change", async () => {
    const f = syncImportInput.files[0];
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text());
      if (Array.isArray(parsed.works)) {
        for (const w of parsed.works) {
          await dbPut("works", w);
        }
        userWorks = await dbGetAll("works");
      }
      if (Array.isArray(parsed.spots)) {
        for (const s of parsed.spots) {
          await dbPut("spots", s);
        }
        customSpots = await dbGetAll("spots");
      }
      renderImportedSpots();
      renderArchive();
      showToast(lang === "en" ? "Archive imported" : "已导入备份数据");
    } catch {
      showToast("Invalid JSON");
    }
    syncImportInput.value = "";
  });

  document.getElementById("sync-reset-btn").addEventListener("click", async () => {
    await dbClear("works");
    await dbClear("spots");
    userWorks = [];
    customSpots = [];
    activeDistrict = "all";
    activeSpot = "all";
    activeFilm = "all";
    renderImportedSpots();
    renderArchive();
    showToast(lang === "en" ? "Reset to demo rolls" : "已恢复初始样片");
  });

  // ---------- Boot & Deterministic Screenshot QA Hook ----------
  function waitImageReady(img) {
    if (img.complete && img.naturalWidth > 0) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => resolve();
      img.addEventListener("load", done, { once: true });
      img.addEventListener("error", done, { once: true });
      setTimeout(done, 2500);
    });
  }

  function collectQATextBoxes() {
    const boxes = [];
    const candidates = [
      { sel: "#cover-wordmark", label: "cover-wordmark" },
      { sel: ".cover-subline", label: "cover-subline" },
      { sel: "#brand-top-btn", label: "header-brand" },
      { sel: "#lang-toggle-btn", label: "header-lang" },
      { sel: "#open-archive-btn", label: "header-archive" },
      { sel: "#open-booking-btn", label: "header-booking" },
      ...Array.from(document.querySelectorAll(".beat-headline")).map((el, i) => ({ el, label: `beat-${i + 1}-headline` })),
      ...Array.from(document.querySelectorAll(".beat-body")).map((el, i) => ({ el, label: `beat-${i + 1}-body` })),
      ...Array.from(document.querySelectorAll(".btn-stage")).map((el, i) => ({ el, label: `stage-btn-${i}` })),
    ];

    for (const item of candidates) {
      const el = item.el || document.querySelector(item.sel);
      if (!el) continue;
      // Check effective visibility & opacity up the ancestor chain
      let cur = el;
      let visible = true;
      while (cur && cur !== document.body) {
        const cs = getComputedStyle(cur);
        if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) < 0.25) {
          visible = false;
          break;
        }
        cur = cur.parentElement;
      }
      if (!visible) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) continue;
      if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= window.innerWidth || rect.top >= window.innerHeight) continue;
      const cs = getComputedStyle(el);
      boxes.push({
        label: item.label,
        color: cs.color,
        fontSize: parseFloat(cs.fontSize),
        fontWeight: cs.fontWeight,
        x0: Math.max(0, Math.round(rect.left)),
        y0: Math.max(0, Math.round(rect.top)),
        x1: Math.min(window.innerWidth, Math.round(rect.right)),
        y1: Math.min(window.innerHeight, Math.round(rect.bottom)),
      });
    }
    window.__QA_TEXT_BOXES__ = boxes;
  }

  async function init() {
    applyLanguage();
    userWorks = (await dbGetAll("works")).sort((a, b) => (b.id > a.id ? 1 : -1));
    customSpots = await dbGetAll("spots");
    renderArchive();
    renderImportedSpots();

    if (Number.isFinite(FORCED_P)) {
      currentP = targetP = clamp(FORCED_P, 0, 1);
    } else {
      currentP = targetP = getScrollP();
    }
    renderStage(currentP);

    if (IS_SCREENSHOT) {
      // Wait strictly for currently visible scene/wipe images + fonts, then 2 rAFs
      const visImgs = Array.from(document.querySelectorAll("#stage img")).filter((img) => {
        const scene = img.closest(".scene");
        if (scene) return scene.classList.contains("is-active");
        return getComputedStyle(img).visibility !== "hidden";
      });
      await Promise.all(visImgs.map(waitImageReady));
      if (document.fonts && document.fonts.ready) {
        await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2000))]);
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      collectQATextBoxes();
      document.body.id = "screenshot-ready";
      return;
    }

    // Normal mode: gate boot loader strictly on Beat-0 imgs
    const beat0Imgs = [scenes[0].sceneImg, scenes[0].midImg, scenes[0].nearImg];
    await Promise.all(beat0Imgs.map(waitImageReady));
    loaderEl.classList.add("is-done");

    // Warm-decode offscreen 4K WebP layers asynchronously after Beat 0 boots
    const restImgs = Array.from(document.querySelectorAll("#stage img")).filter((img) => !beat0Imgs.includes(img));
    setTimeout(() => {
      restImgs.forEach((img) => {
        if (typeof img.decode === "function") {
          img.decode().catch(() => {});
        }
      });
    }, 150);
  }

  // ---------- Public Bridge API for PC Gesture Module ----------
  function getCurrentBeatIndex() {
    let best = 0;
    let bestDist = Infinity;
    for (const b of BEATS) {
      const d = Math.abs(currentP - b.rest);
      if (d < bestDist) {
        bestDist = d;
        best = b.idx;
      }
    }
    return best;
  }

  function goToBeat(idx) {
    const targetIdx = clamp(idx, 0, BEATS.length - 1);
    const maxScroll = Math.max(1, scrollTrack.offsetHeight - window.innerHeight);
    const targetY = Math.round(BEATS[targetIdx].rest * maxScroll);
    window.scrollTo({ top: targetY, behavior: REDUCED_MOTION ? "auto" : "smooth" });
  }

  function stepBeat(delta) {
    goToBeat(getCurrentBeatIndex() + delta);
  }

  function isLightboxOpen() {
    const lb = document.getElementById("lightbox-dialog");
    return !!(lb && lb.open);
  }

  function stepLightbox(delta) {
    if (!isLightboxOpen() || !currentLightboxWork) return;
    const list = currentFilteredWorks.length ? currentFilteredWorks : getAllWorks();
    const pos = list.findIndex((w) => w.id === currentLightboxWork.id);
    if (pos < 0 || list.length <= 1) return;
    const nextIdx = (pos + delta + list.length) % list.length;
    openLightbox(list[nextIdx].id);
  }

  function closeTopDialog() {
    const order = ["lightbox-dialog", "gesture-dialog", "booking-dialog", "archive-dialog"];
    for (const id of order) {
      const d = document.getElementById(id);
      if (d && d.open) {
        d.close();
        return true;
      }
    }
    return false;
  }

  window.PIPIX_APP = {
    getLang: () => lang,
    onLangChange: (fn) => langChangeListeners.push(fn),
    getCurrentBeatIndex,
    goToBeat,
    stepBeat,
    setGesturePointer: (nx, ny) => {
      if (REDUCED_MOTION || IS_SCREENSHOT) return;
      pointerX = clamp(nx, -1, 1);
      pointerY = clamp(ny, -1, 1);
      requestRender();
    },
    isLightboxOpen,
    stepLightbox,
    openArchive: () => openArchiveDialog("browse"),
    closeTopDialog,
    showToast,
  };

  init();
})();
