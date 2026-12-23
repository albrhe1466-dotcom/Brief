/* Juno AI — Proactive Reminders, Real Google OAuth & WhatsApp Pairing, Pixel Clawd GIF Mascot & Sleek Glass UI */
(function () {
  'use strict';

  const FLAKE_SVG = '<svg class="bc-status-flake" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v20M3.34 7l17.32 10M20.66 7L3.34 17M9.6 4.4L12 6.8l2.4-2.4M9.6 19.6L12 17.2l2.4 2.4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';

  const CLAWD_GIFS = {
    idle: 'assets/juno-clawd-idle.gif',
    football: 'assets/juno-clawd-football.gif',
    working: 'assets/juno-clawd-working.gif'
  };

  const ICONS = {
    gmail: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none"><rect x="2" y="4" width="20" height="16" rx="3" stroke="#ea4335" stroke-width="2"/><path d="M3 6l9 7 9-7" stroke="#ea4335" stroke-width="2" stroke-linejoin="round"/></svg>',
    googleCalendar: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none"><rect x="3" y="4" width="18" height="17" rx="3" fill="#2563eb"/><rect x="3" y="4" width="18" height="5" rx="2" fill="#60a5fa"/><text x="12" y="17.5" text-anchor="middle" fill="#fff" font-size="9" font-weight="800">31</text></svg>',
    whatsapp: '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="#22c55e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-9 8.4 8.5 8.5 0 0 1-4-.9L3 20l1.1-4.8A8.5 8.5 0 1 1 21 11.5z"/></svg>',
    sms: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#34d399" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    notifications: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#22c55e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
    whatsappExport: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#4ade80" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-9 8.4 8.5 8.5 0 0 1-4-.9L3 20l1.1-4.8A8.5 8.5 0 1 1 21 11.5z"/></svg>',
    localFiles: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#fbbf24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
    phoneSync: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#a78bfa" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>',
    bubble: '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>'
  };

  const state = {
    mounted: false,
    open: false,
    tab: 'chat', // 'reminders' | 'schedule' | 'learnings' | 'chat' | 'history' | 'sources'
    slideDir: 0,
    data: null,
    liveStatus: '',
    sending: false,
    micRec: null,
    micOn: false,
    selectedMicId: '',
    micMenuOpen: false,
    plusMenuOpen: false,
    attachments: [],
    clawdMode: 'idle',
    footballTimer: null,
    footballEndTimer: null,
    animatedMsgIds: new Set(),
    lastKnownMsgId: '',
    activeTypeTimer: null
  };
  const TAB_ORDER = ['sources', 'history', 'reminders', 'schedule', 'learnings', 'chat'];

  function getRootApi() {
    return window.briefAPI || window.locallyAPI || null;
  }

  function getApi() {
    const root = getRootApi();
    return root && root.briefChat ? root.briefChat : null;
  }

  function openExternalUrl(url) {
    const root = window.briefAPI || window.locallyAPI;
    if (root && typeof root.openExternal === 'function') {
      root.openExternal(url).catch(() => {});
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  }

  function esc(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function formatRich(s) {
    return esc(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  }

  function updateUnreadBadges(count) {
    const n = Math.max(0, Number(count) || 0);
    ['sidebar-briefchat-badge', 'claude-briefchat-badge', 'phone-briefchat-badge'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (n > 0) {
        el.textContent = n > 99 ? '99+' : String(n);
        el.style.display = 'inline-flex';
      } else {
        el.style.display = 'none';
      }
    });
  }

  function isAndroid() {
    return document.documentElement.getAttribute('data-platform') === 'android' || !!window.BriefAndroidBridge;
  }

  function clearFootballTimers() {
    if (state.footballTimer) { clearTimeout(state.footballTimer); state.footballTimer = null; }
    if (state.footballEndTimer) { clearTimeout(state.footballEndTimer); state.footballEndTimer = null; }
  }

  function setClawdGif(mode) {
    const img = document.getElementById('bc-clawd-gif');
    const av = document.getElementById('bc-mascot-avatar');
    state.clawdMode = mode;
    if (img && CLAWD_GIFS[mode] && img.getAttribute('data-mode') !== mode) {
      img.setAttribute('data-mode', mode);
      img.src = CLAWD_GIFS[mode];
    }
    if (av) {
      av.classList.toggle('is-busy', mode === 'working');
      av.classList.toggle('is-football', mode === 'football');
    }
  }

  function scheduleRandomFootball() {
    clearFootballTimers();
    if (!state.open) return;
    const waitMs = 10000 + Math.floor(Math.random() * 12000);
    state.footballTimer = setTimeout(() => {
      state.footballTimer = null;
      const busy = !!(state.liveStatus || state.sending || (state.data && state.data.scanning));
      if (!state.open || busy) {
        scheduleRandomFootball();
        return;
      }
      setClawdGif('football');
      state.footballEndTimer = setTimeout(() => {
        state.footballEndTimer = null;
        const stillBusy = !!(state.liveStatus || state.sending || (state.data && state.data.scanning));
        if (state.open && !stillBusy) setClawdGif('idle');
        scheduleRandomFootball();
      }, 4500);
    }, waitMs);
  }

  function ensureMounted() {
    const screen = document.getElementById('brief-chat-screen');
    if (!screen || state.mounted) return screen;
    state.mounted = true;
    screen.innerHTML =
      '<div class="bc-header">' +
        '<div class="bc-header-left">' +
          '<button class="bc-pill-btn" id="bc-sources-btn" type="button">Connectors</button>' +
          '<button class="bc-pill-btn" id="bc-history-btn" type="button" title="Juno Conversation History">' +
            '<img class="bc-juno-mini-logo" src="' + CLAWD_GIFS.idle + '" alt="" />' +
            '<span class="bc-hist-label">History</span>' +
          '</button>' +
        '</div>' +
        '<div class="bc-mascot-wrap">' +
          '<div class="bc-mascot-avatar" id="bc-mascot-avatar">' +
            '<img id="bc-clawd-gif" class="bc-clawd-img" data-mode="idle" src="' + CLAWD_GIFS.idle + '" alt="Juno" />' +
          '</div>' +
          '<div class="bc-status-pill">' +
            '<div class="bc-status-name">Juno</div>' +
            '<div class="bc-status-sub" id="bc-status-sub">Ready</div>' +
          '</div>' +
        '</div>' +
        '<button class="bc-pill-btn" id="bc-close-btn" type="button" aria-label="Close Juno AI">Done</button>' +
      '</div>' +
      '<div class="bc-body" id="bc-body"></div>' +
      '<div class="bc-composer-area" id="bc-composer-area">' +
        '<div class="bc-mic-popover" id="bc-mic-popover" style="display:none;"></div>' +
        '<div class="bc-attach-popover" id="bc-attach-popover" role="dialog" aria-label="Add Content and Files" style="display:none;">' +
          '<div class="bc-attach-sec-label">Add Content &amp; Files</div>' +
          '<div class="bc-attach-list">' +
            '<button class="bc-attach-btn" id="bc-plus-files" type="button">' +
              '<span class="bc-attach-ico"><svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M6 2h8l5 5v15a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" fill="#1e293b" stroke="#60a5fa" stroke-width="1.8"/><path d="M14 2v5h5" stroke="#60a5fa" stroke-width="1.8"/><path d="M8 12h8M8 16h6" stroke="#93c5fd" stroke-width="1.6" stroke-linecap="round"/></svg></span>' +
              '<span class="bc-attach-text"><span class="bc-attach-title">Select Files or Photos</span><span class="bc-attach-sub">Images, PDFs, code, documents, videos…</span></span>' +
            '</button>' +
            '<button class="bc-attach-btn" id="bc-plus-folder" type="button">' +
              '<span class="bc-attach-ico"><svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6z" fill="#3b82f6" fill-opacity="0.22" stroke="#60a5fa" stroke-width="1.8"/></svg></span>' +
              '<span class="bc-attach-text"><span class="bc-attach-title">Select Folder / Project</span><span class="bc-attach-sub">Attach a folder path and file list from anywhere</span></span>' +
            '</button>' +
            '<button class="bc-attach-btn" id="bc-plus-shot" type="button">' +
              '<span class="bc-attach-ico"><svg width="16" height="16" viewBox="0 0 24 24" fill="none"><rect x="2.5" y="3.5" width="19" height="17" rx="3.5" fill="#1e1530" stroke="#c084fc" stroke-width="1.9"/><circle cx="8.5" cy="9" r="1.9" fill="#d8b4fe"/><path d="M4.5 17.5l4.8-5.1 3.2 3.3 2.7-2.9 4.3 4.7" stroke="#c084fc" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg></span>' +
              '<span class="bc-attach-text"><span class="bc-attach-title" id="bc-plus-shot-title">Capture Desktop Screenshot</span><span class="bc-attach-sub" id="bc-plus-shot-sub">Snap your current screen and attach it</span></span>' +
            '</button>' +
            '<button class="bc-attach-btn" id="bc-plus-connectors" type="button">' +
              '<span class="bc-attach-ico"><svg width="16" height="16" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8.5" stroke="#38bdf8" stroke-width="1.8"/><path d="M9 12l2 2 4-4" stroke="#6ee7b7" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg></span>' +
              '<span class="bc-attach-text"><span class="bc-attach-title">Connect Accounts &amp; Sources</span><span class="bc-attach-sub">Gmail, Calendar, WhatsApp &amp; SMS (connect once)</span></span>' +
            '</button>' +
          '</div>' +
          '<div class="bc-attach-sec-label" style="margin-top:10px;">Select from Drives &amp; Cloud</div>' +
          '<div class="bc-drives-grid" id="bc-drives-grid"></div>' +
          '<div class="bc-attach-list" style="margin-top:6px;">' +
            '<button class="bc-attach-btn" id="bc-plus-gdrive" type="button">' +
              '<span class="bc-attach-ico"><svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M9 4h6l6 10-3 5H6l-3-5L9 4z" stroke="#60a5fa" stroke-width="1.7" stroke-linejoin="round"/></svg></span>' +
              '<span class="bc-attach-text"><span class="bc-attach-title">Open Google Drive in Browser</span><span class="bc-attach-sub">Browse or download from drive.google.com</span></span>' +
            '</button>' +
          '</div>' +
          '<input type="file" id="bc-mobile-file-input" multiple accept="image/*,.pdf,.txt,.md,.ics,.csv,.eml,.json" style="display:none;" />' +
          '<input type="file" id="bc-mobile-cam-input" accept="image/*" capture="environment" style="display:none;" />' +
        '</div>' +
        '<div class="bc-glass-composer">' +
          '<div class="bc-att-strip" id="bc-att-strip" style="display:none;"></div>' +
          '<textarea class="bc-composer-input" id="bc-input" rows="1" placeholder="Ask Juno for anything" autocomplete="off"></textarea>' +
          '<div class="bc-composer-bar">' +
            '<button class="bc-round-btn" id="bc-plus-btn" type="button" title="Add Content, Files &amp; Drives">+</button>' +
            '<div class="bc-composer-right">' +
              '<div class="bc-mic-pill">' +
                '<button class="bc-mic-toggle" id="bc-mic-btn" type="button" title="Voice input">' +
                  '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4M8 21h8"/></svg>' +
                '</button>' +
                '<button class="bc-mic-chevron" id="bc-mic-menu-btn" type="button" title="Select microphone" aria-label="Select microphone">' +
                  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>' +
                '</button>' +
              '</div>' +
              '<button class="bc-round-btn send" id="bc-send-btn" type="button" title="Send">' +
                '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>' +
              '</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<nav class="bc-dock" aria-label="Juno AI Tabs">' +
        '<button class="bc-dock-btn" data-bc-tab="reminders" type="button" title="Reminder History">' +
          '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>' +
        '</button>' +
        '<button class="bc-dock-btn" data-bc-tab="schedule" type="button" title="Calendar &amp; Appointments">' +
          '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>' +
        '</button>' +
        '<button class="bc-dock-btn" data-bc-tab="learnings" type="button" title="What Juno Learned">' +
          '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.7.5 1 1.3 1 2.1V17h6v-.2c0-.8.3-1.6 1-2.1A7 7 0 0 0 12 2z"/></svg>' +
        '</button>' +
        '<button class="bc-dock-btn active" id="bc-tab-chat" data-bc-tab="chat" type="button" title="Juno AI">' + ICONS.bubble + '</button>' +
      '</nav>';

    screen.querySelector('#bc-sources-btn').addEventListener('click', () => {
      closePopups();
      setTab(state.tab === 'sources' ? 'chat' : 'sources');
    });
    screen.querySelector('#bc-history-btn').addEventListener('click', () => {
      closePopups();
      setTab(state.tab === 'history' ? 'chat' : 'history');
    });
    screen.querySelector('#bc-close-btn').addEventListener('click', () => {
      closePopups();
      window.__closeBriefChat();
    });
    screen.querySelector('#bc-plus-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      togglePlusPopover();
    });
    screen.querySelectorAll('[data-bc-tab]').forEach((btn) => {
      btn.addEventListener('click', () => { closePopups(); setTab(btn.getAttribute('data-bc-tab')); });
    });

    const shotTitle = screen.querySelector('#bc-plus-shot-title');
    const shotSub = screen.querySelector('#bc-plus-shot-sub');
    if (isAndroid() && shotTitle && shotSub) {
      shotTitle.textContent = 'Take or Attach Photo';
      shotSub.textContent = 'Choose a photo or capture with camera';
    }
    screen.querySelector('#bc-plus-files').addEventListener('click', () => { closePopups(); pickJunoFiles(); });
    screen.querySelector('#bc-plus-folder').addEventListener('click', () => { closePopups(); pickJunoFolder(); });
    screen.querySelector('#bc-plus-shot').addEventListener('click', () => { closePopups(); pickJunoScreenshotOrPhoto(); });
    screen.querySelector('#bc-plus-connectors').addEventListener('click', () => { closePopups(); setTab('sources'); });
    screen.querySelector('#bc-plus-gdrive').addEventListener('click', () => { closePopups(); openExternalUrl('https://drive.google.com'); });
    const mobFile = screen.querySelector('#bc-mobile-file-input');
    const mobCam = screen.querySelector('#bc-mobile-cam-input');
    if (mobFile) mobFile.addEventListener('change', (e) => { handleBrowserFiles(e.target.files); e.target.value = ''; });
    if (mobCam) mobCam.addEventListener('change', (e) => { handleBrowserFiles(e.target.files); e.target.value = ''; });

    const inp = screen.querySelector('#bc-input');
    inp.addEventListener('input', () => {
      inp.style.height = 'auto';
      inp.style.height = Math.min(120, inp.scrollHeight) + 'px';
    });
    screen.querySelector('#bc-send-btn').addEventListener('click', () => sendCurrentInput());
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendCurrentInput();
      }
    });
    screen.querySelector('#bc-mic-btn').addEventListener('click', toggleVoiceInput);
    screen.querySelector('#bc-mic-menu-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      toggleMicPopover();
    });
    screen.addEventListener('click', (e) => {
      if (state.micMenuOpen && !e.target.closest('#bc-mic-popover') && !e.target.closest('#bc-mic-menu-btn')) {
        state.micMenuOpen = false;
        const pop = document.getElementById('bc-mic-popover');
        if (pop) pop.style.display = 'none';
      }
      if (state.plusMenuOpen && !e.target.closest('#bc-attach-popover') && !e.target.closest('#bc-plus-btn')) {
        state.plusMenuOpen = false;
        const ap = document.getElementById('bc-attach-popover');
        if (ap) ap.style.display = 'none';
      }
    });

    const api = getApi();
    if (api) {
      if (api.onUpdated) {
        api.onUpdated((st) => {
          if (!st) return;
          state.data = st;
          updateUnreadBadges(st.unreadCount || 0);
          if (state.open) render();
        });
      }
      if (api.onStatus) {
        api.onStatus((ev) => {
          state.liveStatus = (ev && ev.status) || '';
          renderStatusPill();
        });
      }
    }
    return screen;
  }

  function renderStatusPill() {
    const sub = document.getElementById('bc-status-sub');
    if (!sub) return;
    const busy = !!(state.liveStatus || state.sending || (state.data && state.data.scanning));
    if (busy) {
      clearFootballTimers();
      setClawdGif('working');
      sub.innerHTML = FLAKE_SVG + '<span>' + esc(state.liveStatus || 'Working…') + '</span>';
    } else {
      if (state.clawdMode === 'working') {
        setClawdGif('idle');
        scheduleRandomFootball();
      }
      if (state.data && state.data.hasConnectedSource) {
        sub.textContent = 'Connected · Ready';
      } else {
        sub.textContent = 'Connect sources';
      }
    }
  }

  function setTab(tab) {
    const nextTab = tab || 'chat';
    const prevIdx = TAB_ORDER.indexOf(state.tab);
    const nextIdx = TAB_ORDER.indexOf(nextTab);
    state.slideDir = (prevIdx >= 0 && nextIdx >= 0 && nextTab !== state.tab) ? (nextIdx > prevIdx ? 1 : -1) : 0;
    state.tab = nextTab;
    const screen = document.getElementById('brief-chat-screen');
    if (screen) {
      screen.querySelectorAll('[data-bc-tab]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-bc-tab') === state.tab);
      });
      const srcBtn = screen.querySelector('#bc-sources-btn');
      if (srcBtn) srcBtn.classList.toggle('active', state.tab === 'sources');
      const histBtn = screen.querySelector('#bc-history-btn');
      if (histBtn) histBtn.classList.toggle('active', state.tab === 'history');
      const comp = screen.querySelector('#bc-composer-area');
      if (comp) comp.style.display = state.tab === 'chat' ? 'block' : 'none';
    }
    if ((state.tab === 'chat' || state.tab === 'reminders') && state.data && state.data.unreadCount > 0) {
      const api = getApi();
      if (api && api.markRead) api.markRead().catch(() => {});
    }
    render();
  }

  function openConsentSheet(sourceKey) {
    const existing = document.getElementById('bc-consent-overlay');
    if (existing) existing.remove();
    const isCal = sourceKey === 'googleCalendar';
    const isGmail = sourceKey === 'gmail';
    const isWa = sourceKey === 'whatsapp';
    const isPhoneSync = sourceKey === 'phoneSync';
    const calTitle = (state.data && state.data.isSamsung) ? 'Samsung & Google Calendar' : 'Google Calendar';
    const infoMap = {
      gmail: { title: 'Gmail', sub: 'Real Google OAuth2 read-only inbox scanning', icon: ICONS.gmail },
      googleCalendar: { title: calTitle, sub: 'Real Google OAuth2 calendar events & reminders', icon: ICONS.googleCalendar },
      whatsapp: { title: 'WhatsApp', sub: isAndroid() ? 'Enable notification access & open WhatsApp directly' : 'Open WhatsApp directly, import chats, or sync live from phone', icon: ICONS.whatsapp },
      sms: { title: 'SMS Messages', sub: 'Detect clinic, bank & delivery reminders from your inbox', icon: ICONS.sms },
      notifications: { title: 'WhatsApp & Messenger Alerts', sub: 'Read message alerts strictly on your phone to spot dates & occasions', icon: ICONS.notifications },
      whatsappExport: { title: 'WhatsApp Chat Export (.txt)', sub: 'Import exported WhatsApp chats directly from this computer', icon: ICONS.whatsappExport },
      localFiles: { title: 'Local Files & .ics Calendars', sub: 'Scan only the files or folders you explicitly choose', icon: ICONS.localFiles },
      phoneSync: { title: isAndroid() ? 'Sync This Phone to PC' : 'Pair Your Android Phone', sub: 'Send real SMS, WhatsApp alerts & Calendar over private Wi-Fi LAN', icon: ICONS.phoneSync }
    };
    const info = infoMap[sourceKey] || infoMap.gmail;
    const syncInfo = (state.data && state.data.phoneSyncInfo) || {};

    let extraFieldsHtml = '';
    if (isGmail) {
      extraFieldsHtml =
        '<div id="bc-imap-fields" style="display:none;margin-bottom:10px;">' +
        '<input class="bc-sheet-field" id="bc-imap-email" type="email" placeholder="yourname@gmail.com" />' +
        '<input class="bc-sheet-field" id="bc-imap-pass" type="password" placeholder="16-char Google App Password" />' +
        '<div class="bc-sheet-helper-links">' +
          '<button class="bc-sheet-link-btn" type="button" data-bc-ext="https://myaccount.google.com/apppasswords">Get 16-char Google App Password →</button>' +
          '<button class="bc-sheet-link-btn" type="button" data-bc-ext="https://console.cloud.google.com/apis/credentials/consent" id="bc-oauth-console-btn" style="display:none;">Open Google Cloud OAuth Consent Screen →</button>' +
        '</div>' +
        '</div>';
    } else if (isCal) {
      extraFieldsHtml =
        '<div id="bc-ics-fields" style="display:none;margin-bottom:10px;">' +
        '<input class="bc-sheet-field" id="bc-ics-url" type="url" placeholder="https://calendar.google.com/calendar/ical/.../basic.ics" />' +
        '<div class="bc-sheet-helper-links">' +
          '<button class="bc-sheet-link-btn" type="button" data-bc-ext="https://calendar.google.com/calendar/u/0/r/settings">Open Google Calendar Settings →</button>' +
          '<button class="bc-sheet-link-btn" type="button" data-bc-ext="https://console.cloud.google.com/apis/credentials/consent" id="bc-oauth-console-btn" style="display:none;">Open Google Cloud OAuth Consent Screen →</button>' +
        '</div>' +
        '</div>';
    } else if (isWa && !isAndroid()) {
      extraFieldsHtml =
        '<div class="bc-section-card" style="margin-bottom:12px;background:#101216;">' +
        '<div class="bc-src-sub">For live WhatsApp messages, open Brief on Android → <strong>Juno AI → Connectors → Sync This Phone to PC</strong>:</div>' +
        '<div style="font-family:Consolas,monospace;font-size:12.5px;color:#93c5fd;">URL: ' + esc(syncInfo.url || 'http://127.0.0.1:19139') + '</div>' +
        '<div style="font-family:Consolas,monospace;font-size:14.5px;color:#6ee7b7;font-weight:800;">PIN: ' + esc(syncInfo.pin || '------') + '</div>' +
        '</div>';
    } else if (isPhoneSync && isAndroid()) {
      extraFieldsHtml =
        '<input class="bc-sheet-field" id="bc-sync-url" type="url" placeholder="http://192.168.1.10:19139" />' +
        '<input class="bc-sheet-field" id="bc-sync-pin" type="text" placeholder="6-digit pairing PIN from PC Juno AI" />';
    } else if (isPhoneSync && !isAndroid()) {
      extraFieldsHtml =
        '<div class="bc-section-card" style="margin-bottom:12px;background:#101216;">' +
        '<div class="bc-src-sub">On your Android phone, open <strong>Brief → Juno AI → Connectors → Sync This Phone to PC</strong> and enter:</div>' +
        '<div style="font-family:Consolas,monospace;font-size:13px;color:#93c5fd;">URL: ' + esc(syncInfo.url || 'http://127.0.0.1:19139') + '</div>' +
        '<div style="font-family:Consolas,monospace;font-size:15px;color:#6ee7b7;font-weight:800;">PIN: ' + esc(syncInfo.pin || '------') + '</div>' +
        '</div>';
    }

    const ctaLabel = isPhoneSync && !isAndroid() ? 'Done' : (isWa ? 'Open WhatsApp' : 'Connect');
    const ov = document.createElement('div');
    ov.className = 'bc-consent-overlay';
    ov.id = 'bc-consent-overlay';
    ov.innerHTML =
      '<div class="bc-consent-sheet" role="dialog" aria-modal="true">' +
        '<div class="bc-sheet-handle"></div>' +
        '<div class="bc-sheet-hero">' +
          '<div class="bc-src-icon" style="width:52px;height:52px;border-radius:16px;">' + info.icon + '</div>' +
          '<div class="bc-sheet-title">' + esc(info.title) + '</div>' +
          '<div class="bc-sheet-sub">' + esc(info.sub) + '</div>' +
        '</div>' +
        '<div class="bc-sheet-bullets">' +
          '<div class="bc-sheet-bullet"><span class="bc-sheet-bullet-ico"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M12 20V10M18 20V4M6 20v-4"/></svg></span><div><div class="bc-sheet-bullet-title">Stay ahead with ' + esc(info.title) + '</div><div class="bc-sheet-bullet-desc">Juno reads real upcoming dates, appointments, birthdays, weddings, and special occasions using a hidden lightweight scanner.</div></div></div>' +
          '<div class="bc-sheet-bullet"><span class="bc-sheet-bullet-ico"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/></svg></span><div><div class="bc-sheet-bullet-title">You decide what Juno can do</div><div class="bc-sheet-bullet-desc">By default, Juno asks before adding any calendar event. Disconnect any source anytime from Connectors.</div></div></div>' +
          '<div class="bc-sheet-bullet"><span class="bc-sheet-bullet-ico"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg></span><div><div class="bc-sheet-bullet-title">Private on your device</div><div class="bc-sheet-bullet-desc">OAuth tokens and synced notes stay encrypted inside Brief on your own device and are never shared with third-party trackers.</div></div></div>' +
        '</div>' +
        '<div class="bc-sheet-privacy">Information used by Juno AI is processed locally with your own configured API key strictly to remind you of real events and answer your questions. Always review important appointments carefully.</div>' +
        extraFieldsHtml +
        '<div class="bc-sheet-error" id="bc-sheet-err" style="display:none;"></div>' +
        '<button class="bc-sheet-cta ' + (isWa ? 'wa' : '') + '" id="bc-sheet-connect" type="button">' + ctaLabel + '</button>' +
        (isWa && !isAndroid() ? '<button class="bc-sheet-cancel" id="bc-sheet-wa-export" type="button">Import WhatsApp Chat (.txt)</button>' : '') +
        (isGmail ? '<button class="bc-sheet-cancel" id="bc-sheet-alt" type="button">Use Gmail App Password (Direct IMAP)</button>' : '') +
        (isCal ? '<button class="bc-sheet-cancel" id="bc-sheet-alt" type="button">Use Private .ics Calendar URL</button>' : '') +
        (isCal && isAndroid() ? '<button class="bc-sheet-cancel" id="bc-sheet-device-cal" type="button">Use Device / Samsung Calendar</button>' : '') +
        '<button class="bc-sheet-cancel" id="bc-sheet-close" type="button">Cancel</button>' +
      '</div>';
    document.body.appendChild(ov);

    const errEl = ov.querySelector('#bc-sheet-err');
    const showErr = (m) => { errEl.textContent = m; errEl.style.display = 'block'; };
    ov.addEventListener('click', (e) => { if (e.target === ov) ov.remove(); });
    ov.querySelector('#bc-sheet-close').addEventListener('click', () => ov.remove());
    ov.querySelectorAll('[data-bc-ext]').forEach((b) => {
      b.addEventListener('click', () => openExternalUrl(b.getAttribute('data-bc-ext')));
    });

    let altOpen = false;
    const altBtn = ov.querySelector('#bc-sheet-alt');
    if (altBtn) {
      altBtn.addEventListener('click', () => {
        altOpen = true;
        const box = ov.querySelector(isGmail ? '#bc-imap-fields' : '#bc-ics-fields');
        if (box) box.style.display = 'block';
        altBtn.style.display = 'none';
      });
    }

    const waExpBtn = ov.querySelector('#bc-sheet-wa-export');
    if (waExpBtn) {
      waExpBtn.addEventListener('click', async () => {
        const api = getApi();
        if (!api) return;
        const res = await api.connectSource({ source: 'whatsappExport', mode: 'export' });
        if (res && res.status) state.data = res.status;
        if (res && res.ok) { ov.remove(); setTab('chat'); }
      });
    }

    const devCalBtn = ov.querySelector('#bc-sheet-device-cal');
    if (devCalBtn) {
      devCalBtn.addEventListener('click', async () => {
        const api = getApi();
        if (!api) return;
        const res = await api.connectSource({ source: 'googleCalendar', mode: 'device' });
        if (res && res.status) state.data = res.status;
        ov.remove();
        render();
      });
    }

    ov.querySelector('#bc-sheet-connect').addEventListener('click', async () => {
      const api = getApi();
      if (!api) return showErr('Juno AI bridge unavailable.');
      if (isPhoneSync && !isAndroid()) { ov.remove(); return; }
      const btn = ov.querySelector('#bc-sheet-connect');
      btn.disabled = true;
      btn.textContent = isWa ? 'Opening WhatsApp…' : 'Opening Google Auth…';
      try {
        let res;
        if (isWa) {
          if (isAndroid()) {
            res = await api.connectSource({ source: 'whatsapp' });
            if (api.openWhatsApp) await api.openWhatsApp().catch(() => {});
          } else {
            res = api.openWhatsApp ? await api.openWhatsApp() : await api.connectSource({ source: 'whatsapp' });
          }
        } else if (isPhoneSync && isAndroid()) {
          res = await api.syncToPc({
            url: ov.querySelector('#bc-sync-url').value.trim(),
            pin: ov.querySelector('#bc-sync-pin').value.trim()
          });
        } else if (isGmail && altOpen) {
          res = await api.connectSource({
            source: 'gmail',
            mode: 'imap',
            email: ov.querySelector('#bc-imap-email').value.trim(),
            appPassword: ov.querySelector('#bc-imap-pass').value.trim()
          });
        } else if (isCal && altOpen) {
          res = await api.connectSource({
            source: 'googleCalendar',
            mode: 'ics',
            icsUrl: ov.querySelector('#bc-ics-url').value.trim(),
            label: 'Google Calendar'
          });
        } else {
          // Always open real Google OAuth first for Gmail & Google Calendar!
          res = await api.connectSource({ source: sourceKey });
        }
        if (res && (res.accessDenied || res.needsOAuthOrImap)) {
          const box = ov.querySelector(isGmail ? '#bc-imap-fields' : '#bc-ics-fields');
          if (box) box.style.display = 'block';
          const consoleBtn = ov.querySelector('#bc-oauth-console-btn');
          if (consoleBtn && res.accessDenied) consoleBtn.style.display = 'inline-flex';
          if (altBtn) altBtn.style.display = 'none';
          altOpen = true;
          showErr(res.error || 'Enter direct credentials above.');
          btn.disabled = false;
          btn.textContent = ctaLabel;
          return;
        }
        if (res && res.canceled) { ov.remove(); return; }
        if (!res || res.ok === false) {
          showErr((res && res.error) || 'Could not connect.');
          btn.disabled = false;
          btn.textContent = ctaLabel;
          return;
        }
        if (res.status) state.data = res.status;
        ov.remove();
        setTab('chat');
      } catch (e) {
        showErr(e.message || String(e));
        btn.disabled = false;
        btn.textContent = ctaLabel;
      }
    });
  }

  function stopActiveTypewriter() {
    if (state.activeTypeTimer) {
      clearInterval(state.activeTypeTimer);
      state.activeTypeTimer = null;
    }
  }

  function renderChatView(pane, bodyEl) {
    stopActiveTypewriter();
    const msgs = (state.data && state.data.messages) || [];
    const hasSrc = !!(state.data && state.data.hasConnectedSource);
    if (!msgs.length) {
      const welcome = document.createElement('div');
      welcome.className = 'bc-msg-row assistant';
      const bub = document.createElement('div');
      bub.className = 'bc-bubble assistant';
      bub.innerHTML =
        '<strong>Hi! I’m Juno AI.</strong>\n' +
        'Connect your real Gmail, Google Calendar, WhatsApp/SMS, or files and I’ll keep an eye out for upcoming dental, hospital, birthday, wedding, or funeral reminders — and open Google Maps whenever you need directions.' +
        '<div class="bc-quick-list">' +
          '<button class="bc-quick-btn" data-bc-connect="gmail" type="button">Connect Gmail</button>' +
          '<button class="bc-quick-btn" data-bc-connect="googleCalendar" type="button">' + (isAndroid() && state.data && state.data.isSamsung ? 'Connect Samsung & Google Calendar' : 'Connect Google Calendar') + '</button>' +
          '<button class="bc-quick-btn" data-bc-connect="whatsapp" type="button">Connect WhatsApp</button>' +
          (hasSrc ? '<button class="bc-quick-btn" data-bc-action="scan_now" type="button">Scan connected sources now</button>' : '') +
        '</div>';
      welcome.appendChild(bub);
      pane.appendChild(welcome);
    }

    const lastMsg = msgs.length ? msgs[msgs.length - 1] : null;
    const shouldTypeLast = !!(
      lastMsg &&
      lastMsg.role === 'assistant' &&
      lastMsg.id &&
      !state.animatedMsgIds.has(lastMsg.id) &&
      (Date.now() - Number(lastMsg.ts || 0) < 15000 || (state.lastKnownMsgId && state.lastKnownMsgId !== lastMsg.id))
    );
    if (lastMsg && lastMsg.id) state.lastKnownMsgId = lastMsg.id;

    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      const isLastTyping = shouldTypeLast && i === msgs.length - 1;
      const row = document.createElement('div');
      row.className = 'bc-msg-row ' + (m.role === 'user' ? 'user' : 'assistant');
      const bub = document.createElement('div');
      bub.className = 'bc-bubble ' + (m.role === 'user' ? 'user' : 'assistant');

      let extraHtml = '';
      if (Array.isArray(m.learningsCard) && m.learningsCard.length) {
        extraHtml += '<ul class="bc-learn-list">' + m.learningsCard.map((l) => '<li>' + esc(typeof l === 'string' ? l : l.text) + '</li>').join('') + '</ul>';
      }
      if (m.mapsAction && m.mapsAction.destination) {
        extraHtml += '<div class="bc-action-card"><div class="bc-action-meta">Route ready: <strong>' + esc(m.mapsAction.label || m.mapsAction.destination) + '</strong></div><button class="bc-action-btn" data-bc-maps="' + esc(m.mapsAction.destination) + '" type="button">Open Google Maps</button></div>';
      }
      if (m.addEventAction && m.addEventAction.summary) {
        extraHtml += '<div class="bc-action-card"><div class="bc-action-meta">Add event: <strong>' + esc(m.addEventAction.summary) + '</strong></div><button class="bc-action-btn" data-bc-addevent=\'' + esc(JSON.stringify(m.addEventAction)) + '\' type="button">Add to Calendar</button></div>';
      }
      if (m.subscriptionAction && m.subscriptionAction.id) {
        const sa = m.subscriptionAction;
        if (sa.status === 'kept') {
          extraHtml += '<div class="bc-action-card"><div class="bc-action-meta"><strong>' + esc(sa.service) + '</strong> · Marked to keep ✓</div></div>';
        } else if (sa.status === 'ending') {
          extraHtml += '<div class="bc-action-card"><div class="bc-action-meta"><strong>' + esc(sa.service) + '</strong> · Ending subscription</div></div>';
        } else {
          extraHtml += '<div class="bc-action-card"><div class="bc-action-meta">Subscription: <strong>' + esc(sa.service) + (sa.amount ? ' (' + esc(sa.amount) + ')' : '') + '</strong></div><div class="bc-sub-btn-row"><button class="bc-action-btn keep" data-bc-sub-id="' + esc(sa.id) + '" data-bc-sub-dec="keep" type="button">Keep Subscription</button><button class="bc-action-btn danger" data-bc-sub-id="' + esc(sa.id) + '" data-bc-sub-dec="end" type="button">End Subscription</button></div></div>';
        }
      }
      if (Array.isArray(m.quickActions) && m.quickActions.length) {
        extraHtml += '<div class="bc-quick-list">' + m.quickActions.map((qa) => '<button class="bc-quick-btn" data-bc-action="' + esc(qa.id) + '" type="button">' + esc(qa.label) + '</button>').join('') + '</div>';
      }

      if (isLastTyping) {
        state.animatedMsgIds.add(m.id);
        const fullTxt = String(m.text || '');
        const textSpan = document.createElement('span');
        const caret = document.createElement('span');
        caret.className = 'bc-type-caret';
        bub.appendChild(textSpan);
        bub.appendChild(caret);
        let pos = 0;
        const stepSize = Math.max(8, Math.min(28, Math.ceil(fullTxt.length / 45)));
        state.activeTypeTimer = setInterval(() => {
          pos = Math.min(fullTxt.length, pos + stepSize);
          textSpan.innerHTML = formatRich(fullTxt.slice(0, pos));
          if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;
          if (pos >= fullTxt.length) {
            stopActiveTypewriter();
            bub.innerHTML = formatRich(fullTxt) + extraHtml;
            bindDynamicBodyEvents(bub);
            if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;
          }
        }, 16);
      } else {
        if (m.id) state.animatedMsgIds.add(m.id);
        bub.innerHTML = formatRich(m.text || '') + extraHtml;
      }
      row.appendChild(bub);
      pane.appendChild(row);
    }

    if (state.sending) {
      const trow = document.createElement('div');
      trow.className = 'bc-msg-row assistant';
      trow.innerHTML = '<div class="bc-bubble assistant"><span class="bc-typing-dots"><span></span><span></span><span></span></span></div>';
      pane.appendChild(trow);
    }
  }

  function renderSourcesView(pane) {
    const src = (state.data && state.data.sources) || {};
    const defs = isAndroid()
      ? [
          { key: 'gmail', title: 'Gmail', sub: src.gmail && src.gmail.connected ? ('Connected · ' + (src.gmail.label || '')) : 'Real Google OAuth2 or Gmail App Password' },
          { key: 'googleCalendar', title: state.data && state.data.isSamsung ? 'Samsung & Google Calendar' : 'Google Calendar', sub: src.googleCalendar && src.googleCalendar.connected ? ('Connected · ' + (src.googleCalendar.label || 'Calendar')) : 'Real Google OAuth2 & device CalendarContract' },
          { key: 'whatsapp', title: 'WhatsApp', sub: src.notifications && src.notifications.connected ? ('Connected · ' + (src.notifications.itemCount || 0) + ' alerts saved') : 'Open WhatsApp & read alerts on-device' },
          { key: 'sms', title: 'SMS Messages', sub: src.sms && src.sms.connected ? ('Connected · ' + (src.sms.itemCount || 0) + ' SMS read') : 'Real SMS inbox appointment detection' },
          { key: 'phoneSync', title: 'Sync This Phone to PC', sub: 'Push real SMS, alerts & calendar to your PC over Wi-Fi' }
        ]
      : [
          { key: 'gmail', title: 'Gmail', sub: src.gmail && src.gmail.connected ? ('Connected · ' + (src.gmail.label || '')) : 'Real Google OAuth2 or Gmail App Password (IMAP)' },
          { key: 'googleCalendar', title: 'Google Calendar', sub: src.googleCalendar && src.googleCalendar.connected ? ('Connected · ' + (src.googleCalendar.label || '')) : 'Real Google OAuth2 or private .ics feed' },
          { key: 'whatsapp', title: 'WhatsApp', sub: (src.whatsapp && src.whatsapp.connected) || (src.whatsappExport && src.whatsappExport.connected) ? ('Paired · ' + ((src.whatsappExport && src.whatsappExport.msgCount) || (src.whatsapp && src.whatsapp.msgCount) || 0) + ' messages') : 'Open WhatsApp directly, import export, or sync live from phone' },
          { key: 'phoneSync', title: 'Pair Android Phone (SMS, WhatsApp & Samsung Cal)', sub: src.phoneSync && src.phoneSync.connected ? ('Paired with ' + (src.phoneSync.deviceName || 'Android Phone')) : 'Private Wi-Fi LAN sync with 6-digit PIN' },
          { key: 'localFiles', title: 'Local Files & .ics Calendars', sub: src.localFiles && src.localFiles.connected ? ('Connected · ' + (src.localFiles.fileCount || 0) + ' files') : 'Pick local .txt, .md, .eml, .csv, or .ics files' }
        ];

    const topBar = document.createElement('div');
    topBar.className = 'bc-section-card';
    topBar.innerHTML =
      '<div class="bc-src-row"><div><div class="bc-src-title">Juno Connectors</div><div class="bc-src-sub">Real paired data only — zero simulation.</div></div>' +
      '<button class="bc-src-btn primary" id="bc-scan-all-btn" type="button">Scan Now</button></div>';
    pane.appendChild(topBar);
    topBar.querySelector('#bc-scan-all-btn').addEventListener('click', runScan);

    defs.forEach((d, idx) => {
      const info = src[d.key] || {};
      const connected = d.key === 'whatsapp'
        ? !!(info.connected || (src.whatsappExport && src.whatsappExport.connected) || (src.notifications && src.notifications.connected))
        : !!info.connected;
      const card = document.createElement('div');
      card.className = 'bc-section-card';
      card.style.animationDelay = (idx * 35) + 'ms';
      card.innerHTML =
        '<div class="bc-src-row">' +
          '<div class="bc-src-left"><span class="bc-src-icon">' + (ICONS[d.key] || ICONS.localFiles) + '</span>' +
          '<div><div class="bc-src-title">' + esc(d.title) + '</div><div class="bc-src-sub">' + esc(d.sub) + '</div></div></div>' +
          '<button class="bc-src-btn ' + (connected ? 'connected' : (d.key === 'whatsapp' ? 'wa' : 'primary')) + '" type="button" data-bc-src-btn="' + esc(d.key) + '">' + (connected ? 'Connected' : (d.key === 'whatsapp' ? 'Open & Pair' : 'Connect')) + '</button>' +
        '</div>';
      card.querySelector('[data-bc-src-btn]').addEventListener('click', () => {
        if (connected) {
          if (d.key === 'whatsapp') {
            const api = getApi();
            if (api && api.openWhatsApp) api.openWhatsApp().catch(() => {});
          }
          return;
        }
        openConsentSheet(d.key);
      });
      pane.appendChild(card);
    });
  }

  function renderRemindersView(pane) {
    const rems = (state.data && state.data.reminders) || [];
    const hdr = document.createElement('div');
    hdr.className = 'bc-src-title';
    hdr.style.padding = '2px 4px';
    hdr.textContent = 'Reminder History';
    pane.appendChild(hdr);
    if (!rems.length) {
      const empty = document.createElement('div');
      empty.className = 'bc-empty-state';
      empty.innerHTML = 'No reminders recorded yet.<br>Connect Gmail, Calendar, WhatsApp/SMS, or files in <strong>Connectors</strong> and run a real scan.';
      pane.appendChild(empty);
      return;
    }
    rems.forEach((r, idx) => {
      const card = document.createElement('div');
      card.className = 'bc-section-card';
      card.style.animationDelay = (idx * 28) + 'ms';
      card.innerHTML =
        '<div class="bc-src-title">' + esc(r.title) + '</div>' +
        '<div class="bc-src-sub">' + esc([r.dateLabel, r.timeLabel, r.source].filter(Boolean).join(' · ')) + '</div>' +
        '<div style="font-size:13.5px;color:#e4e4e7;">' + esc(r.friendlyMessage) + '</div>' +
        (r.location ? '<div><button class="bc-action-btn" data-bc-maps="' + esc(r.location) + '" type="button">Route in Google Maps</button></div>' : '');
      pane.appendChild(card);
    });
  }

  function renderScheduleView(pane) {
    const appts = (state.data && state.data.appointments) || [];
    const hdr = document.createElement('div');
    hdr.className = 'bc-src-title';
    hdr.style.padding = '2px 4px';
    hdr.textContent = 'Calendar & Upcoming Appointments';
    pane.appendChild(hdr);
    if (!appts.length) {
      const empty = document.createElement('div');
      empty.className = 'bc-empty-state';
      empty.innerHTML = 'No calendar events loaded yet.<br>Connect <strong>Google Calendar</strong>, <strong>Samsung Calendar</strong>, or a real <code>.ics</code> feed to see upcoming appointments.';
      pane.appendChild(empty);
      return;
    }
    appts.forEach((e, idx) => {
      const card = document.createElement('div');
      card.className = 'bc-section-card';
      card.style.animationDelay = (idx * 28) + 'ms';
      card.innerHTML =
        '<div class="bc-src-title">' + esc(e.summary) + '</div>' +
        '<div class="bc-src-sub">' + esc([e.dateLabel, e.timeLabel, e.location].filter(Boolean).join(' · ')) + '</div>' +
        (e.location ? '<div><button class="bc-action-btn" data-bc-maps="' + esc(e.location) + '" type="button">Open Google Maps</button></div>' : '');
      pane.appendChild(card);
    });
  }

  function renderLearningsView(pane) {
    const lrns = (state.data && state.data.learnings) || [];
    const hdr = document.createElement('div');
    hdr.className = 'bc-src-title';
    hdr.style.padding = '2px 4px';
    hdr.textContent = 'What Juno Learned';
    pane.appendChild(hdr);
    if (!lrns.length) {
      const empty = document.createElement('div');
      empty.className = 'bc-empty-state';
      empty.innerHTML = 'Nothing learned yet.<br>Once you connect a real source and scan, Juno lists factual notes it learned so you can review or remove any item.';
      pane.appendChild(empty);
      return;
    }
    lrns.forEach((l, idx) => {
      const card = document.createElement('div');
      card.className = 'bc-section-card';
      card.style.animationDelay = (idx * 28) + 'ms';
      card.innerHTML =
        '<div class="bc-src-row"><div style="font-size:13.5px;color:#e4e4e7;">' + esc(typeof l === 'string' ? l : l.text) + '</div>' +
        (l && l.id ? '<button class="bc-src-btn" data-bc-del-lrn="' + esc(l.id) + '" type="button">Remove</button>' : '') + '</div>';
      const del = card.querySelector('[data-bc-del-lrn]');
      if (del) {
        del.addEventListener('click', () => {
          const api = getApi();
          if (api && api.deleteLearning) api.deleteLearning(l.id).then((s) => { state.data = s; render(); });
        });
      }
      pane.appendChild(card);
    });
  }

  function renderHistoryView(pane) {
    const sessions = (state.data && state.data.sessions) || [];
    const activeId = (state.data && state.data.activeSessionId) || '';
    const topCard = document.createElement('div');
    topCard.className = 'bc-section-card';
    topCard.innerHTML =
      '<div class="bc-src-row"><div style="display:flex;align-items:center;gap:10px;"><span class="bc-history-logo-wrap"><img src="' + CLAWD_GIFS.idle + '" alt="Juno" /></span><div><div class="bc-src-title">Juno AI History</div><div class="bc-src-sub">Your saved Juno conversations &amp; proactive updates</div></div></div>' +
      '<button class="bc-src-btn primary" id="bc-new-sess-btn" type="button">+ New Chat</button></div>';
    pane.appendChild(topCard);
    topCard.querySelector('#bc-new-sess-btn').addEventListener('click', async () => {
      const api = getApi();
      if (api && api.newSession) {
        state.data = await api.newSession();
        setTab('chat');
      }
    });
    if (!sessions.length) {
      const empty = document.createElement('div');
      empty.className = 'bc-empty-state';
      empty.innerHTML = 'No saved Juno chats yet.<br>Send a message or run a scan and every conversation is saved automatically with its Juno logo.';
      pane.appendChild(empty);
      return;
    }
    sessions.forEach((s, idx) => {
      const row = document.createElement('div');
      row.className = 'bc-history-row' + (s.id === activeId ? ' active' : '');
      row.style.animationDelay = (idx * 25) + 'ms';
      const when = s.updatedAt ? new Date(s.updatedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
      row.innerHTML =
        '<div class="bc-src-left"><span class="bc-history-logo-wrap"><img src="' + CLAWD_GIFS.idle + '" alt="Juno" /></span>' +
          '<div style="min-width:0;"><div class="bc-src-title" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(s.title || 'Juno AI') + '</div>' +
          '<div class="bc-src-sub" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc([when, s.preview || (s.count + ' messages')].filter(Boolean).join(' · ')) + '</div></div></div>' +
        '<button class="bc-src-btn" data-bc-del-sess="' + esc(s.id) + '" type="button">Delete</button>';
      row.addEventListener('click', async (e) => {
        if (e.target && e.target.closest('[data-bc-del-sess]')) return;
        const api = getApi();
        if (api && api.switchSession) {
          state.data = await api.switchSession(s.id);
          setTab('chat');
        }
      });
      const delBtn = row.querySelector('[data-bc-del-sess]');
      if (delBtn) {
        delBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const api = getApi();
          if (api && api.deleteSession) {
            state.data = await api.deleteSession(s.id);
            render();
          }
        });
      }
      pane.appendChild(row);
    });
  }

  function renderSidebarJunoHistory() {
    const recList = document.getElementById('recents-list');
    const recSec = document.getElementById('sb-recents-section');
    if (!recList || !recSec) return;
    let host = document.getElementById('bc-sidebar-history-wrap');
    const sessions = (state.data && state.data.sessions) || [];
    if (!sessions.length) {
      if (host) host.remove();
      return;
    }
    if (!host) {
      host = document.createElement('div');
      host.id = 'bc-sidebar-history-wrap';
      host.style.marginBottom = '6px';
      recSec.insertBefore(host, recList);
    } else if (host.parentNode !== recSec) {
      recSec.insertBefore(host, recList);
    }
    const activeId = (state.data && state.data.activeSessionId) || '';
    host.innerHTML = sessions.slice(0, 5).map((s) =>
      '<button class="bc-sb-juno-item' + (state.open && s.id === activeId ? ' active' : '') + '" data-bc-sb-sess="' + esc(s.id) + '" type="button" title="' + esc(s.title || 'Juno AI') + '">' +
        '<img class="bc-juno-mini-logo" src="' + CLAWD_GIFS.idle + '" alt="" />' +
        '<span class="bc-sb-juno-title">Juno: ' + esc(s.title || 'Juno AI') + '</span>' +
      '</button>'
    ).join('');
    host.querySelectorAll('[data-bc-sb-sess]').forEach((b) => {
      b.addEventListener('click', async () => {
        const sid = b.getAttribute('data-bc-sb-sess');
        const api = getApi();
        if (api && api.switchSession) state.data = await api.switchSession(sid);
        if (window.__openBriefChat) window.__openBriefChat();
      });
    });
  }

  function bindDynamicBodyEvents(body) {
    body.querySelectorAll('[data-bc-connect]').forEach((b) => {
      b.addEventListener('click', () => {
        const key = b.getAttribute('data-bc-connect');
        const src = (state.data && state.data.sources) || {};
        if (src[key] && src[key].connected) {
          if (key === 'whatsapp') {
            const api = getApi();
            if (api && api.openWhatsApp) api.openWhatsApp().catch(() => {});
          } else {
            runScan();
          }
          return;
        }
        openConsentSheet(key);
      });
    });
    body.querySelectorAll('[data-bc-action]').forEach((b) => {
      b.addEventListener('click', () => {
        const act = b.getAttribute('data-bc-action');
        if (act === 'scan_now') runScan();
        else if (act === 'morning_briefing') {
          const api = getApi();
          if (api && api.updatePrefs) api.updatePrefs({ morningBriefing: true }).catch(() => {});
          sendText('Send me my day every morning and check my upcoming appointments');
        }
      });
    });
    body.querySelectorAll('[data-bc-maps]').forEach((b) => {
      b.addEventListener('click', () => {
        const dest = b.getAttribute('data-bc-maps');
        const api = getApi();
        if (api && api.openMaps) api.openMaps({ destination: dest }).catch(() => {});
      });
    });
    body.querySelectorAll('[data-bc-addevent]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          const ev = JSON.parse(b.getAttribute('data-bc-addevent'));
          const api = getApi();
          if (!api || !api.confirmAddEvent) return;
          b.disabled = true;
          b.textContent = 'Saving…';
          const res = await api.confirmAddEvent(ev);
          b.textContent = res && res.ok ? 'Added ✓' : 'Failed';
        } catch (_) { b.textContent = 'Error'; }
      });
    });
    body.querySelectorAll('[data-bc-sub-id]').forEach((b) => {
      b.addEventListener('click', async () => {
        const id = b.getAttribute('data-bc-sub-id');
        const decision = b.getAttribute('data-bc-sub-dec');
        const api = getApi();
        if (!api || !api.resolveSubscription) return;
        b.disabled = true;
        const res = await api.resolveSubscription({ id, decision });
        if (res && res.status) state.data = res.status;
        if (decision === 'end' && res && res.manageUrl) openExternalUrl(res.manageUrl);
        render();
      });
    });
  }

  function render() {
    renderStatusPill();
    renderSidebarJunoHistory();
    const body = document.getElementById('bc-body');
    if (!body) return;
    body.innerHTML = '';
    const pane = document.createElement('div');
    pane.className = 'bc-view-pane' + (state.slideDir > 0 ? ' slide-left' : (state.slideDir < 0 ? ' slide-right' : ''));
    state.slideDir = 0;
    if (state.tab === 'sources') renderSourcesView(pane);
    else if (state.tab === 'history') renderHistoryView(pane);
    else if (state.tab === 'reminders') renderRemindersView(pane);
    else if (state.tab === 'schedule') renderScheduleView(pane);
    else if (state.tab === 'learnings') renderLearningsView(pane);
    else renderChatView(pane, body);
    body.appendChild(pane);
    bindDynamicBodyEvents(body);
    if (state.tab === 'chat') body.scrollTop = body.scrollHeight;
  }

  function closePopups() {
    state.micMenuOpen = false;
    state.plusMenuOpen = false;
    const mp = document.getElementById('bc-mic-popover');
    if (mp) mp.style.display = 'none';
    const ap = document.getElementById('bc-attach-popover');
    if (ap) ap.style.display = 'none';
  }

  function renderAttachmentsStrip() {
    const strip = document.getElementById('bc-att-strip');
    if (!strip) return;
    if (!state.attachments.length) {
      strip.style.display = 'none';
      strip.innerHTML = '';
      return;
    }
    strip.style.display = 'flex';
    strip.innerHTML = state.attachments.map((a, idx) =>
      '<span class="bc-att-chip" title="' + esc(a.name) + '">' +
        '<span class="bc-att-chip-name">' + esc(a.name) + '</span>' +
        '<button class="bc-att-chip-x" data-bc-rm-att="' + idx + '" type="button" aria-label="Remove">×</button>' +
      '</span>'
    ).join('');
    strip.querySelectorAll('[data-bc-rm-att]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = Number(btn.getAttribute('data-bc-rm-att'));
        state.attachments.splice(i, 1);
        renderAttachmentsStrip();
      });
    });
  }

  function addJunoAttachments(list) {
    if (!Array.isArray(list) || !list.length) return;
    for (const item of list) {
      if (!item || !item.name) continue;
      state.attachments.push({
        name: String(item.name).slice(0, 80),
        mime: String(item.mime || ''),
        base64: item.base64 ? String(item.base64) : '',
        text: item.text ? String(item.text).slice(0, 8000) : ''
      });
    }
    state.attachments = state.attachments.slice(0, 6);
    renderAttachmentsStrip();
  }

  function handleBrowserFiles(fileList) {
    if (!fileList || !fileList.length) return;
    Array.from(fileList).slice(0, 6).forEach((file) => {
      const reader = new FileReader();
      if (/^image\//i.test(file.type) || /\.pdf$/i.test(file.name)) {
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
          addJunoAttachments([{ name: file.name, mime: file.type || 'application/octet-stream', base64: b64 }]);
        };
        reader.readAsDataURL(file);
      } else {
        reader.onload = () => {
          addJunoAttachments([{ name: file.name, mime: file.type || 'text/plain', text: String(reader.result || '').slice(0, 8000) }]);
        };
        reader.readAsText(file);
      }
    });
  }

  async function pickJunoFiles(defaultPath) {
    const root = getRootApi();
    if (root && root.pickFiles && !isAndroid()) {
      try {
        const res = await root.pickFiles(defaultPath ? { defaultPath } : {});
        addJunoAttachments(res);
      } catch (_) {}
      return;
    }
    const fi = document.getElementById('bc-mobile-file-input');
    if (fi) fi.click();
  }

  async function pickJunoFolder() {
    const root = getRootApi();
    if (root && root.pickFolderAttachment && !isAndroid()) {
      try {
        const item = await root.pickFolderAttachment();
        if (item) addJunoAttachments([item]);
      } catch (_) {}
      return;
    }
    const fi = document.getElementById('bc-mobile-file-input');
    if (fi) fi.click();
  }

  async function pickJunoScreenshotOrPhoto() {
    const root = getRootApi();
    if (root && root.captureScreenAttachment && !isAndroid()) {
      try {
        const shot = await root.captureScreenAttachment();
        if (shot) addJunoAttachments([shot]);
      } catch (_) {}
      return;
    }
    const cam = document.getElementById('bc-mobile-cam-input');
    if (cam) cam.click();
  }

  async function populatePlusDrives() {
    const grid = document.getElementById('bc-drives-grid');
    if (!grid) return;
    const root = getRootApi();
    if (!root || !root.listDrives || isAndroid()) {
      grid.innerHTML =
        '<button class="bc-drive-pill" id="bc-mob-drive-files" type="button"><span style="font-size:14px;">📂</span><span class="bc-attach-text"><span class="bc-attach-title">Phone Storage</span><span class="bc-attach-sub">Photos &amp; docs</span></span></button>' +
        '<button class="bc-drive-pill" id="bc-mob-drive-wa" type="button"><span style="font-size:14px;">💬</span><span class="bc-attach-text"><span class="bc-attach-title">WhatsApp</span><span class="bc-attach-sub">Open &amp; pair</span></span></button>';
      const mf = grid.querySelector('#bc-mob-drive-files');
      const mw = grid.querySelector('#bc-mob-drive-wa');
      if (mf) mf.addEventListener('click', () => { closePopups(); pickJunoFiles(); });
      if (mw) mw.addEventListener('click', () => {
        closePopups();
        const api = getApi();
        if (api && api.openWhatsApp) api.openWhatsApp().catch(() => {});
      });
      return;
    }
    grid.innerHTML = '<div style="grid-column:span 2;font-size:12px;color:#9ca3af;padding:4px;">Loading drives…</div>';
    try {
      const res = await root.listDrives();
      const all = [
        ...(Array.isArray(res && res.drives) ? res.drives : []),
        ...(Array.isArray(res && res.places) ? res.places : [])
      ];
      if (!all.length) {
        grid.innerHTML = '<div style="grid-column:span 2;font-size:12px;color:#9ca3af;padding:4px;">No drives found.</div>';
        return;
      }
      grid.innerHTML = all.slice(0, 6).map((item, idx) => {
        const ic = item.kind === 'drive' ? '💽' : (item.kind === 'cloud' ? '☁️' : '📂');
        return '<button class="bc-drive-pill" data-bc-drv-idx="' + idx + '" type="button" title="' + esc(item.path || item.label) + '">' +
          '<span style="font-size:14px;flex-shrink:0;">' + ic + '</span>' +
          '<span class="bc-attach-text"><span class="bc-attach-title">' + esc(item.label) + '</span>' +
          '<span class="bc-attach-sub">' + esc(item.sub || item.path || '') + '</span></span>' +
        '</button>';
      }).join('');
      grid.querySelectorAll('[data-bc-drv-idx]').forEach((b) => {
        const item = all[Number(b.getAttribute('data-bc-drv-idx'))];
        b.addEventListener('click', () => { closePopups(); pickJunoFiles(item && item.path); });
      });
    } catch (_) {
      grid.innerHTML = '<div style="grid-column:span 2;font-size:12px;color:#9ca3af;padding:4px;">Could not load drives.</div>';
    }
  }

  function togglePlusPopover() {
    const pop = document.getElementById('bc-attach-popover');
    if (!pop) return;
    if (state.micMenuOpen) {
      state.micMenuOpen = false;
      const mp = document.getElementById('bc-mic-popover');
      if (mp) mp.style.display = 'none';
    }
    state.plusMenuOpen = !state.plusMenuOpen;
    pop.style.display = state.plusMenuOpen ? 'block' : 'none';
    if (state.plusMenuOpen) populatePlusDrives();
  }

  async function runScan() {
    const api = getApi();
    if (!api || !api.scan) return;
    state.sending = true;
    state.liveStatus = 'Checking sources…';
    if (state.tab !== 'chat') setTab('chat');
    else render();
    try {
      const res = await api.scan({ notify: true });
      if (res && res.status) state.data = res.status;
      else if (api.status) state.data = await api.status();
    } finally {
      state.sending = false;
      state.liveStatus = '';
      updateUnreadBadges((state.data && state.data.unreadCount) || 0);
      render();
    }
  }

  async function sendText(txt, attachments) {
    const clean = String(txt || '').trim();
    const atts = Array.isArray(attachments) ? attachments : [];
    if ((!clean && !atts.length) || state.sending) return;
    const api = getApi();
    if (!api || !api.sendMessage) return;
    state.sending = true;
    state.liveStatus = 'Working…';
    render();
    try {
      const res = await api.sendMessage({ text: clean, attachments: atts });
      if (res && res.status) state.data = res.status;
      else if (api.status) state.data = await api.status();
    } finally {
      state.sending = false;
      state.liveStatus = '';
      render();
    }
  }

  function sendCurrentInput() {
    const inp = document.getElementById('bc-input');
    if (!inp) return;
    const txt = inp.value.trim();
    const atts = state.attachments.slice();
    if (!txt && !atts.length) return;
    inp.value = '';
    inp.style.height = 'auto';
    state.attachments = [];
    renderAttachmentsStrip();
    closePopups();
    sendText(txt, atts);
  }

  async function toggleMicPopover() {
    const pop = document.getElementById('bc-mic-popover');
    if (!pop) return;
    if (state.micMenuOpen) {
      state.micMenuOpen = false;
      pop.style.display = 'none';
      return;
    }
    state.micMenuOpen = true;
    pop.style.display = 'block';
    pop.innerHTML = '<div class="bc-mic-pop-title">Microphone Input</div><div style="font-size:12px;color:#a1a1aa;padding:6px;">Scanning microphones…</div>';
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
        pop.innerHTML = '<div class="bc-mic-pop-title">Microphone Input</div><div style="font-size:12px;color:#a1a1aa;padding:6px;">Default system microphone active.</div>';
        return;
      }
      const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
      if (!list.length) {
        pop.innerHTML = '<div class="bc-mic-pop-title">Microphone Input</div><div style="font-size:12px;color:#a1a1aa;padding:6px;">No microphone detected.</div>';
        return;
      }
      pop.innerHTML = '<div class="bc-mic-pop-title">Microphone Input</div>' + list.map((d, i) => {
        const label = d.label || ('Microphone ' + (i + 1));
        const sel = state.selectedMicId === d.deviceId || (!state.selectedMicId && i === 0);
        return '<button class="bc-mic-item ' + (sel ? 'selected' : '') + '" data-bc-mic-id="' + esc(d.deviceId) + '" type="button">' + esc(label) + '</button>';
      }).join('');
      pop.querySelectorAll('[data-bc-mic-id]').forEach((b) => {
        b.addEventListener('click', () => {
          state.selectedMicId = b.getAttribute('data-bc-mic-id') || '';
          state.micMenuOpen = false;
          pop.style.display = 'none';
        });
      });
    } catch (_) {
      pop.innerHTML = '<div class="bc-mic-pop-title">Microphone Input</div><div style="font-size:12px;color:#a1a1aa;padding:6px;">Could not list microphones.</div>';
    }
  }

  function toggleVoiceInput() {
    const btn = document.getElementById('bc-mic-btn');
    const inp = document.getElementById('bc-input');
    if (!inp || !btn) return;
    const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Rec) return;
    if (state.micOn && state.micRec) {
      try { state.micRec.stop(); } catch (_) {}
      state.micOn = false;
      btn.classList.remove('mic-on');
      return;
    }
    try {
      const r = new Rec();
      r.interimResults = true;
      r.onresult = (ev) => {
        let out = '';
        for (let i = 0; i < ev.results.length; i++) out += ev.results[i][0].transcript;
        inp.value = out;
        inp.style.height = 'auto';
        inp.style.height = Math.min(120, inp.scrollHeight) + 'px';
      };
      r.onend = () => { state.micOn = false; btn.classList.remove('mic-on'); };
      r.onerror = () => { state.micOn = false; btn.classList.remove('mic-on'); };
      state.micRec = r;
      state.micOn = true;
      btn.classList.add('mic-on');
      r.start();
    } catch (_) {}
  }

  window.__refreshBriefChatBadge = async function () {
    const api = getApi();
    if (!api || !api.status) return;
    try {
      const st = await api.status();
      if (st) {
        state.data = st;
        updateUnreadBadges(st.unreadCount || 0);
        renderSidebarJunoHistory();
        // Proactively scan on Android/Desktop if paired & stale (> 5 min) so Juno messages you without you asking!
        if (st.hasConnectedSource && !st.scanning && (!st.lastScanAt || Date.now() - Number(st.lastScanAt) > 300000)) {
          if (api.scan) api.scan({ notify: true }).catch(() => {});
        }
      }
    } catch (_) {}
  };

  window.__openBriefChat = async function () {
    ensureMounted();
    const stage = document.getElementById('main-area');
    if (stage) {
      stage.classList.remove('mc-screen-open');
      stage.classList.add('briefchat-open');
    }
    ['sidebar-briefchat-btn', 'claude-briefchat-btn', 'phone-tab-briefchat'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.classList.add('active');
    });
    const mcBtn = document.getElementById('sidebar-minecraft-btn');
    if (mcBtn) mcBtn.classList.remove('active');
    state.open = true;
    setClawdGif('idle');
    scheduleRandomFootball();
    const api = getApi();
    if (api && api.status) {
      try {
        state.data = await api.status();
        updateUnreadBadges((state.data && state.data.unreadCount) || 0);
      } catch (_) {}
    }
    setTab('chat');
  };

  window.__closeBriefChat = function () {
    clearFootballTimers();
    stopActiveTypewriter();
    const stage = document.getElementById('main-area');
    if (stage && stage.classList.contains('briefchat-open')) {
      stage.classList.add('briefchat-closing');
      setTimeout(() => {
        stage.classList.remove('briefchat-open', 'briefchat-closing');
      }, 220);
    }
    ['sidebar-briefchat-btn', 'claude-briefchat-btn', 'phone-tab-briefchat'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.classList.remove('active');
    });
    state.open = false;
  };

  // Close Juno AI cleanly when user clicks other left-rail quick buttons
  ['new-chat-btn', 'rail-brand-btn', 'sidebar-minecraft-btn'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', () => { if (state.open) window.__closeBriefChat(); });
  });

  setTimeout(() => { window.__refreshBriefChatBadge(); }, 1800);
})();
