'use strict';
/**
 * Brief — Branded Spring-Bounce Startup Splash Overlay
 * Renders at frame 0 before main shell paints so the user never sees unstyled/old flash.
 * Sequence: Brief -> Minecraft (1s) -> Roblox -> Blender -> Brief -> Gemini -> Claude -> OpenAI -> OpenRouter -> Brief -> horizontal line -> "Brief AI" -> fade out.
 */
(function () {
  if (typeof document === 'undefined' || document.getElementById('brief-boot-splash')) return;

  const style = document.createElement('style');
  style.id = 'brief-boot-splash-style';
  style.textContent = `
    #brief-boot-splash {
      position: fixed;
      inset: 0;
      z-index: 99999;
      background: radial-gradient(circle at 50% 42%, #181a24 0%, #09090b 72%);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 14px;
      user-select: none;
      overflow: hidden;
      transition: opacity 0.42s cubic-bezier(0.22, 1, 0.36, 1), transform 0.42s cubic-bezier(0.22, 1, 0.36, 1);
    }
    #brief-boot-splash.is-fading {
      opacity: 0;
      transform: scale(1.03);
      pointer-events: none;
    }
    .brief-splash-stage {
      width: 96px;
      height: 96px;
      border-radius: 26px;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid rgba(255, 255, 255, 0.10);
      box-shadow: 0 22px 60px rgba(0, 0, 0, 0.65), 0 0 42px rgba(132, 204, 22, 0.14);
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
      transition: box-shadow 0.35s ease, border-color 0.35s ease;
    }
    .brief-splash-icon {
      width: 58px;
      height: 58px;
      display: flex;
      align-items: center;
      justify-content: center;
      transform-origin: center;
    }
    .brief-splash-icon img,
    .brief-splash-icon svg {
      width: 54px;
      height: 54px;
      object-fit: contain;
      display: block;
    }
    @keyframes briefSplashSpringIn {
      0% { transform: scale(0.55) translateY(8px); opacity: 0; }
      58% { transform: scale(1.13) translateY(-3px); opacity: 1; }
      100% { transform: scale(1) translateY(0); opacity: 1; }
    }
    @keyframes briefSplashBounceBack {
      0% { transform: scale(1); opacity: 1; }
      45% { transform: scale(0.84) translateY(2px); opacity: 0.45; }
      100% { transform: scale(0.6) translateY(-6px); opacity: 0; }
    }
    .brief-splash-icon.anim-in {
      animation: briefSplashSpringIn 0.28s cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    .brief-splash-icon.anim-out {
      animation: briefSplashBounceBack 0.14s ease-in forwards;
    }
    .brief-splash-tag {
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 11.5px;
      font-weight: 600;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: #94a3b8;
      min-height: 16px;
      transition: opacity 0.18s ease;
    }
    .brief-splash-line {
      width: 210px;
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
      font-size: 20px;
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
  `;
  document.head.appendChild(style);

  const mcSvg = '<svg viewBox="0 0 32 32" aria-label="Minecraft"><polygon points="16,2 29,9 16,16 3,9" fill="#7cbd3b"/><polygon points="3,9 16,16 16,30 3,23" fill="#8b5a2b"/><polygon points="16,16 29,9 29,23 16,30" fill="#6b4423"/><polygon points="3,9 16,16 16,19 3,12" fill="#5da130"/><polygon points="16,16 29,9 29,12 16,19" fill="#4d8a27"/></svg>';
  const robloxSvg = '<svg viewBox="0 0 32 32" aria-label="Roblox"><g transform="rotate(14 16 16)"><rect x="5" y="5" width="22" height="22" rx="3" fill="#e2e8f0"/><rect x="13" y="13" width="6" height="6" rx="1" fill="#09090b"/></g></svg>';
  const blenderSvg = '<svg viewBox="0 0 32 32" aria-label="Blender"><circle cx="17" cy="17" r="9" fill="none" stroke="#f97316" stroke-width="3.2"/><circle cx="17" cy="17" r="4" fill="#38bdf8"/><path d="M9 12L17 7M7 19l5-2M12 9l6-3" stroke="#f97316" stroke-width="2.6" stroke-linecap="round"/></svg>';

  const SEQUENCE = [
    { label: 'Brief', html: '<img src="assets/logo.png" alt="Brief"/>', ms: 260, glow: 'rgba(132, 204, 22, 0.22)' },
    { label: 'Minecraft Builder', html: mcSvg, ms: 1000, glow: 'rgba(124, 189, 59, 0.34)' },
    { label: 'Roblox Workspace', html: robloxSvg, ms: 340, glow: 'rgba(226, 232, 240, 0.26)' },
    { label: 'Blender 3D', html: blenderSvg, ms: 340, glow: 'rgba(249, 115, 22, 0.30)' },
    { label: 'Brief', html: '<img src="assets/logo.png" alt="Brief"/>', ms: 240, glow: 'rgba(132, 204, 22, 0.22)' },
    { label: 'Gemini', html: '<img src="assets/gemini-logo.png" alt="Gemini"/>', ms: 320, glow: 'rgba(56, 189, 248, 0.30)' },
    { label: 'Claude', html: '<img src="assets/claude-logo.png" alt="Claude"/>', ms: 320, glow: 'rgba(251, 146, 60, 0.30)' },
    { label: 'OpenAI', html: '<img src="assets/openai-logo.png" alt="OpenAI"/>', ms: 320, glow: 'rgba(248, 250, 252, 0.24)' },
    { label: 'OpenRouter', html: '<img src="assets/openrouter-logo.png" alt="OpenRouter"/>', ms: 320, glow: 'rgba(168, 85, 247, 0.28)' }
  ];

  const overlay = document.createElement('div');
  overlay.id = 'brief-boot-splash';
  overlay.innerHTML = `
    <div class="brief-splash-stage" id="brief-splash-stage">
      <div class="brief-splash-icon anim-in" id="brief-splash-icon">${SEQUENCE[0].html}</div>
    </div>
    <div class="brief-splash-tag" id="brief-splash-tag">${SEQUENCE[0].label}</div>
    <div class="brief-splash-line" id="brief-splash-line"></div>
    <div class="brief-splash-title" id="brief-splash-title">Brief AI</div>
  `;
  if (document.body) document.body.appendChild(overlay);
  else document.addEventListener('DOMContentLoaded', () => document.body.appendChild(overlay), { once: true });

  const iconEl = () => document.getElementById('brief-splash-icon');
  const stageEl = () => document.getElementById('brief-splash-stage');
  const tagEl = () => document.getElementById('brief-splash-tag');
  const lineEl = () => document.getElementById('brief-splash-line');
  const titleEl = () => document.getElementById('brief-splash-title');

  let seqDone = false;
  let appReady = false;
  let closed = false;

  const swapLogo = (item) => {
    const ic = iconEl();
    const st = stageEl();
    const tg = tagEl();
    if (!ic) return;
    ic.classList.remove('anim-in');
    ic.classList.add('anim-out');
    setTimeout(() => {
      if (closed) return;
      ic.innerHTML = item.html;
      if (tg) tg.textContent = item.label || '';
      if (st) st.style.boxShadow = `0 22px 60px rgba(0, 0, 0, 0.65), 0 0 42px ${item.glow || 'rgba(132,204,22,0.22)'}`;
      ic.classList.remove('anim-out');
      void ic.offsetWidth;
      ic.classList.add('anim-in');
    }, 130);
  };

  const revealFinale = () => {
    if (closed) return;
    swapLogo({ label: '', html: '<img src="assets/logo.png" alt="Brief"/>', glow: 'rgba(132, 204, 22, 0.42)' });
    setTimeout(() => {
      if (closed) return;
      if (tagEl()) tagEl().style.opacity = '0';
      if (lineEl()) lineEl().classList.add('active');
      setTimeout(() => {
        if (closed) return;
        if (titleEl()) titleEl().classList.add('active');
        setTimeout(() => {
          if (closed) return;
          closed = true;
          overlay.classList.add('is-fading');
          setTimeout(() => {
            try { overlay.remove(); } catch (_) {}
            try { style.remove(); } catch (_) {}
          }, 440);
        }, 620);
      }, 170);
    }, 180);
  };

  const runSequence = async () => {
    for (let i = 0; i < SEQUENCE.length; i++) {
      if (closed) return;
      if (i > 0) swapLogo(SEQUENCE[i]);
      await new Promise((r) => setTimeout(r, SEQUENCE[i].ms));
    }
    seqDone = true;
    if (appReady) revealFinale();
  };

  window.__briefSplashReady = function () {
    if (appReady) return;
    appReady = true;
    if (seqDone) revealFinale();
  };

  // Hard 6.5s max safety guard so splash never blocks startup on any machine
  setTimeout(() => {
    appReady = true;
    seqDone = true;
    revealFinale();
  }, 6500);

  runSequence();
})();
