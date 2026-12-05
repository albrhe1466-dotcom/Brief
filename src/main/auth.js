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

function normEmail(raw) {
  return String(raw || '').trim().toLowerCase();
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
    this.loaded = false;
  }

  _load() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (fs.existsSync(this.accountsFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.accountsFile, 'utf8'));
        if (parsed && Array.isArray(parsed.accounts)) {
          this.data = {
            currentAccountId: parsed.currentAccountId || null,
            accounts: parsed.accounts
          };
        }
      }
    } catch (_) { /* start empty */ }
  }

  _save() {
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = this.accountsFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.accountsFile);
  }

  _vaultKeyFor(accountId, saltHex) {
    // Master device secret protected by OS keyStore if available, else process-bound fallback derived per vault
    const deviceSecret = this.keyStore.get('brief:vault-master') || (() => {
      const gen = crypto.randomBytes(32).toString('hex');
      try { this.keyStore.set('gemini', this.keyStore.get('gemini') || ''); } catch (_) {}
      return gen;
    })();
    return crypto.scryptSync(deviceSecret + ':' + accountId, saltHex, 32);
  }

  async _ensureMasterSecret() {
    let sec = null;
    try { sec = await this.keyStore.getAsync('brief:vault-master'); } catch (_) {}
    if (!sec) {
      const secFile = path.join(this.dir, '.vault-key');
      try {
        sec = crypto.randomBytes(32).toString('hex');
        await this.keyStore.setAuxiliary('brief:vault-master', sec);
      } catch (_) {
        if (fs.existsSync(secFile)) return fs.readFileSync(secFile, 'utf8').trim();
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
    await fsp.writeFile(outPath, JSON.stringify({
      v: 1,
      salt,
      iv: iv.toString('hex'),
      tag: tag.toString('hex'),
      data: enc.toString('base64')
    }), { mode: 0o600 });
  }

  async _decryptAccountVault(accountId) {
    const vPath = path.join(this.dir, 'brief-vault-' + accountId + '.enc');
    if (!fs.existsSync(vPath)) return null;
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
    } catch (_) {
      return null;
    }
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
        activeModel: s.activeModel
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
          await this.keyStore.set(p, vault.keys[p]);
        }
      }
      if (vault.primaryProvider && vault.keys[vault.primaryProvider]) {
        await this.keyStore.set(vault.primaryProvider, vault.keys[vault.primaryProvider]);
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

  status() {
    this._load();
    const acc = this.data.currentAccountId
      ? this.data.accounts.find((a) => a.id === this.data.currentAccountId) || null
      : null;
    return {
      signedIn: !!acc,
      hasAccounts: this.data.accounts.length > 0,
      account: acc ? { id: acc.id, name: acc.name, email: acc.email } : null
    };
  }

  async getMailerConfig() {
    const raw = await this.keyStore.getAsync('brief:mailer');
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
    await this.keyStore.setAuxiliary('brief:mailer', JSON.stringify({
      senderEmail: email,
      appPassword: pass,
      resendKey: resend
    }));
    return { ok: true, status: await this.mailerStatus() };
  }

  async signUp({ name, email, password }) {
    this._load();
    const cleanName = String(name || '').trim();
    const cleanEmail = normEmail(email);
    const pwd = String(password || '');
    if (!cleanName || cleanName.length < 2) {
      return { ok: false, error: 'Please enter your name.' };
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { ok: false, error: 'Please enter a valid email address.' };
    }
    if (pwd.length < 6) {
      return { ok: false, error: 'Password must be at least 6 characters.' };
    }
    if (this.data.accounts.some((a) => a.email === cleanEmail)) {
      return { ok: false, error: 'An account with this email already exists. Please sign in instead.' };
    }
    const { salt, hash } = hashPassword(pwd);
    const id = 'acc_' + crypto.randomBytes(8).toString('hex');
    const acc = { id, email: cleanEmail, name: cleanName, salt, hash, createdAt: Date.now(), updatedAt: Date.now() };
    this.data.accounts.push(acc);
    this.data.currentAccountId = id;
    this._save();
    // Fresh profile starts with clean chats/keys and goes into Welcome tutorial
    for (const p of ['gemini', 'openai', 'anthropic', 'openrouter']) {
      try { this.keyStore.remove(p); } catch (_) {}
    }
    try { this.keyStore.removeAuxiliary('elevenlabs'); } catch (_) {}
    this.chatsStore.replace({ chats: [], projects: [], activeChatId: null });
    this.settingsStore.set({ userName: cleanName });
    await this.syncCurrentAccountVault();
    return { ok: true, needsOnboarding: true, account: { id, name: cleanName, email: cleanEmail } };
  }

  async _send2faEmail(toEmail, userName, code) {
    const cfg = await this.getMailerConfig();
    const html = build2faEmailHtml(userName, code);
    const textBody = 'Hi ' + (userName || 'there') + ',\n\nYour Brief 6-digit sign-in verification code is: ' + code + '\nThis code expires in 10 minutes.';

    if (cfg.senderEmail && cfg.appPassword) {
      await sendSmtpTlsEmail({
        host: 'smtp.gmail.com',
        port: 465,
        user: cfg.senderEmail,
        pass: cfg.appPassword,
        to: toEmail,
        subject: 'Brief Sign-In Code: ' + code,
        html,
        textBody,
        logoPath: this.logoPath
      });
      return { ok: true, via: 'gmail-smtp' };
    }
    if (cfg.resendKey) {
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
          subject: 'Brief Sign-In Code: ' + code,
          html
        })
      });
      if (!r.ok) {
        const t = await r.text().catch(() => '');
        throw new Error('Resend error (' + r.status + '): ' + t.slice(0, 140));
      }
      return { ok: true, via: 'resend' };
    }
    return {
      ok: false,
      needsMailerSetup: true,
      error: 'Gmail 2FA delivery requires configuring a Sender Gmail + Google App Password (or Resend key) in Mailer Setup — Brief never fakes or simulates 2FA codes.'
    };
  }

  async signInStep1({ email, password }) {
    this._load();
    const cleanEmail = normEmail(email);
    const pwd = String(password || '');
    const acc = this.data.accounts.find((a) => a.email === cleanEmail);
    if (!acc || !verifyPassword(pwd, acc.salt, acc.hash)) {
      return { ok: false, invalidCredentials: true, error: 'Email or password is wrong' };
    }
    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = crypto.createHash('sha256').update(acc.id + ':' + code).digest('hex');
    try {
      const sent = await this._send2faEmail(acc.email, acc.name, code);
      if (!sent || !sent.ok) {
        return { ok: false, needsMailerSetup: !!sent.needsMailerSetup, error: sent.error || 'Could not send 2FA code.' };
      }
    } catch (err) {
      return { ok: false, needsMailerSetup: true, error: err.message || 'Failed to send 2FA code to Gmail.' };
    }
    this.pendingOtps.set(cleanEmail, {
      accountId: acc.id,
      codeHash,
      expiresAt: Date.now() + 10 * 60 * 1000,
      attempts: 0
    });
    return { ok: true, requires2fa: true, email: acc.email };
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
    if (expected !== rec.codeHash) {
      return { ok: false, error: 'Invalid 6-digit verification code.' };
    }
    this.pendingOtps.delete(cleanEmail);
    const acc = this.data.accounts.find((a) => a.id === rec.accountId);
    if (!acc) return { ok: false, error: 'Account no longer exists.' };
    await this.syncCurrentAccountVault().catch(() => {});
    this.data.currentAccountId = acc.id;
    this._save();
    await this._restoreAccountVault(acc);
    return { ok: true, account: { id: acc.id, name: acc.name, email: acc.email } };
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
