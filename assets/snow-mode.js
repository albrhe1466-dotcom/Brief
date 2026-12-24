/* Brief v2.6.0 — Interactive Winter Snow Mode (Windows & Linux Desktop ONLY; disabled on phones/Android) */
(function () {
  'use strict';

  const STORAGE_KEY = 'brief_snow_mode_v260';
  const GRAVITY = 1520;         // px/s^2 — crisp, snappy gravity
  const MAX_FLAKES = 42;        // Calm, light, tasteful steady snowfall inside chat ONLY
  const STORM_DURATION = 7.0;   // 7-second storm cloud intro when Snow Mode turns ON
  const STORM_FADE = 1.4;       // Cloud smoothly drifts away & fades after 7s
  const STORM_MAX_FLAKES = 92;  // Fast gusty flurry while storm cloud is active
  const DRAIN_MAX_TIME = 1.85;  // Fast rush-off safety cap when turning Snow Mode OFF
  const CAP_BINS = 76;          // Dynamic snow-cap heightmap resolution along chat bar

  const state = {
    mode: 'idle',               // 'idle' | 'active' | 'draining'
    active: false,
    greetingIdx: 0,
    canvas: null,
    ctx: null,
    vignette: null,
    snowCap: null,
    capCanvas: null,
    capCtx: null,
    capW: 0,
    capH: 36,
    capHeights: new Float32Array(CAP_BINS),
    capMax: new Float32Array(CAP_BINS),
    rafId: 0,
    lastTs: 0,
    width: 0,
    height: 0,
    dpr: 1,
    stormTimer: 0,              // Counts down from 7.0 -> 0
    stormFade: 0,               // Counts down from 1.4 -> 0 after cloud leaves
    cloudX: 0,                  // Cloud progress across chat width
    drainTimer: 0,
    flakes: [],
    snowballs: [],
    shards: [],
    splats: [],
    bursts: [],
    drag: null,
    lastOverlayState: false
  };

  function isDesktopSnowSupported() {
    const html = document.documentElement;
    if (html.getAttribute('data-platform') === 'android') return false;
    if (html.getAttribute('data-device') === 'phone') return false;
    if (typeof window.BriefAndroidBridge !== 'undefined') return false;
    return true;
  }

  function buildSnowGreeting(rawName) {
    const name = String(rawName || '').trim();
    const who = name ? (', ' + name) : '';
    const greetings = [
      'Snow day' + who + '?',
      'Happy winter' + who + '!',
      'Cocoa time and Brief?'
    ];
    const idx = Math.abs(Number(state.greetingIdx) || 0) % greetings.length;
    return greetings[idx];
  }

  window.__isBriefSnowModeActive = function () {
    return !!(state.active && isDesktopSnowSupported());
  };

  window.__getBriefSnowGreeting = function (rawName) {
    return buildSnowGreeting(rawName);
  };

  window.__advanceBriefSnowGreeting = function () {
    state.greetingIdx = (state.greetingIdx + 1) % 3;
  };

  /* ------------------------------------------------------------------
     Dynamic Snow-Cap Heightmap (Real Scoop/Deplete & Slow Regrowth)
  ------------------------------------------------------------------ */
  function smoothstep(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  }

  function initCapProfile() {
    for (let i = 0; i < CAP_BINS; i++) {
      const t = i / (CAP_BINS - 1);
      const edgeTaper = smoothstep(0.0, 0.085, t) * smoothstep(1.0, 0.915, t);
      const mound = 8.4 + Math.sin(t * Math.PI * 3.1 + 0.4) * 2.1 + Math.sin(t * Math.PI * 7.1) * 1.15 + Math.cos(t * Math.PI * 1.9) * 1.3;
      state.capMax[i] = Math.max(0.4, mound * edgeTaper);
    }
  }

  function fillCap(fraction) {
    const f = Math.max(0, Math.min(1, fraction));
    for (let i = 0; i < CAP_BINS; i++) {
      state.capHeights[i] = state.capMax[i] * f;
    }
  }

  function getCapRect() {
    const capEl = document.getElementById('composer-capsule');
    if (!capEl || !capEl.offsetParent) return null;
    const r = capEl.getBoundingClientRect();
    if (r.width < 40) return null;
    return r;
  }

  function scoopCapAt(clientX, maxTake) {
    const r = getCapRect();
    if (!r) return 0;
    const rel = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    const ci = rel * (CAP_BINS - 1);
    const brush = 6;
    let totalRemoved = 0;
    const lo = Math.max(0, Math.floor(ci - brush));
    const hi = Math.min(CAP_BINS - 1, Math.ceil(ci + brush));
    for (let i = lo; i <= hi; i++) {
      const d = Math.abs(i - ci) / (brush + 1);
      if (d >= 1) continue;
      const w = 0.5 + 0.5 * Math.cos(Math.PI * d);
      const take = Math.min(state.capHeights[i], maxTake * w);
      if (take > 0) {
        state.capHeights[i] -= take;
        totalRemoved += take;
      }
    }
    return totalRemoved;
  }

  function depositCapAt(clientX, amount) {
    const r = getCapRect();
    if (!r) return;
    if (clientX < r.left || clientX > r.right) return;
    const rel = (clientX - r.left) / r.width;
    const ci = Math.round(rel * (CAP_BINS - 1));
    for (let k = -2; k <= 2; k++) {
      const idx = ci + k;
      if (idx < 0 || idx >= CAP_BINS) continue;
      const w = k === 0 ? 1 : (Math.abs(k) === 1 ? 0.55 : 0.25);
      state.capHeights[idx] = Math.min(state.capMax[idx], state.capHeights[idx] + amount * w);
    }
  }

  function updateCapPhysics(dt) {
    const stormBoost = state.stormTimer > 0 ? 1.75 : (state.stormFade > 0 ? 0.6 : 0.22);
    if (state.mode === 'active') {
      // Gentle natural accumulation + soft smoothing so scooped dips slowly refill
      const tmp = new Float32Array(CAP_BINS);
      for (let i = 0; i < CAP_BINS; i++) {
        const left = i > 0 ? state.capHeights[i - 1] : state.capHeights[i];
        const right = i < CAP_BINS - 1 ? state.capHeights[i + 1] : state.capHeights[i];
        const avg = (left + state.capHeights[i] * 2 + right) * 0.25;
        const rate = stormBoost * (0.45 + 0.55 * (state.capMax[i] / 12));
        const smoothed = state.capHeights[i] + (avg - state.capHeights[i]) * Math.min(1, dt * 1.15);
        tmp[i] = Math.min(state.capMax[i], smoothed + rate * dt);
      }
      state.capHeights.set(tmp);
    } else if (state.mode === 'draining') {
      // Smoothly melt away as Snow Mode exits
      for (let i = 0; i < CAP_BINS; i++) {
        state.capHeights[i] = Math.max(0, state.capHeights[i] - 15.5 * dt);
      }
    }
  }

  function resizeCapCanvas() {
    if (!state.capCanvas || !state.capCtx || !state.snowCap) return;
    const w = Math.max(120, Math.round(state.snowCap.clientWidth || 720));
    const h = 36;
    state.capW = w;
    state.capH = h;
    state.capCanvas.width = Math.round(w * state.dpr);
    state.capCanvas.height = Math.round(h * state.dpr);
    state.capCtx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
  }

  function renderCapCanvas() {
    if (!state.capCtx || !state.capCanvas) return;
    const ctx = state.capCtx;
    const w = state.capW;
    const h = state.capH;
    if (!w) return;
    ctx.clearRect(0, 0, w, h);

    // Compute baseline along capsule top edge (soft drop near rounded corners)
    const baseY = 23;
    const pts = [];
    let maxH = 0;
    for (let i = 0; i < CAP_BINS; i++) {
      const t = i / (CAP_BINS - 1);
      const x = t * w;
      const cornerDip = t < 0.04 ? Math.pow((0.04 - t) / 0.04, 2) * 5.5
        : (t > 0.96 ? Math.pow((t - 0.96) / 0.04, 2) * 5.5 : 0);
      const th = state.capHeights[i];
      if (th > maxH) maxH = th;
      pts.push({ x, yTop: baseY + cornerDip - th, yBot: baseY + cornerDip + 1.5 + Math.min(3.5, th * 0.25), th });
    }
    if (maxH < 0.35) return;

    // Draw contiguous snowy segments so bare scooped spots stay genuinely empty!
    let start = -1;
    for (let i = 0; i <= CAP_BINS; i++) {
      const hasSnow = i < CAP_BINS && pts[i].th >= 0.42;
      if (hasSnow && start === -1) start = i;
      if ((!hasSnow || i === CAP_BINS) && start !== -1) {
        const end = i - 1;
        if (end >= start) {
          ctx.save();
          ctx.beginPath();
          const p0 = pts[start];
          ctx.moveTo(p0.x, p0.yBot);
          ctx.lineTo(p0.x, p0.yTop);
          for (let j = start; j < end; j++) {
            const cur = pts[j];
            const nxt = pts[j + 1];
            const mx = (cur.x + nxt.x) * 0.5;
            const my = (cur.yTop + nxt.yTop) * 0.5;
            ctx.quadraticCurveTo(cur.x, cur.yTop, mx, my);
          }
          const pLast = pts[end];
          ctx.lineTo(pLast.x, pLast.yTop);
          ctx.lineTo(pLast.x, pLast.yBot);
          // Slight scalloped bottom lip hanging over capsule edge
          for (let j = end; j > start; j--) {
            const cur = pts[j];
            const prev = pts[j - 1];
            const ripple = Math.sin(j * 1.1) * Math.min(1.8, cur.th * 0.18);
            const mx = (cur.x + prev.x) * 0.5;
            ctx.quadraticCurveTo(cur.x, cur.yBot + ripple, mx, (cur.yBot + prev.yBot) * 0.5 + ripple * 0.5);
          }
          ctx.closePath();

          const grad = ctx.createLinearGradient(0, baseY - 12, 0, baseY + 5);
          grad.addColorStop(0, '#ffffff');
          grad.addColorStop(0.58, '#edf5fd');
          grad.addColorStop(1, '#c3d5e9');
          ctx.shadowColor = 'rgba(186, 230, 253, 0.35)';
          ctx.shadowBlur = 5;
          ctx.shadowOffsetY = 1.5;
          ctx.fillStyle = grad;
          ctx.fill();

          // Soft specular top rim where snow is thick
          ctx.shadowColor = 'transparent';
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
          ctx.lineWidth = 1.25;
          ctx.lineCap = 'round';
          ctx.beginPath();
          let drawing = false;
          for (let j = start; j <= end; j++) {
            if (pts[j].th >= 2.1) {
              if (!drawing) { ctx.moveTo(pts[j].x, pts[j].yTop + 1); drawing = true; }
              else ctx.lineTo(pts[j].x, pts[j].yTop + 1);
            } else {
              drawing = false;
            }
          }
          ctx.stroke();
          ctx.restore();
        }
        start = -1;
      }
    }
  }

  /* ------------------------------------------------------------------
     Chat-Only Bounds & Overlay Fade Detection (Behind Settings/Modals)
  ------------------------------------------------------------------ */
  function getChatBounds() {
    const main = document.getElementById('main-area');
    if (main) {
      const r = main.getBoundingClientRect();
      if (r.width > 40 && r.height > 40) {
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
      }
    }
    return { left: 0, right: state.width, top: 0, bottom: state.height, width: state.width, height: state.height };
  }

  function updateOverlayFade() {
    const hasOverlay = !!(
      document.querySelector &&
      document.querySelector('#modal-backdrop.open, .modal-box.open, #log-drawer.open, .popover-panel.open, #model-popover.open')
    );
    if (hasOverlay !== state.lastOverlayState) {
      state.lastOverlayState = hasOverlay;
      document.body.classList.toggle('snow-behind-overlay', hasOverlay);
    }
  }

  function syncVignetteLeft(bounds) {
    if (state.vignette && state.vignette.style) {
      state.vignette.style.setProperty('--snow-chat-left', Math.round(bounds.left) + 'px');
    }
  }

  /* ------------------------------------------------------------------
     DOM Setup
  ------------------------------------------------------------------ */
  function ensureDom() {
    if (!isDesktopSnowSupported()) return false;
    if (!state.capMax[CAP_BINS >> 1]) initCapProfile();
    if (!state.vignette) {
      const vig = document.createElement('div');
      vig.className = 'brief-snow-frost-vignette';
      vig.setAttribute('aria-hidden', 'true');
      document.body.appendChild(vig);
      state.vignette = vig;
    }
    if (!state.canvas) {
      const c = document.createElement('canvas');
      c.id = 'brief-snow-canvas';
      c.setAttribute('aria-hidden', 'true');
      document.body.appendChild(c);
      state.canvas = c;
      state.ctx = c.getContext('2d');
      resizeCanvas();
    }
    const capsule = document.getElementById('composer-capsule');
    if (capsule && !capsule.querySelector('.brief-snow-cap')) {
      const cap = document.createElement('div');
      cap.className = 'brief-snow-cap';
      cap.title = 'Drag snow to scoop & throw a snowball!';
      cap.setAttribute('aria-hidden', 'true');
      const capCanvas = document.createElement('canvas');
      capCanvas.className = 'brief-snow-cap-canvas';
      cap.appendChild(capCanvas);
      capsule.appendChild(cap);
      state.snowCap = cap;
      state.capCanvas = capCanvas;
      state.capCtx = capCanvas.getContext('2d');
      resizeCapCanvas();
    }
    return true;
  }

  function resizeCanvas() {
    if (!state.canvas || !state.ctx) return;
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.width = window.innerWidth;
    state.height = window.innerHeight;
    state.canvas.width = Math.round(state.width * state.dpr);
    state.canvas.height = Math.round(state.height * state.dpr);
    state.ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    resizeCapCanvas();
  }

  /* ------------------------------------------------------------------
     Snowflakes & 7-Second Storm Cloud
  ------------------------------------------------------------------ */
  function createFlake(x, y, stormFast) {
    const layer = Math.random();
    const baseVy = 16 + layer * 28 + Math.random() * 12;
    return {
      x,
      y,
      r: layer < 0.58 ? (0.9 + Math.random() * 1.1) : (layer < 0.9 ? (1.7 + Math.random() * 1.05) : (2.4 + Math.random() * 1.2)),
      vy: stormFast ? (125 + layer * 135 + Math.random() * 55) : baseVy,
      vxBase: stormFast ? (-32 + Math.random() * 18) : (-6 + Math.random() * 12),
      swayAmp: stormFast ? (10 + Math.random() * 18) : (5 + Math.random() * 12),
      swayFreq: 0.45 + Math.random() * 0.9,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.28 + layer * 0.5,
      star: layer > 0.92,
      capChecked: false
    };
  }

  function seedFlakes(bounds, count, stormFast) {
    state.flakes = [];
    for (let i = 0; i < count; i++) {
      const fx = bounds.left + Math.random() * bounds.width;
      const fy = stormFast ? (bounds.top - Math.random() * 140) : (bounds.top + Math.random() * bounds.height);
      state.flakes.push(createFlake(fx, fy, stormFast));
    }
  }

  function drawStarFlake(ctx, x, y, r, rot, alpha) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.strokeStyle = 'rgba(235, 246, 255, ' + alpha.toFixed(3) + ')';
    ctx.lineWidth = 1;
    ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(-r * 1.4, 0);
      ctx.lineTo(r * 1.4, 0);
      ctx.stroke();
      ctx.rotate(Math.PI / 3);
    }
    ctx.restore();
  }

  function drawStormCloud(ctx, bounds, nowSec, opacity) {
    if (opacity <= 0.01) return;
    const cx = bounds.left + bounds.width * 0.5 + Math.sin(nowSec * 0.45) * Math.min(60, bounds.width * 0.08) + (state.stormFade > 0 ? (1 - opacity) * 140 : 0);
    const cy = bounds.top + 44 + Math.sin(nowSec * 0.9) * 3.5;
    const cw = Math.min(bounds.width * 0.86, 620);

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, opacity));

    // Soft downward snow-mist veil directly under the cloud
    const mist = ctx.createLinearGradient(cx, cy + 8, cx, cy + 165);
    mist.addColorStop(0, 'rgba(203, 224, 245, 0.20)');
    mist.addColorStop(1, 'rgba(203, 224, 245, 0)');
    ctx.fillStyle = mist;
    ctx.beginPath();
    ctx.moveTo(cx - cw * 0.44, cy + 12);
    ctx.lineTo(cx + cw * 0.44, cy + 12);
    ctx.lineTo(cx + cw * 0.52, cy + 165);
    ctx.lineTo(cx - cw * 0.52, cy + 165);
    ctx.closePath();
    ctx.fill();

    // Layered soft cloud puffs (sleek translucent winter slate-ice aesthetic)
    const puffs = [
      { ox: -0.34, oy: 10, rx: 0.16, ry: 22, c: 'rgba(148, 173, 204, 0.42)' },
      { ox: -0.17, oy: -4, rx: 0.19, ry: 29, c: 'rgba(176, 198, 226, 0.50)' },
      { ox: 0.02, oy: -10, rx: 0.22, ry: 34, c: 'rgba(203, 222, 242, 0.56)' },
      { ox: 0.2, oy: -2, rx: 0.18, ry: 28, c: 'rgba(174, 196, 224, 0.48)' },
      { ox: 0.35, oy: 11, rx: 0.15, ry: 21, c: 'rgba(146, 171, 202, 0.40)' },
      // Soft bright top highlight puffs
      { ox: -0.1, oy: -10, rx: 0.14, ry: 18, c: 'rgba(241, 248, 255, 0.34)' },
      { ox: 0.09, oy: -14, rx: 0.15, ry: 19, c: 'rgba(241, 248, 255, 0.38)' }
    ];
    for (let i = 0; i < puffs.length; i++) {
      const p = puffs[i];
      const px = cx + p.ox * cw;
      const py = cy + p.oy;
      const rx = p.rx * cw;
      const ry = p.ry;
      const grad = ctx.createRadialGradient(px, py - ry * 0.25, ry * 0.15, px, py, Math.max(rx, ry));
      grad.addColorStop(0, p.c);
      grad.addColorStop(1, 'rgba(148, 173, 204, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /* ------------------------------------------------------------------
     Crisp Snowflake + Small Snowballs Click Burst (Replaces Circle Wave)
  ------------------------------------------------------------------ */
  window.__spawnBriefSnowClickBurst = function (x, y) {
    if (!isDesktopSnowSupported()) return;
    if (!document.body) return;
    const host = document.createElement('div');
    host.className = 'brief-snow-click-burst';
    host.setAttribute('aria-hidden', 'true');
    host.style.left = Math.round(x) + 'px';
    host.style.top = Math.round(y) + 'px';

    const flake = document.createElement('div');
    flake.className = 'brief-snow-click-flake';
    flake.innerHTML =
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">' +
        '<path d="M12 2v20M2 12h20M4.9 4.9l14.2 14.2M19.1 4.9L4.9 19.1"/>' +
        '<path d="M12 5.2l-2-2M12 5.2l2-2M12 18.8l-2 2M12 18.8l2 2"/>' +
      '</svg>';
    host.appendChild(flake);

    const ballCount = 5;
    for (let i = 0; i < ballCount; i++) {
      const ball = document.createElement('span');
      ball.className = 'brief-snow-click-ball';
      const ang = (Math.PI * 2 * i) / ballCount + (Math.random() - 0.5) * 0.45;
      const dist = 16 + Math.random() * 18;
      const sz = 4 + Math.random() * 3.5;
      ball.style.width = sz.toFixed(1) + 'px';
      ball.style.height = sz.toFixed(1) + 'px';
      ball.style.setProperty('--tx', Math.round(Math.cos(ang) * dist) + 'px');
      ball.style.setProperty('--ty', Math.round(Math.sin(ang) * dist - 6) + 'px');
      host.appendChild(ball);
    }

    document.body.appendChild(host);
    setTimeout(() => { if (host.parentNode) host.parentNode.removeChild(host); }, 580);
  };

  function spawnToggleBurst() {
    const btn = document.getElementById('snow-toggle-btn');
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    window.__spawnBriefSnowClickBurst(rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  /* ------------------------------------------------------------------
     Snowball Shatter, Sidebar Crash & Drag/Scoop Input
  ------------------------------------------------------------------ */
  function spawnShatterPieces(x, y, radius, impactNx, impactNy, baseVx, baseVy, hitSidebar) {
    const count = Math.min(38, Math.max(16, Math.round(radius * 1.45)));
    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * Math.PI * 1.1;
      const baseAng = Math.atan2(impactNy, impactNx) + spread;
      const spd = 85 + Math.random() * (hitSidebar ? 320 : 250) + Math.min(200, Math.hypot(baseVx, baseVy) * 0.25);
      const pr = 1.5 + Math.random() * Math.max(2.4, radius * 0.24);
      state.shards.push({
        x: x + (Math.random() - 0.5) * radius * 0.45,
        y: y + (Math.random() - 0.5) * radius * 0.45,
        vx: Math.cos(baseAng) * spd,
        vy: Math.sin(baseAng) * spd - 65 - Math.random() * 85,
        r: pr,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 12,
        life: 0.55 + Math.random() * 0.65,
        maxLife: 1.2,
        poly: i % 3 !== 0
      });
    }
    if (hitSidebar) {
      state.splats.push({
        x,
        y,
        r: Math.max(7, radius * 0.78),
        life: 2.9,
        maxLife: 2.9,
        drops: [
          { dx: 2, dy: 0, s: 0.7 },
          { dx: 1, dy: -radius * 0.52, s: 0.42 },
          { dx: 3, dy: radius * 0.48, s: 0.48 }
        ]
      });
      const sb = document.getElementById('sidebar');
      if (sb) {
        sb.classList.remove('snow-hit-pulse');
        void sb.offsetWidth;
        sb.classList.add('snow-hit-pulse');
      }
    }
  }

  function getSidebarHitEdge() {
    const sb = document.getElementById('sidebar');
    if (sb && !sb.classList.contains('collapsed')) {
      const r = sb.getBoundingClientRect();
      if (r.width > 16 && r.right > 16) return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, el: sb };
    }
    const rail = document.getElementById('icon-rail');
    if (rail) {
      const r = rail.getBoundingClientRect();
      if (r.width > 10 && r.right > 10) return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, el: rail };
    }
    return null;
  }

  function shouldIgnorePointerDown(target) {
    if (!target || !target.closest) return false;
    if (target.closest('.brief-snow-cap')) return false;
    return !!target.closest(
      'button, a, input, textarea, select, label, [contenteditable="true"], .popover-panel, .modal-box, #modal-backdrop.open, #sidebar, #icon-rail, #top-header, #log-drawer, .msg-card, .msg-prose, .code-block, #brief-chat-screen, #minecraft-screen, #live-mode-screen'
    );
  }

  function onPointerDown(e) {
    if (state.mode !== 'active' || !isDesktopSnowSupported()) return;
    if (e.button !== 0 || e.pointerType === 'touch') return;
    if (shouldIgnorePointerDown(e.target)) return;
    if (document.body.classList.contains('is-auth') || document.body.classList.contains('is-key-gate')) return;
    const main = document.getElementById('main-area');
    if (main && (main.classList.contains('mc-screen-open') || main.classList.contains('briefchat-open'))) return;

    const fromCap = !!(e.target && e.target.closest && e.target.closest('.brief-snow-cap'));
    let startRadius = 5.5;
    if (fromCap) {
      e.preventDefault();
      // Actually remove snow from the exact spot clicked on the composer cap!
      const scooped = scoopCapAt(e.clientX, 5.2);
      startRadius = scooped > 0.35 ? Math.min(18, 5 + Math.sqrt(scooped) * 1.48) : 0;
    }

    const now = performance.now();
    state.drag = {
      pointerId: e.pointerId,
      fromCap,
      x: e.clientX,
      y: e.clientY,
      radius: startRadius,
      dist: 0,
      engaged: fromCap,
      launchedFromCap: fromCap,
      samples: [{ x: e.clientX, y: e.clientY, t: now }]
    };
    if (fromCap && startRadius > 0) document.body.classList.add('snow-dragging');
  }

  function onPointerMove(e) {
    if (!state.drag || e.pointerId !== state.drag.pointerId) return;
    const d = state.drag;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    const step = Math.hypot(dx, dy);
    d.x = e.clientX;
    d.y = e.clientY;
    d.dist += step;

    if (!d.engaged && d.dist > 8) {
      d.engaged = true;
      document.body.classList.add('snow-dragging');
    }

    if (d.engaged) {
      const capRect = getCapRect();
      const onCapBand = capRect && e.clientX >= capRect.left - 8 && e.clientX <= capRect.right + 8 &&
        e.clientY >= capRect.top - 30 && e.clientY <= capRect.top + 22;

      if (onCapBand && step > 0.5) {
        // Real mass-conserving scoop: only grows when snow actually exists here!
        const scooped = scoopCapAt(e.clientX, Math.min(4.8, 0.75 + step * 0.14));
        if (scooped > 0.05) {
          d.radius = Math.min(28, Math.sqrt(d.radius * d.radius + scooped * 3.8));
          document.body.classList.add('snow-dragging');
        }
      } else if (!d.fromCap && step > 0.5) {
        // Light dusting pickup from empty chat area (smaller cap than thick snow drift)
        d.radius = Math.min(17, d.radius + step * 0.025);
      }

      if (step > 3 && d.radius > 4) {
        const trailCount = Math.min(2, Math.ceil(step / 18));
        for (let i = 0; i < trailCount; i++) {
          state.bursts.push({
            x: d.x + (Math.random() - 0.5) * d.radius,
            y: d.y + (Math.random() - 0.5) * d.radius,
            vx: -dx * 1.8 + (Math.random() - 0.5) * 40,
            vy: -dy * 1.8 + 25 + Math.random() * 35,
            r: 1.2 + Math.random() * 2,
            life: 0.34 + Math.random() * 0.24,
            maxLife: 0.58,
            star: false
          });
        }
      }
    }

    const now = performance.now();
    d.samples.push({ x: e.clientX, y: e.clientY, t: now });
    while (d.samples.length > 6 && now - d.samples[0].t > 120) d.samples.shift();
  }

  function onPointerUp(e) {
    if (!state.drag || e.pointerId !== state.drag.pointerId) return;
    const d = state.drag;
    state.drag = null;
    document.body.classList.remove('snow-dragging');
    if (!d.engaged || d.radius < 4.5) return;

    let vx = 0;
    let vy = 115;
    if (d.samples.length >= 2) {
      const first = d.samples[0];
      const last = d.samples[d.samples.length - 1];
      const dt = Math.max(16, last.t - first.t) / 1000;
      vx = (last.x - first.x) / dt;
      vy = (last.y - first.y) / dt;
    }
    const clampV = (v, lim) => Math.max(-lim, Math.min(lim, v));
    vx = clampV(vx * 1.2, 1680);
    vy = clampV(vy * 1.12 + 120, 1580);

    state.snowballs.push({
      x: d.x,
      y: d.y,
      vx,
      vy,
      r: d.radius,
      rot: 0,
      vrot: (vx >= 0 ? 1 : -1) * (3 + Math.min(10, Math.abs(vx) * 0.008)),
      age: 0,
      fromCap: d.launchedFromCap
    });
  }

  function drawSnowball(ctx, x, y, r) {
    if (r < 2) return;
    ctx.save();
    const glow = ctx.createRadialGradient(x, y, r * 0.35, x, y, r * 1.42);
    glow.addColorStop(0, 'rgba(224, 242, 254, 0.30)');
    glow.addColorStop(1, 'rgba(224, 242, 254, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.42, 0, Math.PI * 2);
    ctx.fill();

    const g = ctx.createRadialGradient(x - r * 0.32, y - r * 0.34, r * 0.12, x, y, r);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.58, '#edf5fd');
    g.addColorStop(1, '#b6cee6');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.beginPath();
    ctx.arc(x - r * 0.25, y - r * 0.25, Math.max(1.1, r * 0.15), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /* ------------------------------------------------------------------
     Main Animation Loop (Strictly Clipped to Chat Area!)
  ------------------------------------------------------------------ */
  function tick(ts) {
    if (state.mode === 'idle') {
      state.rafId = 0;
      return;
    }
    if (!state.lastTs) state.lastTs = ts;
    const dt = Math.min(0.05, Math.max(0.001, (ts - state.lastTs) / 1000));
    state.lastTs = ts;

    updateOverlayFade();
    const bounds = getChatBounds();
    syncVignetteLeft(bounds);

    const ctx = state.ctx;
    const w = state.width;
    const h = state.height;
    ctx.clearRect(0, 0, w, h);

    const nowSec = ts * 0.001;
    const capRect = getCapRect();

    // Update storm cloud 7s intro timer
    let cloudOpacity = 0;
    if (state.mode === 'active') {
      if (state.stormTimer > 0) {
        state.stormTimer = Math.max(0, state.stormTimer - dt);
        cloudOpacity = Math.min(1, (STORM_DURATION - state.stormTimer) * 2.2);
        if (state.stormTimer === 0) state.stormFade = STORM_FADE;
      } else if (state.stormFade > 0) {
        state.stormFade = Math.max(0, state.stormFade - dt);
        cloudOpacity = state.stormFade / STORM_FADE;
      }

      // Gently adjust active flake target (fast flurry under 7s cloud -> calm 42 steady)
      const targetFlakes = state.stormTimer > 0 ? STORM_MAX_FLAKES : MAX_FLAKES;
      if (state.flakes.length < targetFlakes) {
        const spawnCount = state.stormTimer > 0 ? Math.min(4, targetFlakes - state.flakes.length) : 1;
        for (let s = 0; s < spawnCount; s++) {
          const sx = bounds.left + Math.random() * bounds.width;
          const sy = state.stormTimer > 0 ? (bounds.top + 38 + Math.random() * 20) : (bounds.top - 6);
          state.flakes.push(createFlake(sx, sy, state.stormTimer > 0));
        }
      }
    } else if (state.mode === 'draining') {
      state.drainTimer += dt;
      state.stormTimer = 0;
      state.stormFade = 0;
    }

    // Update & render dynamic real-physics composer snow cap
    updateCapPhysics(dt);
    renderCapCanvas();

    // STRICT CHAT-ONLY CLIP: zero snow ever touches #sidebar or #icon-rail!
    ctx.save();
    ctx.beginPath();
    ctx.rect(bounds.left, bounds.top, bounds.width, bounds.height);
    ctx.clip();

    // 1. Storm cloud (visible for 7 seconds on turn-ON, then drifts away & fades out)
    if (cloudOpacity > 0.01) {
      drawStormCloud(ctx, bounds, nowSec, cloudOpacity);
    }

    // 2. Falling snow inside chat ONLY
    const stormActive = state.stormTimer > 0;
    for (let i = state.flakes.length - 1; i >= 0; i--) {
      const f = state.flakes[i];
      if (state.mode === 'draining') {
        // Turn-OFF: remaining snow rushes swiftly down off screen!
        f.vy = Math.max(f.vy + 1250 * dt, 460);
        f.y += f.vy * dt;
        f.x += f.vxBase * 0.4 * dt;
        if (f.y > bounds.bottom + 12) {
          state.flakes.splice(i, 1);
          continue;
        }
      } else {
        // Gently ease fast storm flakes back to calm drift once cloud leaves
        if (!stormActive && f.vy > 68) f.vy = Math.max(38, f.vy - 95 * dt);
        if (!stormActive && Math.abs(f.vxBase) > 12) f.vxBase *= Math.pow(0.95, dt * 60);

        f.y += f.vy * dt;
        f.x += (f.vxBase + Math.sin(nowSec * f.swayFreq + f.phase) * f.swayAmp) * dt;

        // Real flake accumulation on the chat bar snow cap!
        if (!f.capChecked && capRect && f.y >= capRect.top - 4 && f.y <= capRect.top + 8 && f.x >= capRect.left && f.x <= capRect.right) {
          f.capChecked = true;
          if (Math.random() < (stormActive ? 0.55 : 0.45)) {
            depositCapAt(f.x, stormActive ? 1.1 : 0.95);
            f.y = bounds.top - 8;
            f.x = bounds.left + Math.random() * bounds.width;
            f.capChecked = false;
            continue;
          }
        }

        if (f.y > bounds.bottom + 8) {
          if (state.flakes.length > (stormActive ? STORM_MAX_FLAKES : MAX_FLAKES)) {
            state.flakes.splice(i, 1);
            continue;
          }
          f.y = stormActive ? (bounds.top + 42) : (bounds.top - 6);
          f.x = bounds.left + Math.random() * bounds.width;
          f.capChecked = false;
        }
        if (f.x < bounds.left - 8) f.x = bounds.right + 6;
        if (f.x > bounds.right + 8) f.x = bounds.left - 6;
      }

      if (f.star) {
        drawStarFlake(ctx, f.x, f.y, f.r, nowSec * 0.35 + f.phase, f.alpha);
      } else {
        ctx.fillStyle = 'rgba(236, 245, 255, ' + f.alpha.toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. Slim melting snow splats stuck along the chat/sidebar border
    for (let i = state.splats.length - 1; i >= 0; i--) {
      const sp = state.splats[i];
      sp.life -= dt;
      sp.y += 4.2 * dt;
      if (sp.life <= 0) { state.splats.splice(i, 1); continue; }
      const a = Math.min(1, sp.life / sp.maxLife) * 0.85;
      ctx.fillStyle = 'rgba(238, 246, 255, ' + a.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.r, -Math.PI * 0.5, Math.PI * 0.5);
      ctx.fill();
      for (let d = 0; d < sp.drops.length; d++) {
        const dr = sp.drops[d];
        ctx.beginPath();
        ctx.arc(sp.x + dr.dx, sp.y + dr.dy, sp.r * dr.s, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 4. Flying snowballs + gravity + sidebar shatter + re-depositing snow onto cap!
    const sbRect = getSidebarHitEdge();
    for (let i = state.snowballs.length - 1; i >= 0; i--) {
      const b = state.snowballs[i];
      const prevX = b.x;
      b.age += dt;
      b.vy += GRAVITY * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.vx *= Math.pow(0.93, dt * 60);
      b.rot += b.vrot * dt;

      // Hit sidebar edge (#sidebar / #icon-rail) -> CRASH & SHATTER cleanly into chat!
      if (sbRect && b.vx < 0 && b.x - b.r <= sbRect.right && prevX >= sbRect.right - 26 && b.y >= sbRect.top && b.y <= sbRect.bottom) {
        spawnShatterPieces(sbRect.right + 1, b.y, b.r, 1, -0.15, b.vx, b.vy, true);
        state.snowballs.splice(i, 1);
        continue;
      }
      // Hit top of composer capsule -> shatter & deposit real snow back onto the cap!
      if (capRect && b.age > 0.14 && b.vy > 90 && b.x >= capRect.left && b.x <= capRect.right && b.y + b.r >= capRect.top && b.y - b.r <= capRect.top + 18) {
        depositCapAt(b.x, Math.min(7.5, b.r * 0.35));
        spawnShatterPieces(b.x, capRect.top + 2, b.r, 0, -1, b.vx, b.vy, false);
        state.snowballs.splice(i, 1);
        continue;
      }
      // Floor or right edge shatter
      if (b.y + b.r >= bounds.bottom - 2) {
        spawnShatterPieces(b.x, bounds.bottom - 3, b.r, 0, -1, b.vx, b.vy, false);
        state.snowballs.splice(i, 1);
        continue;
      }
      if (b.x + b.r >= bounds.right - 2) {
        spawnShatterPieces(bounds.right - 4, b.y, b.r, -1, -0.2, b.vx, b.vy, false);
        state.snowballs.splice(i, 1);
        continue;
      }

      const spd = Math.hypot(b.vx, b.vy);
      if (spd > 280) {
        ctx.save();
        const tx = b.x - (b.vx / spd) * Math.min(34, spd * 0.045);
        const ty = b.y - (b.vy / spd) * Math.min(34, spd * 0.045);
        const tg = ctx.createLinearGradient(tx, ty, b.x, b.y);
        tg.addColorStop(0, 'rgba(224, 242, 254, 0)');
        tg.addColorStop(1, 'rgba(240, 249, 255, 0.38)');
        ctx.strokeStyle = tg;
        ctx.lineWidth = b.r * 1.1;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.restore();
      }
      drawSnowball(ctx, b.x, b.y, b.r);
    }

    // 5. Currently dragged/packed snowball (never grows out of nowhere if cap spot is bare!)
    if (state.drag && state.drag.engaged && state.drag.radius >= 3) {
      drawSnowball(ctx, state.drag.x, state.drag.y, state.drag.radius);
    }

    // 6. Shattered snowball chunks & icy shards
    for (let i = state.shards.length - 1; i >= 0; i--) {
      const p = state.shards[i];
      p.life -= dt;
      if (p.life <= 0) { state.shards.splice(i, 1); continue; }
      p.vy += GRAVITY * 0.8 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.y > bounds.bottom - p.r) {
        p.y = bounds.bottom - p.r;
        p.vy *= -0.34;
        p.vx *= 0.74;
      }
      p.rot += p.vrot * dt;
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = 'rgba(242, 249, 255, ' + alpha.toFixed(3) + ')';
      if (p.poly) {
        ctx.beginPath();
        ctx.moveTo(-p.r, -p.r * 0.45);
        ctx.lineTo(p.r * 0.5, -p.r);
        ctx.lineTo(p.r, p.r * 0.6);
        ctx.lineTo(-p.r * 0.4, p.r);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 7. Drag trail flecks
    for (let i = state.bursts.length - 1; i >= 0; i--) {
      const p = state.bursts[i];
      p.life -= dt;
      if (p.life <= 0) { state.bursts.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 120 * dt;
      const alpha = Math.max(0, p.life / p.maxLife);
      if (p.star) {
        drawStarFlake(ctx, p.x, p.y, p.r, nowSec * 4, alpha);
      } else {
        ctx.fillStyle = 'rgba(235, 246, 255, ' + alpha.toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();

    // Finish draining cleanly once remaining flakes have rushed off screen
    if (state.mode === 'draining' &&
        ((state.flakes.length === 0 && state.snowballs.length === 0 && state.shards.length === 0) ||
          state.drainTimer >= DRAIN_MAX_TIME)) {
      stopLoop();
      return;
    }

    state.rafId = requestAnimationFrame(tick);
  }

  function startLoop() {
    if (!state.rafId) {
      state.lastTs = 0;
      state.rafId = requestAnimationFrame(tick);
    }
  }

  function stopLoop() {
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    }
    state.mode = 'idle';
    document.body.classList.remove('snow-draining');
    document.body.classList.remove('snow-dragging');
    document.body.classList.remove('snow-behind-overlay');
    state.lastOverlayState = false;
    if (state.ctx && state.canvas) {
      state.ctx.clearRect(0, 0, state.width, state.height);
    }
    if (state.capCtx && state.capCanvas) {
      state.capCtx.clearRect(0, 0, state.capW, state.capH);
    }
    state.flakes = [];
    state.snowballs = [];
    state.shards = [];
    state.splats = [];
    state.bursts = [];
    state.drag = null;
    state.stormTimer = 0;
    state.stormFade = 0;
  }

  function refreshHeadingAnim() {
    const h = document.getElementById('welcome-heading');
    if (h) {
      h.classList.remove('snow-greeting-pop');
      void h.offsetWidth;
      if (state.active) h.classList.add('snow-greeting-pop');
    }
    const sb = document.getElementById('welcome-starburst');
    if (sb) {
      sb.classList.remove('snow-burst-pop');
      void sb.offsetWidth;
      if (state.active) sb.classList.add('snow-burst-pop');
    }
  }

  function applySnowMode(enabled, opts) {
    if (!isDesktopSnowSupported()) return;
    ensureDom();
    const next = !!enabled;
    const prev = state.active;
    state.active = next;
    document.body.classList.toggle('snow-mode', next);
    const btn = document.getElementById('snow-toggle-btn');
    if (btn) {
      btn.classList.toggle('active', next);
      btn.setAttribute('aria-pressed', next ? 'true' : 'false');
    }
    try { localStorage.setItem(STORAGE_KEY, next ? '1' : '0'); } catch (_) {}

    const bounds = getChatBounds();
    syncVignetteLeft(bounds);
    resizeCapCanvas();

    if (next) {
      state.mode = 'active';
      document.body.classList.remove('snow-draining');
      if (!prev && !(opts && opts.fromBoot)) {
        // Fresh toggle ON -> 7-second storm cloud pours fast snow that builds up the cap!
        state.greetingIdx = 0;
        state.stormTimer = STORM_DURATION;
        state.stormFade = 0;
        fillCap(0.08);
        seedFlakes(bounds, 48, true);
        spawnToggleBurst();
      } else {
        state.stormTimer = 0;
        state.stormFade = 0;
        fillCap(1.0);
        if (!state.flakes.length) seedFlakes(bounds, MAX_FLAKES, false);
      }
      startLoop();
    } else if (state.mode !== 'idle') {
      // Turn OFF -> remaining snow rushes down rapidly off screen before finishing!
      state.mode = 'draining';
      state.drainTimer = 0;
      state.stormTimer = 0;
      state.stormFade = 0;
      state.drag = null;
      document.body.classList.add('snow-draining');
      document.body.classList.remove('snow-dragging');
      startLoop();
    }

    if (opts && typeof opts.onToggle === 'function') {
      opts.onToggle(next);
    }
    refreshHeadingAnim();
  }

  window.__toggleBriefSnowMode = function (forceVal, onToggle) {
    if (!isDesktopSnowSupported()) return false;
    const next = forceVal !== undefined ? !!forceVal : !state.active;
    applySnowMode(next, { onToggle });
    return next;
  };

  window.__initBriefSnowMode = function (onToggle) {
    if (!isDesktopSnowSupported()) return;
    ensureDom();
    const btn = document.getElementById('snow-toggle-btn');
    if (btn && !btn.dataset.snowBound) {
      btn.dataset.snowBound = '1';
      btn.addEventListener('click', () => {
        window.__toggleBriefSnowMode(undefined, onToggle);
      });
    }
    window.addEventListener('resize', resizeCanvas, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerUp, { passive: true });

    let saved = false;
    try { saved = localStorage.getItem(STORAGE_KEY) === '1'; } catch (_) {}
    if (saved) applySnowMode(true, { fromBoot: true, onToggle });
  };
})();
