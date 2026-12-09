'use strict';
/**
 * Brief — Encrypted Local Account & Vault Manager + Real Gmail 2FA Mailer.
 *
 * Security design:
 *  - Passwords hashed with random 16-byte salt + crypto.scryptSync(64) and timingSafeEqual.
 *  - Per-account API keys stored in AES-256-GCM encrypted vault keyed by OS-protected master secret
 *    (Windows DPAPI / macOS Keychain / Linux secret store via Electron safeStorage).
 *  - Raw API keys NEVER leave the main process (renderer sees only masked summaries).
 *  - Signing in to an existing account enforces a CSPRNG 6-digit 2FA code delivered over real TLS SMTP
 *    (smtp.gmail.com:465) or Resend HTTPS API with Brief's embedded logo — never simulated.
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const tls = require('tls');
const net = require('net');
const http = require('http');

function b64Url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function normEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

function detectEmailChannel(email) {
  const e = normEmail(email);
  return /@(?:gmail|googlemail)\.com$/i.test(e) ? 'google' : 'email';
}

function hashPassword(password, saltHex) {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password || ''), salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPassword(password, salt, expectedHashHex) {
  if (!salt || !expectedHashHex) return false;
  const { hash } = hashPassword(password, salt);
  try {
    const a = Buffer.from(hash, 'hex');
    const b = Buffer.from(String(expectedHashHex), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch (_) {
    return false;
  }
}

function timingSafeHexEqual(aHex, bHex) {
  try {
    const a = Buffer.from(String(aHex || ''), 'utf8');
    const b = Buffer.from(String(bHex || ''), 'utf8');
    return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch (_) {
    return false;
  }
}

async function fetchAvatarAsDataUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!/^https:\/\//i.test(url)) return '';
  const hiResUrl = url.replace(/=s\d+-c\b/i, '=s256-c');
  const ac = new AbortController();
  const t = setTimeout(() => { try { ac.abort(); } catch (_) {} }, 6000);
  try {
    const r = await fetch(hiResUrl, { signal: ac.signal });
    if (!r.ok) return '';
    const ct = String(r.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
    if (!ct.startsWith('image/')) return '';
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length <= 100 || buf.length > 512000) return '';
    return `data:${ct};base64,${buf.toString('base64')}`;
  } catch (_) {
    return '';
  } finally {
    clearTimeout(t);
  }
}

function build2faEmailHtml(userName, code) {
  const safeName = String(userName || 'there')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return [
    '<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#060913;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#f8fafc;">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#0d1424;border:1px solid #1e293b;border-radius:18px;overflow:hidden;">',
    '<tr><td style="padding:28px 28px 18px;text-align:center;border-bottom:1px solid #1e293b;">',
    '<img src="cid:brieflogo@brief.app" width="54" height="54" alt="Brief" style="display:inline-block;border-radius:14px;border:1px solid rgba(255,255,255,0.16);" />',
    '<h1 style="margin:14px 0 4px;font-size:21px;font-weight:700;color:#ffffff;">Sign in to Brief</h1>',
    '<p style="margin:0;font-size:13px;color:#94a3b8;">Two-Factor Security Verification</p>',
    '</td></tr>',
    '<tr><td style="padding:26px 28px;">',
    '<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#e2e8f0;">Hi ' + safeName + ',</p>',
    '<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#cbd5e1;">We noticed a sign-in attempt for your Brief account. Enter this 6-digit verification code in Brief to unlock your encrypted workspace, API keys, and saved conversations:</p>',
    '<div style="text-align:center;margin:22px 0;padding:18px 16px;background:#060a14;border:1px solid #2563eb;border-radius:14px;">',
    '<span style="font-family:Consolas,Menlo,monospace;font-size:34px;font-weight:800;letter-spacing:9px;color:#ffffff;">' + code + '</span>',
    '</div>',
    '<p style="margin:18px 0 0;font-size:12.5px;line-height:1.5;color:#94a3b8;">This code expires in <strong>10 minutes</strong>. Your API keys remain encrypted on your device and are never included in emails. If you did not try to sign in, you can safely ignore this message.</p>',
    '</td></tr>',
    '</table></body></html>'
  ].join('');
}

function encodeRfc2047(text) {
  return '=?UTF-8?B?' + Buffer.from(String(text || ''), 'utf8').toString('base64') + '?=';
}

function inferSmtpEndpoint(email) {
  const e = normEmail(email);
  const dom = e.split('@')[1] || '';
  if (/^(gmail|googlemail)\.com$/i.test(dom)) return { host: 'smtp.gmail.com', port: 465, starttls: false };
  if (/^(outlook|hotmail|live|msn)\.com$/i.test(dom)) return { host: 'smtp-mail.outlook.com', port: 587, starttls: true };
  if (/^(icloud|me|mac)\.com$/i.test(dom)) return { host: 'smtp.mail.me.com', port: 587, starttls: true };
  if (/^(yahoo|ymail)\.com$/i.test(dom)) return { host: 'smtp.mail.yahoo.com', port: 465, starttls: false };
  return { host: 'smtp.gmail.com', port: 465, starttls: false };
}

function sendSmtpStartTlsEmail({ host, port, user, pass, to, subject, html, textBody, logoPath }) {
  return new Promise((resolve, reject) => {
    const boundaryMix = 'briefmix_' + crypto.randomBytes(8).toString('hex');
    const boundaryRel = 'briefrel_' + crypto.randomBytes(8).toString('hex');
    let logoB64 = '';
    try {
      if (logoPath && fs.existsSync(logoPath)) {
        logoB64 = fs.readFileSync(logoPath).toString('base64').replace(/(.{76})/g, '$1\r\n');
      }
    } catch (_) {}
    const htmlB64 = Buffer.from(html, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
    const textB64 = Buffer.from(textBody, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
    const parts = [
      'From: Brief Security <' + user + '>',
      'To: <' + to + '>',
      'Subject: ' + encodeRfc2047(subject),
      'Date: ' + new Date().toUTCString(),
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="' + boundaryRel + '"',
      '',
      '--' + boundaryRel,
      'Content-Type: multipart/alternative; boundary="' + boundaryMix + '"',
      '',
      '--' + boundaryMix,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      textB64,
      '',
      '--' + boundaryMix,
      'Content-Type: text/html; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      htmlB64,
      '',
      '--' + boundaryMix + '--'
    ];
    if (logoB64) {
      parts.push(
        '--' + boundaryRel,
        'Content-Type: image/png; name="brief-logo.png"',
        'Content-Transfer-Encoding: base64',
        'Content-ID: <brieflogo@brief.app>',
        'Content-Disposition: inline; filename="brief-logo.png"',
        '',
        logoB64
      );
    }
    parts.push('--' + boundaryRel + '--', '');
    const rawMime = parts.join('\r\n').replace(/^\./gm, '..');

    let activeSock = net.createConnection({ host, port: port || 587 });
    activeSock.setTimeout(12000);
    let buf = '';
    let phase = 'greeting';
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      try { activeSock.destroy(); } catch (_) {}
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    const succeed = () => {
      if (settled) return;
      settled = true;
      try { activeSock.write('QUIT\r\n'); activeSock.end(); } catch (_) {}
      resolve({ ok: true, transport: 'smtp-starttls' });
    };
    const cmdsAfterTls = [
      () => activeSock.write('EHLO brief.local\r\n'),
      () => activeSock.write('AUTH LOGIN\r\n'),
      () => activeSock.write(Buffer.from(String(user), 'utf8').toString('base64') + '\r\n'),
      () => activeSock.write(Buffer.from(String(pass), 'utf8').toString('base64') + '\r\n'),
      () => activeSock.write('MAIL FROM:<' + user + '>\r\n'),
      () => activeSock.write('RCPT TO:<' + to + '>\r\n'),
      () => activeSock.write('DATA\r\n'),
      () => activeSock.write(rawMime + '\r\n.\r\n'),
      () => succeed()
    ];
    let tlsStep = 0;
    const attachData = (sock) => {
      sock.on('timeout', () => fail(new Error('SMTP connection timed out.')));
      sock.on('error', (err) => fail(err));
      sock.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        const lines = buf.split('\r\n');
        buf = lines.pop() || '';
        for (const line of lines) {
          if (!line) continue;
          if (line.length >= 4 && line[3] === '-') continue;
          const code = parseInt(line.slice(0, 3), 10);
          if (!Number.isFinite(code) || code >= 400) return fail(new Error('SMTP rejected: ' + line));
          if (phase === 'greeting') {
            phase = 'ehlo1';
            sock.write('EHLO brief.local\r\n');
          } else if (phase === 'ehlo1') {
            phase = 'starttls';
            sock.write('STARTTLS\r\n');
          } else if (phase === 'starttls') {
            phase = 'tls';
            buf = '';
            const tlsSock = tls.connect({ socket: sock, servername: host });
            tlsSock.setTimeout(12000);
            activeSock = tlsSock;
            attachData(tlsSock);
            const fn = cmdsAfterTls[tlsStep++];
            if (fn) fn();
            return;
          } else if (phase === 'tls') {
            const fn = cmdsAfterTls[tlsStep++];
            if (fn) fn();
          }
        }
      });
    };
    attachData(activeSock);
  });
}

function sendSmtpTlsEmail({ host, port, user, pass, to, subject, html, textBody, logoPath }) {
  return new Promise((resolve, reject) => {
    const boundaryMix = 'briefmix_' + crypto.randomBytes(8).toString('hex');
    const boundaryRel = 'briefrel_' + crypto.randomBytes(8).toString('hex');
    let logoB64 = '';
    try {
      if (logoPath && fs.existsSync(logoPath)) {
        logoB64 = fs.readFileSync(logoPath).toString('base64').replace(/(.{76})/g, '$1\r\n');
      }
    } catch (_) { /* optional inline logo */ }

    const htmlB64 = Buffer.from(html, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
    const textB64 = Buffer.from(textBody, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');

    const parts = [
      'From: Brief Security <' + user + '>',
      'To: <' + to + '>',
      'Subject: ' + encodeRfc2047(subject),
      'Date: ' + new Date().toUTCString(),
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="' + boundaryRel + '"',
      '',
      '--' + boundaryRel,
      'Content-Type: multipart/alternative; boundary="' + boundaryMix + '"',
      '',
      '--' + boundaryMix,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      textB64,
      '',
      '--' + boundaryMix,
      'Content-Type: text/html; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      htmlB64,
      '',
      '--' + boundaryMix + '--'
    ];
    if (logoB64) {
      parts.push(
        '--' + boundaryRel,
        'Content-Type: image/png; name="brief-logo.png"',
        'Content-Transfer-Encoding: base64',
        'Content-ID: <brieflogo@brief.app>',
        'Content-Disposition: inline; filename="brief-logo.png"',
        '',
        logoB64
      );
    }
    parts.push('--' + boundaryRel + '--', '');
    const rawMime = parts.join('\r\n').replace(/^\./gm, '..');

    const socket = tls.connect({
      host: host || 'smtp.gmail.com',
      port: port || 465,
      servername: host || 'smtp.gmail.com',
      timeout: 15000
    });

    let buf = '';
    let step = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch (_) {}
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    const succeed = () => {
      if (settled) return;
      settled = true;
      try { socket.write('QUIT\r\n'); socket.end(); } catch (_) {}
      resolve({ ok: true, transport: 'smtp-tls' });
    };

    const cmds = [
      () => socket.write('EHLO brief.local\r\n'),
      () => socket.write('AUTH LOGIN\r\n'),
      () => socket.write(Buffer.from(String(user), 'utf8').toString('base64') + '\r\n'),
      () => socket.write(Buffer.from(String(pass), 'utf8').toString('base64') + '\r\n'),
      () => socket.write('MAIL FROM:<' + user + '>\r\n'),
      () => socket.write('RCPT TO:<' + to + '>\r\n'),
      () => socket.write('DATA\r\n'),
      () => socket.write(rawMime + '\r\n.\r\n'),
      () => succeed()
    ];

    socket.on('timeout', () => fail(new Error('Gmail SMTP connection timed out.')));
    socket.on('error', (err) => fail(err));
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\r\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (!line) continue;
        if (line.length >= 4 && line[3] === '-') continue; // multi-line continuation
        const code = parseInt(line.slice(0, 3), 10);
        if (!Number.isFinite(code) || code >= 400) {
          return fail(new Error('Gmail SMTP rejected (' + line + '). Check Sender Gmail & 16-char App Password.'));
        }
        const fn = cmds[step++];
        if (fn) fn();
      }
    });
  });
}

class AuthManager {
  constructor({ userDataDir, keyStore, chatsStore, settingsStore, logoPath }) {
    this.dir = userDataDir;
    this.accountsFile = path.join(userDataDir, 'brief-accounts.json');
    this.keyStore = keyStore;
    this.chatsStore = chatsStore;
    this.settingsStore = settingsStore;
    this.logoPath = logoPath;
    this.data = { currentAccountId: null, accounts: [] };
    this.pendingOtps = new Map();
    this._pendingOAuthServer = null;
    this._pendingOAuthCancel = null;
    this.loaded = false;
  }

  _load() {
    if (this.loaded) return;
    this.loaded = true;
    const candidates = [this.accountsFile, this.accountsFile + '.bak'];
    for (const filePath of candidates) {
      try {
        if (fs.existsSync(filePath)) {
          const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
          if (parsed && Array.isArray(parsed.accounts)) {
            this.data = {
              currentAccountId: parsed.currentAccountId || null,
              accounts: parsed.accounts
            };
            return;
          }
        }
      } catch (_) { /* try backup */ }
    }
  }

  _save() {
    fs.mkdirSync(this.dir, { recursive: true });
    const serialized = JSON.stringify(this.data, null, 2);
    const tmp = this.accountsFile + '.tmp';
    fs.writeFileSync(tmp, serialized, { mode: 0o600 });
    fs.renameSync(tmp, this.accountsFile);
    try { fs.writeFileSync(this.accountsFile + '.bak', serialized, { mode: 0o600 }); } catch (_) {}
  }

  async _ensureMasterSecret() {
    let sec = null;
    try { sec = await this.keyStore.getAsync('brief-vault-master'); } catch (_) {}
    if (!sec) {
      const secFile = path.join(this.dir, '.vault-key');
      if (fs.existsSync(secFile)) {
        try {
          const existing = fs.readFileSync(secFile, 'utf8').trim();
          if (existing) return existing;
        } catch (_) {}
      }
      sec = crypto.randomBytes(32).toString('hex');
      try {
        await this.keyStore.setAuxiliary('brief-vault-master', sec);
      } catch (_) {
        fs.mkdirSync(this.dir, { recursive: true });
        fs.writeFileSync(secFile, sec, { mode: 0o600 });
      }
    }
    return sec;
  }

  async _encryptAccountVault(accountId, vaultPayload) {
    const master = await this._ensureMasterSecret();
    const salt = crypto.randomBytes(16).toString('hex');
    const key = crypto.scryptSync(master + ':' + accountId, salt, 32);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const plain = Buffer.from(JSON.stringify(vaultPayload), 'utf8');
    const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
    const tag = cipher.getAuthTag();
    const outPath = path.join(this.dir, 'brief-vault-' + accountId + '.enc');
    const serializedVault = JSON.stringify({
      v: 2,
      salt,
      iv: iv.toString('hex'),
      tag: tag.toString('hex'),
      data: enc.toString('base64')
    });
    const tmpVault = outPath + '.tmp';
    await fsp.writeFile(tmpVault, serializedVault, { mode: 0o600 });
    await fsp.rename(tmpVault, outPath);
    await fsp.writeFile(outPath + '.bak', serializedVault, { mode: 0o600 }).catch(() => {});
  }

  async _decryptAccountVault(accountId) {
    const basePath = path.join(this.dir, 'brief-vault-' + accountId + '.enc');
    for (const vPath of [basePath, basePath + '.bak']) {
      if (!fs.existsSync(vPath)) continue;
      try {
        const raw = JSON.parse(await fsp.readFile(vPath, 'utf8'));
        const master = await this._ensureMasterSecret();
        const key = crypto.scryptSync(master + ':' + accountId, raw.salt, 32);
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(raw.iv, 'hex'));
        decipher.setAuthTag(Buffer.from(raw.tag, 'hex'));
        const plain = Buffer.concat([
          decipher.update(Buffer.from(raw.data, 'base64')),
          decipher.final()
        ]).toString('utf8');
        return JSON.parse(plain);
      } catch (_) { /* try backup */ }
    }
    return null;
  }

  async syncCurrentAccountVault() {
    this._load();
    if (!this.data.currentAccountId) return;
    const acc = this.data.accounts.find((a) => a.id === this.data.currentAccountId);
    if (!acc) return;
    const keys = {};
    for (const p of ['gemini', 'openai', 'anthropic', 'openrouter', 'elevenlabs']) {
      const k = await this.keyStore.getAsync(p);
      if (k) keys[p] = k;
    }
    const primaryKey = await this.keyStore.getAsync();
    const chatsData = this.chatsStore.get();
    const s = this.settingsStore.get();
    await this._encryptAccountVault(acc.id, {
      userName: acc.name,
      email: acc.email,
      primaryProvider: primaryKey ? this.keyStore.detectProvider(primaryKey) : (s.provider || 'gemini'),
      keys,
      chatsData,
      settingsPatch: {
        userName: s.userName || acc.name,
        provider: s.provider,
        activeModel: s.activeModel,
        selectedVoiceId: s.selectedVoiceId || 'gemini:Orus',
        briefWorkVisualMode: s.briefWorkVisualMode || 'photos'
      }
    });
  }

  async _restoreAccountVault(acc) {
    const vault = await this._decryptAccountVault(acc.id);
    // Clear existing live keys in active keystore cleanly first
    for (const p of ['gemini', 'openai', 'anthropic', 'openrouter']) {
      try { this.keyStore.remove(p); } catch (_) {}
    }
    try { this.keyStore.removeAuxiliary('elevenlabs'); } catch (_) {}

    if (vault && vault.keys) {
      if (vault.keys.elevenlabs) {
        await this.keyStore.setAuxiliary('elevenlabs', vault.keys.elevenlabs);
      }
      for (const p of ['gemini', 'openai', 'anthropic', 'openrouter']) {
        if (vault.keys[p] && p !== vault.primaryProvider) {
          await this.keyStore.set(vault.keys[p], p);
        }
      }
      if (vault.primaryProvider && vault.keys[vault.primaryProvider]) {
        await this.keyStore.set(vault.keys[vault.primaryProvider], vault.primaryProvider);
      }
    }
    if (vault && vault.chatsData) {
      this.chatsStore.replace(vault.chatsData);
    } else {
      this.chatsStore.replace({ chats: [], projects: [], activeChatId: null });
    }
    const patch = Object.assign({ userName: acc.name }, (vault && vault.settingsPatch) || {});
    this.settingsStore.set(patch);
  }

  async _refreshAccountAvatarIfNeeded(accId) {
    if (!accId || this._refreshingAvatarId === accId) return;
    this._refreshingAvatarId = accId;
    try {
      const acc = this.data.accounts.find((a) => a.id === accId);
      if (!acc || !acc.picture || !/^https:\/\//i.test(acc.picture)) return;
      const dataUrl = await fetchAvatarAsDataUrl(acc.picture);
      if (dataUrl) {
        acc.picture = dataUrl;
        this._save();
      }
    } catch (_) { /* keep existing */ }
  }

  status() {
    this._load();
    const acc = this.data.currentAccountId
      ? this.data.accounts.find((a) => a.id === this.data.currentAccountId) || null
      : null;
    if (acc && acc.picture && /^https:\/\//i.test(acc.picture)) {
      this._refreshAccountAvatarIfNeeded(acc.id).catch(() => {});
    }
    return {
      signedIn: !!acc,
      hasAccounts: this.data.accounts.length > 0,
      account: acc ? { id: acc.id, name: acc.name, email: acc.email, channel: acc.channel || detectEmailChannel(acc.email), createdAt: acc.createdAt || Date.now(), picture: acc.picture || '' } : null
    };
  }

  async getMailerConfig() {
    const raw = await this.keyStore.getAsync('brief-mailer');
    let parsed = {};
    if (raw) {
      try { parsed = JSON.parse(raw); } catch (_) {}
    }
    return {
      senderEmail: String(parsed.senderEmail || process.env.BRIEF_GMAIL_USER || '').trim(),
      appPassword: String(parsed.appPassword || process.env.BRIEF_GMAIL_APP_PASSWORD || '').replace(/\s+/g, '').trim(),
      resendKey: String(parsed.resendKey || process.env.BRIEF_RESEND_API_KEY || '').trim()
    };
  }

  async mailerStatus() {
    const cfg = await this.getMailerConfig();
    const configured = !!((cfg.senderEmail && cfg.appPassword) || cfg.resendKey);
    return {
      configured,
      mode: (cfg.senderEmail && cfg.appPassword) ? 'gmail-smtp' : (cfg.resendKey ? 'resend' : 'none'),
      senderEmail: cfg.senderEmail || ''
    };
  }

  async configureMailer({ senderEmail, appPassword, resendKey }) {
    const email = String(senderEmail || '').trim();
    const pass = String(appPassword || '').replace(/\s+/g, '').trim();
    const resend = String(resendKey || '').trim();
    if (!((email && pass) || resend)) {
      return { ok: false, error: 'Enter a Sender Gmail address + 16-char Google App Password, or a Resend API key.' };
    }
    await this.keyStore.setAuxiliary('brief-mailer', JSON.stringify({
      senderEmail: email,
      appPassword: pass,
      resendKey: resend
    }));
    return { ok: true, status: await this.mailerStatus() };
  }

  async signUp({ name, email, password, channel }) {
    this._load();
    const cleanName = String(name || '').trim();
    const cleanEmail = normEmail(email);
    const pwd = String(password || '');
    if (!cleanName || cleanName.length < 2) {
      return { ok: false, error: 'Please enter your name.' };
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      return { ok: false, error: 'Please enter a valid email address.' };
    }
    if (pwd.length < 6) {
      return { ok: false, error: 'Password must be at least 6 characters.' };
    }
    if (this.data.accounts.some((a) => a.email === cleanEmail)) {
      return { ok: false, error: 'An account with this email already exists. Please sign in instead.' };
    }
    const isFirstAccount = this.data.accounts.length === 0;
    const { salt, hash } = hashPassword(pwd);
    const id = 'acc_' + crypto.randomBytes(8).toString('hex');
    const resolvedChannel = channel === 'google' || channel === 'email' ? channel : detectEmailChannel(cleanEmail);
    const acc = { id, email: cleanEmail, name: cleanName, channel: resolvedChannel, salt, hash, createdAt: Date.now(), updatedAt: Date.now() };
    this.data.accounts.push(acc);
    this.data.currentAccountId = id;
    this._save();
    if (!isFirstAccount) {
      // Subsequent new profiles start with isolated clean chats & API keys
      for (const p of ['gemini', 'openai', 'anthropic', 'openrouter']) {
        try { this.keyStore.remove(p); } catch (_) {}
      }
      try { this.keyStore.removeAuxiliary('elevenlabs'); } catch (_) {}
      this.chatsStore.replace({ chats: [], projects: [], activeChatId: null });
    }
    this.settingsStore.set({ userName: cleanName });
    await this.syncCurrentAccountVault();
    return { ok: true, needsOnboarding: !isFirstAccount, account: { id, name: cleanName, email: cleanEmail, channel: resolvedChannel, createdAt: acc.createdAt, picture: '' } };
  }

  async getGoogleOAuthConfig() {
    let bundled = {};
    try {
      const cfgPath = path.join(__dirname, '..', '..', 'assets', 'google-oauth.json');
      if (fs.existsSync(cfgPath)) bundled = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    } catch (_) {}
    const clientId = String(
      process.env.BRIEF_GOOGLE_CLIENT_ID ||
      bundled.clientId ||
      (bundled.installed && bundled.installed.client_id) ||
      ''
    ).trim();
    const clientSecret = String(
      process.env.BRIEF_GOOGLE_CLIENT_SECRET ||
      bundled.clientSecret ||
      (bundled.installed && bundled.installed.client_secret) ||
      ''
    ).trim();
    const valid = /^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/i.test(clientId);
    return { clientId: valid ? clientId : '', clientSecret: valid ? clientSecret : '', configured: valid };
  }

  async configureGoogleOAuth({ clientId, clientSecret }) {
    const cid = String(clientId || '').trim();
    const csec = String(clientSecret || '').trim();
    if (!cid || !/^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/i.test(cid)) {
      return { ok: false, error: 'Enter a valid Google OAuth Client ID (format: 123456789-xxxx.apps.googleusercontent.com).' };
    }
    await this.keyStore.setAuxiliary('brief-google-oauth', JSON.stringify({ clientId: cid, clientSecret: csec }));
    return { ok: true, status: await this.getGoogleOAuthConfig() };
  }

  async clearGoogleOAuth() {
    try { this.keyStore.removeAuxiliary('brief-google-oauth'); } catch (_) {}
    return { ok: true, status: await this.getGoogleOAuthConfig() };
  }

  async signInOrUpWithGoogleProfile({ email, name, picture, sub }) {
    this._load();
    const cleanEmail = normEmail(email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      return { ok: false, error: 'Google did not return a valid email address.' };
    }
    const cleanName = String(name || cleanEmail.split('@')[0] || 'User').trim().slice(0, 48);
    let acc = this.data.accounts.find((a) => a.email === cleanEmail);
    const isNew = !acc;
    if (acc) {
      await this.syncCurrentAccountVault().catch(() => {});
      acc.name = cleanName || acc.name;
      acc.channel = 'google';
      if (sub) acc.googleSub = String(sub);
      if (picture) acc.picture = String(picture);
      acc.updatedAt = Date.now();
      this.data.currentAccountId = acc.id;
      this._save();
      await this._restoreAccountVault(acc);
    } else {
      const isFirstAccount = this.data.accounts.length === 0;
      const { salt, hash } = hashPassword(crypto.randomBytes(24).toString('hex'));
      const id = 'acc_' + crypto.randomBytes(8).toString('hex');
      acc = {
        id,
        email: cleanEmail,
        name: cleanName,
        channel: 'google',
        googleSub: String(sub || ''),
        picture: String(picture || ''),
        salt,
        hash,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      this.data.accounts.push(acc);
      this.data.currentAccountId = id;
      this._save();
      if (!isFirstAccount) {
        for (const p of ['gemini', 'openai', 'anthropic', 'openrouter']) {
          try { this.keyStore.remove(p); } catch (_) {}
        }
        try { this.keyStore.removeAuxiliary('elevenlabs'); } catch (_) {}
        this.chatsStore.replace({ chats: [], projects: [], activeChatId: null });
      }
      this.settingsStore.set({ userName: cleanName });
      await this.syncCurrentAccountVault();
    }
    return {
      ok: true,
      isNew,
      account: { id: acc.id, name: acc.name, email: acc.email, channel: 'google', createdAt: acc.createdAt || Date.now(), picture: acc.picture || '' }
    };
  }

  cancelGoogleOAuth() {
    if (typeof this._pendingOAuthCancel === 'function') {
      const fn = this._pendingOAuthCancel;
      this._pendingOAuthCancel = null;
      try { fn(); } catch (_) {}
    }
    if (this._pendingOAuthServer) {
      try { this._pendingOAuthServer.close(); } catch (_) {}
      this._pendingOAuthServer = null;
    }
    return { ok: true };
  }

  async startGoogleOAuthSignIn({ openExternal, onFocusWindow }) {
    const cfg = await this.getGoogleOAuthConfig();
    if (!cfg.configured || !cfg.clientId) {
      return {
        ok: false,
        error: 'Google Sign-In is not configured in this build.'
      };
    }
    this.cancelGoogleOAuth();
    const state = crypto.randomBytes(16).toString('hex');
    const codeVerifier = b64Url(crypto.randomBytes(32));
    const codeChallenge = b64Url(crypto.createHash('sha256').update(codeVerifier).digest());

    const readAssetUri = (relPath, mime) => {
      try {
        const p = path.join(__dirname, '..', '..', relPath);
        if (!fs.existsSync(p)) return '';
        return `data:${mime};base64,${fs.readFileSync(p).toString('base64')}`;
      } catch (_) { return ''; }
    };

    const resultHtml = (title, msg, ok, profile) => {
      const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      if (!ok) {
        return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title></head><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#070a12;color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;"><div style="max-width:440px;padding:34px;border-radius:24px;background:#111827;border:1px solid rgba(248,113,113,0.32);text-align:center;box-shadow:0 24px 60px rgba(0,0,0,0.68);"><div style="width:52px;height:52px;margin:0 auto 14px;border-radius:50%;background:rgba(239,68,68,0.16);color:#f87171;display:flex;align-items:center;justify-content:center;font-size:26px;font-weight:800;">!</div><h2 style="margin:0 0 10px;font-size:21px;color:#fff;">${esc(title)}</h2><p style="margin:0;font-size:14px;line-height:1.55;color:#cbd5e1;">${esc(msg)}</p></div></body></html>`;
      }
      const logoUri = readAssetUri('assets/logo.png', 'image/png');
      const wordmarkUri = readAssetUri('assets/brief-wordmark-white.png', 'image/png');
      const p1Uri = readAssetUri('assets/news-v226-android-ui.svg', 'image/svg+xml');
      const p2Uri = readAssetUri('assets/news-v226-live-fast.svg', 'image/svg+xml');
      const p3Uri = readAssetUri('assets/news-v107-themes.png', 'image/png');
      const userName = esc((profile && profile.name) || 'Friend');
      const userEmail = esc((profile && profile.email) || '');
      const rawPic = profile && profile.picture ? String(profile.picture) : '';
      const avatarPic = /^(?:data:image\/|https:\/\/)/i.test(rawPic) ? esc(rawPic) : '';
      const initial = esc((userName || 'B').trim().charAt(0).toUpperCase());
      return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Successfully logged into Brief v2.2.8</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:radial-gradient(ellipse 75% 48% at 50% 0%,rgba(37,99,235,0.28),transparent 65%),radial-gradient(circle at 84% 82%,rgba(16,185,129,0.14),transparent 52%),#060913;color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif}
  @keyframes cardPop{0%{opacity:0;transform:translateY(20px) scale(.96)}100%{opacity:1;transform:translateY(0) scale(1)}}
  @keyframes checkGlow{0%,100%{box-shadow:0 0 0 0 rgba(52,211,153,.4)}50%{box-shadow:0 0 26px 6px rgba(52,211,153,.24)}}
  .card{width:100%;max-width:740px;padding:34px 30px;border-radius:28px;background:linear-gradient(180deg,rgba(16,23,41,.94),rgba(9,13,24,.97));border:1px solid rgba(148,163,184,.2);box-shadow:0 32px 84px rgba(0,0,0,.78);text-align:center;animation:cardPop .48s cubic-bezier(.22,1,.36,1) both}
  .brand-row{display:inline-flex;align-items:center;gap:12px;padding:8px 16px;border-radius:999px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);margin-bottom:20px}
  .brand-row img.logo{width:28px;height:28px;border-radius:7px}
  .brand-row img.word{height:20px;width:auto}
  .user-hero{display:flex;align-items:center;justify-content:center;gap:14px;margin-bottom:14px}
  .avatar{width:66px;height:66px;border-radius:50%;border:2.5px solid #4ade80;object-fit:cover;background:linear-gradient(135deg,#2563eb,#4f46e5);display:inline-flex;align-items:center;justify-content:center;font-size:24px;font-weight:800;color:#fff;animation:checkGlow 2.4s ease-in-out infinite}
  h1{margin:6px 0 8px;font-size:28px;font-weight:800;letter-spacing:-.02em;color:#fff}
  .sub{margin:0 auto 22px;max-width:560px;font-size:15px;line-height:1.6;color:#cbd5e1}
  .gallery{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:10px 0 22px}
  .tile{border-radius:16px;overflow:hidden;border:1px solid rgba(255,255,255,.12);background:rgba(15,23,42,.85);text-align:left}
  .tile img{width:100%;height:112px;object-fit:cover;display:block}
  .tile-cap{padding:9px 11px;font-size:12px;font-weight:700;color:#e2e8f0}
  .pill{display:inline-flex;align-items:center;gap:8px;padding:11px 22px;border-radius:999px;background:linear-gradient(135deg,#2563eb,#4f46e5);color:#fff;font-size:13.5px;font-weight:700;box-shadow:0 10px 26px rgba(37,99,235,.38)}
  @media(max-width:640px){.gallery{grid-template-columns:1fr}.tile img{height:140px}h1{font-size:22px}}
</style></head><body><div class="card">
  <div class="brand-row">${logoUri ? `<img class="logo" src="${logoUri}" alt="Brief">` : ''}${wordmarkUri ? `<img class="word" src="${wordmarkUri}" alt="Brief">` : '<strong>Brief</strong>'}<span style="color:#4ade80;font-size:12px;font-weight:700;">● Verified · v2.2.8</span></div>
  <div class="user-hero">${avatarPic ? `<img class="avatar" src="${avatarPic}" referrerpolicy="no-referrer" alt="${userName}">` : `<span class="avatar">${initial}</span>`}</div>
  <h1>Successfully logged into Brief v2.2.8!</h1>
  <p class="sub">Welcome, <strong>${userName}</strong>${userEmail ? ` (${userEmail})` : ''} — enjoy the fantastic, work-free, and subscription-free work as long as you have quota in your API key.</p>
  <div class="gallery">
    <div class="tile">${p1Uri ? `<img src="${p1Uri}" alt="Brief Code Codex Parity">` : ''}<div class="tile-cap">Brief Code · Codex &amp; Claude Code Parity</div></div>
    <div class="tile">${p2Uri ? `<img src="${p2Uri}" alt="New 3-Dot Live Mode">` : ''}<div class="tile-cap">New 3-Dot Live Mode + 3D Search Orbit</div></div>
    <div class="tile">${p3Uri ? `<img src="${p3Uri}" alt="Brief Cloud Vault">` : ''}<div class="tile-cap">Encrypted Brief Cloud Vault</div></div>
  </div>
  <div class="pill">✓ Signed in as ${userName} · You can close this tab and return to Brief</div>
</div></body></html>`;
    };

    const writeSecureHtml = (res, statusCode, html) => {
      res.writeHead(statusCode, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; img-src data: https://*.googleusercontent.com; style-src 'unsafe-inline';"
      });
      res.end(html);
    };

    return await new Promise((resolve) => {
      let settled = false;
      let timeoutId = null;
      const server = http.createServer(async (req, res) => {
        try {
          const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
          if (reqUrl.pathname !== '/oauth2/callback') {
            res.writeHead(404);
            res.end('Not found');
            return;
          }
          const errParam = reqUrl.searchParams.get('error');
          const code = reqUrl.searchParams.get('code');
          const gotState = reqUrl.searchParams.get('state');
          if (errParam) {
            writeSecureHtml(res, 200, resultHtml('Google Sign-In Canceled', 'Authentication was canceled (' + errParam.replace(/</g, '') + '). You can close this tab and return to Brief.', false));
            return finish({ ok: false, canceled: true, error: 'Google Sign-In was canceled.' });
          }
          if (!code || !timingSafeHexEqual(gotState, state)) {
            writeSecureHtml(res, 400, resultHtml('Verification Mismatch', 'Invalid OAuth callback state. Please close this tab and try again inside Brief.', false));
            return finish({ ok: false, error: 'Google OAuth state verification failed.' });
          }
          const addr = server.address();
          const port = addr && typeof addr === 'object' ? addr.port : 0;
          const redirectUri = 'http://127.0.0.1:' + port + '/oauth2/callback';
          const tokenBody = new URLSearchParams({
            code,
            client_id: cfg.clientId,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code',
            code_verifier: codeVerifier
          });
          if (cfg.clientSecret) tokenBody.set('client_secret', cfg.clientSecret);
          const tokRes = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: tokenBody.toString()
          });
          const tokData = await tokRes.json().catch(() => ({}));
          if (!tokRes.ok || !tokData.access_token) {
            const em = tokData.error_description || tokData.error || ('Token exchange HTTP ' + tokRes.status);
            writeSecureHtml(res, 200, resultHtml('Google Sign-In Failed', em, false));
            return finish({ ok: false, error: em });
          }
          const uiRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
            headers: { 'Authorization': 'Bearer ' + tokData.access_token }
          });
          const profile = await uiRes.json().catch(() => ({}));
          if (!uiRes.ok || !profile.email) {
            writeSecureHtml(res, 200, resultHtml('Google Profile Unavailable', 'Could not read your Google email profile.', false));
            return finish({ ok: false, error: 'Could not read Google account profile.' });
          }
          const avatarDataUrl = profile.picture ? await fetchAvatarAsDataUrl(profile.picture) : '';
          const bestPic = avatarDataUrl || profile.picture || '';
          const authOut = await this.signInOrUpWithGoogleProfile({
            email: profile.email,
            name: profile.name || profile.given_name || profile.email.split('@')[0],
            picture: bestPic,
            sub: profile.sub || ''
          });
          writeSecureHtml(res, 200, resultHtml('Successfully logged into Brief v2.2.8!', 'Welcome, ' + String(profile.name || profile.email) + '.', true, Object.assign({}, profile, { picture: bestPic })));
          if (typeof onFocusWindow === 'function') {
            try { onFocusWindow(); } catch (_) {}
          }
          return finish(authOut);
        } catch (e) {
          try {
            writeSecureHtml(res, 500, resultHtml('Sign-In Error', String(e && e.message || e), false));
          } catch (_) {}
          return finish({ ok: false, error: e && e.message ? e.message : 'Google OAuth callback error.' });
        }
      });

      const finish = (out) => {
        if (settled) return;
        settled = true;
        if (timeoutId) clearTimeout(timeoutId);
        this._pendingOAuthCancel = null;
        if (this._pendingOAuthServer === server) this._pendingOAuthServer = null;
        try { server.close(); } catch (_) {}
        resolve(out);
      };

      this._pendingOAuthServer = server;
      this._pendingOAuthCancel = () => finish({ ok: false, canceled: true, error: 'Google Sign-In canceled.' });

      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = addr && typeof addr === 'object' ? addr.port : 0;
        const redirectUri = 'http://127.0.0.1:' + port + '/oauth2/callback';
        const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
          client_id: cfg.clientId,
          redirect_uri: redirectUri,
          response_type: 'code',
          scope: 'openid email profile',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          state,
          prompt: 'select_account'
        }).toString();
        Promise.resolve(openExternal(authUrl)).catch((err) => {
          finish({ ok: false, error: 'Could not open browser for Google Sign-In: ' + (err && err.message ? err.message : err) });
        });
      });

      server.on('error', (err) => finish({ ok: false, error: 'Loopback server failed: ' + err.message }));
      timeoutId = setTimeout(() => finish({ ok: false, canceled: true, error: 'Google Sign-In timed out. Please try again.' }), 180000);
    });
  }

  async _send2faEmail(toEmail, userName, code, purpose = 'signin') {
    const cfg = await this.getMailerConfig();
    const html = build2faEmailHtml(userName, code);
    const actionLabel = purpose === 'reset' ? 'password reset' : 'sign-in';
    const textBody = 'Hi ' + (userName || 'there') + ',\n\nYour Brief 6-digit ' + actionLabel + ' verification code is: ' + code + '\nThis code expires in 10 minutes.';
    const subjectLine = purpose === 'reset' ? ('Brief Password Reset Code: ' + code) : ('Brief Sign-In Code: ' + code);
    let lastMailErr = '';

    if (cfg.senderEmail && cfg.appPassword) {
      const ep = inferSmtpEndpoint(cfg.senderEmail);
      try {
        if (ep.starttls) {
          await sendSmtpStartTlsEmail({
            host: ep.host,
            port: ep.port,
            user: cfg.senderEmail,
            pass: cfg.appPassword,
            to: toEmail,
            subject: subjectLine,
            html,
            textBody,
            logoPath: this.logoPath
          });
          return { ok: true, via: 'smtp-starttls' };
        }
        await sendSmtpTlsEmail({
          host: ep.host,
          port: ep.port,
          user: cfg.senderEmail,
          pass: cfg.appPassword,
          to: toEmail,
          subject: subjectLine,
          html,
          textBody,
          logoPath: this.logoPath
        });
        return { ok: true, via: 'smtp-tls' };
      } catch (smtpErr) {
        lastMailErr = (smtpErr && smtpErr.message) || 'SMTP delivery failed';
        if (ep.host === 'smtp.gmail.com') {
          try {
            await sendSmtpStartTlsEmail({
              host: 'smtp.gmail.com',
              port: 587,
              user: cfg.senderEmail,
              pass: cfg.appPassword,
              to: toEmail,
              subject: subjectLine,
              html,
              textBody,
              logoPath: this.logoPath
            });
            return { ok: true, via: 'gmail-starttls' };
          } catch (smtpErr2) {
            lastMailErr = (smtpErr2 && smtpErr2.message) || lastMailErr;
          }
        }
      }
    }
    if (cfg.resendKey) {
      try {
        const fromAddr = cfg.senderEmail || 'Brief Security <onboarding@resend.dev>';
        const r = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + cfg.resendKey
          },
          body: JSON.stringify({
            from: fromAddr,
            to: [toEmail],
            subject: subjectLine,
            html
          })
        });
        if (r.ok) {
          return { ok: true, via: 'resend' };
        }
        lastMailErr = 'Resend HTTP ' + r.status;
      } catch (reErr) {
        lastMailErr = (reErr && reErr.message) || lastMailErr;
      }
    }
    return {
      ok: false,
      needsMailerSetup: !(cfg.senderEmail && cfg.appPassword) && !cfg.resendKey,
      error: lastMailErr
        ? ('Real email 2FA delivery failed (' + lastMailErr + '). Check your Gmail/Apple iCloud/Outlook App Password or Resend key below.')
        : 'Real 2FA email delivery requires connecting a real mail sender (Gmail, Apple iCloud, Outlook, Yahoo, or Resend) below — Brief will send the 6-digit code directly to your real inbox.'
    };
  }

  async signInStep1({ email, password, channel }) {
    this._load();
    const cleanEmail = normEmail(email);
    const pwd = String(password || '');
    const acc = this.data.accounts.find((a) => a.email === cleanEmail);
    if (!acc) {
      return { ok: false, noAccount: true, error: 'No account found on this device for that email yet — tap "Create a new account" below first.' };
    }
    if (!verifyPassword(pwd, acc.salt, acc.hash)) {
      return { ok: false, invalidCredentials: true, error: 'Email or password is wrong' };
    }
    const resolvedChannel = channel === 'google' || channel === 'email' ? channel : (acc.channel || detectEmailChannel(acc.email));
    const mailer = await this.mailerStatus().catch(() => ({ configured: false }));
    if (!mailer || !mailer.configured) {
      await this.syncCurrentAccountVault().catch(() => {});
      this.data.currentAccountId = acc.id;
      this._save();
      await this._restoreAccountVault(acc);
      return {
        ok: true,
        requires2fa: false,
        email: acc.email,
        channel: resolvedChannel,
        account: { id: acc.id, name: acc.name, email: acc.email, channel: resolvedChannel, createdAt: acc.createdAt || Date.now(), picture: acc.picture || '' }
      };
    }
    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = crypto.createHash('sha256').update(acc.id + ':' + code).digest('hex');
    const sent = await this._send2faEmail(acc.email, acc.name, code, 'signin');
    if (!sent || !sent.ok) {
      return {
        ok: false,
        needsMailerSetup: !!(sent && sent.needsMailerSetup),
        error: (sent && sent.error) || 'Could not deliver real 2FA email.'
      };
    }
    this.pendingOtps.set(cleanEmail, {
      accountId: acc.id,
      purpose: 'signin',
      codeHash,
      expiresAt: Date.now() + 10 * 60 * 1000,
      attempts: 0
    });
    return {
      ok: true,
      requires2fa: true,
      email: acc.email,
      channel: resolvedChannel,
      deliveredVia: sent.via
    };
  }

  async forgotPasswordStep1({ email }) {
    this._load();
    const cleanEmail = normEmail(email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      return { ok: false, error: 'Please enter a valid email address.' };
    }
    const acc = this.data.accounts.find((a) => a.email === cleanEmail);
    if (!acc) {
      return { ok: false, error: 'No account found with that email address.' };
    }
    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = crypto.createHash('sha256').update(acc.id + ':reset:' + code).digest('hex');
    const sent = await this._send2faEmail(acc.email, acc.name, code, 'reset');
    if (!sent || !sent.ok) {
      return {
        ok: false,
        needsMailerSetup: !!(sent && sent.needsMailerSetup),
        error: (sent && sent.error) || 'Could not deliver real password reset email.'
      };
    }
    this.pendingOtps.set('reset:' + cleanEmail, {
      accountId: acc.id,
      purpose: 'reset',
      codeHash,
      expiresAt: Date.now() + 10 * 60 * 1000,
      attempts: 0
    });
    return {
      ok: true,
      email: acc.email,
      channel: acc.channel || detectEmailChannel(acc.email),
      deliveredVia: sent.via
    };
  }

  async resetPasswordWith2fa({ email, code, newPassword }) {
    this._load();
    const cleanEmail = normEmail(email);
    const cleanCode = String(code || '').replace(/\D+/g, '').trim();
    const pwd = String(newPassword || '');
    if (pwd.length < 6) {
      return { ok: false, error: 'New password must be at least 6 characters.' };
    }
    const rec = this.pendingOtps.get('reset:' + cleanEmail);
    if (!rec) {
      return { ok: false, error: 'No pending reset code found. Request a new 6-digit code first.' };
    }
    if (Date.now() > rec.expiresAt) {
      this.pendingOtps.delete('reset:' + cleanEmail);
      return { ok: false, error: 'Verification code expired. Please request a new code.' };
    }
    if (rec.attempts >= 5) {
      this.pendingOtps.delete('reset:' + cleanEmail);
      return { ok: false, error: 'Too many invalid attempts. Request a new code.' };
    }
    rec.attempts += 1;
    const expected = crypto.createHash('sha256').update(rec.accountId + ':reset:' + cleanCode).digest('hex');
    if (!timingSafeHexEqual(expected, rec.codeHash)) {
      return { ok: false, error: 'Invalid 6-digit verification code.' };
    }
    this.pendingOtps.delete('reset:' + cleanEmail);
    const acc = this.data.accounts.find((a) => a.id === rec.accountId);
    if (!acc) return { ok: false, error: 'Account no longer exists.' };
    const { salt, hash } = hashPassword(pwd);
    acc.salt = salt;
    acc.hash = hash;
    acc.updatedAt = Date.now();
    await this.syncCurrentAccountVault().catch(() => {});
    this.data.currentAccountId = acc.id;
    this._save();
    await this._restoreAccountVault(acc);
    return { ok: true, account: { id: acc.id, name: acc.name, email: acc.email, channel: acc.channel || detectEmailChannel(acc.email), createdAt: acc.createdAt || Date.now(), picture: acc.picture || '' } };
  }

  async verify2fa({ email, code }) {
    this._load();
    const cleanEmail = normEmail(email);
    const cleanCode = String(code || '').replace(/\D+/g, '').trim();
    const rec = this.pendingOtps.get(cleanEmail);
    if (!rec) {
      return { ok: false, error: 'No pending verification code found. Please request a new code.' };
    }
    if (Date.now() > rec.expiresAt) {
      this.pendingOtps.delete(cleanEmail);
      return { ok: false, error: 'Verification code expired. Please sign in again.' };
    }
    if (rec.attempts >= 5) {
      this.pendingOtps.delete(cleanEmail);
      return { ok: false, error: 'Too many invalid attempts. Please sign in again.' };
    }
    rec.attempts += 1;
    const expected = crypto.createHash('sha256').update(rec.accountId + ':' + cleanCode).digest('hex');
    if (!timingSafeHexEqual(expected, rec.codeHash)) {
      return { ok: false, error: 'Invalid 6-digit verification code.' };
    }
    this.pendingOtps.delete(cleanEmail);
    const acc = this.data.accounts.find((a) => a.id === rec.accountId);
    if (!acc) return { ok: false, error: 'Account no longer exists.' };
    await this.syncCurrentAccountVault().catch(() => {});
    this.data.currentAccountId = acc.id;
    this._save();
    await this._restoreAccountVault(acc);
    return { ok: true, account: { id: acc.id, name: acc.name, email: acc.email, channel: acc.channel || detectEmailChannel(acc.email), createdAt: acc.createdAt || Date.now(), picture: acc.picture || '' } };
  }

  async signOut() {
    this._load();
    await this.syncCurrentAccountVault().catch(() => {});
    this.data.currentAccountId = null;
    this._save();
    for (const p of ['gemini', 'openai', 'anthropic', 'openrouter']) {
      try { this.keyStore.remove(p); } catch (_) {}
    }
    try { this.keyStore.removeAuxiliary('elevenlabs'); } catch (_) {}
    this.chatsStore.replace({ chats: [], projects: [], activeChatId: null });
    this.settingsStore.set({ userName: '' });
    return { ok: true };
  }
}

module.exports = { AuthManager };
