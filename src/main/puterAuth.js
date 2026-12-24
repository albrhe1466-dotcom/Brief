'use strict';
/**
 * Brief v2.7.0 — Official Puter.com Loopback Browser Authentication.
 * Mirrors the exact documented `getAuthToken()` flow from `@heyputer/puter.js`:
 *   1. Starts a one-shot local HTTP server on `127.0.0.1:<random-port>`.
 *   2. Opens `https://puter.com?action=authme&redirectURL=http://127.0.0.1:<port>/?state=<state>` in the user's real browser.
 *   3. Verifies `state` with constant-time `crypto.timingSafeEqual` and captures the real Puter auth token.
 *   4. Never spoofs or bypasses any auth control.
 */
const http = require('node:http');
const crypto = require('node:crypto');

class PuterAuthFlow {
  constructor() {
    this._server = null;
    this._rejectPending = null;
    this._timer = null;
  }

  cancel() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    if (this._server) {
      try { this._server.close(); } catch (_) {}
      this._server = null;
    }
    if (this._rejectPending) {
      const r = this._rejectPending;
      this._rejectPending = null;
      r(Object.assign(new Error('Puter sign-in canceled.'), { canceled: true }));
    }
  }

  async signIn(openExternalFn, guiOrigin = 'https://puter.com', timeoutMs = 180000) {
    this.cancel();
    const state = crypto.randomBytes(32).toString('base64url');
    const stateBuf = Buffer.from(state, 'utf8');

    return new Promise((resolve, reject) => {
      let consumed = false;
      this._rejectPending = reject;

      const server = http.createServer((req, res) => {
        let callback;
        try {
          callback = new URL(req.url || '/', 'http://127.0.0.1/');
        } catch (_) {
          res.writeHead(400, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
          res.end('Invalid authentication callback.');
          return;
        }
        const rawStates = callback.searchParams.getAll('state');
        const rawTokens = callback.searchParams.getAll('token');
        const gotState = rawStates.length === 1 ? Buffer.from(String(rawStates[0]), 'utf8') : Buffer.alloc(0);
        const stateOk = gotState.length === stateBuf.length && crypto.timingSafeEqual(gotState, stateBuf);
        const token = rawTokens.length === 1 ? String(rawTokens[0]).trim() : '';

        if (consumed || req.method !== 'GET' || callback.pathname !== '/' || !stateOk || !token) {
          res.writeHead(400, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
          res.end('Invalid or expired Puter authentication callback.');
          return;
        }

        consumed = true;
        this._rejectPending = null;
        if (this._timer) { clearTimeout(this._timer); this._timer = null; }
        this._server = null;
        try { server.close(); } catch (_) {}

        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store'
        });
        res.end(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Brief · Puter Connected</title>
  <style>
    *{margin:0;padding:0;box-sizing:border-box}
    body{min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0a0d14;color:#f8fafc;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
    .card{max-width:410px;margin:20px;padding:40px 34px;border-radius:20px;text-align:center;background:#111622;border:1px solid rgba(134,239,172,.35);box-shadow:0 24px 60px rgba(0,0,0,.55)}
    .ok{width:64px;height:64px;margin:0 auto 18px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#22c55e,#16a34a)}
    h1{font-size:21px;margin-bottom:8px}
    p{font-size:14px;color:#94a3b8;line-height:1.55}
  </style>
</head>
<body>
  <div class="card">
    <div class="ok"><svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></div>
    <h1>Puter Connected to Brief</h1>
    <p>Real Gemini 4, Claude 5.6, and GPT-6 models are now unlocked. You can close this browser tab and return to Brief.</p>
  </div>
</body>
</html>`);
        resolve(token);
      });

      this._server = server;
      server.once('error', (err) => {
        if (this._timer) { clearTimeout(this._timer); this._timer = null; }
        this._server = null;
        this._rejectPending = null;
        reject(err);
      });

      this._timer = setTimeout(() => {
        if (!consumed) {
          this.cancel();
        }
      }, timeoutMs);

      server.listen(0, '127.0.0.1', () => {
        try {
          const port = server.address().port;
          const callback = new URL(`http://127.0.0.1:${port}/`);
          callback.searchParams.set('state', state);
          const signInUrl = new URL(guiOrigin);
          signInUrl.searchParams.set('action', 'authme');
          signInUrl.searchParams.set('redirectURL', callback.href);
          Promise.resolve(openExternalFn(signInUrl.href)).catch((err) => {
            this.cancel();
            reject(err);
          });
        } catch (err) {
          this.cancel();
          reject(err);
        }
      });
    });
  }
}

module.exports = { PuterAuthFlow };
