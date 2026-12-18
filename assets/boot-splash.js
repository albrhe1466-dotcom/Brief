'use strict';
/**
 * Brief — Spin-Accelerate -> High Jump -> Slam Bounce -> Floor Crack Startup Splash
 * Renders at frame 0 before main shell paints so the user never sees an unstyled flash.
 * Sequence (5000ms each): Brief -> Minecraft -> Roblox -> Blender -> Brief -> Gemini -> Claude -> OpenAI -> OpenRouter -> Brief -> horizontal line -> "Brief AI" -> fade out.
 */
(function () {
  if (typeof document === 'undefined' || document.getElementById('brief-boot-splash')) return;

  const LOGO_MS = 5000;

  const style = document.createElement('style');
  style.id = 'brief-boot-splash-style';
  style.textContent = `
    #brief-boot-splash {
      position: fixed;
      inset: 0;
      z-index: 99999;
      background: radial-gradient(circle at 50% 42%, #181a24 0%, #09090b 74%);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      user-select: none;
      overflow: hidden;
      cursor: pointer;
      transition: opacity 0.42s cubic-bezier(0.22, 1, 0.36, 1), transform 0.42s cubic-bezier(0.22, 1, 0.36, 1);
      will-change: transform, opacity;
    }
    #brief-boot-splash.is-fading {
      opacity: 0;
      transform: scale(1.03);
      pointer-events: none;
    }
    #brief-boot-splash.is-shaking {
      animation: briefSplashImpactShake 0.45s cubic-bezier(0.36, 0.07, 0.19, 0.97) 3;
    }
    @keyframes briefSplashImpactShake {
      0%, 100% { transform: translate3d(0, 0, 0); }
      18% { transform: translate3d(-6px, 6px, 0); }
      38% { transform: translate3d(6px, -4px, 0); }
      58% { transform: translate3d(-5px, 4px, 0); }
      78% { transform: translate3d(4px, -2px, 0); }
    }
    .brief-splash-arena {
      position: relative;
      width: 280px;
      height: 190px;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      padding-bottom: 34px;
    }
    .brief-splash-stage {
      width: 96px;
      height: 96px;
      border-radius: 26px;
      background: rgba(255, 255, 255, 0.045);
      border: 1px solid rgba(255, 255, 255, 0.11);
      box-shadow: 0 22px 60px rgba(0, 0, 0, 0.65), 0 0 42px rgba(132, 204, 22, 0.16);
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
      z-index: 2;
      will-change: transform, opacity;
      transform-origin: center bottom;
      transition: box-shadow 0.35s ease, opacity 0.25s ease;
    }
    .brief-splash-stage.cycle-active {
      animation: briefSplashSlamBounce 5s linear forwards;
    }
    .brief-splash-icon {
      width: 60px;
      height: 60px;
      display: flex;
      align-items: center;
      justify-content: center;
      will-change: transform, opacity;
      transform-origin: center center;
    }
    .brief-splash-icon.spin-active {
      animation: briefSplashAccelSpin 1.85s cubic-bezier(0.55, 0.05, 0.9, 0.25) forwards;
    }
    .brief-splash-icon img,
    .brief-splash-icon svg {
      width: 56px;
      height: 56px;
      object-fit: contain;
      display: block;
    }
    /* Slow 2 turns -> faster 6 turns -> hyper 14 turns */
    @keyframes briefSplashAccelSpin {
      0%   { transform: rotate(0deg) scale(0.9); }
      35%  { transform: rotate(720deg) scale(1); }
      70%  { transform: rotate(2160deg) scale(1.06); }
      100% { transform: rotate(5040deg) scale(1.1); }
    }
    /* 0-1800ms grounded spin, 1800-2300ms high jump (-120px), 2300-5000ms hard slam & 4 decaying squash bounces */
    @keyframes briefSplashSlamBounce {
      0%   { transform: translate3d(0, 0, 0) scale(0.85); opacity: 0; }
      5%   { transform: translate3d(0, 0, 0) scale(1); opacity: 1; }
      36%  { transform: translate3d(0, 0, 0) scale(1.04); opacity: 1; animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1); }
      45%  { transform: translate3d(0, -120px, 0) scale(0.96, 1.08); opacity: 1; animation-timing-function: cubic-bezier(0.75, 0, 1, 1); }
      50%  { transform: translate3d(0, 4px, 0) scale(1.15, 0.8); opacity: 1; animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1); }
      60%  { transform: translate3d(0, -56px, 0) scale(0.96, 1.05); opacity: 1; animation-timing-function: cubic-bezier(0.75, 0, 1, 1); }
      68%  { transform: translate3d(0, 3px, 0) scale(1.12, 0.84); opacity: 1; animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1); }
      76%  { transform: translate3d(0, -28px, 0) scale(0.98, 1.02); opacity: 1; animation-timing-function: cubic-bezier(0.75, 0, 1, 1); }
      83%  { transform: translate3d(0, 1px, 0) scale(1.07, 0.91); opacity: 1; animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1); }
      89%  { transform: translate3d(0, -10px, 0) scale(1); opacity: 1; }
      94%  { transform: translate3d(0, 0, 0) scale(1.02, 0.97); opacity: 1; }
      97%  { transform: translate3d(0, 0, 0) scale(1); opacity: 1; }
      100% { transform: translate3d(0, 0, 0) scale(0.9); opacity: 0; }
    }
    .brief-splash-cracks {
      position: absolute;
      left: 50%;
      bottom: 4px;
      width: 260px;
      height: 82px;
      transform: translateX(-50%);
      z-index: 1;
      pointer-events: none;
      opacity: 0;
      transition: opacity 0.35s ease;
    }
    .brief-splash-cracks.is-cracked {
      opacity: 1;
    }
    .brief-splash-cracks.is-fading {
      opacity: 0;
    }
    .brief-splash-cracks polyline {
      fill: none;
      stroke: rgba(248, 250, 252, 0.72);
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
      stroke-dasharray: 220;
      stroke-dashoffset: 220;
      filter: drop-shadow(0 0 6px rgba(132, 204, 22, 0.45));
      transition: stroke-dashoffset 0.38s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .brief-splash-cracks.is-cracked polyline {
      stroke-dashoffset: 0;
    }
    .brief-splash-tag {
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #cbd5e1;
      min-height: 18px;
      transition: opacity 0.18s ease;
    }
    .brief-splash-line {
      width: 220px;
      height: 2px;
      border-radius: 99px;
      background: linear-gradient(90deg, transparent, #84cc16, #38bdf8, transparent);
      box-shadow: 0 0 18px rgba(132, 204, 22, 0.55);
      transform: scaleX(0);
      opacity: 0;
      transform-origin: center;
      transition: transform 0.42s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.25s ease;
    }
    .brief-splash-line.active {
      transform: scaleX(1);
      opacity: 1;
    }
    .brief-splash-title {
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 21px;
      font-weight: 800;
      letter-spacing: 0.04em;
      color: #f8fafc;
      opacity: 0;
      transform: translateY(8px);
      transition: opacity 0.36s ease, transform 0.36s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .brief-splash-title.active {
      opacity: 1;
      transform: translateY(0);
    }
    .brief-splash-skip {
      position: fixed;
      bottom: 22px;
      left: 50%;
      transform: translateX(-50%);
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.06em;
      color: rgba(148, 163, 184, 0.72);
      pointer-events: none;
    }
  `;
  document.head.appendChild(style);

  const mcSvg = '<svg viewBox="0 0 32 32" aria-label="Minecraft"><polygon points="16,2 29,9 16,16 3,9" fill="#7cbd3b"/><polygon points="3,9 16,16 16,30 3,23" fill="#8b5a2b"/><polygon points="16,16 29,9 29,23 16,30" fill="#6b4423"/><polygon points="3,9 16,16 16,19 3,12" fill="#5da130"/><polygon points="16,16 29,9 29,12 16,19" fill="#4d8a27"/></svg>';
  const robloxSvg = '<svg viewBox="0 0 32 32" aria-label="Roblox"><g transform="rotate(14 16 16)"><rect x="5" y="5" width="22" height="22" rx="3" fill="#e2e8f0"/><rect x="13" y="13" width="6" height="6" rx="1" fill="#09090b"/></g></svg>';
  const blenderSvg = '<svg viewBox="0 0 32 32" aria-label="Blender"><circle cx="17" cy="17" r="9" fill="none" stroke="#f97316" stroke-width="3.2"/><circle cx="17" cy="17" r="4" fill="#38bdf8"/><path d="M9 12L17 7M7 19l5-2M12 9l6-3" stroke="#f97316" stroke-width="2.6" stroke-linecap="round"/></svg>';

  const SEQUENCE = [
    { label: 'Brief', html: '<img src="assets/logo.png" alt="Brief"/>', glow: 'rgba(132, 204, 22, 0.28)' },
    { label: 'Minecraft Builder', html: mcSvg, glow: 'rgba(124, 189, 59, 0.36)' },
    { label: 'Roblox Workspace', html: robloxSvg, glow: 'rgba(226, 232, 240, 0.30)' },
    { label: 'Blender 3D', html: blenderSvg, glow: 'rgba(249, 115, 22, 0.34)' },
    { label: 'Brief', html: '<img src="assets/logo.png" alt="Brief"/>', glow: 'rgba(132, 204, 22, 0.28)' },
    { label: 'Gemini', html: '<img src="assets/gemini-logo.png" alt="Gemini"/>', glow: 'rgba(56, 189, 248, 0.34)' },
    { label: 'Claude', html: '<img src="assets/claude-logo.png" alt="Claude"/>', glow: 'rgba(251, 146, 60, 0.34)' },
    { label: 'OpenAI', html: '<img src="assets/openai-logo.png" alt="OpenAI"/>', glow: 'rgba(248, 250, 252, 0.28)' },
    { label: 'OpenRouter', html: '<img src="assets/openrouter-logo.png" alt="OpenRouter"/>', glow: 'rgba(168, 85, 247, 0.32)' },
    { label: 'Brief', html: '<img src="assets/logo.png" alt="Brief"/>', glow: 'rgba(132, 204, 22, 0.38)' }
  ];

  const cracksMarkup = `
    <svg class="brief-splash-cracks" id="brief-splash-cracks" viewBox="0 0 260 82" aria-hidden="true">
      <polyline points="130,28 112,35 92,31 64,46 32,42 10,56"/>
      <polyline points="130,28 148,36 174,30 202,45 232,40 252,55"/>
      <polyline points="130,28 118,46 102,58 84,74 72,80"/>
      <polyline points="130,28 143,45 162,56 178,73 196,79"/>
      <polyline points="130,28 128,48 134,63 127,80"/>
      <polyline points="130,28 96,22 68,26 40,18"/>
      <polyline points="130,28 164,21 195,27 224,17"/>
    </svg>
  `;

  const overlay = document.createElement('div');
  overlay.id = 'brief-boot-splash';
  overlay.innerHTML = `
    <div class="brief-splash-arena">
      <div class="brief-splash-stage" id="brief-splash-stage">
        <div class="brief-splash-icon" id="brief-splash-icon">${SEQUENCE[0].html}</div>
      </div>
      ${cracksMarkup}
    </div>
    <div class="brief-splash-tag" id="brief-splash-tag">${SEQUENCE[0].label}</div>
    <div class="brief-splash-line" id="brief-splash-line"></div>
    <div class="brief-splash-title" id="brief-splash-title">Brief AI</div>
    <div class="brief-splash-skip" id="brief-splash-skip">Click or press any key to skip</div>
  `;
  if (document.body) document.body.appendChild(overlay);
  else document.addEventListener('DOMContentLoaded', () => document.body.appendChild(overlay), { once: true });

  const iconEl = () => document.getElementById('brief-splash-icon');
  const stageEl = () => document.getElementById('brief-splash-stage');
  const tagEl = () => document.getElementById('brief-splash-tag');
  const cracksEl = () => document.getElementById('brief-splash-cracks');
  const lineEl = () => document.getElementById('brief-splash-line');
  const titleEl = () => document.getElementById('brief-splash-title');
  const skipEl = () => document.getElementById('brief-splash-skip');

  let seqDone = false;
  let appReady = false;
  let closed = false;
  let activeTimers = [];

  const trackTimeout = (fn, ms) => {
    const id = setTimeout(fn, ms);
    activeTimers.push(id);
    return id;
  };
  const clearAllTimers = () => {
    while (activeTimers.length) {
      try { clearTimeout(activeTimers.pop()); } catch (_) {}
    }
  };

  const triggerCycle = (item) => {
    const st = stageEl();
    const ic = iconEl();
    const tg = tagEl();
    const cr = cracksEl();
    if (!st || !ic) return;

    if (cr) {
      cr.classList.remove('is-cracked', 'is-fading');
      void cr.offsetWidth;
    }
    overlay.classList.remove('is-shaking');
    st.classList.remove('cycle-active');
    ic.classList.remove('spin-active');

    ic.innerHTML = item.html;
    if (tg) tg.textContent = item.label || '';
    st.style.boxShadow = `0 22px 60px rgba(0, 0, 0, 0.65), 0 0 42px ${item.glow || 'rgba(132,204,22,0.22)'}`;

    void st.offsetWidth;
    st.classList.add('cycle-active');
    ic.classList.add('spin-active');

    // Crack + container shake on hard slam impact (~2350ms into the 5000ms cycle)
    trackTimeout(() => {
      if (closed) return;
      overlay.classList.remove('is-shaking');
      void overlay.offsetWidth;
      overlay.classList.add('is-shaking');
      if (cr) cr.classList.add('is-cracked');
    }, Math.round(LOGO_MS * 0.47));

    // Fade cracks cleanly right before swapping to next logo
    trackTimeout(() => {
      if (closed) return;
      if (cr) cr.classList.add('is-fading');
      overlay.classList.remove('is-shaking');
    }, LOGO_MS - 350);
  };

  const revealFinale = () => {
    if (closed) return;
    closed = true;
    clearAllTimers();
    try { window.removeEventListener('keydown', skipSplash); } catch (_) {}
    try { overlay.removeEventListener('pointerdown', skipSplash); } catch (_) {}

    const st = stageEl();
    const ic = iconEl();
    const cr = cracksEl();
    if (cr) cr.classList.remove('is-cracked');
    overlay.classList.remove('is-shaking');
    if (st && ic) {
      st.classList.remove('cycle-active');
      ic.classList.remove('spin-active');
      ic.innerHTML = '<img src="assets/logo.png" alt="Brief"/>';
      st.style.boxShadow = '0 22px 60px rgba(0, 0, 0, 0.65), 0 0 46px rgba(132, 204, 22, 0.42)';
    }
    if (tagEl()) tagEl().style.opacity = '0';
    if (skipEl()) skipEl().style.opacity = '0';
    if (lineEl()) lineEl().classList.add('active');

    setTimeout(() => {
      if (titleEl()) titleEl().classList.add('active');
      setTimeout(() => {
        overlay.classList.add('is-fading');
        setTimeout(() => {
          try { overlay.remove(); } catch (_) {}
          try { style.remove(); } catch (_) {}
        }, 440);
      }, 620);
    }, 170);
  };

  const skipSplash = () => {
    if (closed) return;
    appReady = true;
    seqDone = true;
    revealFinale();
  };

  overlay.addEventListener('pointerdown', skipSplash, { once: true });
  window.addEventListener('keydown', skipSplash, { once: true });

  const runSequence = async () => {
    for (let i = 0; i < SEQUENCE.length; i++) {
      if (closed) return;
      triggerCycle(SEQUENCE[i]);
      await new Promise((r) => trackTimeout(r, LOGO_MS));
    }
    seqDone = true;
    if (appReady) revealFinale();
    else {
      // If main shell already painted, close right away rather than stalling
      appReady = true;
      revealFinale();
    }
  };

  window.__briefSplashReady = function () {
    if (appReady) return;
    appReady = true;
    if (seqDone) revealFinale();
  };

  // Safety guard set to sequence duration + 3s so it never truncates the 50s spin-bounce-crack animation
  setTimeout(() => {
    appReady = true;
    seqDone = true;
    revealFinale();
  }, (SEQUENCE.length * LOGO_MS) + 3000);

  runSequence();
})();
