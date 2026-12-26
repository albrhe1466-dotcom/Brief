/* Brief v2.7.0 — Brief Cloud Router UI (Option 6 · $0/mo Cloudflare Worker · Zero Login · Zero Puter) */
(function () {
  'use strict';

  const DEFAULT_CLOUD_URL = 'https://brief-cloud-router.albrhe1466.workers.dev';
  const st = {
    configured: true,
    hasWorkerUrl: true,
    url: DEFAULT_CLOUD_URL,
    hasPersonalKey: false,
    personalKeyMasked: '',
    activeProvider: 'gemini',
    health: null,
    optKeyOpen: false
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

  function openCloudSettings() {
    try {
      if (typeof window.openSettingsModal === 'function') {
        window.openSettingsModal('key');
      } else {
        const btn = document.getElementById('settings-btn');
        if (btn) btn.click();
      }
      setTimeout(() => {
        const inp = document.getElementById('settings-cloud-url-input');
        if (inp) {
          inp.scrollIntoView({ behavior: 'smooth', block: 'center' });
          inp.focus();
        }
      }, 140);
    } catch (_) {}
  }

  function updateState(next) {
    if (!next) return;
    if (typeof next.configured === 'boolean') st.configured = next.configured;
    if (typeof next.hasWorkerUrl === 'boolean') st.hasWorkerUrl = next.hasWorkerUrl;
    if (typeof next.url === 'string') st.url = next.url;
    if (typeof next.hasPersonalKey === 'boolean') st.hasPersonalKey = next.hasPersonalKey;
    if (typeof next.personalKeyMasked === 'string') st.personalKeyMasked = next.personalKeyMasked;
    if (typeof next.activeProvider === 'string') st.activeProvider = next.activeProvider;
    if (next.health !== undefined) st.health = next.health;
    st.configured = !!(st.url || st.hasPersonalKey);
    if (window.State) {
      window.State.cloudConfigured = st.configured;
      window.State.cloudRouterUrl = st.url;
    }
    const urlInput = document.getElementById('settings-cloud-url-input');
    if (urlInput && document.activeElement !== urlInput && st.url && urlInput.value !== st.url) {
      urlInput.value = st.url;
    }
    renderAll();
  }

  async function refreshStatus() {
    const api = getApi();
    if (api && typeof api.cloudStatus === 'function') {
      try {
        const res = await api.cloudStatus();
        updateState(res);
        return res;
      } catch (_) {}
    } else if (isAndroid() && window.BriefAndroidBridge && window.BriefAndroidBridge.cloudStatusJson) {
      try {
        const res = JSON.parse(window.BriefAndroidBridge.cloudStatusJson());
        updateState(res);
        return res;
      } catch (_) {}
    }
    return { configured: st.configured, url: st.url, hasPersonalKey: st.hasPersonalKey };
  }

  async function saveWorkerUrl(rawUrl) {
    const clean = String(rawUrl || '').trim();
    const api = getApi();
    let res = null;
    if (api && typeof api.cloudSaveUrl === 'function') {
      res = await api.cloudSaveUrl(clean).catch((e) => ({ ok: false, error: e.message }));
    } else if (isAndroid() && window.BriefAndroidBridge && window.BriefAndroidBridge.saveCloudRouterUrlJson) {
      res = JSON.parse(window.BriefAndroidBridge.saveCloudRouterUrlJson(clean));
    }
    if (!res || !res.ok) {
      toast((res && res.error) || 'Could not save Brief Cloud Worker URL.', 'error');
      return res || { ok: false };
    }
    updateState(res);
    if (!clean) {
      toast('Brief Cloud Worker URL cleared.', 'ok');
    } else if (res.health && res.health.ok) {
      toast('Brief Cloud Worker connected! All 14 exact models ready.', 'ok');
    } else if (res.warning) {
      toast('URL saved, health check note: ' + res.warning, 'warn');
    } else {
      toast('Brief Cloud Worker URL saved.', 'ok');
    }
    return res;
  }

  async function testWorkerUrl() {
    const api = getApi();
    if (api && typeof api.cloudTest === 'function') {
      const res = await api.cloudTest().catch((e) => ({ ok: false, error: e.message }));
      if (res && res.ok) {
        st.health = res.health;
        renderAll();
        const cp = (res.health && res.health.configuredProviders) || {};
        const activeList = Object.keys(cp).filter((k) => cp[k]);
        toast('Worker online! Secrets set: ' + (activeList.length ? activeList.join(', ') : 'none yet'), 'ok');
      } else {
        toast((res && res.error) || 'Worker check failed.', 'warn');
      }
      return res;
    }
    if (st.url) {
      try {
        const r = await fetch(st.url.replace(/\/+$/, '') + '/health');
        const j = await r.json();
        if (r.ok && j && j.ok) {
          st.health = j;
          renderAll();
          toast('Brief Cloud Worker online!', 'ok');
          return { ok: true, health: j };
        }
      } catch (e) {
        toast('Worker check failed: ' + ((e && e.message) || e), 'warn');
        return { ok: false, error: String(e) };
      }
    }
    toast('Save your Worker URL first.', 'warn');
    return { ok: false };
  }

  async function saveOptionalKey(rawKey) {
    const clean = String(rawKey || '').trim();
    if (clean.length < 16) {
      toast('Paste a valid Gemini, Claude, OpenAI, or OpenRouter API key.', 'warn');
      return { ok: false };
    }
    const api = getApi();
    let res = null;
    if (api && typeof api.cloudSaveOptionalKey === 'function') {
      res = await api.cloudSaveOptionalKey(clean).catch((e) => ({ ok: false, error: e.message }));
    } else if (isAndroid() && window.BriefAndroidBridge && window.BriefAndroidBridge.saveOptionalKeyJson) {
      res = JSON.parse(window.BriefAndroidBridge.saveOptionalKeyJson(clean));
    }
    if (res && res.ok) {
      st.optKeyOpen = false;
      updateState(res);
      toast('Optional personal key encrypted & saved!', 'ok');
      return res;
    }
    toast((res && res.error) || 'Could not save optional key.', 'error');
    return res || { ok: false };
  }

  async function clearOptionalKey() {
    const api = getApi();
    let res = null;
    if (api && typeof api.cloudClearOptionalKey === 'function') {
      res = await api.cloudClearOptionalKey('').catch(() => ({ ok: true }));
    } else if (isAndroid() && window.BriefAndroidBridge && window.BriefAndroidBridge.clearOptionalKeyJson) {
      res = JSON.parse(window.BriefAndroidBridge.clearOptionalKeyJson(''));
    }
    updateState(res || { hasPersonalKey: false, personalKeyMasked: '' });
    toast('Optional personal key removed.', 'ok');
  }

  function renderBar(el, opts) {
    if (!el) return;
    const compact = !!(opts && opts.compact);
    const isSettings = !!(opts && opts.settings);
    el.className = 'cloud-status-bar' + (st.configured ? ' connected' : '');
    el.innerHTML = '';

    const left = document.createElement('div');
    left.style.cssText = 'display:flex;align-items:center;gap:7px;min-width:0;flex:1;';
    const dot = document.createElement('span');
    dot.className = 'cloud-status-dot';
    const txt = document.createElement('span');
    txt.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    if (st.hasWorkerUrl && st.hasPersonalKey) {
      txt.textContent = compact
        ? 'Brief Cloud + Key Active'
        : ('Brief Cloud Worker + Optional Key active (' + (st.personalKeyMasked || 'encrypted') + ')');
    } else if (st.hasWorkerUrl) {
      txt.textContent = compact
        ? 'Brief Cloud Active · 14 Models'
        : ('Brief Cloud Active · Zero Login (' + st.url.replace(/^https?:\/\//, '') + ')');
    } else if (st.hasPersonalKey) {
      txt.textContent = compact
        ? 'Personal Key Active'
        : ('Optional personal key active (' + (st.personalKeyMasked || 'encrypted') + ')');
    } else {
      txt.textContent = compact
        ? 'Set Brief Cloud Worker ($0/mo)'
        : 'Add your free $0/mo Cloudflare Worker URL (or optional key) — zero login required';
    }
    left.appendChild(dot);
    left.appendChild(txt);
    el.appendChild(left);

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;align-items:center;gap:5px;flex-shrink:0;';
    if (!isSettings) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cloud-mini-btn' + (st.configured ? '' : ' primary');
      btn.textContent = st.configured ? 'Manage' : 'Setup';
      btn.addEventListener('click', openCloudSettings);
      actions.appendChild(btn);
    } else if (st.hasPersonalKey) {
      const clr = document.createElement('button');
      clr.type = 'button';
      clr.className = 'cloud-mini-btn danger';
      clr.textContent = 'Clear Key';
      clr.addEventListener('click', clearOptionalKey);
      actions.appendChild(clr);
    }
    el.appendChild(actions);
  }

  function renderAll() {
    renderBar(document.getElementById('onb-cloud-bar'), { compact: false });
    renderBar(document.getElementById('settings-cloud-bar'), { compact: false, settings: true });
    renderBar(document.getElementById('popover-cloud-bar'), { compact: true });
    const optBox = document.getElementById('settings-opt-key-box');
    const optToggle = document.getElementById('settings-opt-key-toggle');
    if (optBox) optBox.style.display = st.optKeyOpen ? 'flex' : 'none';
    if (optToggle) optToggle.textContent = st.optKeyOpen ? 'Hide Optional Personal Key' : 'Optional: Use My Own API Key';
  }

  function bindOnce() {
    const saveUrlBtn = document.getElementById('settings-cloud-url-save');
    const testUrlBtn = document.getElementById('settings-cloud-url-test');
    const urlInp = document.getElementById('settings-cloud-url-input');
    const optToggle = document.getElementById('settings-opt-key-toggle');
    const optSave = document.getElementById('settings-opt-key-save');
    const optInp = document.getElementById('settings-opt-key-input');

    if (saveUrlBtn && !saveUrlBtn.dataset.bound) {
      saveUrlBtn.dataset.bound = '1';
      saveUrlBtn.addEventListener('click', () => saveWorkerUrl(urlInp ? urlInp.value : ''));
    }
    if (testUrlBtn && !testUrlBtn.dataset.bound) {
      testUrlBtn.dataset.bound = '1';
      testUrlBtn.addEventListener('click', testWorkerUrl);
    }
    if (optToggle && !optToggle.dataset.bound) {
      optToggle.dataset.bound = '1';
      optToggle.addEventListener('click', () => {
        st.optKeyOpen = !st.optKeyOpen;
        renderAll();
      });
    }
    if (optSave && !optSave.dataset.bound) {
      optSave.dataset.bound = '1';
      optSave.addEventListener('click', async () => {
        const res = await saveOptionalKey(optInp ? optInp.value : '');
        if (res && res.ok && optInp) optInp.value = '';
      });
    }
    const api = getApi();
    if (api && typeof api.onCloudUpdated === 'function' && !window.__briefCloudSubBound) {
      window.__briefCloudSubBound = true;
      api.onCloudUpdated(updateState);
    }
  }

  window.__briefCloud = {
    isConfigured: () => st.configured,
    getUrl: () => st.url,
    refreshStatus,
    updateState,
    renderAll,
    openSettings: openCloudSettings
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { bindOnce(); renderAll(); refreshStatus(); });
  } else {
    bindOnce();
    renderAll();
    refreshStatus();
  }
})();
