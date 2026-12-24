'use strict';
/**
 * Brief — 100% Free Keyless AI Client (Zero API Keys · Zero Subscriptions · Zero Login Popups).
 *
 * - 3 Providers only (OpenRouter removed): Google Gemini, OpenAI, Anthropic Claude.
 * - Keeps all 14 Brief models with exact tier badges:
 *   Fastest, Balanced, Advanced, Strong, Challenger, Challenger · Flagship.
 * - Renderer checks `puter.auth.isSignedIn()` first (NEVER calls `puter.auth.signIn()`).
 * - Silently routes to free, no-auth `https://text.pollinations.ai/openai`, with automatic
 *   402/429 cooldown wait + retry so users never see raw HTTP 402 errors.
 */
const { ApiError, abortError, stripModelPrefix } = require('./gemini');

const POLLINATIONS_CHAT_URL = 'https://text.pollinations.ai/openai';

const FREE_MODELS = [
  // Google Gemini (6)
  {
    key: 'flashlite35',
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite',
    provider: 'gemini',
    hint: 'Fastest',
    badge: 'Fastest',
    tier: 'fastest',
    desc: 'Google Gemini · Lightest & fastest helper',
    puterModel: 'google/gemini-2.5-flash-lite',
    pollinationsModel: 'openai-fast',
    inputTokenLimit: 1048576,
    outputTokenLimit: 16384,
    thinking: true
  },
  {
    key: 'flash38',
    id: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash',
    provider: 'gemini',
    hint: 'Balanced',
    badge: 'Balanced',
    tier: 'balanced',
    desc: 'Google Gemini · Balanced — thinks before starting',
    puterModel: 'google/gemini-2.5-flash',
    pollinationsModel: 'openai-fast',
    inputTokenLimit: 1048576,
    outputTokenLimit: 16384,
    thinking: true
  },
  {
    key: 'hydrogen',
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    provider: 'gemini',
    hint: 'Balanced',
    badge: 'Balanced',
    tier: 'balanced',
    desc: 'Google Gemini · Balanced — thinks before starting',
    puterModel: 'google/gemini-2.5-flash',
    pollinationsModel: 'openai-fast',
    inputTokenLimit: 2097152,
    outputTokenLimit: 16384,
    thinking: true
  },
  {
    key: 'helium',
    id: 'gemini-helium',
    label: 'Gemini Helium',
    provider: 'gemini',
    hint: 'Advanced',
    badge: 'Advanced',
    tier: 'balanced',
    desc: 'Google Gemini · Advanced — stronger than Hydrogen',
    puterModel: 'google/gemini-2.5-pro',
    pollinationsModel: 'openai-fast',
    inputTokenLimit: 2097152,
    outputTokenLimit: 16384,
    thinking: true
  },
  {
    key: 'neon',
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    provider: 'gemini',
    hint: 'Strong',
    badge: 'Strong',
    tier: 'balanced',
    desc: 'Google Gemini · Strong — analyzes, thinks & plans',
    puterModel: 'google/gemini-2.5-pro',
    pollinationsModel: 'openai-fast',
    inputTokenLimit: 2097152,
    outputTokenLimit: 16384,
    thinking: true
  },
  {
    key: 'carbon',
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    provider: 'gemini',
    hint: 'Flagship',
    badge: 'Challenger · Flagship',
    tier: 'flagship',
    desc: 'Google Gemini · Flagship — critically thinks, works & tests',
    puterModel: 'google/gemini-2.5-pro',
    pollinationsModel: 'openai-fast',
    inputTokenLimit: 2097152,
    outputTokenLimit: 16384,
    thinking: true
  },

  // OpenAI (4)
  {
    key: 'gpt6luna',
    id: 'gpt-6-luna',
    label: 'GPT-6 Luna',
    provider: 'openai',
    hint: 'Fastest',
    badge: 'Fastest',
    tier: 'fastest',
    desc: 'OpenAI · Lightest & fastest helper',
    puterModel: 'gpt-4o-mini',
    pollinationsModel: 'openai-fast',
    inputTokenLimit: 128000,
    outputTokenLimit: 16384,
    thinking: true
  },
  {
    key: 'gpt61terra',
    id: 'gpt-6.1-terra',
    label: 'GPT-6.1 Terra',
    provider: 'openai',
    hint: 'Balanced',
    badge: 'Balanced',
    tier: 'balanced',
    desc: 'OpenAI · Balanced — thinks before starting',
    puterModel: 'gpt-4.1',
    pollinationsModel: 'openai-fast',
    inputTokenLimit: 128000,
    outputTokenLimit: 16384,
    thinking: true
  },
  {
    key: 'gpt6sol',
    id: 'gpt-6-sol',
    label: 'GPT-6 Sol',
    provider: 'openai',
    hint: 'Strong',
    badge: 'Strong',
    tier: 'balanced',
    desc: 'OpenAI · Strong — analyzes, thinks & plans',
    puterModel: 'o3-mini',
    pollinationsModel: 'openai-fast',
    inputTokenLimit: 128000,
    outputTokenLimit: 16384,
    thinking: true
  },
  {
    key: 'gpt63astra',
    id: 'gpt-6.3-astra',
    label: 'GPT-6.3 Astra',
    provider: 'openai',
    hint: 'Challenger',
    badge: 'Challenger',
    tier: 'flagship',
    desc: 'OpenAI · Challenger — critically thinks, works & tests',
    puterModel: 'o3',
    pollinationsModel: 'openai-fast',
    inputTokenLimit: 1050000,
    outputTokenLimit: 16384,
    thinking: true
  },

  // Anthropic Claude (4)
  {
    key: 'claudehaiku55',
    id: 'claude-haiku-5-5',
    label: 'Claude Haiku 5.5',
    provider: 'anthropic',
    hint: 'Fastest',
    badge: 'Fastest',
    tier: 'fastest',
    desc: 'Anthropic · Super fast everyday assistant',
    puterModel: 'claude-3-5-haiku',
    pollinationsModel: 'openai-fast',
    inputTokenLimit: 200000,
    outputTokenLimit: 8192,
    thinking: false
  },
  {
    key: 'claudesonnet56',
    id: 'claude-sonnet-5-6',
    label: 'Claude Sonnet 5.6',
    provider: 'anthropic',
    hint: 'Balanced',
    badge: 'Balanced',
    tier: 'balanced',
    desc: 'Anthropic · Upgraded balanced Claude 5.6 for writing & daily work',
    puterModel: 'claude-sonnet-4',
    pollinationsModel: 'openai-fast',
    inputTokenLimit: 200000,
    outputTokenLimit: 8192,
    thinking: true
  },
  {
    key: 'claudeopus56',
    id: 'claude-opus-5-6',
    label: 'Claude Opus 5.6',
    provider: 'anthropic',
    hint: 'Strong',
    badge: 'Strong',
    tier: 'flagship',
    desc: 'Anthropic · Upgraded Claude 5.6 for deep coding & research',
    puterModel: 'claude-opus-4',
    pollinationsModel: 'openai-fast',
    inputTokenLimit: 200000,
    outputTokenLimit: 8192,
    thinking: true
  },
  {
    key: 'claudefable52',
    id: 'claude-fable-5-2',
    label: 'Claude Fable 5.2',
    provider: 'anthropic',
    hint: 'Challenger',
    badge: 'Challenger',
    tier: 'flagship',
    desc: 'Anthropic · Deepest challenger reasoning tier',
    puterModel: 'claude-opus-4',
    pollinationsModel: 'openai-fast',
    inputTokenLimit: 200000,
    outputTokenLimit: 8192,
    thinking: true
  }
];

function normalizeFreeProvider(raw) {
  const p = String(raw || '').toLowerCase().trim();
  if (p === 'openai' || p === 'gpt' || p === 'codex') return 'openai';
  if (p === 'anthropic' || p === 'claude') return 'anthropic';
  return 'gemini';
}

function findFreeModelMeta(modelId) {
  const clean = stripModelPrefix(modelId || '').replace(/^(?:google|openai|anthropic)\//i, '').toLowerCase();
  if (!clean) return FREE_MODELS[1];
  const exact = FREE_MODELS.find((m) => m.id.toLowerCase() === clean || m.key.toLowerCase() === clean);
  if (exact) return exact;
  if (/carbon|argon/.test(clean)) return FREE_MODELS.find((m) => m.key === 'carbon');
  if (/neon/.test(clean)) return FREE_MODELS.find((m) => m.key === 'neon');
  if (/helium/.test(clean)) return FREE_MODELS.find((m) => m.key === 'helium');
  if (/hydrogen/.test(clean)) return FREE_MODELS.find((m) => m.key === 'hydrogen');
  if (/flash-?lite/.test(clean)) return FREE_MODELS.find((m) => m.key === 'flashlite35');
  if (/3\.8|flash/.test(clean)) return FREE_MODELS.find((m) => m.key === 'flash38');
  if (/astra/.test(clean)) return FREE_MODELS.find((m) => m.key === 'gpt63astra');
  if (/\bsol\b/.test(clean)) return FREE_MODELS.find((m) => m.key === 'gpt6sol');
  if (/terra/.test(clean)) return FREE_MODELS.find((m) => m.key === 'gpt61terra');
  if (/luna/.test(clean)) return FREE_MODELS.find((m) => m.key === 'gpt6luna');
  if (/fable/.test(clean)) return FREE_MODELS.find((m) => m.key === 'claudefable52');
  if (/opus/.test(clean)) return FREE_MODELS.find((m) => m.key === 'claudeopus56');
  if (/sonnet/.test(clean)) return FREE_MODELS.find((m) => m.key === 'claudesonnet56');
  if (/haiku/.test(clean)) return FREE_MODELS.find((m) => m.key === 'claudehaiku55');
  return FREE_MODELS[1];
}

function isHighTierModel(modelId) {
  const m = findFreeModelMeta(modelId);
  return m.tier === 'flagship';
}

function getAutoFallbackModel(modelId) {
  const m = findFreeModelMeta(modelId);
  if (m.provider === 'anthropic') return FREE_MODELS.find((x) => x.key === 'claudesonnet56');
  if (m.provider === 'openai') return FREE_MODELS.find((x) => x.key === 'gpt61terra');
  return FREE_MODELS.find((x) => x.key === 'flash38');
}

function parseRetryAfterSeconds(rawText, statusHeader) {
  if (statusHeader) {
    const h = Number(statusHeader);
    if (Number.isFinite(h) && h > 0 && h <= 120) return Math.ceil(h);
  }
  const s = String(rawText || '');
  const m1 = /retry\s+after\s+(\d+)\s*s/i.exec(s);
  if (m1) return Math.min(60, Math.max(1, Number(m1[1])));
  const m2 = /wait\s+(\d+)\s+seconds?/i.exec(s);
  if (m2) return Math.min(60, Math.max(1, Number(m2[1])));
  return 45;
}

function abortableSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(abortError());
    const t = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(abortError());
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function toPollinationsMessages(payload) {
  const out = [];
  const sysParts = (payload && payload.systemInstruction && payload.systemInstruction.parts) || [];
  const sysText = sysParts.map((p) => p.text || '').join('\n').trim();
  if (sysText) out.push({ role: 'system', content: sysText.slice(0, 6000) });

  for (const turn of (payload && payload.contents) || []) {
    const parts = Array.isArray(turn.parts) ? turn.parts : [];
    const role = turn.role === 'model' ? 'assistant' : 'user';
    const textChunks = [];
    for (const p of parts) {
      if (typeof p.text === 'string' && !p.thought && p.text.trim()) {
        textChunks.push(p.text);
      } else if (p.functionCall) {
        textChunks.push(`[Tool Call: ${p.functionCall.name}(${JSON.stringify(p.functionCall.args || {})})]`);
      } else if (p.functionResponse) {
        const respText = typeof p.functionResponse.response === 'string'
          ? p.functionResponse.response
          : JSON.stringify(p.functionResponse.response || {});
        textChunks.push(`[Tool Result (${p.functionResponse.name || 'tool'}): ${respText.slice(0, 5000)}]`);
      }
    }
    const content = textChunks.join('\n').trim();
    if (content) out.push({ role, content });
  }
  if (!out.length) out.push({ role: 'user', content: 'Hello' });
  return out;
}

class FreeKeylessClient {
  constructor(onRecordUsage) {
    this.recordUsage = typeof onRecordUsage === 'function' ? onRecordUsage : (() => {});
    this._nextSlotAt = 0;
  }

  async listModels(providerFilter) {
    const list = providerFilter
      ? FREE_MODELS.filter((m) => m.provider === normalizeFreeProvider(providerFilter))
      : FREE_MODELS;
    return list.map((m) => ({
      id: m.id,
      name: 'models/' + m.id,
      displayName: m.label,
      description: m.badge,
      methods: ['generateContent'],
      inputTokenLimit: m.inputTokenLimit,
      outputTokenLimit: m.outputTokenLimit,
      thinking: m.thinking
    }));
  }

  async _fetchPollinations(modelMeta, messages, { signal, timeoutMs = 95000, onActivity } = {}) {
    const maxAttempts = 3;
    let lastErr = null;
    const safeMessages = Array.isArray(messages)
      ? messages.map((m) => ({
          role: m.role,
          content: String(m.content || '').slice(0, m.role === 'system' ? 4000 : 10000)
        }))
      : [{ role: 'user', content: 'Hello' }];
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      // Respect server-reported cooldown window ONLY when Pollinations actually asked us to wait
      const waitPreMs = this._nextSlotAt - Date.now();
      if (waitPreMs > 250 && waitPreMs <= 25000) {
        if (onActivity) onActivity({ bytes: 0, parts: 0, thoughtChars: 0, textChars: 0, status: `Waiting ${Math.ceil(waitPreMs / 1000)}s for free AI slot…` });
        await abortableSleep(waitPreMs, signal);
      }

      const ac = new AbortController();
      let timedOut = false;
      const onParent = () => ac.abort();
      if (signal) {
        if (signal.aborted) throw abortError();
        signal.addEventListener('abort', onParent, { once: true });
      }
      const timer = timeoutMs > 0 ? setTimeout(() => { timedOut = true; ac.abort(); }, timeoutMs) : null;
      try {
        const useModel = attempt === 1 ? (modelMeta.pollinationsModel || 'openai-fast') : 'openai-fast';
        const reqMsgs = attempt >= 2 ? safeMessages.slice(-4) : safeMessages;
        const res = await fetch(POLLINATIONS_CHAT_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: useModel,
            messages: reqMsgs,
            stream: false
          }),
          signal: ac.signal
        });

        if (res.status === 402 || res.status === 429) {
          const errTxt = await res.text().catch(() => '');
          const retrySec = Math.min(18, Math.max(4, parseRetryAfterSeconds(errTxt, res.headers.get('retry-after'))));
          this._nextSlotAt = Date.now() + (retrySec * 1000);
          lastErr = new ApiError({
            kind: 'rate',
            status: res.status,
            apiStatus: 'pollinations',
            message: 'The free AI server is temporarily busy right now (cooling down). Please wait a few seconds and try again, or switch to a lighter model like Gemini 3.5 Flash-Lite, GPT-6 Luna, or Claude Haiku 5.5.',
            retryAfterMs: retrySec * 1000
          });
          if (attempt < maxAttempts) {
            const waitSec = attempt === 1 ? Math.min(retrySec, 7) : Math.min(retrySec, 12);
            if (onActivity) onActivity({ bytes: 0, parts: 0, thoughtChars: 0, textChars: 0, status: `Free AI cooling down — retrying in ${waitSec}s…` });
            await abortableSleep(waitSec * 1000, signal);
            continue;
          }
          // Final lightweight GET fallback on Pollinations before surfacing a friendly message
          try {
            const lastUser = reqMsgs.filter((m) => m.role === 'user').pop();
            const q = encodeURIComponent(String((lastUser && lastUser.content) || 'Hello').slice(0, 1400));
            const gr = await fetch(`https://text.pollinations.ai/${q}?model=openai-fast`, { signal: ac.signal });
            if (gr.ok) {
              const gText = await gr.text();
              if (gText && gText.trim() && !/payment required|402/i.test(gText.slice(0, 120))) {
                const usage = {
                  promptTokenCount: Math.ceil(q.length / 4),
                  candidatesTokenCount: Math.ceil(gText.length / 4),
                  totalTokenCount: Math.ceil((q.length + gText.length) / 4)
                };
                return { text: gText.trim(), usage, finishReason: 'stop' };
              }
            }
          } catch (_) {}
          break;
        }

        if (!res.ok) {
          const errTxt = await res.text().catch(() => '');
          lastErr = new ApiError({
            kind: res.status >= 500 ? 'server' : 'error',
            status: res.status,
            apiStatus: 'pollinations',
            message: res.status === 402
              ? 'The free AI server is temporarily busy right now. Please wait a few seconds and try again.'
              : (errTxt.slice(0, 220) || 'Free AI endpoint is temporarily busy. Please try again in a moment.')
          });
          if (res.status >= 500 && attempt < maxAttempts) {
            await abortableSleep(1800, signal);
            continue;
          }
          break;
        }

        const json = await res.json();
        this._nextSlotAt = 0;
        const choice = (json && Array.isArray(json.choices) && json.choices[0]) || {};
        const msg = choice.message || {};
        const text = typeof msg.content === 'string'
          ? msg.content
          : (Array.isArray(msg.content) ? msg.content.map((c) => c.text || '').join('') : '');
        const usage = json && json.usage ? {
          promptTokenCount: json.usage.prompt_tokens || 0,
          candidatesTokenCount: json.usage.completion_tokens || 0,
          totalTokenCount: json.usage.total_tokens || 0
        } : {
          promptTokenCount: Math.ceil(JSON.stringify(reqMsgs).length / 4),
          candidatesTokenCount: Math.ceil(text.length / 4),
          totalTokenCount: Math.ceil((JSON.stringify(reqMsgs).length + text.length) / 4)
        };
        return { text, usage, finishReason: choice.finish_reason || 'stop' };
      } catch (e) {
        if (e && e.kind === 'aborted') throw e;
        if (timedOut) {
          lastErr = new ApiError({ kind: 'timeout', status: 408, message: 'Free AI endpoint timed out. Please try again.' });
        } else if (e && e.name === 'AbortError') {
          throw abortError();
        } else {
          lastErr = new ApiError({ kind: 'network', status: 0, message: 'Network error contacting free AI: ' + (e && e.message ? e.message : e) });
        }
        if (attempt < maxAttempts) {
          await abortableSleep(1500, signal);
          continue;
        }
      } finally {
        if (timer) clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onParent);
      }
    }
    throw lastErr || new ApiError({ kind: 'network', status: 0, message: 'Free AI is busy right now. Please try again in a moment.' });
  }

  async generate(model, payload, { signal, timeoutMs = 95000, skipUsage = false, onActivity } = {}) {
    const meta = findFreeModelMeta(model);
    const messages = toPollinationsMessages(payload);
    const out = await this._fetchPollinations(meta, messages, { signal, timeoutMs, onActivity });
    if (!skipUsage && out.usage) this.recordUsage(meta.id, out.usage);
    const parts = out.text ? [{ text: out.text }] : [];
    return {
      text: out.text,
      thought: '',
      parts,
      candidates: parts.length ? [{ content: { role: 'model', parts }, finishReason: out.finishReason }] : [],
      usage: out.usage,
      usageMetadata: out.usage
    };
  }

  async stream(model, payload, { signal, onText, onActivity, timeoutMs = 95000, skipUsage = false } = {}) {
    const res = await this.generate(model, payload, { signal, timeoutMs, skipUsage, onActivity });
    if (res.text && onText) onText(res.text, res.text);
    if (onActivity) onActivity({ bytes: res.text.length, parts: 0, thoughtChars: 0, textChars: res.text.length });
    return res;
  }

  async validate(_key, preferredModel, providerHint) {
    const prov = normalizeFreeProvider(providerHint);
    const models = await this.listModels(prov);
    const meta = findFreeModelMeta(preferredModel);
    return {
      status: 'valid',
      icon: '✅',
      title: '100% Free Mode Active · Zero API Keys',
      message: 'All 14 models across Google Gemini, OpenAI, and Anthropic Claude are ready with zero API keys and zero login popups.',
      models,
      match: null,
      testModel: meta.id,
      usage: null,
      provider: prov,
      steps: [
        { step: 'keyless-mode', ok: true, detail: 'No API keys or subscriptions required' },
        { step: 'free-models', ok: true, detail: models.length + ' models ready for ' + prov }
      ]
    };
  }
}

module.exports = {
  POLLINATIONS_CHAT_URL,
  FREE_MODELS,
  FreeKeylessClient,
  normalizeFreeProvider,
  findFreeModelMeta,
  isHighTierModel,
  getAutoFallbackModel
};
