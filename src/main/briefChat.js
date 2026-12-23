'use strict';
/**
 * Juno AI — Real Proactive Reminders, Multi-Source Pairing & Fast Messenger Assistant.
 * - ZERO simulation: every appointment, email, SMS, WhatsApp/Messenger note, and file item
 *   comes strictly from real connected sources (Google OAuth2 Gmail & Calendar, TLS IMAP,
 *   .ics feeds/files, user-picked local files & WhatsApp exports, or real Phone-to-PC LAN sync).
 * - Hidden background scanner: gemini-3.5-flash-lite (LOW effort, skipUsage: true).
 * - Interactive Q&A chat: gemini-3.7-flash (MEDIUM effort, fast capped thinking).
 * - Hidden Google Maps routing: opens Google Maps directly without Co-Work or cursor takeover.
 * - Credentials (OAuth tokens & IMAP App Password) are stored ONLY in encrypted KeyStore aux slots.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const tls = require('tls');
const crypto = require('crypto');

const BRIEF_CHAT_SCANNER_MODEL = 'gemini-3.5-flash-lite';
const BRIEF_CHAT_CONVO_MODEL = 'gemini-3.7-flash';
const GOOGLE_OAUTH_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.events'
].join(' ');
const AUX_GOOGLE_TOKENS = 'briefchat_google_tokens';
const AUX_GMAIL_IMAP = 'briefchat_gmail_imap';
const DEFAULT_SYNC_PORT = 19139;
const MAX_MESSAGES = 120;
const MAX_REMINDERS = 80;
const MAX_SUBSCRIPTIONS = 40;
const MAX_SESSIONS = 24;
const MAX_PHONE_ITEMS = 120;
const GMAIL_QUERY_STOPWORDS = new Set([
  'anything', 'something', 'everything', 'nothing', 'check', 'please', 'could', 'would', 'should',
  'tell', 'about', 'what', 'when', 'where', 'which', 'have', 'there', 'their', 'they', 'them', 'this',
  'that', 'these', 'those', 'with', 'from', 'your', 'mine', 'find', 'look', 'show', 'give', 'more',
  'long', 'detail', 'details', 'gmail', 'email', 'emails', 'mail', 'inbox', 'messages', 'message'
]);

function extractModelText(res) {
  if (!res) return '';
  if (typeof res.text === 'string' && res.text.trim()) return res.text.trim();
  const cands = Array.isArray(res.candidates) ? res.candidates : [];
  for (const c of cands) {
    const parts = (c && c.content && Array.isArray(c.content.parts)) ? c.content.parts : [];
    const joined = parts.filter((p) => p && typeof p.text === 'string' && !p.thought).map((p) => p.text).join('');
    if (joined.trim()) return joined.trim();
  }
  return '';
}

function extractGmailBodyText(payload) {
  if (!payload) return '';
  let plain = '';
  let html = '';
  const walk = (part) => {
    if (!part) return;
    const mime = String(part.mimeType || '').toLowerCase();
    const data = part.body && part.body.data ? decodeB64UrlText(part.body.data) : '';
    if (data) {
      if (mime === 'text/plain' && !plain) plain = data;
      else if (mime === 'text/html' && !html) html = stripHtml(data);
    }
    if (Array.isArray(part.parts)) {
      for (const child of part.parts) walk(child);
    }
  };
  walk(payload);
  return String(plain || html || '').replace(/\s+/g, ' ').trim();
}

function b64Url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function safeTimingEqual(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  return ba.length > 0 && ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function decodeQuotedPrintable(str) {
  return String(str || '')
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-Fa-f]{2})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function decodeB64UrlText(str) {
  try {
    const clean = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
    return Buffer.from(clean, 'base64').toString('utf8');
  } catch (_) {
    return '';
  }
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function buildGoogleMapsUrl(destination) {
  const clean = String(destination || '').trim();
  if (!clean) return 'https://www.google.com/maps';
  return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(clean);
}

function extractMapsActionTag(text) {
  const raw = String(text || '');
  let mapsAction = null;
  const cleaned = raw.replace(/\[\[BRIEF_OPEN_MAPS:(\{[\s\S]*?\})\]\]/g, (_m, jsonStr) => {
    try {
      const obj = JSON.parse(jsonStr);
      const dest = String((obj && (obj.destination || obj.address || obj.query)) || '').trim();
      if (dest) {
        mapsAction = {
          destination: dest,
          label: String((obj && obj.label) || dest).trim().slice(0, 80),
          url: buildGoogleMapsUrl(dest)
        };
      }
    } catch (_) { /* ignore malformed tag */ }
    return '';
  }).trim();
  return { text: cleaned, mapsAction };
}

function extractAddEventTag(text) {
  const raw = String(text || '');
  let addEventAction = null;
  const cleaned = raw.replace(/\[\[BRIEF_ADD_EVENT:(\{[\s\S]*?\})\]\]/g, (_m, jsonStr) => {
    try {
      const obj = JSON.parse(jsonStr);
      const summary = String((obj && (obj.summary || obj.title)) || '').trim();
      const startIso = String((obj && (obj.startIso || obj.start || obj.date)) || '').trim();
      if (summary && startIso) {
        addEventAction = {
          summary: summary.slice(0, 120),
          startIso,
          endIso: String((obj && obj.endIso) || '').trim(),
          location: String((obj && obj.location) || '').trim().slice(0, 160),
          description: String((obj && obj.description) || '').trim().slice(0, 320)
        };
      }
    } catch (_) { /* ignore malformed tag */ }
    return '';
  }).trim();
  return { text: cleaned, addEventAction };
}

function parseIcsDateValue(rawVal) {
  const v = String(rawVal || '').trim();
  // YYYYMMDDTHHMMSSZ or YYYYMMDDTHHMMSS
  let m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i.exec(v);
  if (m) {
    const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || '00'}${m[7] ? 'Z' : ''}`;
    const d = new Date(iso);
    return {
      iso: Number.isNaN(d.getTime()) ? iso : d.toISOString(),
      dateLabel: `${m[1]}-${m[2]}-${m[3]}`,
      timeLabel: `${m[4]}:${m[5]}`
    };
  }
  // All-day YYYYMMDD
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (m) {
    return {
      iso: `${m[1]}-${m[2]}-${m[3]}T00:00:00`,
      dateLabel: `${m[1]}-${m[2]}-${m[3]}`,
      timeLabel: 'All day'
    };
  }
  return { iso: v, dateLabel: v.slice(0, 10), timeLabel: '' };
}

function unescapeIcsText(s) {
  return String(s || '')
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function parseIcsEvents(icsText, { maxEvents = 60, includePastDays = 1 } = {}) {
  const unfolded = String(icsText || '').replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);
  const events = [];
  let cur = null;
  const cutoff = Date.now() - includePastDays * 86400000;

  for (const line of lines) {
    if (/^BEGIN:VEVENT$/i.test(line.trim())) {
      cur = {};
      continue;
    }
    if (/^END:VEVENT$/i.test(line.trim())) {
      if (cur && cur.summary && cur.startIso) {
        const ts = Date.parse(cur.startIso);
        if (Number.isNaN(ts) || ts >= cutoff) {
          events.push({
            id: cur.uid || crypto.createHash('sha1').update(`${cur.summary}|${cur.startIso}`).digest('hex').slice(0, 12),
            summary: cur.summary,
            startIso: cur.startIso,
            endIso: cur.endIso || '',
            dateLabel: cur.dateLabel || '',
            timeLabel: cur.timeLabel || '',
            location: cur.location || '',
            description: cur.description || '',
            source: 'calendar_ics'
          });
        }
      }
      cur = null;
      continue;
    }
    if (!cur) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const keyPart = line.slice(0, colonIdx).toUpperCase();
    const baseKey = keyPart.split(';')[0];
    const val = line.slice(colonIdx + 1);
    if (baseKey === 'SUMMARY') cur.summary = unescapeIcsText(val);
    else if (baseKey === 'UID') cur.uid = val.trim();
    else if (baseKey === 'LOCATION') cur.location = unescapeIcsText(val);
    else if (baseKey === 'DESCRIPTION') cur.description = unescapeIcsText(val).slice(0, 400);
    else if (baseKey === 'DTSTART') {
      const p = parseIcsDateValue(val);
      cur.startIso = p.iso;
      cur.dateLabel = p.dateLabel;
      cur.timeLabel = p.timeLabel;
    } else if (baseKey === 'DTEND') {
      cur.endIso = parseIcsDateValue(val).iso;
    }
  }
  events.sort((a, b) => String(a.startIso).localeCompare(String(b.startIso)));
  return events.slice(0, maxEvents);
}

function parseWhatsAppExportText(text, { maxMessages = 80 } = {}) {
  const lines = String(text || '').split(/\r?\n/);
  const rows = [];
  // Matches: [12/23/26, 10:15:20 AM] Alice: message  OR  12/23/2026, 10:15 AM - Alice: message
  const re = /^(?:\[([^\]]+)\]|(\d{1,4}[\/.-]\d{1,2}[\/.-]\d{1,4}[,\s]+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?))\s*(?:-\s*)?([^:]{1,64}):\s*(.+)$/i;
  for (const line of lines) {
    const m = re.exec(line.trim());
    if (m) {
      const msg = m[4].trim();
      if (!msg || /<Media omitted>|Messages and calls are end-to-end encrypted/i.test(msg)) continue;
      rows.push({
        source: 'whatsapp_export',
        date: (m[1] || m[2] || '').trim(),
        sender: m[3].trim(),
        text: msg.slice(0, 450)
      });
    } else if (rows.length && line.trim()) {
      const prev = rows[rows.length - 1];
      if (prev.text.length < 450) prev.text = (prev.text + ' ' + line.trim()).slice(0, 450);
    }
  }
  return rows.slice(-maxMessages);
}

function extractRemindersFromModelJson(rawText, fallbackName) {
  const txt = String(rawText || '').trim();
  const fenced = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : txt;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return { reminders: [], learnings: [] };
  let parsed;
  try {
    parsed = JSON.parse(candidate.slice(start, end + 1));
  } catch (_) {
    return { reminders: [], learnings: [] };
  }
  const name = String(fallbackName || 'there').trim() || 'there';
  const reminders = Array.isArray(parsed.reminders) ? parsed.reminders.map((r) => {
    const title = String((r && r.title) || '').trim();
    const dateLabel = String((r && r.dateLabel) || '').trim();
    if (!title) return null;
    const idSeed = `${r.source || ''}|${title.toLowerCase()}|${dateLabel.toLowerCase()}|${(r.timeLabel || '').toLowerCase()}`;
    return {
      id: String(r.id || '').trim() || ('rem_' + crypto.createHash('sha1').update(idSeed).digest('hex').slice(0, 12)),
      kind: String(r.kind || 'appointment').trim().toLowerCase(),
      title: title.slice(0, 120),
      dateLabel: dateLabel.slice(0, 60),
      isoDate: String(r.isoDate || '').trim().slice(0, 40),
      timeLabel: String(r.timeLabel || '').trim().slice(0, 40),
      location: String(r.location || '').trim().slice(0, 160),
      source: String(r.source || 'synced').trim().slice(0, 40),
      friendlyMessage: String(r.friendlyMessage || `Hey ${name}, you have ${title}${dateLabel ? ' on ' + dateLabel : ''}${r.timeLabel ? ' at ' + r.timeLabel : ''}.`).trim().slice(0, 260),
      createdAt: Date.now()
    };
  }).filter(Boolean) : [];
  const learnings = Array.isArray(parsed.learnings) ? parsed.learnings.map((l) => {
    if (typeof l === 'string') {
      const clean = l.trim();
      if (!clean) return null;
      return { id: 'lrn_' + crypto.createHash('sha1').update(clean).digest('hex').slice(0, 10), text: clean.slice(0, 240), source: 'paired' };
    }
    if (l && l.text) {
      const clean = String(l.text).trim();
      if (!clean) return null;
      return { id: String(l.id || ('lrn_' + crypto.createHash('sha1').update(clean).digest('hex').slice(0, 10))), text: clean.slice(0, 240), source: String(l.source || 'paired') };
    }
    return null;
  }).filter(Boolean).slice(0, 10) : [];
  const subscriptions = Array.isArray(parsed.subscriptions) ? parsed.subscriptions.map((sub) => {
    const service = String((sub && (sub.service || sub.name || sub.merchant)) || '').trim();
    if (!service) return null;
    const amount = String((sub && sub.amount) || '').trim().slice(0, 40);
    const billingCycle = String((sub && sub.billingCycle) || '').trim().slice(0, 40);
    const dateLabel = String((sub && sub.dateLabel) || '').trim().slice(0, 60);
    const rawUrl = String((sub && (sub.manageUrl || sub.cancelUrl)) || '').trim();
    const manageUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl.slice(0, 320) : '';
    const seed = `${service.toLowerCase()}|${amount.toLowerCase()}|${String(sub.source || '').toLowerCase()}`;
    return {
      id: 'sub_' + crypto.createHash('sha1').update(seed).digest('hex').slice(0, 12),
      service: service.slice(0, 100),
      amount,
      billingCycle,
      dateLabel,
      manageUrl,
      source: String(sub.source || 'gmail').trim().slice(0, 40),
      status: 'pending',
      friendlyMessage: String(sub.friendlyMessage || `Hey ${name}, I noticed a ${amount ? amount + ' ' : ''}${billingCycle ? billingCycle + ' ' : ''}subscription for ${service}${dateLabel ? ' (' + dateLabel + ')' : ''}. Do you want to keep it or end it?`).trim().slice(0, 320),
      createdAt: Date.now()
    };
  }).filter(Boolean) : [];
  return { reminders, learnings, subscriptions };
}

/* Minimal pure-Node TLS IMAP reader for Gmail App Password fallback (imap.gmail.com:993) */
function imapQuote(s) {
  return '"' + String(s || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

function fetchGmailImapMessages({ email, appPassword, limit = 20, timeoutMs = 16000 }) {
  return new Promise((resolve, reject) => {
    const cleanEmail = String(email || '').trim();
    const cleanPass = String(appPassword || '').replace(/\s+/g, '');
    if (!cleanEmail || !cleanPass) return reject(new Error('Gmail email and App Password are required.'));
    const sock = tls.connect({ host: 'imap.gmail.com', port: 993, servername: 'imap.gmail.com' });
    let buf = '';
    let tagSeq = 0;
    let settled = false;
    let pending = null;
    const timer = setTimeout(() => fail(new Error('Gmail IMAP timed out.')), timeoutMs);
    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { sock.destroy(); } catch (_) {}
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    const succeed = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { sock.write('A999 LOGOUT\r\n'); sock.end(); } catch (_) {}
      resolve(val);
    };
    const sendCmd = (cmd) => new Promise((res, rej) => {
      const tag = 'A' + String(++tagSeq).padStart(3, '0');
      pending = { tag, res, rej, raw: '' };
      sock.write(`${tag} ${cmd}\r\n`);
    });

    sock.on('error', fail);
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      if (!pending) {
        if (buf.includes('\r\n') && /^\* OK/i.test(buf)) {
          buf = '';
          runSequence().catch(fail);
        }
        return;
      }
      pending.raw += buf;
      buf = '';
      const tagRe = new RegExp(`^${pending.tag} (OK|NO|BAD)(?: (.*))?$`, 'm');
      const m = tagRe.exec(pending.raw);
      if (m) {
        const cur = pending;
        pending = null;
        if (m[1] === 'OK') cur.res(cur.raw);
        else cur.rej(new Error(`IMAP ${m[1]}: ${m[2] || 'rejected'}`));
      }
    });

    async function runSequence() {
      await sendCmd(`LOGIN ${imapQuote(cleanEmail)} ${imapQuote(cleanPass)}`);
      const ex = await sendCmd('EXAMINE INBOX');
      const em = /\* (\d+) EXISTS/i.exec(ex);
      const total = em ? parseInt(em[1], 10) : 0;
      if (!total) return succeed([]);
      const fromSeq = Math.max(1, total - limit + 1);
      const fetched = await sendCmd(`FETCH ${fromSeq}:${total} (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)] BODY.PEEK[TEXT]<0.900>)`);
      const blocks = fetched.split(/\r?\n\* \d+ FETCH /i).slice(1);
      const out = [];
      for (const blk of blocks) {
        const subjM = /^Subject:\s*(.+)$/im.exec(blk);
        const fromM = /^From:\s*(.+)$/im.exec(blk);
        const dateM = /^Date:\s*(.+)$/im.exec(blk);
        const bodyIdx = blk.indexOf('\r\n\r\n');
        let snippet = bodyIdx >= 0 ? blk.slice(bodyIdx + 4) : '';
        snippet = snippet.replace(/BODY\[TEXT\]<\d+> \{\d+\}\r?\n/gi, '').replace(/\)\s*$/g, '').trim();
        snippet = stripHtml(decodeQuotedPrintable(snippet)).slice(0, 420);
        const subject = subjM ? subjM[1].trim() : '(No Subject)';
        out.push({
          source: 'gmail',
          from: fromM ? fromM[1].trim().slice(0, 100) : '',
          date: dateM ? dateM[1].trim().slice(0, 60) : '',
          subject: subject.slice(0, 160),
          snippet
        });
      }
      succeed(out.reverse());
    }
  });
}

function defaultState() {
  return {
    sources: {
      gmail: { connected: false, mode: '', label: '', email: '', lastSyncAt: 0, itemCount: 0 },
      googleCalendar: { connected: false, mode: '', label: '', email: '', icsUrl: '', lastSyncAt: 0, itemCount: 0 },
      phoneSync: { connected: false, deviceName: '', manufacturer: '', smsCount: 0, notifCount: 0, calCount: 0, lastSyncAt: 0 },
      localFiles: { connected: false, paths: [], fileCount: 0, lastSyncAt: 0 },
      whatsappExport: { connected: false, files: [], msgCount: 0, lastSyncAt: 0 },
      whatsapp: { connected: false, mode: '', label: '', lastSyncAt: 0, msgCount: 0 }
    },
    reminders: [],
    appointments: [],
    learnings: [],
    subscriptions: [],
    messages: [],
    sessions: [],
    activeSessionId: '',
    cachedGmail: [],
    cachedCalendar: [],
    cachedPhoneSms: [],
    cachedPhoneNotifs: [],
    cachedPhoneCal: [],
    cachedFiles: [],
    cachedWhatsapp: [],
    seenReminderIds: [],
    seenSubscriptionIds: [],
    unreadCount: 0,
    lastScanAt: 0,
    prefs: {
      morningBriefing: true,
      autoCalendar: false,
      userName: ''
    },
    phoneSync: {
      pin: String(crypto.randomInt(100000, 1000000)),
      port: DEFAULT_SYNC_PORT
    }
  };
}

class BriefChatManager {
  constructor({ userDataDir, keyStore, authManager, settingsStore, router, getActiveKey, getConfirmedProvider, getLanIp, onNotify, onEvent }) {
    this.userDataDir = userDataDir;
    this.stateFile = path.join(userDataDir, 'brief-chat.json');
    this.keyStore = keyStore;
    this.authManager = authManager;
    this.settingsStore = settingsStore;
    this.router = router;
    this.getActiveKey = getActiveKey || (() => null);
    this.getConfirmedProvider = getConfirmedProvider || (() => 'gemini');
    this.getLanIp = getLanIp || (() => '127.0.0.1');
    this.onNotify = onNotify || (() => {});
    this.onEvent = onEvent || (() => {});
    this.state = defaultState();
    this._syncServer = null;
    this._scanTimer = null;
    this._scanning = false;
    this._pendingOAuthCancel = null;
    this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.stateFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
        const def = defaultState();
        this.state = Object.assign({}, def, parsed, {
          sources: Object.assign({}, def.sources, parsed.sources || {}),
          prefs: Object.assign({}, def.prefs, parsed.prefs || {}),
          phoneSync: Object.assign({}, def.phoneSync, parsed.phoneSync || {})
        });
      }
    } catch (_) {
      this.state = defaultState();
    }
    if (!this.state.phoneSync || !/^\d{6}$/.test(String(this.state.phoneSync.pin || ''))) {
      this.state.phoneSync = { pin: String(crypto.randomInt(100000, 1000000)), port: DEFAULT_SYNC_PORT };
    }
  }

  _save() {
    try {
      fs.mkdirSync(this.userDataDir, { recursive: true });
      const tmp = this.stateFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
      fs.renameSync(tmp, this.stateFile);
    } catch (e) {
      console.error('[briefChat] save error:', e.message);
    }
  }

  _userName() {
    const pref = String((this.state.prefs && this.state.prefs.userName) || '').trim();
    if (pref) return pref;
    const s = this.settingsStore && typeof this.settingsStore.get === 'function' ? this.settingsStore.get() : {};
    return String((s && s.userName) || '').trim() || 'there';
  }

  _hasAnyConnectedSource() {
    const src = this.state.sources || {};
    return Object.values(src).some((s) => s && s.connected);
  }

  getPublicStatus() {
    const lanIp = this.getLanIp();
    return {
      ok: true,
      scannerModel: BRIEF_CHAT_SCANNER_MODEL,
      chatModel: BRIEF_CHAT_CONVO_MODEL,
      sources: this.state.sources,
      reminders: this.state.reminders,
      appointments: this.state.appointments,
      learnings: this.state.learnings,
      subscriptions: this.state.subscriptions || [],
      messages: this.state.messages,
      sessions: (this.state.sessions || []).map((s) => ({
        id: s.id,
        title: s.title || 'Juno AI Chat',
        updatedAt: s.updatedAt || Date.now(),
        preview: Array.isArray(s.messages) && s.messages.length ? String(s.messages[s.messages.length - 1].text || '').slice(0, 90) : '',
        count: Array.isArray(s.messages) ? s.messages.length : 0
      })),
      activeSessionId: this.state.activeSessionId || '',
      unreadCount: Number(this.state.unreadCount) || 0,
      lastScanAt: Number(this.state.lastScanAt) || 0,
      scanning: !!this._scanning,
      prefs: Object.assign({}, this.state.prefs, { userName: this._userName() }),
      hasConnectedSource: this._hasAnyConnectedSource(),
      phoneSyncInfo: {
        lanIp,
        port: (this.state.phoneSync && this.state.phoneSync.port) || DEFAULT_SYNC_PORT,
        pin: (this.state.phoneSync && this.state.phoneSync.pin) || '',
        url: `http://${lanIp}:${(this.state.phoneSync && this.state.phoneSync.port) || DEFAULT_SYNC_PORT}`,
        running: !!this._syncServer
      }
    };
  }

  _emitUpdate() {
    this.onEvent('briefchat:updated', this.getPublicStatus());
  }

  _emitStatus(status, source) {
    this.onEvent('briefchat:status', { status: String(status || ''), source: String(source || ''), scanning: !!this._scanning });
  }

  _ensureActiveSession() {
    if (!Array.isArray(this.state.sessions)) this.state.sessions = [];
    let active = this.state.sessions.find((s) => s && s.id === this.state.activeSessionId);
    if (!active) {
      const id = 'js_' + crypto.randomBytes(5).toString('hex');
      const existing = Array.isArray(this.state.messages) ? this.state.messages.slice(-MAX_MESSAGES) : [];
      const firstUser = existing.find((m) => m && m.role === 'user' && m.text);
      active = {
        id,
        title: firstUser ? String(firstUser.text).slice(0, 48) : 'Juno AI',
        updatedAt: existing.length ? (existing[existing.length - 1].ts || Date.now()) : Date.now(),
        messages: existing
      };
      this.state.sessions.unshift(active);
      if (this.state.sessions.length > MAX_SESSIONS) this.state.sessions = this.state.sessions.slice(0, MAX_SESSIONS);
      this.state.activeSessionId = id;
    }
    return active;
  }

  _appendMessage(role, text, extra) {
    const msg = Object.assign({
      id: 'bcm_' + crypto.randomBytes(6).toString('hex'),
      role,
      text: String(text || ''),
      ts: Date.now()
    }, extra || {});
    this.state.messages.push(msg);
    if (this.state.messages.length > MAX_MESSAGES) {
      this.state.messages = this.state.messages.slice(-MAX_MESSAGES);
    }
    const sess = this._ensureActiveSession();
    sess.messages = this.state.messages.slice(-MAX_MESSAGES);
    sess.updatedAt = msg.ts;
    if (role === 'user' && (!sess.title || sess.title === 'Juno AI' || sess.title === 'New Juno Chat')) {
      sess.title = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 48) || 'Juno AI';
    }
    // Keep active session first by recency
    this.state.sessions = [sess, ...this.state.sessions.filter((s) => s && s.id !== sess.id)].slice(0, MAX_SESSIONS);
    this._save();
    return msg;
  }

  startNewSession() {
    this._ensureActiveSession();
    const id = 'js_' + crypto.randomBytes(5).toString('hex');
    const sess = { id, title: 'New Juno Chat', updatedAt: Date.now(), messages: [] };
    this.state.sessions.unshift(sess);
    if (this.state.sessions.length > MAX_SESSIONS) this.state.sessions = this.state.sessions.slice(0, MAX_SESSIONS);
    this.state.activeSessionId = id;
    this.state.messages = [];
    this._save();
    this._emitUpdate();
    return this.getPublicStatus();
  }

  switchSession(sessionId) {
    this._ensureActiveSession();
    const target = (this.state.sessions || []).find((s) => s && s.id === String(sessionId || ''));
    if (!target) return this.getPublicStatus();
    this.state.activeSessionId = target.id;
    this.state.messages = Array.isArray(target.messages) ? target.messages.slice(-MAX_MESSAGES) : [];
    this._save();
    this._emitUpdate();
    return this.getPublicStatus();
  }

  deleteSession(sessionId) {
    const id = String(sessionId || '');
    this.state.sessions = (this.state.sessions || []).filter((s) => s && s.id !== id);
    if (this.state.activeSessionId === id) {
      if (this.state.sessions.length) {
        this.state.activeSessionId = this.state.sessions[0].id;
        this.state.messages = Array.isArray(this.state.sessions[0].messages) ? this.state.sessions[0].messages.slice() : [];
      } else {
        this.state.activeSessionId = '';
        this.state.messages = [];
      }
    }
    this._save();
    this._emitUpdate();
    return this.getPublicStatus();
  }

  resolveSubscriptionDecision({ id, decision }) {
    if (!Array.isArray(this.state.subscriptions)) this.state.subscriptions = [];
    const sub = this.state.subscriptions.find((s) => s && s.id === id);
    const cleanDec = decision === 'end' ? 'end' : 'keep';
    if (sub) {
      sub.status = cleanDec === 'end' ? 'ending' : 'kept';
      sub.decidedAt = Date.now();
    }
    // Also update message card status in place
    for (const m of (this.state.messages || [])) {
      if (m && m.subscriptionAction && m.subscriptionAction.id === id) {
        m.subscriptionAction = Object.assign({}, m.subscriptionAction, { status: cleanDec === 'end' ? 'ending' : 'kept' });
      }
    }
    const label = sub ? sub.service : 'this subscription';
    const manageUrl = (sub && sub.manageUrl) || '';
    const reply = cleanDec === 'end'
      ? (manageUrl
        ? `Okay — I marked **${label}** to end and opened its billing/cancellation page in your browser so you can cancel right away.`
        : `Okay — I marked **${label}** to end. Search Gmail for "${label} unsubscribe" or open your ${label} billing settings to cancel anytime.`)
      : `Got it! I marked **${label}** as **kept** and noted your preference so I won't keep asking about it.`;
    if (!Array.isArray(this.state.learnings)) this.state.learnings = [];
    this.state.learnings.unshift({
      id: 'lrn_sub_' + (sub ? sub.id : Date.now()),
      text: cleanDec === 'end' ? `User decided to end ${label} subscription.` : `User keeps ${label} subscription.`,
      source: 'subscription'
    });
    this.state.learnings = this.state.learnings.slice(0, 12);
    this._appendMessage('assistant', reply);
    this._save();
    this._emitUpdate();
    return { ok: true, decision: cleanDec, manageUrl, status: this.getPublicStatus() };
  }

  markRead() {
    if (this.state.unreadCount !== 0) {
      this.state.unreadCount = 0;
      this._save();
      this._emitUpdate();
    }
    return this.getPublicStatus();
  }

  updatePrefs(patch = {}) {
    if (typeof patch.morningBriefing === 'boolean') this.state.prefs.morningBriefing = patch.morningBriefing;
    if (typeof patch.autoCalendar === 'boolean') this.state.prefs.autoCalendar = patch.autoCalendar;
    if (typeof patch.userName === 'string') this.state.prefs.userName = patch.userName.trim().slice(0, 60);
    this._save();
    this._emitUpdate();
    return this.getPublicStatus();
  }

  deleteLearning(id) {
    this.state.learnings = (this.state.learnings || []).filter((l) => l && l.id !== id);
    this._save();
    this._emitUpdate();
    return this.getPublicStatus();
  }

  async _getValidGoogleAccessToken() {
    const raw = await this.keyStore.getAsync(AUX_GOOGLE_TOKENS);
    if (!raw) return null;
    let tok;
    try { tok = JSON.parse(raw); } catch (_) { return null; }
    if (!tok || (!tok.access_token && !tok.refresh_token)) return null;
    if (tok.access_token && tok.expiry && Date.now() < Number(tok.expiry) - 60000) {
      return tok;
    }
    if (!tok.refresh_token) return tok.access_token ? tok : null;
    const cfg = await this.authManager.getGoogleOAuthConfig();
    if (!cfg || (!(cfg.configured || cfg.valid)) || !cfg.clientId) return null;
    const body = new URLSearchParams({
      client_id: cfg.clientId,
      refresh_token: tok.refresh_token,
      grant_type: 'refresh_token'
    });
    if (cfg.clientSecret) body.set('client_secret', cfg.clientSecret);
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.access_token) return null;
    const updated = {
      access_token: j.access_token,
      refresh_token: j.refresh_token || tok.refresh_token,
      expiry: Date.now() + (Number(j.expires_in) || 3500) * 1000,
      email: tok.email || ''
    };
    await this.keyStore.setAuxiliary(AUX_GOOGLE_TOKENS, JSON.stringify(updated));
    return updated;
  }

  async connectGoogleOAuth({ sourceKind = 'both', openExternal, onFocusWindow }) {
    // Reuse valid saved Google OAuth token right away — connect once, don't nag or re-ask!
    const existingTok = await this._getValidGoogleAccessToken();
    if (existingTok && existingTok.access_token) {
      const email = existingTok.email || '';
      const granted = String(existingTok.scope || GOOGLE_OAUTH_SCOPES);
      const hasGm = granted.includes('gmail') || sourceKind === 'gmail';
      const hasCal = granted.includes('calendar') || sourceKind === 'googleCalendar';
      if ((sourceKind === 'gmail' && hasGm) || (sourceKind === 'googleCalendar' && hasCal) || sourceKind === 'both') {
        if (hasGm) this.state.sources.gmail = { connected: true, mode: 'oauth', label: email || 'Gmail', email, lastSyncAt: 0, itemCount: this.state.sources.gmail.itemCount || 0 };
        if (hasCal) this.state.sources.googleCalendar = { connected: true, mode: 'oauth', label: email || 'Google Calendar', email, icsUrl: '', lastSyncAt: 0, itemCount: this.state.sources.googleCalendar.itemCount || 0 };
        this._save();
        this._emitUpdate();
        return { ok: true, reused: true, email, status: this.getPublicStatus() };
      }
    }
    const cfg = await this.authManager.getGoogleOAuthConfig();
    if (!cfg || (!(cfg.configured || cfg.valid)) || !cfg.clientId) {
      return {
        ok: false,
        needsOAuthOrImap: true,
        error: sourceKind === 'googleCalendar'
          ? 'Google OAuth client ID is not configured on this build yet. You can paste your real Google Calendar private .ics URL below to connect right now.'
          : 'Google OAuth client ID is not configured on this build yet. Connect with your real Gmail App Password (encrypted TLS IMAP) right below, or add Google OAuth credentials in Settings.'
      };
    }
    if (this._pendingOAuthCancel) {
      try { this._pendingOAuthCancel(); } catch (_) {}
    }
    const state = b64Url(crypto.randomBytes(24));
    const codeVerifier = b64Url(crypto.randomBytes(32));
    const codeChallenge = b64Url(crypto.createHash('sha256').update(codeVerifier).digest());

    const writeHtml = (res, code, html) => {
      res.writeHead(code, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer'
      });
      res.end(html);
    };

    return await new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const server = http.createServer(async (req, res) => {
        try {
          const u = new URL(req.url || '/', 'http://127.0.0.1');
          if (u.pathname !== '/oauth2/callback') {
            res.writeHead(404);
            return res.end('Not found');
          }
          const errP = u.searchParams.get('error');
          const code = u.searchParams.get('code');
          const gotState = u.searchParams.get('state');
          if (errP) {
            if (errP === 'access_denied') {
              writeHtml(res, 200, '<html><body style="background:#0c0c0e;color:#fff;font-family:sans-serif;padding:40px;text-align:center;line-height:1.55;"><h2>Google blocked access (403: access_denied)</h2><p>The Brief Google Cloud OAuth app is currently in <b>Testing</b> mode.</p><p>Return to Brief to connect instantly with a <b>Gmail App Password</b> or <b>Private .ics Calendar URL</b>, or add your email under <b>Test users</b> in Google Cloud Console.</p></body></html>');
              return finish({
                ok: false,
                accessDenied: true,
                needsOAuthOrImap: true,
                error: sourceKind === 'googleCalendar'
                  ? 'Google OAuth returned 403: access_denied (app is in Testing mode). Add your email to Test users in Google Cloud Console — or paste your private .ics URL below to connect instantly.'
                  : 'Google OAuth returned 403: access_denied (app is in Testing mode). Add your email to Test users in Google Cloud Console — or connect instantly below with a 16-char Gmail App Password.'
              });
            }
            writeHtml(res, 200, '<html><body style="background:#0c0c0e;color:#fff;font-family:sans-serif;padding:40px;text-align:center;"><h2>Juno AI connection canceled</h2><p>You can close this tab.</p></body></html>');
            return finish({ ok: false, canceled: true, error: 'Google authorization canceled.' });
          }
          if (!code || !safeTimingEqual(gotState, state)) {
            writeHtml(res, 400, '<html><body style="background:#0c0c0e;color:#fff;font-family:sans-serif;padding:40px;text-align:center;"><h2>State verification failed</h2></body></html>');
            return finish({ ok: false, error: 'OAuth state verification failed.' });
          }
          const port = server.address().port;
          const redirectUri = `http://127.0.0.1:${port}/oauth2/callback`;
          const tokBody = new URLSearchParams({
            code,
            client_id: cfg.clientId,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code',
            code_verifier: codeVerifier
          });
          if (cfg.clientSecret) tokBody.set('client_secret', cfg.clientSecret);
          const tokRes = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: tokBody.toString()
          });
          const tokJson = await tokRes.json().catch(() => ({}));
          if (!tokRes.ok || !tokJson.access_token) {
            const em = tokJson.error_description || tokJson.error || ('Token HTTP ' + tokRes.status);
            writeHtml(res, 200, `<html><body style="background:#0c0c0e;color:#fff;font-family:sans-serif;padding:40px;text-align:center;"><h2>Could not connect</h2><p>${em}</p></body></html>`);
            return finish({ ok: false, error: em });
          }
          let email = '';
          try {
            const uiRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
              headers: { 'Authorization': 'Bearer ' + tokJson.access_token }
            });
            const ui = await uiRes.json().catch(() => ({}));
            email = String(ui.email || '').trim();
          } catch (_) {}
          await this.keyStore.setAuxiliary(AUX_GOOGLE_TOKENS, JSON.stringify({
            access_token: tokJson.access_token,
            refresh_token: tokJson.refresh_token || '',
            expiry: Date.now() + (Number(tokJson.expires_in) || 3500) * 1000,
            scope: tokJson.scope || GOOGLE_OAUTH_SCOPES,
            email
          }));
          const grantedScope = String(tokJson.scope || GOOGLE_OAUTH_SCOPES);
          if (sourceKind === 'gmail' || sourceKind === 'both' || grantedScope.includes('gmail.readonly')) {
            this.state.sources.gmail = { connected: true, mode: 'oauth', label: email || 'Gmail', email, lastSyncAt: 0, itemCount: 0 };
          }
          if (sourceKind === 'googleCalendar' || sourceKind === 'both' || grantedScope.includes('calendar')) {
            this.state.sources.googleCalendar = { connected: true, mode: 'oauth', label: email || 'Google Calendar', email, icsUrl: '', lastSyncAt: 0, itemCount: 0 };
          }
          this._save();
          this._appendMessage('assistant',
            (this.state.sources.gmail.connected && this.state.sources.googleCalendar.connected)
              ? `Gmail and Google Calendar (${email || 'connected'}) are both connected now. You won't need to sign in again — I can scan for upcoming appointments and reminders right away.`
              : (sourceKind === 'gmail'
                ? `Gmail (${email || 'connected'}) is ready to go. I can now take a read-only look for upcoming appointments, bills, and reminders.`
                : `Google Calendar (${email || 'connected'}) is connected too — I can check your schedule, spot special occasions, and help you prepare.`),
            {
              quickActions: [
                { id: 'scan_now', label: 'Check my upcoming appointments' },
                { id: 'morning_briefing', label: 'Send me my day every morning' }
              ]
            }
          );
          this._emitUpdate();
          writeHtml(res, 200, '<html><body style="background:#0c0c0e;color:#fff;font-family:sans-serif;padding:40px;text-align:center;"><h2>Connected to Juno AI!</h2><p>You can close this tab and return to Brief.</p></body></html>');
          if (typeof onFocusWindow === 'function') { try { onFocusWindow(); } catch (_) {} }
          setTimeout(() => { this.scanNow({ notify: true }).catch(() => {}); }, 900);
          finish({ ok: true, email, status: this.getPublicStatus() });
        } catch (err) {
          finish({ ok: false, error: err.message });
        }
      });

      const finish = (out) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        this._pendingOAuthCancel = null;
        try { server.close(); } catch (_) {}
        resolve(out);
      };
      this._pendingOAuthCancel = () => finish({ ok: false, canceled: true, error: 'Canceled.' });
      server.listen(0, '127.0.0.1', () => {
        const redirectUri = `http://127.0.0.1:${server.address().port}/oauth2/callback`;
        const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
          client_id: cfg.clientId,
          redirect_uri: redirectUri,
          response_type: 'code',
          scope: GOOGLE_OAUTH_SCOPES,
          access_type: 'offline',
          prompt: 'consent',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          state
        }).toString();
        Promise.resolve(openExternal(authUrl)).catch((e) => finish({ ok: false, error: e.message }));
      });
      server.on('error', (e) => finish({ ok: false, error: e.message }));
      timer = setTimeout(() => finish({ ok: false, error: 'Google authorization timed out.' }), 180000);
    });
  }

  async connectGmailImap({ email, appPassword }) {
    const cleanEmail = String(email || '').trim();
    const cleanPass = String(appPassword || '').replace(/\s+/g, '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      return { ok: false, error: 'Enter a valid Gmail address.' };
    }
    if (cleanPass.length < 8) {
      return { ok: false, error: 'Enter your 16-character Google App Password.' };
    }
    const msgs = await fetchGmailImapMessages({ email: cleanEmail, appPassword: cleanPass, limit: 18 });
    await this.keyStore.setAuxiliary(AUX_GMAIL_IMAP, JSON.stringify({ email: cleanEmail, appPassword: cleanPass }));
    this.state.cachedGmail = msgs;
    this.state.sources.gmail = { connected: true, mode: 'imap', label: cleanEmail, email: cleanEmail, lastSyncAt: Date.now(), itemCount: msgs.length };
    this._save();
    this._appendMessage('assistant', `Gmail (${cleanEmail}) is connected and verified (${msgs.length} recent emails read). Would you like me to check for appointments and important dates now?`, {
      quickActions: [{ id: 'scan_now', label: 'Yes, take a look through my Gmail' }]
    });
    this._emitUpdate();
    return { ok: true, count: msgs.length, status: this.getPublicStatus() };
  }

  async connectCalendarIcsUrl({ icsUrl, label }) {
    const url = String(icsUrl || '').trim();
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'Enter a valid https:// calendar .ics URL.' };
    const ac = new AbortController();
    const t = setTimeout(() => { try { ac.abort(); } catch (_) {} }, 12000);
    let txt = '';
    try {
      const r = await fetch(url, { signal: ac.signal });
      if (!r.ok) return { ok: false, error: `Calendar feed returned HTTP ${r.status}.` };
      txt = await r.text();
    } finally {
      clearTimeout(t);
    }
    if (!/BEGIN:VCALENDAR/i.test(txt)) return { ok: false, error: 'That URL did not return a valid iCalendar (.ics) file.' };
    const evs = parseIcsEvents(txt, { maxEvents: 60 });
    this.state.cachedCalendar = evs;
    this.state.sources.googleCalendar = { connected: true, mode: 'ics', label: String(label || 'Calendar Feed').slice(0, 60), email: '', icsUrl: url, lastSyncAt: Date.now(), itemCount: evs.length };
    this._save();
    this._appendMessage('assistant', `Calendar feed connected (${evs.length} upcoming events loaded). I'm ready to remind you before appointments and special occasions.`, {
      quickActions: [{ id: 'scan_now', label: 'Review my upcoming schedule' }]
    });
    this._emitUpdate();
    return { ok: true, count: evs.length, status: this.getPublicStatus() };
  }

  async connectLocalFiles(filePaths, kind = 'localFiles') {
    const list = Array.isArray(filePaths) ? filePaths.filter(Boolean).slice(0, 30) : [];
    if (!list.length) return { ok: false, canceled: true };
    const fileItems = [];
    const waItems = [];
    const calItems = [];
    for (const fp of list) {
      let st;
      try { st = fs.statSync(fp); } catch (_) { continue; }
      if (st.isDirectory()) {
        let entries = [];
        try { entries = fs.readdirSync(fp).slice(0, 20); } catch (_) { continue; }
        for (const ent of entries) {
          const full = path.join(fp, ent);
          if (/\.(txt|md|ics|csv|eml|json)$/i.test(ent)) list.push(full);
        }
        continue;
      }
      if (!st.isFile() || st.size > 2 * 1024 * 1024) continue;
      let raw = '';
      try { raw = fs.readFileSync(fp, 'utf8'); } catch (_) { continue; }
      const base = path.basename(fp);
      if (/\.ics$/i.test(base) || /BEGIN:VCALENDAR/i.test(raw.slice(0, 400))) {
        calItems.push(...parseIcsEvents(raw, { maxEvents: 40 }));
      } else if (kind === 'whatsappExport' || /whatsapp/i.test(base)) {
        waItems.push(...parseWhatsAppExportText(raw, { maxMessages: 80 }));
      } else {
        const waMaybe = parseWhatsAppExportText(raw, { maxMessages: 40 });
        if (waMaybe.length >= 3) waItems.push(...waMaybe);
        else fileItems.push({ source: 'local_file', name: base, text: raw.slice(0, 1200) });
      }
    }
    if (calItems.length) {
      this.state.cachedCalendar = [...calItems, ...(this.state.cachedCalendar || [])].slice(0, 80);
      this.state.sources.googleCalendar = Object.assign({}, this.state.sources.googleCalendar, { connected: true, mode: this.state.sources.googleCalendar.mode || 'ics_file', label: this.state.sources.googleCalendar.label || 'Local .ics Calendar', lastSyncAt: Date.now(), itemCount: this.state.cachedCalendar.length });
    }
    if (waItems.length || kind === 'whatsappExport' || kind === 'whatsapp') {
      this.state.cachedWhatsapp = [...waItems, ...(this.state.cachedWhatsapp || [])].slice(-MAX_PHONE_ITEMS);
      this.state.sources.whatsappExport = { connected: true, files: list.map((p) => path.basename(p)).slice(0, 10), msgCount: this.state.cachedWhatsapp.length, lastSyncAt: Date.now() };
      this.state.sources.whatsapp = { connected: true, mode: 'export', label: 'WhatsApp Export', lastSyncAt: Date.now(), msgCount: this.state.cachedWhatsapp.length };
    }
    if (fileItems.length || kind === 'localFiles') {
      this.state.cachedFiles = [...fileItems, ...(this.state.cachedFiles || [])].slice(-30);
      this.state.sources.localFiles = { connected: true, paths: list.map((p) => path.basename(p)).slice(0, 12), fileCount: this.state.cachedFiles.length, lastSyncAt: Date.now() };
    }
    this._save();
    this._appendMessage('assistant', `Imported real local data (${calItems.length} calendar events, ${waItems.length} WhatsApp messages, ${fileItems.length} documents). Ready to scan for upcoming appointments!`, {
      quickActions: [{ id: 'scan_now', label: 'Scan imported items now' }]
    });
    this._emitUpdate();
    return { ok: true, calCount: calItems.length, waCount: waItems.length, fileCount: fileItems.length, status: this.getPublicStatus() };
  }

  disconnectSource(sourceId) {
    const id = String(sourceId || '');
    if (id === 'gmail') {
      this.keyStore.removeAuxiliary(AUX_GMAIL_IMAP);
      this.state.cachedGmail = [];
      this.state.sources.gmail = { connected: false, mode: '', label: '', email: '', lastSyncAt: 0, itemCount: 0 };
      if (!this.state.sources.googleCalendar.connected || this.state.sources.googleCalendar.mode !== 'oauth') {
        this.keyStore.removeAuxiliary(AUX_GOOGLE_TOKENS);
      }
    } else if (id === 'googleCalendar') {
      this.state.cachedCalendar = [];
      this.state.sources.googleCalendar = { connected: false, mode: '', label: '', email: '', icsUrl: '', lastSyncAt: 0, itemCount: 0 };
      if (!this.state.sources.gmail.connected || this.state.sources.gmail.mode !== 'oauth') {
        this.keyStore.removeAuxiliary(AUX_GOOGLE_TOKENS);
      }
    } else if (id === 'phoneSync') {
      this.state.cachedPhoneSms = [];
      this.state.cachedPhoneNotifs = [];
      this.state.cachedPhoneCal = [];
      this.state.sources.phoneSync = { connected: false, deviceName: '', manufacturer: '', smsCount: 0, notifCount: 0, calCount: 0, lastSyncAt: 0 };
    } else if (id === 'localFiles') {
      this.state.cachedFiles = [];
      this.state.sources.localFiles = { connected: false, paths: [], fileCount: 0, lastSyncAt: 0 };
    } else if (id === 'whatsappExport' || id === 'whatsapp') {
      this.state.cachedWhatsapp = [];
      this.state.sources.whatsappExport = { connected: false, files: [], msgCount: 0, lastSyncAt: 0 };
      this.state.sources.whatsapp = { connected: false, mode: '', label: '', lastSyncAt: 0, msgCount: 0 };
    }
    this._save();
    this._emitUpdate();
    return this.getPublicStatus();
  }

  async _fetchRealGmail(searchQuery = '') {
    if (!this.state.sources.gmail.connected) return [];
    if (this.state.sources.gmail.mode === 'oauth') {
      const tok = await this._getValidGoogleAccessToken();
      if (!tok || !tok.access_token) return this.state.cachedGmail || [];
      const seenIds = new Set();
      const rawItems = [];
      const fetchList = async (q, maxResults) => {
        const listUrl = `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${maxResults}&q=${encodeURIComponent(q)}`;
        const lr = await fetch(listUrl, { headers: { 'Authorization': 'Bearer ' + tok.access_token } });
        if (!lr.ok) return;
        const lj = await lr.json().catch(() => ({}));
        for (const it of (Array.isArray(lj.messages) ? lj.messages : [])) {
          if (it && it.id && !seenIds.has(it.id)) {
            seenIds.add(it.id);
            rawItems.push(it.id);
          }
        }
      };
      if (searchQuery) await fetchList(searchQuery, 14).catch(() => {});
      await fetchList('newer_than:60d', 18).catch(() => {});
      const out = [];
      for (const msgId of rawItems.slice(0, 24)) {
        try {
          const mRes = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msgId)}?format=full`, {
            headers: { 'Authorization': 'Bearer ' + tok.access_token }
          });
          if (!mRes.ok) continue;
          const mj = await mRes.json();
          const hdrs = (mj.payload && mj.payload.headers) || [];
          const getH = (n) => ((hdrs.find((h) => String(h.name).toLowerCase() === n) || {}).value) || '';
          const unsub = getH('list-unsubscribe');
          const unsubUrlM = /<(https?:\/\/[^>]+)>/i.exec(unsub);
          const fullBody = extractGmailBodyText(mj.payload);
          const snippet = (fullBody || String(mj.snippet || '')).slice(0, 1600);
          out.push({
            id: mj.id,
            source: 'gmail',
            from: getH('from').slice(0, 100),
            subject: getH('subject').slice(0, 180),
            date: getH('date').slice(0, 60),
            unsubscribeUrl: unsubUrlM ? unsubUrlM[1].slice(0, 280) : '',
            snippet
          });
        } catch (_) {}
      }
      this.state.cachedGmail = out;
      this.state.sources.gmail.lastSyncAt = Date.now();
      this.state.sources.gmail.itemCount = out.length;
      return out;
    }
    if (this.state.sources.gmail.mode === 'imap') {
      const raw = await this.keyStore.getAsync(AUX_GMAIL_IMAP);
      if (!raw) return this.state.cachedGmail || [];
      try {
        const creds = JSON.parse(raw);
        const msgs = await fetchGmailImapMessages({ email: creds.email, appPassword: creds.appPassword, limit: 22 });
        this.state.cachedGmail = msgs;
        this.state.sources.gmail.lastSyncAt = Date.now();
        this.state.sources.gmail.itemCount = msgs.length;
        return msgs;
      } catch (_) {
        return this.state.cachedGmail || [];
      }
    }
    return this.state.cachedGmail || [];
  }

  async _fetchRealCalendar() {
    if (!this.state.sources.googleCalendar.connected) return [];
    if (this.state.sources.googleCalendar.mode === 'oauth') {
      const tok = await this._getValidGoogleAccessToken();
      if (!tok || !tok.access_token) return this.state.cachedCalendar || [];
      const timeMin = new Date(Date.now() - 86400000).toISOString();
      const timeMax = new Date(Date.now() + 60 * 86400000).toISOString();
      const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}&singleEvents=true&orderBy=startTime&maxResults=45`;
      const res = await fetch(url, { headers: { 'Authorization': 'Bearer ' + tok.access_token } });
      if (!res.ok) return this.state.cachedCalendar || [];
      const j = await res.json().catch(() => ({}));
      const evs = (j.items || []).map((ev) => {
        const s = (ev.start && (ev.start.dateTime || ev.start.date)) || '';
        return {
          id: ev.id,
          summary: String(ev.summary || '(Untitled)').slice(0, 140),
          startIso: s,
          endIso: (ev.end && (ev.end.dateTime || ev.end.date)) || '',
          dateLabel: s.slice(0, 10),
          timeLabel: s.includes('T') ? s.slice(11, 16) : 'All day',
          location: String(ev.location || '').slice(0, 160),
          description: String(ev.description || '').slice(0, 320),
          source: 'google_calendar'
        };
      });
      this.state.cachedCalendar = evs;
      this.state.sources.googleCalendar.lastSyncAt = Date.now();
      this.state.sources.googleCalendar.itemCount = evs.length;
      return evs;
    }
    if (this.state.sources.googleCalendar.mode === 'ics' && this.state.sources.googleCalendar.icsUrl) {
      try {
        const r = await fetch(this.state.sources.googleCalendar.icsUrl);
        if (r.ok) {
          const evs = parseIcsEvents(await r.text(), { maxEvents: 60 });
          this.state.cachedCalendar = evs;
          this.state.sources.googleCalendar.lastSyncAt = Date.now();
          this.state.sources.googleCalendar.itemCount = evs.length;
          return evs;
        }
      } catch (_) {}
    }
    return this.state.cachedCalendar || [];
  }

  async createRealCalendarEvent({ summary, startIso, endIso, location, description }) {
    if (!this.state.sources.googleCalendar.connected || this.state.sources.googleCalendar.mode !== 'oauth') {
      return { ok: false, error: 'Connect Google Calendar via OAuth to add events directly.' };
    }
    const tok = await this._getValidGoogleAccessToken();
    if (!tok || !tok.access_token) return { ok: false, error: 'Google Calendar authorization expired. Reconnect it in Sources.' };
    const startDate = new Date(startIso);
    if (Number.isNaN(startDate.getTime())) return { ok: false, error: 'Invalid event date/time.' };
    const endDate = endIso && !Number.isNaN(new Date(endIso).getTime()) ? new Date(endIso) : new Date(startDate.getTime() + 3600000);
    const body = {
      summary: String(summary || 'Reminder').slice(0, 120),
      location: String(location || '').slice(0, 160),
      description: String(description || 'Added by Juno AI').slice(0, 500),
      start: { dateTime: startDate.toISOString() },
      end: { dateTime: endDate.toISOString() }
    };
    const res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + tok.access_token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: (j.error && j.error.message) || (`HTTP ${res.status}`) };
    await this._fetchRealCalendar().catch(() => {});
    this._save();
    this._emitUpdate();
    return { ok: true, eventId: j.id, htmlLink: j.htmlLink || '', summary: body.summary };
  }

  _collectRealContextText(gmailQuery = '') {
    const sections = [];
    const gm = this.state.cachedGmail || [];
    if (gm.length) {
      sections.push('REAL GMAIL MESSAGES' + (gmailQuery ? ` (query: ${gmailQuery})` : '') + ':\n' + gm.slice(0, 24).map((m) => `- [${m.date}] From: ${m.from} | Subject: ${m.subject}${m.unsubscribeUrl ? ' | Manage/Unsubscribe: ' + m.unsubscribeUrl : ''} | Body: ${m.snippet}`).join('\n'));
    }
    const cal = [...(this.state.cachedCalendar || []), ...(this.state.cachedPhoneCal || [])];
    if (cal.length) {
      sections.push('REAL CALENDAR EVENTS (Google / Samsung / ICS):\n' + cal.slice(0, 35).map((e) => `- ${e.dateLabel} ${e.timeLabel} | ${e.summary}${e.location ? ' | Location: ' + e.location : ''}${e.description ? ' | ' + e.description.slice(0, 140) : ''}`).join('\n'));
    }
    const sms = this.state.cachedPhoneSms || [];
    if (sms.length) {
      sections.push('REAL PHONE SMS MESSAGES:\n' + sms.slice(0, 30).map((m) => `- [${m.date}] ${m.sender}: ${m.text}`).join('\n'));
    }
    const pn = this.state.cachedPhoneNotifs || [];
    if (pn.length) {
      sections.push('REAL WHATSAPP / MESSENGER / PHONE NOTIFICATIONS:\n' + pn.slice(0, 40).map((m) => `- [${m.app || 'Message'} · ${m.date}] ${m.sender}: ${m.text}`).join('\n'));
    }
    const wa = this.state.cachedWhatsapp || [];
    if (wa.length) {
      sections.push('REAL WHATSAPP EXPORT MESSAGES:\n' + wa.slice(-30).map((m) => `- [${m.date}] ${m.sender}: ${m.text}`).join('\n'));
    }
    const files = this.state.cachedFiles || [];
    if (files.length) {
      sections.push('REAL LOCAL FILES:\n' + files.slice(0, 12).map((f) => `- File ${f.name}: ${String(f.text || '').replace(/\s+/g, ' ').slice(0, 380)}`).join('\n'));
    }
    return sections.join('\n\n');
  }

  _pickModel(preferredGemini, preferredOpenRouter) {
    const prov = this.getConfirmedProvider();
    if (prov === 'openrouter') return preferredOpenRouter;
    if (prov === 'gemini') return preferredGemini;
    const s = this.settingsStore && this.settingsStore.get ? this.settingsStore.get() : {};
    if (prov === 'anthropic') return (s && s.activeModel) || 'claude-haiku-5-5';
    if (prov === 'openai') return (s && s.activeModel) || 'gpt-6-luna';
    return preferredGemini;
  }

  async _callAiModel({ model, thinkingLevel, systemText, userText, attachments = [], skipUsage = false, maxOutputTokens = 2048 }) {
    const apiKey = this.getActiveKey();
    if (!apiKey) throw new Error('Add an API key in Settings first so Juno AI can analyze your real connected sources.');
    const parts = [];
    for (const att of (Array.isArray(attachments) ? attachments.slice(0, 6) : [])) {
      if (!att) continue;
      if (att.base64 && att.mime) {
        parts.push({ inlineData: { mimeType: att.mime, data: String(att.base64) } });
      } else if (att.text) {
        parts.push({ text: `[Attached ${att.name || 'file'}]:\n${String(att.text).slice(0, 8000)}` });
      }
    }
    parts.push({ text: userText });
    const payload = {
      systemInstruction: { parts: [{ text: systemText }] },
      contents: [{ role: 'user', parts }],
      generationConfig: {
        maxOutputTokens,
        thinkingConfig: { thinkingLevel, includeThoughts: false }
      }
    };
    const res = await this.router.generate(model, payload, { key: apiKey, timeoutMs: 45000, skipUsage });
    return extractModelText(res);
  }

  async scanNow({ notify = true } = {}) {
    if (this._scanning) return { ok: false, busy: true };
    if (!this._hasAnyConnectedSource()) {
      const emptyMsg = 'No sources paired yet. Connect Gmail, Calendar, WhatsApp/SMS, or local files from Connectors so I can check your real appointments.';
      this._appendMessage('assistant', emptyMsg);
      this._emitUpdate();
      return { ok: true, empty: true, message: emptyMsg, status: this.getPublicStatus() };
    }
    this._scanning = true;
    this._emitStatus('Reviewing sources…', 'scan');
    try {
      if (this.state.sources.gmail.connected) {
        this._emitStatus('Checking Gmail…', 'gmail');
        await this._fetchRealGmail().catch(() => {});
      }
      if (this.state.sources.googleCalendar.connected) {
        this._emitStatus('Reviewing Calendar…', 'googleCalendar');
        await this._fetchRealCalendar().catch(() => {});
      }
      const context = this._collectRealContextText();
      if (!context.trim()) {
        const msg = 'I checked your connected sources and found zero recent emails, calendar events, or messages right now.';
        this._appendMessage('assistant', msg);
        this.state.lastScanAt = Date.now();
        this._save();
        this._emitUpdate();
        return { ok: true, empty: true, message: msg, status: this.getPublicStatus() };
      }
      this._emitStatus('Spotting appointments & reminders…', 'analyze');
      const userName = this._userName();
      const todayIso = new Date().toISOString().slice(0, 10);
      const sysPrompt = [
        'You are Juno AI\'s hidden proactive reminder & subscription watchdog. Never mention Meta or Muse.',
        `Today is ${todayIso}. User name: "${userName}".`,
        '1) Extract ONLY REAL upcoming appointments, special occasions, birthdays, weddings, funerals, hospital/dental/cardiology visits, flights, exams, deadlines, and bills from the data below.',
        '2) ALSO detect any active PAID SUBSCRIPTIONS, recurring memberships, auto-renewals, invoices, or trial renewals visible in Gmail, SMS, or WhatsApp (e.g. OpenAI/ChatGPT, Claude, OpenRouter credits/auto-topup, Netflix, Spotify, YouTube, Apple, Adobe, etc.) so Juno can proactively message the user and ask if they want to KEEP or END it.',
        'ZERO fabrication! If nothing exists, return empty arrays.',
        'Return STRICT JSON ONLY with shape:',
        '{"reminders":[{"kind":"dental|hospital|birthday|wedding|funeral|meeting|flight|bill|occasion","title":"short title","dateLabel":"e.g. Wednesday, Dec 25","isoDate":"YYYY-MM-DD","timeLabel":"e.g. 10:00 AM","location":"exact real address/clinic/venue if present else empty","source":"gmail|google_calendar|samsung_calendar|sms|whatsapp|file","friendlyMessage":"Hey ' + userName + ', you have ..."}],"subscriptions":[{"service":"exact service name","amount":"e.g. $20/mo or empty","billingCycle":"monthly|yearly|trial|renewal","dateLabel":"date seen","manageUrl":"https://... cancel/manage URL if present else empty","source":"gmail|sms|whatsapp","friendlyMessage":"Hey ' + userName + ', I saw a subscription/charge from ... Do you want to end it or keep it?"}],"learnings":["short factual bullet strictly grounded in the real data"]}'
      ].join('\n');
      const rawReply = await this._callAiModel({
        model: this._pickModel(BRIEF_CHAT_SCANNER_MODEL, 'google/' + BRIEF_CHAT_SCANNER_MODEL),
        thinkingLevel: 'LOW',
        systemText: sysPrompt,
        userText: context.slice(0, 28000),
        skipUsage: true,
        maxOutputTokens: 3072
      });
      const parsed = extractRemindersFromModelJson(rawReply, userName);
      const seenSet = new Set(this.state.seenReminderIds || []);
      const seenSubSet = new Set(this.state.seenSubscriptionIds || []);
      let newlyAdded = 0;
      for (const rem of parsed.reminders) {
        if (!seenSet.has(rem.id)) {
          seenSet.add(rem.id);
          newlyAdded += 1;
          this.state.reminders.unshift(rem);
          this._appendMessage('assistant', rem.friendlyMessage, {
            reminderCard: rem,
            mapsAction: rem.location ? { destination: rem.location, label: rem.title, url: buildGoogleMapsUrl(rem.location) } : null
          });
          if (notify) {
            try { this.onNotify({ title: 'Juno AI Reminder', body: rem.friendlyMessage, location: rem.location || '' }); } catch (_) {}
          }
        }
      }
      if (!Array.isArray(this.state.subscriptions)) this.state.subscriptions = [];
      for (const sub of parsed.subscriptions) {
        if (!seenSubSet.has(sub.id)) {
          seenSubSet.add(sub.id);
          newlyAdded += 1;
          this.state.subscriptions.unshift(sub);
          this._appendMessage('assistant', sub.friendlyMessage, {
            subscriptionAction: {
              id: sub.id,
              service: sub.service,
              amount: sub.amount,
              manageUrl: sub.manageUrl,
              status: 'pending'
            }
          });
          if (notify) {
            try { this.onNotify({ title: `Juno AI · ${sub.service} Subscription`, body: sub.friendlyMessage }); } catch (_) {}
          }
        }
      }
      if (this.state.reminders.length > MAX_REMINDERS) this.state.reminders = this.state.reminders.slice(0, MAX_REMINDERS);
      if (this.state.subscriptions.length > MAX_SUBSCRIPTIONS) this.state.subscriptions = this.state.subscriptions.slice(0, MAX_SUBSCRIPTIONS);
      this.state.seenReminderIds = Array.from(seenSet).slice(-400);
      this.state.seenSubscriptionIds = Array.from(seenSubSet).slice(-200);
      this.state.appointments = [...(this.state.cachedCalendar || []), ...(this.state.cachedPhoneCal || [])].slice(0, 50);
      if (parsed.learnings.length) {
        this.state.learnings = parsed.learnings;
        this._appendMessage('assistant', 'Here are a few things I learned about you:', { learningsCard: parsed.learnings });
      }
      if (newlyAdded === 0 && !parsed.learnings.length) {
        const checkedParts = [];
        if (this.state.cachedGmail && this.state.cachedGmail.length) checkedParts.push(`${this.state.cachedGmail.length} Gmail message(s)`);
        if (this.state.appointments && this.state.appointments.length) checkedParts.push(`${this.state.appointments.length} calendar event(s)`);
        if (this.state.cachedPhoneSms && this.state.cachedPhoneSms.length) checkedParts.push(`${this.state.cachedPhoneSms.length} SMS message(s)`);
        const summary = checkedParts.length ? checkedParts.join(', ') : 'your connected sources';
        this._appendMessage('assistant', `I finished checking ${summary} — no new upcoming appointments, subscriptions, or special occasions turned up right now.`);
      }
      if (newlyAdded > 0) this.state.unreadCount = (Number(this.state.unreadCount) || 0) + newlyAdded;
      this.state.lastScanAt = Date.now();
      this._save();
      this._emitUpdate();
      return { ok: true, newlyAdded, totalReminders: this.state.reminders.length, learningsCount: parsed.learnings.length, status: this.getPublicStatus() };
    } catch (err) {
      const errMsg = `I ran into a problem checking your connected sources: ${err.message || err}`;
      this._appendMessage('assistant', errMsg);
      this._emitUpdate();
      return { ok: false, error: err.message || 'Scan failed.', status: this.getPublicStatus() };
    } finally {
      this._scanning = false;
      this._emitStatus('', '');
    }
  }

  async sendMessage({ text, attachments = [] }) {
    const clean = String(text || '').trim();
    const attList = Array.isArray(attachments) ? attachments.slice(0, 6) : [];
    if (!clean && !attList.length) return { ok: false, error: 'Message is empty.' };
    const displayMsg = clean || (`Attached ${attList.map((a) => a && a.name).filter(Boolean).join(', ')}`);
    this._appendMessage('user', displayMsg);
    this._emitUpdate();

    try {
      const wantsMaps = /\b(route|directions?|navigate|map|maps|how do i get|drive to|take me to)\b/i.test(clean);
      const qWords = clean.toLowerCase().replace(/[^\w\s]/g, ' ').trim().split(/\s+/).filter((w) => w.length > 2 && !GMAIL_QUERY_STOPWORDS.has(w)).slice(0, 4);
      if (this.state.sources.gmail.connected && (qWords.length || /\b(gmail|email|mail|inbox|openrouter|sub|receipt|news|update)\b/i.test(clean))) {
        this._emitStatus('Checking Gmail…', 'gmail');
        await this._fetchRealGmail(qWords.join(' OR ')).catch(() => {});
      }
      if (this.state.sources.googleCalendar.connected) {
        this._emitStatus('Checking Calendar…', 'googleCalendar');
        await this._fetchRealCalendar().catch(() => {});
      }

      const context = this._collectRealContextText();
      const userName = this._userName();
      const todayIso = new Date().toISOString().slice(0, 10);
      const recentHistory = this.state.messages.slice(-12).map((m) => `${m.role === 'user' ? 'User' : 'Juno'}: ${m.text}`).join('\n');
      const sysPrompt = [
        `You are Juno inside Juno AI — a thorough, intelligent personal assistant for ${userName}.`,
        'NEVER mention Meta or Muse.',
        `Today is ${todayIso}.`,
        'Use ONLY the REAL synced data below (Gmail full bodies, Google/Samsung Calendar, SMS, WhatsApp/Messenger, Local Files, and user attachments). Never invent or fabricate emails, events, or models.',
        'GIVE DETAILED, WELL-STRUCTURED, LONG REPLIES when summarizing emails, newsletters (e.g. OpenRouter), subscriptions, schedules, or documents: list specific dates, senders, subjects, model/product names, prices, and direct takeaways with clear bullet points — never give a vague 1-sentence brush-off.',
        'If something truly is not in the connected emails/messages yet, explain specifically what you searched and what WAS in those emails.',
        'GOOGLE MAPS ROUTING RULE: If the user asks to set a route, open Google Maps, or get directions to a clinic/hospital/venue/location found in their data (or named by them), append [[BRIEF_OPEN_MAPS:{"destination":"exact real address or place name","label":"short name"}]] at the very end.',
        'CALENDAR RULE: If the user explicitly asks to add an event found in Gmail/SMS/WhatsApp to their calendar, append [[BRIEF_ADD_EVENT:{"summary":"title","startIso":"ISO-8601","location":"place"}]] at the very end.',
        context ? `\n--- REAL CONNECTED DATA ---\n${context.slice(0, 28000)}` : '\n--- REAL CONNECTED DATA ---\n(No sources connected or no items synced yet.)',
        `\n--- RECENT CHAT ---\n${recentHistory}`
      ].join('\n');

      this._emitStatus('Replying…', 'chat');
      const rawReply = await this._callAiModel({
        model: this._pickModel(BRIEF_CHAT_CONVO_MODEL, 'google/' + BRIEF_CHAT_CONVO_MODEL),
        thinkingLevel: 'MEDIUM',
        systemText: sysPrompt,
        userText: clean || 'Please review the attached content in detail.',
        attachments: attList,
        skipUsage: false,
        maxOutputTokens: 4096
      });
      const mParsed = extractMapsActionTag(rawReply);
      const eParsed = extractAddEventTag(mParsed.text);
      let mapsAction = mParsed.mapsAction;
      if (!mapsAction && wantsMaps) {
        const hitLoc = (this.state.reminders || []).find((r) => r && r.location);
        if (hitLoc) {
          mapsAction = { destination: hitLoc.location, label: hitLoc.title, url: buildGoogleMapsUrl(hitLoc.location) };
        }
      }
      const msg = this._appendMessage('assistant', eParsed.text || (mapsAction ? `Opening Google Maps with directions to ${mapsAction.destination}.` : 'I checked your connected sources.'), {
        mapsAction,
        addEventAction: eParsed.addEventAction
      });
      if (mapsAction && mapsAction.url) {
        this._emitStatus('Opening Google Maps…', 'maps');
        this.onEvent('briefchat:open-maps', mapsAction);
      }
      this._emitUpdate();
      return { ok: true, message: msg, mapsAction, addEventAction: eParsed.addEventAction, status: this.getPublicStatus() };
    } catch (err) {
      const msg = this._appendMessage('assistant', `I ran into a problem checking your data: ${err.message || err}`);
      this._emitUpdate();
      return { ok: false, error: err.message, message: msg, status: this.getPublicStatus() };
    } finally {
      this._emitStatus('', '');
    }
  }

  ingestPhoneSyncPayload(payload) {
    const devName = String((payload && payload.deviceName) || 'Android Phone').slice(0, 60);
    const mfg = String((payload && payload.manufacturer) || '').slice(0, 40);
    const sms = Array.isArray(payload.sms) ? payload.sms.slice(0, 80) : [];
    const notifs = Array.isArray(payload.notifications) ? payload.notifications.slice(0, 120) : [];
    const cal = Array.isArray(payload.calendarEvents) ? payload.calendarEvents.slice(0, 80) : [];
    this.state.cachedPhoneSms = sms;
    this.state.cachedPhoneNotifs = notifs;
    this.state.cachedPhoneCal = cal;
    this.state.sources.phoneSync = {
      connected: true,
      deviceName: devName,
      manufacturer: mfg,
      smsCount: sms.length,
      notifCount: notifs.length,
      calCount: cal.length,
      lastSyncAt: Date.now()
    };
    if (notifs.some((n) => /whatsapp/i.test(String(n && n.app || '')))) {
      this.state.sources.whatsapp = { connected: true, mode: 'phone_sync', label: 'Paired via ' + devName, lastSyncAt: Date.now(), msgCount: notifs.length };
    }
    this._save();
    this._emitUpdate();
    this.scanNow({ notify: true }).catch(() => {});
    return { ok: true, sms: sms.length, notifications: notifs.length, calendarEvents: cal.length };
  }

  startPhoneSyncServer() {
    if (this._syncServer) return;
    const port = (this.state.phoneSync && this.state.phoneSync.port) || DEFAULT_SYNC_PORT;
    const server = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, service: 'brief-chat-sync' }));
      }
      if (req.method === 'POST' && req.url === '/sync') {
        const pin = String(req.headers['x-brief-pin'] || '').trim();
        if (!safeTimingEqual(pin, this.state.phoneSync && this.state.phoneSync.pin)) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ok: false, error: 'Invalid Juno AI pairing PIN.' }));
        }
        let body = '';
        req.on('data', (chunk) => {
          body += chunk.toString('utf8');
          if (body.length > 2 * 1024 * 1024) { try { req.destroy(); } catch (_) {} }
        });
        req.on('end', () => {
          try {
            const out = this.ingestPhoneSyncPayload(JSON.parse(body || '{}'));
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(out));
          } catch (e) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: e.message }));
          }
        });
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });
    server.on('error', () => { this._syncServer = null; });
    server.listen(port, '0.0.0.0', () => {
      this._syncServer = server;
    });
  }

  startBackgroundScanner() {
    if (this._scanTimer) return;
    // Proactive startup check 4s after launch if already paired — finds reminders & subscriptions automatically without user asking!
    this._startupScanTimer = setTimeout(() => {
      this._startupScanTimer = null;
      if (this._hasAnyConnectedSource() && !this._scanning && this.getActiveKey()) {
        this.scanNow({ notify: true }).catch(() => {});
      }
    }, 4500);
    this._scanTimer = setInterval(() => {
      if (this._hasAnyConnectedSource() && !this._scanning && this.getActiveKey()) {
        this.scanNow({ notify: true }).catch(() => {});
      }
    }, 5 * 60 * 1000);
  }

  dispose() {
    if (this._startupScanTimer) { clearTimeout(this._startupScanTimer); this._startupScanTimer = null; }
    if (this._scanTimer) { clearInterval(this._scanTimer); this._scanTimer = null; }
    if (this._pendingOAuthCancel) { try { this._pendingOAuthCancel(); } catch (_) {} }
    if (this._syncServer) { try { this._syncServer.close(); } catch (_) {} this._syncServer = null; }
  }
}

module.exports = {
  BriefChatManager,
  BRIEF_CHAT_SCANNER_MODEL,
  BRIEF_CHAT_CONVO_MODEL,
  buildGoogleMapsUrl,
  extractMapsActionTag,
  extractAddEventTag,
  parseIcsEvents,
  parseWhatsAppExportText,
  extractRemindersFromModelJson
};
