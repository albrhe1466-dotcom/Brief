/* Brief v2.7.0 — Real Puter Model Connection UI (Official browser auth + encrypted token storage) */
(function () {
  'use strict';

  const st = {
    connected: false,
    masked: '',
    signingIn: false,
    tokenBoxOpen: false
  };

  function getApi() {
    return window.locallyAPI || null;
  }

  function isAndroid() {
    return typeof window.BriefAndroidBridge !== 'undefined' ||
      document.documentElement.getAttribute('data-platform') === 'android';
  }

  function toast(msg, type) {
    try {
      if (typeof window.showToast === 'function') window.showToast(msg, type || 'ok');
    } catch (_) {}
  }

  function updateState(next) {
    if (!next) return;
    st.connected = !!next.connected;
    st.masked = String(next.masked || '');
    if (window.State) {
      window.State.puterConnected = st.connected;
      window.State.puterMasked = st.masked;
    }
    renderAll();
  }

  async function refreshStatus() {
    const api = getApi();
    if (api && typeof api.puterStatus === 'function') {
      try {
        const res = await api.puterStatus();
        updateState(res);
        return res;
      } catch (_) {}
    } else if (isAndroid() && window.BriefAndroidBridge && window.BriefAndroidBridge.puterStatusJson) {
      try {
        const res = JSON.parse(window.BriefAndroidBridge.puterStatusJson());
        updateState(res);
        return res;
      } catch (_) {}
    }
    return { connected: st.connected, masked: st.masked };
  }

  async function startSignIn() {
    const api = getApi();
    if (isAndroid()) {
      st.tokenBoxOpen = true;
      renderAll();
      if (window.BriefAndroidBridge && window.BriefAndroidBridge.openExternalUrl) {
        window.BriefAndroidBridge.openExternalUrl('https://puter.com/dashboard#account');
      }
      toast('Copy your API Token from Puter Dashboard and paste it below.', 'ok');
      return { ok: false, manual: true };
    }
    if (!api || typeof api.puterSignIn !== 'function') {
      toast('Puter sign-in is unavailable in this window.', 'warn');
      return { ok: false };
    }
    st.signingIn = true;
    renderAll();
    toast('Opening Puter sign-in in your browser…', 'ok');
    try {
      const res = await api.puterSignIn();
      st.signingIn = false;
      if (res && res.ok) {
        updateState(res);
        toast('Puter connected! All 14 real models are now unlocked.', 'ok');
      } else if (res && res.canceled) {
        renderAll();
      } else {
        renderAll();
        toast((res && res.error) || 'Could not complete Puter sign-in.', 'error');
      }
      return res;
    } catch (e) {
      st.signingIn = false;
      renderAll();
      toast('Puter sign-in error: ' + ((e && e.message) || e), 'error');
      return { ok: false };
    }
  }

  async function cancelSignIn() {
    const api = getApi();
    st.signingIn = false;
    renderAll();
    if (api && typeof api.puterCancelSignIn === 'function') {
      try { await api.puterCancelSignIn(); } catch (_) {}
    }
  }

  async function saveToken(rawToken) {
    const clean = String(rawToken || '').trim();
    if (clean.length < 16) {
      toast('Paste a valid Puter auth token from puter.com/dashboard#account.', 'warn');
      return { ok: false };
    }
    const api = getApi();
    let res = null;
    if (api && typeof api.puterSaveToken === 'function') {
      res = await api.puterSaveToken(clean).catch((e) => ({ ok: false, error: e.message }));
    } else if (isAndroid() && window.BriefAndroidBridge && window.BriefAndroidBridge.savePuterTokenJson) {
      res = JSON.parse(window.BriefAndroidBridge.savePuterTokenJson(clean));
    }
    if (res && res.ok) {
      st.tokenBoxOpen = false;
      updateState(res);
      toast('Puter token encrypted & saved! Real models unlocked.', 'ok');
      return res;
    }
    toast((res && res.error) || 'Could not save Puter token.', 'error');
    return res || { ok: false };
  }

  async function signOut() {
    const api = getApi();
    let res = null;
    if (api && typeof api.puterSignOut === 'function') {
      res = await api.puterSignOut().catch(() => ({ ok: true, connected: false, masked: '' }));
    } else if (isAndroid() && window.BriefAndroidBridge && window.BriefAndroidBridge.clearPuterTokenJson) {
      res = JSON.parse(window.BriefAndroidBridge.clearPuterTokenJson());
    }
    updateState(res || { connected: false, masked: '' });
    toast('Puter disconnected.', 'ok');
  }

  function renderBar(el, opts) {
    if (!el) return;
    const compact = !!(opts && opts.compact);
    el.className = 'puter-status-bar' + (st.connected ? ' connected' : '');
    el.innerHTML = '';

    const left = document.createElement('div');
    left.style.cssText = 'display:flex;align-items:center;gap:7px;min-width:0;flex:1;';
    const dot = document.createElement('span');
    dot.className = 'puter-status-dot';
    const txt = document.createElement('span');
    txt.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    if (st.connected) {
      txt.textContent = compact
        ? 'Real Models Active (Puter)'
        : ('Puter Connected · Real exact models active' + (st.masked ? ' (' + st.masked + ')' : ''));
    } else if (st.signingIn) {
      txt.textContent = 'Finish sign-in in your browser…';
    } else {
      txt.textContent = compact
        ? 'Connect Puter for real models'
        : 'Connect Puter to run real Gemini 4, Claude 5.6 & GPT-6 (zero fake swaps)';
    }
    left.appendChild(dot);
    left.appendChild(txt);
    el.appendChild(left);

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;align-items:center;gap:5px;flex-shrink:0;';
    if (st.connected) {
      if (!compact) {
        const disc = document.createElement('button');
        disc.type = 'button';
        disc.className = 'puter-mini-btn danger';
        disc.textContent = 'Disconnect';
        disc.addEventListener('click', signOut);
        actions.appendChild(disc);
      }
    } else if (st.signingIn) {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'puter-mini-btn';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', cancelSignIn);
      actions.appendChild(cancelBtn);
    } else {
      const conn = document.createElement('button');
      conn.type = 'button';
      conn.className = 'puter-mini-btn primary';
      conn.textContent = compact ? 'Connect' : 'Connect Puter';
      conn.addEventListener('click', startSignIn);
      actions.appendChild(conn);
      if (!compact) {
        const tokBtn = document.createElement('button');
        tokBtn.type = 'button';
        tokBtn.className = 'puter-mini-btn';
        tokBtn.textContent = st.tokenBoxOpen ? 'Hide' : 'Paste Token';
        tokBtn.addEventListener('click', () => {
          st.tokenBoxOpen = !st.tokenBoxOpen;
          renderAll();
        });
        actions.appendChild(tokBtn);
      }
    }
    el.appendChild(actions);
  }

  function renderTokenBox() {
    const box = document.getElementById('settings-puter-token-box');
    if (!box) return;
    box.style.display = (!st.connected && st.tokenBoxOpen) ? 'flex' : 'none';
  }

  function renderAll() {
    renderBar(document.getElementById('onb-puter-bar'), { compact: false });
    renderBar(document.getElementById('settings-puter-bar'), { compact: false });
    renderBar(document.getElementById('popover-puter-bar'), { compact: true });
    renderTokenBox();
  }

  function bindOnce() {
    const saveBtn = document.getElementById('settings-puter-token-save');
    const inp = document.getElementById('settings-puter-token-input');
    const linkBtn = document.getElementById('settings-puter-get-token');
    if (saveBtn && !saveBtn.dataset.bound) {
      saveBtn.dataset.bound = '1';
      saveBtn.addEventListener('click', async () => {
        const val = inp ? inp.value : '';
        const res = await saveToken(val);
        if (res && res.ok && inp) inp.value = '';
      });
    }
    if (linkBtn && !linkBtn.dataset.bound) {
      linkBtn.dataset.bound = '1';
      linkBtn.addEventListener('click', () => {
        const api = getApi();
        if (api && api.openExternal) api.openExternal('https://puter.com/dashboard#account');
        else if (isAndroid() && window.BriefAndroidBridge && window.BriefAndroidBridge.openExternalUrl) {
          window.BriefAndroidBridge.openExternalUrl('https://puter.com/dashboard#account');
        }
      });
    }
    const api = getApi();
    if (api && typeof api.onPuterUpdated === 'function' && !window.__briefPuterSubBound) {
      window.__briefPuterSubBound = true;
      api.onPuterUpdated(updateState);
    }
  }

  window.__briefPuter = {
    isConnected: () => st.connected,
    refreshStatus,
    startSignIn,
    cancelSignIn,
    saveToken,
    signOut,
    updateState,
    renderAll: () => { bindOnce(); renderAll(); }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { bindOnce(); renderAll(); refreshStatus(); });
  } else {
    setTimeout(() => { bindOnce(); renderAll(); refreshStatus(); }, 120);
  }
})();
