/* Brief Chat — Proactive Reminders, Real Multi-Source Pairing & Fast Messenger UI */
(function () {
  'use strict';

  const FLAKE_SVG = '<svg class="bc-status-flake" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v20M3.34 7l17.32 10M20.66 7L3.34 17M9.6 4.4L12 6.8l2.4-2.4M9.6 19.6L12 17.2l2.4 2.4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';

  const MASCOT_SVG =
    '<svg viewBox="0 0 64 64" width="54" height="54" aria-hidden="true">' +
    '<ellipse cx="32" cy="36" rx="19" ry="20" fill="#f3ebe1"/>' +
    '<path d="M12 31a20 20 0 0 1 40 0" fill="none" stroke="#94a3b8" stroke-width="4" stroke-linecap="round"/>' +
    '<rect x="8" y="29" width="7" height="14" rx="3.5" fill="#0a84ff"/>' +
    '<rect x="49" y="29" width="7" height="14" rx="3.5" fill="#0a84ff"/>' +
    '<ellipse cx="32" cy="33" rx="12" ry="9" fill="#fde9d9"/>' +
    '<circle cx="27" cy="32" r="2.1" fill="#18181b"/>' +
    '<circle cx="37" cy="32" r="2.1" fill="#18181b"/>' +
    '<path d="M29 37q3 2.6 6 0" fill="none" stroke="#18181b" stroke-width="1.9" stroke-linecap="round"/>' +
    '<rect x="20" y="45" width="24" height="11" rx="2.5" fill="#cbd5e1" stroke="#475569" stroke-width="1.2"/>' +
    '<circle cx="32" cy="50.5" r="2" fill="#0a84ff"/>' +
    '</svg>';

  const ICONS = {
    gmail: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none"><rect x="2" y="4" width="20" height="16" rx="3" stroke="#ea4335" stroke-width="2"/><path d="M3 6l9 7 9-7" stroke="#ea4335" stroke-width="2" stroke-linejoin="round"/></svg>',
    googleCalendar: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none"><rect x="3" y="4" width="18" height="17" rx="3" fill="#2563eb"/><rect x="3" y="4" width="18" height="5" rx="2" fill="#60a5fa"/><text x="12" y="17.5" text-anchor="middle" fill="#fff" font-size="9" font-weight="800">31</text></svg>',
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
    tab: 'chat', // 'chat' | 'reminders' | 'schedule' | 'learnings' | 'sources'
    data: null,
    liveStatus: '',
    sending: false,
    micRec: null,
    micOn: false
  };

  function getApi() {
    const root = window.briefAPI || window.locallyAPI;
    return root && root.briefChat ? root.briefChat : null;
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

  function ensureMounted() {
    const screen = document.getElementById('brief-chat-screen');
    if (!screen || state.mounted) return screen;
    state.mounted = true;
    screen.innerHTML =
      '<div class="bc-header">' +
        '<button class="bc-pill-btn" id="bc-sources-btn" type="button">Sources</button>' +
        '<div class="bc-mascot-wrap">' +
          '<div class="bc-mascot-avatar" id="bc-mascot-avatar">' + MASCOT_SVG + '</div>' +
          '<div class="bc-status-pill">' +
            '<div class="bc-status-name">Brief</div>' +
            '<div class="bc-status-sub" id="bc-status-sub">Ready</div>' +
          '</div>' +
        '</div>' +
        '<button class="bc-pill-btn" id="bc-close-btn" type="button" aria-label="Close Brief Chat">Done</button>' +
      '</div>' +
      '<div class="bc-body" id="bc-body"></div>' +
      '<button class="bc-chat-fab" id="bc-chat-fab" type="button" title="Open Brief Chat" style="display:none;">' + ICONS.bubble + '</button>' +
      '<div class="bc-composer-area" id="bc-composer-area">' +
        '<div class="bc-composer">' +
          '<button class="bc-round-btn" id="bc-plus-btn" type="button" title="Connect source">+</button>' +
          '<input class="bc-composer-input" id="bc-input" type="text" placeholder="Message Brief Chat…" autocomplete="off" />' +
          '<button class="bc-round-btn" id="bc-mic-btn" type="button" title="Voice input">' +
            '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4M8 21h8"/></svg>' +
          '</button>' +
          '<button class="bc-round-btn send" id="bc-send-btn" type="button" title="Send">' +
            '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>' +
          '</button>' +
        '</div>' +
      '</div>' +
      '<nav class="bc-dock" aria-label="Brief Chat Tabs">' +
        '<button class="bc-dock-btn" data-bc-tab="reminders" type="button" title="Reminders">' +
          '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>' +
        '</button>' +
        '<button class="bc-dock-btn" data-bc-tab="schedule" type="button" title="Appointments">' +
          '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>' +
        '</button>' +
        '<button class="bc-dock-btn" data-bc-tab="learnings" type="button" title="What Brief Learned">' +
          '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.7.5 1 1.3 1 2.1V17h6v-.2c0-.8.3-1.6 1-2.1A7 7 0 0 0 12 2z"/></svg>' +
        '</button>' +
        '<button class="bc-dock-btn" data-bc-tab="sources" type="button" title="Sources">' +
          '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="2"/><line x1="8" y1="8" x2="16" y2="8"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="8" y1="16" x2="12" y2="16"/></svg>' +
        '</button>' +
        '<button class="bc-dock-btn active" id="bc-tab-chat" data-bc-tab="chat" type="button" title="Brief Chat">' + ICONS.bubble + '</button>' +
      '</nav>';

    screen.querySelector('#bc-sources-btn').addEventListener('click', () => setTab('sources'));
    screen.querySelector('#bc-close-btn').addEventListener('click', () => window.__closeBriefChat());
    screen.querySelector('#bc-plus-btn').addEventListener('click', () => setTab('sources'));
    screen.querySelector('#bc-chat-fab').addEventListener('click', () => setTab('chat'));
    screen.querySelectorAll('[data-bc-tab]').forEach((btn) => {
      btn.addEventListener('click', () => setTab(btn.getAttribute('data-bc-tab')));
    });
    const inp = screen.querySelector('#bc-input');
    screen.querySelector('#bc-send-btn').addEventListener('click', () => sendCurrentInput());
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendCurrentInput();
      }
    });
    screen.querySelector('#bc-mic-btn').addEventListener('click', toggleVoiceInput);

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
    const av = document.getElementById('bc-mascot-avatar');
    if (!sub || !av) return;
    const busy = !!(state.liveStatus || state.sending || (state.data && state.data.scanning));
    av.classList.toggle('is-busy', busy);
    if (busy) {
      sub.innerHTML = FLAKE_SVG + '<span>' + esc(state.liveStatus || 'Checking…') + '</span>';
    } else if (state.data && state.data.hasConnectedSource) {
      sub.textContent = 'Connected · Ready';
    } else {
      sub.textContent = 'Connect sources';
    }
  }

  function setTab(tab) {
    state.tab = tab || 'chat';
    const screen = document.getElementById('brief-chat-screen');
    if (screen) {
      screen.querySelectorAll('[data-bc-tab]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-bc-tab') === state.tab);
      });
      const fab = screen.querySelector('#bc-chat-fab');
      const comp = screen.querySelector('#bc-composer-area');
      if (fab) fab.style.display = state.tab === 'chat' ? 'none' : 'inline-flex';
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
    const isPhoneSync = sourceKey === 'phoneSync';
    const calTitle = (state.data && state.data.isSamsung) ? 'Samsung & Google Calendar' : 'Google Calendar';
    const metaMap = {
      gmail: { title: 'Gmail', sub: 'Read-only appointment & reminder scanning', icon: ICONS.gmail },
      googleCalendar: { title: calTitle, sub: 'Manage calendar events & upcoming schedules', icon: ICONS.googleCalendar },
      sms: { title: 'SMS Messages', sub: 'Detect clinic, bank & delivery reminders from your inbox', icon: ICONS.sms },
      notifications: { title: 'WhatsApp & Messenger Alerts', sub: 'Read message alerts strictly on your phone to spot dates & occasions', icon: ICONS.notifications },
      whatsappExport: { title: 'WhatsApp Chat Export (.txt)', sub: 'Import exported WhatsApp chats directly from this computer', icon: ICONS.whatsappExport },
      localFiles: { title: 'Local Files & .ics Calendars', sub: 'Scan only the files or folders you explicitly choose', icon: ICONS.localFiles },
      phoneSync: { title: isAndroid() ? 'Sync This Phone to PC' : 'Pair Your Android Phone', sub: 'Send real SMS, WhatsApp alerts & Calendar over private Wi-Fi LAN', icon: ICONS.phoneSync }
    };
    const meta = metaMap[sourceKey] || metaMap.gmail;
    const syncInfo = (state.data && state.data.phoneSyncInfo) || {};

    let extraFieldsHtml = '';
    if (isGmail) {
      extraFieldsHtml =
        '<div id="bc-imap-fields" style="display:none;margin-bottom:10px;">' +
        '<input class="bc-sheet-field" id="bc-imap-email" type="email" placeholder="yourname@gmail.com" />' +
        '<input class="bc-sheet-field" id="bc-imap-pass" type="password" placeholder="16-char Google App Password" />' +
        '</div>';
    } else if (isCal && !isAndroid()) {
      extraFieldsHtml =
        '<div id="bc-ics-fields" style="display:none;margin-bottom:10px;">' +
        '<input class="bc-sheet-field" id="bc-ics-url" type="url" placeholder="https://calendar.google.com/calendar/ical/.../basic.ics" />' +
        '</div>';
    } else if (isPhoneSync && isAndroid()) {
      extraFieldsHtml =
        '<input class="bc-sheet-field" id="bc-sync-url" type="url" placeholder="http://192.168.1.10:19139" />' +
        '<input class="bc-sheet-field" id="bc-sync-pin" type="text" placeholder="6-digit pairing PIN from PC Brief Chat" />';
    } else if (isPhoneSync && !isAndroid()) {
      extraFieldsHtml =
        '<div class="bc-section-card" style="margin-bottom:12px;background:#111113;">' +
        '<div class="bc-src-sub">On your Android phone, open <strong>Brief → Brief Chat → Sources → Sync This Phone to PC</strong> and enter:</div>' +
        '<div style="font-family:Consolas,monospace;font-size:13px;color:#93c5fd;">URL: ' + esc(syncInfo.url || 'http://127.0.0.1:19139') + '</div>' +
        '<div style="font-family:Consolas,monospace;font-size:15px;color:#6ee7b7;font-weight:800;">PIN: ' + esc(syncInfo.pin || '------') + '</div>' +
        '</div>';
    }

    const ov = document.createElement('div');
    ov.className = 'bc-consent-overlay';
    ov.id = 'bc-consent-overlay';
    ov.innerHTML =
      '<div class="bc-consent-sheet" role="dialog" aria-modal="true">' +
        '<div class="bc-sheet-handle"></div>' +
        '<div class="bc-sheet-hero">' +
          '<div class="bc-src-icon" style="width:52px;height:52px;border-radius:16px;">' + meta.icon + '</div>' +
          '<div class="bc-sheet-title">' + esc(meta.title) + '</div>' +
          '<div class="bc-sheet-sub">' + esc(meta.sub) + '</div>' +
        '</div>' +
        '<div class="bc-sheet-bullets">' +
          '<div class="bc-sheet-bullet"><span class="bc-sheet-bullet-ico"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M12 20V10M18 20V4M6 20v-4"/></svg></span><div><div class="bc-sheet-bullet-title">Stay ahead with ' + esc(meta.title) + '</div><div class="bc-sheet-bullet-desc">Brief reads real upcoming dates, appointments, birthdays, weddings, and special occasions automatically using a hidden lightweight scanner.</div></div></div>' +
          '<div class="bc-sheet-bullet"><span class="bc-sheet-bullet-ico"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/></svg></span><div><div class="bc-sheet-bullet-title">You decide what Brief can do</div><div class="bc-sheet-bullet-desc">By default, Brief asks before adding any calendar event. You can disconnect this source at any time from Sources.</div></div></div>' +
          '<div class="bc-sheet-bullet"><span class="bc-sheet-bullet-ico"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg></span><div><div class="bc-sheet-bullet-title">Private on your device</div><div class="bc-sheet-bullet-desc">Credentials and synced notes stay encrypted inside Brief on your own device and are never shared with third-party trackers.</div></div></div>' +
        '</div>' +
        '<div class="bc-sheet-privacy">Information used by Brief Chat is processed locally with your own configured API key strictly to remind you of real events and answer your questions. Always review important appointments carefully.</div>' +
        extraFieldsHtml +
        '<div class="bc-sheet-error" id="bc-sheet-err" style="display:none;"></div>' +
        '<button class="bc-sheet-cta" id="bc-sheet-connect" type="button">' + (isPhoneSync && !isAndroid() ? 'Done' : 'Connect') + '</button>' +
        (isGmail ? '<button class="bc-sheet-cancel" id="bc-sheet-alt" type="button">Use Gmail App Password (Direct IMAP)</button>' : '') +
        (isCal && !isAndroid() ? '<button class="bc-sheet-cancel" id="bc-sheet-alt" type="button">Use Private .ics Calendar URL</button>' : '') +
        '<button class="bc-sheet-cancel" id="bc-sheet-close" type="button">Cancel</button>' +
      '</div>';
    document.body.appendChild(ov);

    const errEl = ov.querySelector('#bc-sheet-err');
    const showErr = (m) => { errEl.textContent = m; errEl.style.display = 'block'; };
    ov.addEventListener('click', (e) => { if (e.target === ov) ov.remove(); });
    ov.querySelector('#bc-sheet-close').addEventListener('click', () => ov.remove());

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

    ov.querySelector('#bc-sheet-connect').addEventListener('click', async () => {
      const api = getApi();
      if (!api) return showErr('Brief Chat bridge unavailable.');
      if (isPhoneSync && !isAndroid()) { ov.remove(); return; }
      const btn = ov.querySelector('#bc-sheet-connect');
      btn.disabled = true;
      btn.textContent = 'Connecting…';
      try {
        let res;
        if (isPhoneSync && isAndroid()) {
          const url = ov.querySelector('#bc-sync-url').value.trim();
          const pin = ov.querySelector('#bc-sync-pin').value.trim();
          res = await api.syncToPc({ url, pin });
        } else if (isGmail && (altOpen || isAndroid())) {
          const box = ov.querySelector('#bc-imap-fields');
          if (box && box.style.display === 'none') {
            box.style.display = 'block';
            btn.disabled = false;
            btn.textContent = 'Connect';
            return;
          }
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
          res = await api.connectSource({ source: sourceKey });
        }
        if (res && res.needsOAuthOrImap) {
          const box = ov.querySelector(isGmail ? '#bc-imap-fields' : '#bc-ics-fields');
          if (box) box.style.display = 'block';
          if (altBtn) altBtn.style.display = 'none';
          altOpen = true;
          showErr(res.error || 'Enter direct credentials above.');
          btn.disabled = false;
          btn.textContent = 'Connect';
          return;
        }
        if (res && res.canceled) { ov.remove(); return; }
        if (!res || res.ok === false) {
          showErr((res && res.error) || 'Could not connect.');
          btn.disabled = false;
          btn.textContent = 'Connect';
          return;
        }
        if (res.status) state.data = res.status;
        ov.remove();
        setTab('chat');
      } catch (e) {
        showErr(e.message || String(e));
        btn.disabled = false;
        btn.textContent = 'Connect';
      }
    });
  }

  function renderChatView(body) {
    const msgs = (state.data && state.data.messages) || [];
    const hasSrc = !!(state.data && state.data.hasConnectedSource);
    if (!msgs.length) {
      const welcome = document.createElement('div');
      welcome.className = 'bc-msg-row assistant';
      const bub = document.createElement('div');
      bub.className = 'bc-bubble assistant';
      bub.innerHTML =
        '<strong>Hi! I’m Brief Chat.</strong>\n' +
        'Connect your real Gmail, Calendar, WhatsApp/SMS, or files and I’ll keep an eye out for upcoming dental, hospital, birthday, wedding, or funeral reminders — and open Google Maps silently whenever you need directions.' +
        '<div class="bc-quick-list">' +
          '<button class="bc-quick-btn" data-bc-connect="gmail" type="button">Connect Gmail</button>' +
          '<button class="bc-quick-btn" data-bc-connect="googleCalendar" type="button">' + (isAndroid() && state.data && state.data.isSamsung ? 'Connect Samsung & Google Calendar' : 'Connect Google Calendar') + '</button>' +
          (isAndroid()
            ? '<button class="bc-quick-btn" data-bc-connect="notifications" type="button">Connect WhatsApp & Messenger</button>'
            : '<button class="bc-quick-btn" data-bc-connect="phoneSync" type="button">Pair Android Phone (SMS & WhatsApp)</button>') +
          (hasSrc ? '<button class="bc-quick-btn" data-bc-action="scan_now" type="button">Scan connected sources now</button>' : '') +
        '</div>';
      welcome.appendChild(bub);
      body.appendChild(welcome);
    }

    for (const m of msgs) {
      const row = document.createElement('div');
      row.className = 'bc-msg-row ' + (m.role === 'user' ? 'user' : 'assistant');
      const bub = document.createElement('div');
      bub.className = 'bc-bubble ' + (m.role === 'user' ? 'user' : 'assistant');
      let html = formatRich(m.text || '');
      if (Array.isArray(m.learningsCard) && m.learningsCard.length) {
        html += '<ul class="bc-learn-list">' + m.learningsCard.map((l) => '<li>' + esc(typeof l === 'string' ? l : l.text) + '</li>').join('') + '</ul>';
      }
      if (m.mapsAction && m.mapsAction.destination) {
        html += '<div class="bc-action-card"><div class="bc-action-meta">Route ready: <strong>' + esc(m.mapsAction.label || m.mapsAction.destination) + '</strong></div><button class="bc-action-btn" data-bc-maps="' + esc(m.mapsAction.destination) + '" type="button">Open Google Maps</button></div>';
      }
      if (m.addEventAction && m.addEventAction.summary) {
        html += '<div class="bc-action-card"><div class="bc-action-meta">Add event: <strong>' + esc(m.addEventAction.summary) + '</strong></div><button class="bc-action-btn" data-bc-addevent=\'' + esc(JSON.stringify(m.addEventAction)) + '\' type="button">Add to Calendar</button></div>';
      }
      if (Array.isArray(m.quickActions) && m.quickActions.length) {
        html += '<div class="bc-quick-list">' + m.quickActions.map((qa) => '<button class="bc-quick-btn" data-bc-action="' + esc(qa.id) + '" type="button">' + esc(qa.label) + '</button>').join('') + '</div>';
      }
      bub.innerHTML = html;
      row.appendChild(bub);
      body.appendChild(row);
    }

    if (state.sending) {
      const trow = document.createElement('div');
      trow.className = 'bc-msg-row assistant';
      trow.innerHTML = '<div class="bc-bubble assistant"><span class="bc-typing-dots"><span></span><span></span><span></span></span></div>';
      body.appendChild(trow);
    }
    body.scrollTop = body.scrollHeight;
  }

  function renderSourcesView(body) {
    const src = (state.data && state.data.sources) || {};
    const defs = isAndroid()
      ? [
          { key: 'gmail', title: 'Gmail', sub: src.gmail && src.gmail.connected ? ('Connected · ' + (src.gmail.label || '')) : 'Real TLS IMAP read-only inbox check' },
          { key: 'googleCalendar', title: state.data && state.data.isSamsung ? 'Samsung & Google Calendar' : 'Google Calendar', sub: src.googleCalendar && src.googleCalendar.connected ? 'Connected via device calendar' : 'Real CalendarContract events & reminders' },
          { key: 'notifications', title: 'WhatsApp & Messenger', sub: src.notifications && src.notifications.connected ? ('Connected · ' + (src.notifications.itemCount || 0) + ' alerts saved') : 'Real on-device Notification Listener' },
          { key: 'sms', title: 'SMS Messages', sub: src.sms && src.sms.connected ? ('Connected · ' + (src.sms.itemCount || 0) + ' SMS read') : 'Real SMS inbox appointment detection' },
          { key: 'phoneSync', title: 'Sync This Phone to PC', sub: 'Push real SMS, alerts & calendar to your PC over Wi-Fi' }
        ]
      : [
          { key: 'gmail', title: 'Gmail', sub: src.gmail && src.gmail.connected ? ('Connected · ' + (src.gmail.label || '')) : 'Google OAuth2 or Gmail App Password (IMAP)' },
          { key: 'googleCalendar', title: 'Google Calendar', sub: src.googleCalendar && src.googleCalendar.connected ? ('Connected · ' + (src.googleCalendar.label || '')) : 'Google OAuth2 or private .ics feed' },
          { key: 'phoneSync', title: 'Pair Android Phone (SMS, WhatsApp & Samsung Cal)', sub: src.phoneSync && src.phoneSync.connected ? ('Paired with ' + (src.phoneSync.deviceName || 'Android Phone')) : 'Private Wi-Fi LAN sync with 6-digit PIN' },
          { key: 'whatsappExport', title: 'WhatsApp Export (.txt)', sub: src.whatsappExport && src.whatsappExport.connected ? ('Connected · ' + (src.whatsappExport.msgCount || 0) + ' messages') : 'Import exported WhatsApp chats directly' },
          { key: 'localFiles', title: 'Local Files & .ics Calendars', sub: src.localFiles && src.localFiles.connected ? ('Connected · ' + (src.localFiles.fileCount || 0) + ' files') : 'Pick local .txt, .md, .eml, .csv, or .ics files' }
        ];

    const topBar = document.createElement('div');
    topBar.className = 'bc-section-card';
    topBar.innerHTML =
      '<div class="bc-src-row"><div><div class="bc-src-title">Your Connected Sources</div><div class="bc-src-sub">Real data only — zero simulation. Hidden scanner: <strong>gemini-3.5-flash-lite</strong></div></div>' +
      '<button class="bc-src-btn primary" id="bc-scan-all-btn" type="button">Scan Now</button></div>';
    body.appendChild(topBar);
    topBar.querySelector('#bc-scan-all-btn').addEventListener('click', runScan);

    for (const d of defs) {
      const info = src[d.key] || {};
      const connected = !!info.connected;
      const card = document.createElement('div');
      card.className = 'bc-section-card';
      card.innerHTML =
        '<div class="bc-src-row">' +
          '<div class="bc-src-left"><span class="bc-src-icon">' + (ICONS[d.key] || ICONS.localFiles) + '</span>' +
          '<div><div class="bc-src-title">' + esc(d.title) + '</div><div class="bc-src-sub">' + esc(d.sub) + '</div></div></div>' +
          '<button class="bc-src-btn ' + (connected ? 'connected' : 'primary') + '" type="button" data-bc-src-btn="' + esc(d.key) + '">' + (connected ? 'Connected' : 'Connect') + '</button>' +
        '</div>';
      card.querySelector('[data-bc-src-btn]').addEventListener('click', () => {
        if (connected && d.key !== 'phoneSync' && !(isAndroid() && (d.key === 'sms' || d.key === 'googleCalendar' || d.key === 'notifications'))) {
          const api = getApi();
          if (api && api.disconnectSource) api.disconnectSource(d.key).then((s) => { state.data = s; render(); });
        } else {
          openConsentSheet(d.key);
        }
      });
      body.appendChild(card);
    }
  }

  function renderRemindersView(body) {
    const rems = (state.data && state.data.reminders) || [];
    if (!rems.length) {
      body.innerHTML = '<div class="bc-empty-state">No upcoming reminders detected yet.<br>Connect Gmail, Calendar, WhatsApp/SMS, or files in <strong>Sources</strong> and run a real scan.</div>';
      return;
    }
    for (const r of rems) {
      const card = document.createElement('div');
      card.className = 'bc-section-card';
      card.innerHTML =
        '<div class="bc-src-title">' + esc(r.title) + '</div>' +
        '<div class="bc-src-sub">' + esc([r.dateLabel, r.timeLabel, r.source].filter(Boolean).join(' · ')) + '</div>' +
        '<div style="font-size:13.5px;color:#e4e4e7;">' + esc(r.friendlyMessage) + '</div>' +
        (r.location ? '<div><button class="bc-action-btn" data-bc-maps="' + esc(r.location) + '" type="button">Route in Google Maps</button></div>' : '');
      body.appendChild(card);
    }
  }

  function renderScheduleView(body) {
    const appts = (state.data && state.data.appointments) || [];
    if (!appts.length) {
      body.innerHTML = '<div class="bc-empty-state">No calendar events loaded yet.<br>Connect <strong>Google Calendar</strong>, <strong>Samsung Calendar</strong>, or a real <code>.ics</code> feed to see upcoming appointments.</div>';
      return;
    }
    for (const e of appts) {
      const card = document.createElement('div');
      card.className = 'bc-section-card';
      card.innerHTML =
        '<div class="bc-src-title">' + esc(e.summary) + '</div>' +
        '<div class="bc-src-sub">' + esc([e.dateLabel, e.timeLabel, e.location].filter(Boolean).join(' · ')) + '</div>' +
        (e.location ? '<div><button class="bc-action-btn" data-bc-maps="' + esc(e.location) + '" type="button">Open Google Maps</button></div>' : '');
      body.appendChild(card);
    }
  }

  function renderLearningsView(body) {
    const lrns = (state.data && state.data.learnings) || [];
    if (!lrns.length) {
      body.innerHTML = '<div class="bc-empty-state">Nothing learned yet.<br>Once you connect a real source and scan, Brief lists factual notes it learned so you can review or remove any item.</div>';
      return;
    }
    for (const l of lrns) {
      const card = document.createElement('div');
      card.className = 'bc-section-card';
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
      body.appendChild(card);
    }
  }

  function bindDynamicBodyEvents(body) {
    body.querySelectorAll('[data-bc-connect]').forEach((b) => {
      b.addEventListener('click', () => openConsentSheet(b.getAttribute('data-bc-connect')));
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
  }

  function render() {
    renderStatusPill();
    const body = document.getElementById('bc-body');
    if (!body) return;
    body.innerHTML = '';
    if (state.tab === 'sources') renderSourcesView(body);
    else if (state.tab === 'reminders') renderRemindersView(body);
    else if (state.tab === 'schedule') renderScheduleView(body);
    else if (state.tab === 'learnings') renderLearningsView(body);
    else renderChatView(body);
    bindDynamicBodyEvents(body);
  }

  async function runScan() {
    const api = getApi();
    if (!api || !api.scan) return;
    state.liveStatus = 'Checking sources…';
    renderStatusPill();
    try {
      const res = await api.scan({ notify: true });
      if (res && res.status) state.data = res.status;
      else if (api.status) state.data = await api.status();
      if (res && res.error) state.liveStatus = res.error;
      else state.liveStatus = '';
    } catch (_) {
      state.liveStatus = '';
    }
    updateUnreadBadges((state.data && state.data.unreadCount) || 0);
    setTab('chat');
  }

  async function sendText(txt) {
    const clean = String(txt || '').trim();
    if (!clean || state.sending) return;
    const api = getApi();
    if (!api || !api.sendMessage) return;
    state.sending = true;
    state.liveStatus = 'Checking…';
    render();
    try {
      const res = await api.sendMessage({ text: clean });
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
    if (!txt) return;
    inp.value = '';
    sendText(txt);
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
    const stage = document.getElementById('main-area');
    if (stage) stage.classList.remove('briefchat-open');
    ['sidebar-briefchat-btn', 'claude-briefchat-btn', 'phone-tab-briefchat'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.classList.remove('active');
    });
    state.open = false;
  };

  setTimeout(() => { window.__refreshBriefChatBadge(); }, 1800);
})();
