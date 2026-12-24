/* Brief v2.6.0 — Interactive Winter Snow Mode (Windows & Linux Desktop ONLY; disabled on phones/Android) */
(function () {
  'use strict';

  const STORAGE_KEY = 'brief_snow_mode_v260';
  const GRAVITY = 1480; // px/s^2 — fast, snappy snowball drop!
  const MAX_FLAKES = 135;

  const state = {
    active: false,
    greetingIdx: 0,
    canvas: null,
    ctx: null,
    vignette: null,
    snowCap: null,
    rafId: 0,
    lastTs: 0,
    width: 0,
    height: 0,
    dpr: 1,
    flakes: [],
    snowballs: [],
    shards: [],
    splats: [],
    bursts: [],
    drag: null,
    scoopTimer: null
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
      'Hot chocolate time and Brief?'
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

  function makeSnowCapSvg() {
    return (
      '<svg viewBox="0 0 840 24" preserveAspectRatio="none" aria-hidden="true">' +
        '<defs>' +
          '<linearGradient id="briefSnowGrad" x1="0" y1="0" x2="0" y2="1">' +
            '<stop offset="0%" stop-color="#ffffff"/>' +
            '<stop offset="62%" stop-color="#eaf3fc"/>' +
            '<stop offset="100%" stop-color="#cbd9ea"/>' +
          '</linearGradient>' +
        '</defs>' +
        '<path d="M2,18 C2,9 14,3 34,3 C62,3 88,6 124,6 C164,6 196,2 240,2 C286,2 324,8 368,7 C418,6 456,1 510,2 C560,3 602,7 648,6 C694,5 734,2 782,3 C812,3 838,8 838,18 L838,19 C826,15 812,13 794,13 C770,13 754,18 730,17 C702,16 688,12 658,13 C628,14 606,18 574,17 C540,16 518,12 482,13 C444,14 422,19 384,17 C348,15 322,12 284,13 C248,14 226,18 190,17 C156,16 132,12 96,13 C66,14 40,15 16,18 Z" fill="url(#briefSnowGrad)"/>' +
        '<path d="M18,7 C62,4 114,8 176,6 M228,4 C272,2 318,9 376,7 M466,4 C512,1 564,8 618,6 M692,5 C740,2 786,4 824,9" fill="none" stroke="#ffffff" stroke-width="1.35" stroke-linecap="round" opacity="0.9"/>' +
        '<circle cx="118" cy="15" r="2.2" fill="#e2effc"/>' +
        '<circle cx="386" cy="16" r="2.6" fill="#e2effc"/>' +
        '<circle cx="662" cy="14.5" r="2.1" fill="#e2effc"/>' +
      '</svg>'
    );
  }

  function ensureDom() {
    if (!isDesktopSnowSupported()) return false;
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
      cap.title = 'Drag snow to roll & throw a snowball!';
      cap.setAttribute('aria-hidden', 'true');
      cap.innerHTML = makeSnowCapSvg();
      capsule.appendChild(cap);
      state.snowCap = cap;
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
  }

  function seedFlakes() {
    state.flakes = [];
    const w = state.width || window.innerWidth || 1280;
    const h = state.height || window.innerHeight || 720;
    for (let i = 0; i < MAX_FLAKES; i++) {
      state.flakes.push(createFlake(Math.random() * w, Math.random() * h));
    }
  }

  function createFlake(x, y) {
    const layer = Math.random();
    return {
      x,
      y,
      r: layer < 0.55 ? (0.85 + Math.random() * 1.15) : (layer < 0.88 ? (1.8 + Math.random() * 1.2) : (2.7 + Math.random() * 1.4)),
      vy: 18 + layer * 36 + Math.random() * 14,
      vxBase: -7 + Math.random() * 14,
      swayAmp: 6 + Math.random() * 14,
      swayFreq: 0.45 + Math.random() * 0.9,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.28 + layer * 0.52,
      star: layer > 0.93
    };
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

  function spawnToggleBurst() {
    const btn = document.getElementById('snow-toggle-btn');
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    for (let i = 0; i < 22; i++) {
      const ang = (Math.PI * 2 * i) / 22 + (Math.random() - 0.5) * 0.25;
      const spd = 70 + Math.random() * 150;
      state.bursts.push({
        x: cx,
        y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd + 30,
        r: 1.5 + Math.random() * 2.5,
        life: 0.55 + Math.random() * 0.4,
        maxLife: 0.95,
        star: i % 3 === 0
      });
    }
  }

  function spawnShatterPieces(x, y, radius, impactNx, impactNy, baseVx, baseVy, hitSidebar) {
    const count = Math.min(40, Math.max(20, Math.round(radius * 1.45)));
    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * Math.PI * 1.1;
      const baseAng = Math.atan2(impactNy, impactNx) + spread;
      const spd = 90 + Math.random() * (hitSidebar ? 340 : 260) + Math.min(220, Math.hypot(baseVx, baseVy) * 0.28);
      const pr = 1.6 + Math.random() * Math.max(2.6, radius * 0.26);
      state.shards.push({
        x: x + (Math.random() - 0.5) * radius * 0.6,
        y: y + (Math.random() - 0.5) * radius * 0.6,
        vx: Math.cos(baseAng) * spd,
        vy: Math.sin(baseAng) * spd - 65 - Math.random() * 90,
        r: pr,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 12,
        life: 0.55 + Math.random() * 0.65,
        maxLife: 1.2,
        poly: i % 3 !== 0 // angular snow chunks + round puffs
      });
    }
    if (hitSidebar) {
      // Temporary soft snow splat mark stuck to the sidebar edge that melts slowly!
      state.splats.push({
        x,
        y,
        r: Math.max(8, radius * 0.82),
        life: 3.1,
        maxLife: 3.1,
        drops: [
          { dx: 2, dy: 0, s: 0.72 },
          { dx: 1, dy: -radius * 0.55, s: 0.44 },
          { dx: 3, dy: radius * 0.52, s: 0.5 }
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

  function scoopSnowCap() {
    if (!state.snowCap) return;
    state.snowCap.classList.add('is-scooped');
    if (state.scoopTimer) clearTimeout(state.scoopTimer);
    state.scoopTimer = setTimeout(() => {
      state.scoopTimer = null;
      if (state.snowCap) state.snowCap.classList.remove('is-scooped');
    }, 2400);
  }

  function onPointerDown(e) {
    if (!state.active || !isDesktopSnowSupported()) return;
    if (e.button !== 0 || e.pointerType === 'touch') return;
    if (shouldIgnorePointerDown(e.target)) return;
    if (document.body.classList.contains('is-auth') || document.body.classList.contains('is-key-gate')) return;
    const mcOpen = document.getElementById('main-area') && document.getElementById('main-area').classList.contains('mc-screen-open');
    const bcOpen = document.getElementById('main-area') && document.getElementById('main-area').classList.contains('briefchat-open');
    if (mcOpen || bcOpen) return;

    const fromCap = !!(e.target && e.target.closest && e.target.closest('.brief-snow-cap'));
    if (fromCap) {
      e.preventDefault();
      scoopSnowCap();
    }

    const now = performance.now();
    state.drag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      radius: fromCap ? 11 : 7,
      dist: 0,
      holdingMs: 0,
      engaged: fromCap,
      samples: [{ x: e.clientX, y: e.clientY, t: now }]
    };
    if (fromCap) document.body.classList.add('snow-dragging');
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
      // Rolling the mouse packs up a bigger, denser snowball!
      d.radius = Math.min(30, d.radius + step * 0.055);
      // Emit crisp trailing snow flecks as you pack/fling
      if (step > 3) {
        const trailCount = Math.min(3, Math.ceil(step / 14));
        for (let i = 0; i < trailCount; i++) {
          state.bursts.push({
            x: d.x + (Math.random() - 0.5) * d.radius,
            y: d.y + (Math.random() - 0.5) * d.radius,
            vx: -dx * 2 + (Math.random() - 0.5) * 45,
            vy: -dy * 2 + 30 + Math.random() * 35,
            r: 1.2 + Math.random() * 2.2,
            life: 0.35 + Math.random() * 0.25,
            maxLife: 0.6,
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
    if (!d.engaged) return;

    // Calculate smoothed throw velocity
    let vx = 0;
    let vy = 120;
    if (d.samples.length >= 2) {
      const first = d.samples[0];
      const last = d.samples[d.samples.length - 1];
      const dt = Math.max(16, last.t - first.t) / 1000;
      vx = (last.x - first.x) / dt;
      vy = (last.y - first.y) / dt;
    }
    // Make fast flicks feel snappy & let gravity pull the snowball quickly downward
    const clampV = (v, lim) => Math.max(-lim, Math.min(lim, v));
    vx = clampV(vx * 1.18, 1650);
    vy = clampV(vy * 1.12 + 120, 1550);

    state.snowballs.push({
      x: d.x,
      y: d.y,
      vx,
      vy,
      r: Math.max(10, d.radius),
      rot: 0,
      vrot: (vx >= 0 ? 1 : -1) * (3 + Math.min(10, Math.abs(vx) * 0.008))
    });
  }

  function drawSnowball(ctx, x, y, r) {
    ctx.save();
    // Soft outer frost halo
    const glow = ctx.createRadialGradient(x, y, r * 0.4, x, y, r * 1.45);
    glow.addColorStop(0, 'rgba(224, 242, 254, 0.32)');
    glow.addColorStop(1, 'rgba(224, 242, 254, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.45, 0, Math.PI * 2);
    ctx.fill();

    // Sculpted 3D-shaded snowball sphere
    const g = ctx.createRadialGradient(x - r * 0.32, y - r * 0.34, r * 0.12, x, y, r);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.58, '#edf5fd');
    g.addColorStop(1, '#b8cfe6');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();

    // Delicate inner texture specks
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.beginPath();
    ctx.arc(x - r * 0.25, y - r * 0.25, Math.max(1.2, r * 0.16), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function tick(ts) {
    if (!state.active) {
      state.rafId = 0;
      return;
    }
    if (!state.lastTs) state.lastTs = ts;
    const dt = Math.min(0.05, Math.max(0.001, (ts - state.lastTs) / 1000));
    state.lastTs = ts;

    const ctx = state.ctx;
    const w = state.width;
    const h = state.height;
    ctx.clearRect(0, 0, w, h);

    // 1. Gently falling background snow
    const nowSec = ts * 0.001;
    for (let i = 0; i < state.flakes.length; i++) {
      const f = state.flakes[i];
      f.y += f.vy * dt;
      f.x += (f.vxBase + Math.sin(nowSec * f.swayFreq + f.phase) * f.swayAmp) * dt;
      if (f.y > h + 8) {
        f.y = -6;
        f.x = Math.random() * w;
      }
      if (f.x < -10) f.x = w + 8;
      if (f.x > w + 10) f.x = -8;
      if (f.star) {
        drawStarFlake(ctx, f.x, f.y, f.r, nowSec * 0.35 + f.phase, f.alpha);
      } else {
        ctx.fillStyle = 'rgba(236, 245, 255, ' + f.alpha.toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 2. Temporary sidebar snow splats (melt softly downward)
    for (let i = state.splats.length - 1; i >= 0; i--) {
      const sp = state.splats[i];
      sp.life -= dt;
      sp.y += 4.5 * dt;
      if (sp.life <= 0) { state.splats.splice(i, 1); continue; }
      const a = Math.min(1, sp.life / sp.maxLife) * 0.88;
      ctx.fillStyle = 'rgba(238, 246, 255, ' + a.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.r, -Math.PI * 0.5, Math.PI * 0.5);
      ctx.fill();
      for (const dr of sp.drops) {
        ctx.beginPath();
        ctx.arc(sp.x + dr.dx, sp.y + dr.dy, sp.r * dr.s, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. Flying snowballs + gravity + sidebar/composer/edge shatter!
    const sbRect = getSidebarHitEdge();
    const capEl = document.getElementById('composer-capsule');
    const capRect = capEl && capEl.offsetParent ? capEl.getBoundingClientRect() : null;

    for (let i = state.snowballs.length - 1; i >= 0; i--) {
      const b = state.snowballs[i];
      const prevX = b.x;
      b.vy += GRAVITY * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.vx *= Math.pow(0.92, dt * 60);
      b.rot += b.vrot * dt;

      // Hit sidebar (#sidebar or #icon-rail) -> CRASH & SHATTER into pieces!
      if (sbRect && b.vx < 0 && b.x - b.r <= sbRect.right && prevX >= sbRect.right - 22 && b.y >= sbRect.top && b.y <= sbRect.bottom) {
        spawnShatterPieces(sbRect.right + 1, b.y, b.r, 1, -0.15, b.vx, b.vy, true);
        state.snowballs.splice(i, 1);
        continue;
      }
      // Hit top of composer capsule -> soft shatter spray across chat bar!
      if (capRect && b.vy > 80 && b.x >= capRect.left && b.x <= capRect.right && b.y + b.r >= capRect.top && b.y - b.r <= capRect.top + 18) {
        spawnShatterPieces(b.x, capRect.top + 2, b.r, 0, -1, b.vx, b.vy, false);
        state.snowballs.splice(i, 1);
        continue;
      }
      // Hit floor or viewport side edge -> shatter into pieces!
      if (b.y + b.r >= h - 2) {
        spawnShatterPieces(b.x, h - 3, b.r, 0, -1, b.vx, b.vy, false);
        state.snowballs.splice(i, 1);
        continue;
      }
      if (b.x - b.r <= 2) {
        spawnShatterPieces(4, b.y, b.r, 1, -0.2, b.vx, b.vy, false);
        state.snowballs.splice(i, 1);
        continue;
      }
      if (b.x + b.r >= w - 2) {
        spawnShatterPieces(w - 4, b.y, b.r, -1, -0.2, b.vx, b.vy, false);
        state.snowballs.splice(i, 1);
        continue;
      }

      // Draw motion tail while falling/flying fast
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

    // 4. Currently dragged / rolled snowball right under the mouse pointer
    if (state.drag && state.drag.engaged) {
      state.drag.holdingMs += dt * 1000;
      state.drag.radius = Math.min(30, state.drag.radius + dt * 6);
      drawSnowball(ctx, state.drag.x, state.drag.y, state.drag.radius);
    }

    // 5. Shattered snowball chunks & icy shards
    for (let i = state.shards.length - 1; i >= 0; i--) {
      const p = state.shards[i];
      p.life -= dt;
      if (p.life <= 0) { state.shards.splice(i, 1); continue; }
      p.vy += GRAVITY * 0.78 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.y > h - p.r) {
        p.y = h - p.r;
        p.vy *= -0.35;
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

    // 6. Toggle sparkles & drag trail particles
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
    if (state.ctx && state.canvas) {
      state.ctx.clearRect(0, 0, state.width, state.height);
    }
    state.snowballs = [];
    state.shards = [];
    state.splats = [];
    state.bursts = [];
    state.drag = null;
    document.body.classList.remove('snow-dragging');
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

    if (next) {
      if (!prev && !(opts && opts.fromBoot)) {
        state.greetingIdx = 0; // Start immediately with "Snow day, {name}?" matching user screenshot!
      }
      if (!state.flakes.length) seedFlakes();
      if (!(opts && opts.fromBoot)) spawnToggleBurst();
      startLoop();
    } else {
      stopLoop();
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
