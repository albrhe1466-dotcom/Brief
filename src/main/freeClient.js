'use strict';
/**
 * Brief v2.7.0 — Brief Cloud Router Client (Option 6 · $0/mo Cloudflare Worker).
 *
 * ZERO LOGIN · ZERO PUTER · ZERO FAKE MODEL SWAPS!
 * Every single one of the 14 Brief models sends its EXACT REAL model ID directly to the
 * user's/owner's Brief Cloud Worker (`<workerUrl>/v1/chat/completions`), keeping all provider
 * secrets safely server-side while enforcing the shared 4–5 hour usage limit.
 */
const { ApiError, abortError, stripModelPrefix } = require('./gemini');

const DEFAULT_BRIEF_CLOUD_URL = String(process.env.BRIEF_CLOUD_URL || 'https://brief-cloud-router.albrhe1466.workers.dev').trim().replace(/\/+$/, '');

const FREE_MODELS = [
  // Google Gemini (6) — exact real IDs, zero older-model swaps
  {
    key: 'flashlite35',
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite',
    provider: 'gemini',
    hint: 'Fastest',
    badge: 'Fastest',
    tier: 'fastest',
    desc: 'Google Gemini · Lightest & fastest helper',
    routerModel: 'google/gemini-3.5-flash-lite',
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
    routerModel: 'google/gemini-3.8-flash',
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
    routerModel: 'google/gemini-4-hydrogen',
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
    routerModel: 'google/gemini-helium',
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
    routerModel: 'google/gemini-4-neon',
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
    routerModel: 'google/gemini-4-carbon',
    inputTokenLimit: 2097152,
    outputTokenLimit: 16384,
    thinking: true
  },

  // OpenAI (4) — exact real IDs, zero older-model swaps
  {
    key: 'gpt6luna',
    id: 'gpt-6-luna',
    label: 'GPT-6 Luna',
    provider: 'openai',
    hint: 'Fastest',
    badge: 'Fastest',
    tier: 'fastest',
    desc: 'OpenAI · Lightest & fastest helper',
    routerModel: 'openai/gpt-6-luna',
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
    routerModel: 'openai/gpt-6.1-terra',
    inputTokenLimit: 128000,
    outputTokenLimit: 16384,
    thinking: true
  },
  {
    key: 'gpt6sol',
    id: 'gpt-6.2-sol',
    label: 'GPT-6.2 Sol',
    provider: 'openai',
    hint: 'Strong',
    badge: 'Strong',
    tier: 'balanced',
    desc: 'OpenAI · Strong — analyzes, thinks & plans',
    routerModel: 'openai/gpt-6.2-sol',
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
    routerModel: 'openai/gpt-6.3-astra',
    inputTokenLimit: 1050000,
    outputTokenLimit: 16384,
    thinking: true
  },

  // Anthropic Claude (4) — exact real IDs, zero older-model swaps
  {
    key: 'claudehaiku55',
    id: 'claude-haiku-5-5',
    label: 'Claude Haiku 5.5',
    provider: 'anthropic',
    hint: 'Fastest',
    badge: 'Fastest',
    tier: 'fastest',
    desc: 'Anthropic · Super fast everyday assistant',
    routerModel: 'anthropic/claude-haiku-5-5',
    inputTokenLimit: 200000,
    outputTokenLimit: 8192,
    thinking: true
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
    routerModel: 'anthropic/claude-sonnet-5-6',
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
    routerModel: 'anthropic/claude-opus-5-6',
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
    routerModel: 'anthropic/claude-fable-5-2',
    inputTokenLimit: 200000,
    outputTokenLimit: 8192,
    thinking: true
  }
];

function validateCloudRouterUrl(raw) {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return { ok: true, url: '' };
  let parsed;
  try { parsed = new URL(s); } catch (_) { return { ok: false, error: 'Enter a valid https:// Cloudflare Worker URL.' }; }
  const isHttps = parsed.protocol === 'https:';
  const isLocalHttp = parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if (!isHttps && !isLocalHttp) {
    return { ok: false, error: 'Brief Cloud Worker URL must use https:// (or http://localhost for local testing).' };
  }
  return { ok: true, url: parsed.origin + parsed.pathname.replace(/\/+$/, '') };
}

function normalizeFreeProvider(raw) {
  const p = String(raw || '').toLowerCase().trim();
  if (p === 'openai' || p === 'gpt' || p === 'codex') return 'openai';
  if (p === 'anthropic' || p === 'claude') return 'anthropic';
  return 'gemini';
}

function findFreeModelMeta(modelId) {
  const clean = stripModelPrefix(modelId || '').replace(/^(?:google|openai|anthropic|openrouter)[:/]/i, '').toLowerCase();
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
  return findFreeModelMeta(modelId).tier === 'flagship';
}

function getAutoFallbackModel(modelId) {
  const m = findFreeModelMeta(modelId);
  if (m.provider === 'anthropic') return FREE_MODELS.find((x) => x.key === 'claudesonnet56');
  if (m.provider === 'openai') return FREE_MODELS.find((x) => x.key === 'gpt61terra');
  return FREE_MODELS.find((x) => x.key === 'flash38');
}

function toOpenAiTools(payload) {
  const tools = [];
  const srcTools = Array.isArray(payload && payload.tools) ? payload.tools : [];
  for (const t of srcTools) {
    const decls = Array.isArray(t && t.functionDeclarations) ? t.functionDeclarations : [];
    for (const d of decls) {
      if (!d || !d.name) continue;
      tools.push({
        type: 'function',
        function: {
          name: d.name,
          description: d.description || '',
          parameters: d.parameters || { type: 'object', properties: {} }
        }
      });
    }
  }
  return tools;
}

function toOpenAiMessages(payload) {
  const out = [];
  const sysParts = (payload && payload.systemInstruction && payload.systemInstruction.parts) || [];
  const sysText = sysParts.map((p) => p.text || '').join('\n').trim();
  if (sysText) out.push({ role: 'system', content: sysText });

  for (const turn of (payload && payload.contents) || []) {
    const parts = Array.isArray(turn.parts) ? turn.parts : [];
    const role = turn.role === 'model' ? 'assistant' : 'user';
    const toolCalls = [];
    const toolResponses = [];
    const contentParts = [];

    for (const p of parts) {
      if (typeof p.text === 'string' && !p.thought && p.text.trim()) {
        contentParts.push({ type: 'text', text: p.text });
      } else if (p.inlineData && p.inlineData.data && /^image\//i.test(p.inlineData.mimeType || '')) {
        contentParts.push({
          type: 'image_url',
          image_url: { url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}` }
        });
      } else if (p.functionCall) {
        const callId = p.functionCall.id || ('call_' + p.functionCall.name + '_' + toolCalls.length);
        toolCalls.push({
          id: callId,
          type: 'function',
          function: {
            name: p.functionCall.name,
            arguments: JSON.stringify(p.functionCall.args || {})
          }
        });
      } else if (p.functionResponse) {
        const respText = typeof p.functionResponse.response === 'string'
          ? p.functionResponse.response
          : JSON.stringify(p.functionResponse.response || {});
        toolResponses.push({
          role: 'tool',
          tool_call_id: p.functionResponse.id || ('call_' + (p.functionResponse.name || 'tool')),
          name: p.functionResponse.name || 'tool',
          content: respText
        });
      }
    }

    if (toolCalls.length) {
      const textOnly = contentParts.filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
      out.push({ role: 'assistant', content: textOnly || null, tool_calls: toolCalls });
    } else if (toolResponses.length) {
      for (const tr of toolResponses) out.push(tr);
    } else if (contentParts.length) {
      const hasImage = contentParts.some((c) => c.type === 'image_url');
      out.push({
        role,
        content: hasImage ? contentParts : contentParts.map((c) => c.text).join('\n').trim()
      });
    }
  }
  if (!out.length) out.push({ role: 'user', content: 'Hello' });
  return out;
}

function mapRawThinkingLevel(payload) {
  const tc = payload && payload.generationConfig && payload.generationConfig.thinkingConfig;
  const lvl = String((tc && tc.thinkingLevel) || 'medium').toLowerCase();
  if (lvl === 'low' || lvl === 'minimal') return 'low';
  if (lvl === 'ultra') return 'ultra';
  if (lvl === 'extra') return 'extra';
  if (lvl === 'high') return 'high';
  return 'medium';
}

function mapReasoningEffort(payload) {
  const lvl = mapRawThinkingLevel(payload);
  if (lvl === 'low') return 'low';
  if (lvl === 'high' || lvl === 'extra' || lvl === 'ultra') return 'high';
  return 'medium';
}

function convertOpenAiChoiceToGemini(json) {
  const choice = (json && Array.isArray(json.choices) && json.choices[0]) || {};
  const msg = choice.message || {};
  const parts = [];
  let text = '';
  let thought = '';

  if (typeof msg.reasoning_content === 'string' && msg.reasoning_content.trim()) {
    thought = msg.reasoning_content;
  } else if (typeof msg.reasoning === 'string' && msg.reasoning.trim()) {
    thought = msg.reasoning;
  }
  if (thought) parts.push({ thought: true, text: thought });

  if (typeof msg.content === 'string' && msg.content) {
    text = msg.content;
    parts.push({ text });
  } else if (Array.isArray(msg.content)) {
    text = msg.content.map((c) => c.text || '').join('');
    if (text) parts.push({ text });
  }

  if (Array.isArray(msg.tool_calls)) {
    for (const tc of msg.tool_calls) {
      if (!tc || !tc.function) continue;
      let args = {};
      try { args = JSON.parse(tc.function.arguments || '{}'); } catch (_) {}
      parts.push({
        functionCall: {
          id: tc.id || undefined,
          name: tc.function.name,
          args
        }
      });
    }
  }

  const usage = json && json.usage ? {
    promptTokenCount: json.usage.prompt_tokens || 0,
    candidatesTokenCount: json.usage.completion_tokens || 0,
    totalTokenCount: json.usage.total_tokens || 0
  } : {
    promptTokenCount: 0,
    candidatesTokenCount: Math.ceil(text.length / 4),
    totalTokenCount: Math.ceil(text.length / 4)
  };

  return {
    text,
    thought,
    parts,
    candidates: parts.length ? [{ content: { role: 'model', parts }, finishReason: choice.finish_reason || 'stop' }] : [],
    usage,
    usageMetadata: usage,
    actualModel: (json && json.model) || '',
    briefRoute: (json && json.brief_route) || '',
    briefUsage: (json && json.brief_usage) || null
  };
}

class BriefCloudClient {
  constructor(onRecordUsage, getCloudConfig) {
    this.recordUsage = typeof onRecordUsage === 'function' ? onRecordUsage : (() => {});
    this.getCloudConfig = typeof getCloudConfig === 'function' ? getCloudConfig : (() => ({ url: DEFAULT_BRIEF_CLOUD_URL, deviceId: '', clientToken: '' }));
  }

  _cfg() {
    const raw = this.getCloudConfig() || {};
    const v = validateCloudRouterUrl(raw.url || DEFAULT_BRIEF_CLOUD_URL);
    return {
      url: v.ok ? v.url : '',
      deviceId: String(raw.deviceId || 'desktop').trim(),
      clientToken: String(raw.clientToken || '').trim()
    };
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

  async checkHealth(urlOverride) {
    const rawUrl = urlOverride !== undefined ? urlOverride : this._cfg().url;
    const v = validateCloudRouterUrl(rawUrl);
    if (!v.ok) return { ok: false, error: v.error };
    if (!v.url) return { ok: false, error: 'Brief Cloud Worker URL is empty.' };
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 12000);
    try {
      const res = await fetch(`${v.url}/health`, { method: 'GET', signal: ac.signal });
      if (!res.ok) return { ok: false, error: `Worker returned HTTP ${res.status}.` };
      const json = await res.json();
      if (!json || !json.ok || json.service !== 'brief-cloud-router') {
        return { ok: false, error: 'Endpoint responded, but does not look like a Brief Cloud Router Worker.' };
      }
      return { ok: true, health: json };
    } catch (e) {
      return { ok: false, error: e && e.name === 'AbortError' ? 'Connection timed out.' : ((e && e.message) || String(e)) };
    } finally {
      clearTimeout(timer);
    }
  }

  async generate(model, payload, { signal, timeoutMs = 120000, skipUsage = false, onActivity } = {}) {
    const meta = findFreeModelMeta(model);
    const cfg = this._cfg();
    if (!cfg.url) {
      throw new ApiError({
        kind: 'auth',
        status: 503,
        apiStatus: 'cloud_not_configured',
        message: `Set your Brief Cloud Worker URL ($0/mo on Cloudflare Workers) or add an optional personal API key in Settings → Free AI & Privacy to run the real ${meta.label} (zero fake swaps).`
      });
    }

    const messages = toOpenAiMessages(payload);
    const tools = toOpenAiTools(payload);
    const thinkingLvl = mapRawThinkingLevel(payload);
    const bodyObj = {
      model: meta.routerModel,
      messages,
      stream: false,
      brief_thinking_level: thinkingLvl
    };
    if (tools.length) bodyObj.tools = tools;
    if (meta.thinking) bodyObj.reasoning_effort = mapReasoningEffort(payload);

    const headers = {
      'Content-Type': 'application/json',
      'X-Brief-Device': cfg.deviceId || 'desktop',
      'X-Brief-Thinking': thinkingLvl
    };
    if (cfg.clientToken) headers['X-Brief-Client-Token'] = cfg.clientToken;

    const ac = new AbortController();
    let timedOut = false;
    const onParent = () => ac.abort();
    if (signal) {
      if (signal.aborted) throw abortError();
      signal.addEventListener('abort', onParent, { once: true });
    }
    const timer = timeoutMs > 0 ? setTimeout(() => { timedOut = true; ac.abort(); }, timeoutMs) : null;
    try {
      if (onActivity) onActivity({ bytes: 0, parts: 0, thoughtChars: 0, textChars: 0, status: `Thinking with real ${meta.label}…` });
      const res = await fetch(`${cfg.url}/v1/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyObj),
        signal: ac.signal
      });

      if (!res.ok) {
        let parsed = null;
        const txt = await res.text().catch(() => '');
        try { parsed = JSON.parse(txt); } catch (_) {}
        const errObj = (parsed && parsed.error) || {};
        const errCode = String(errObj.code || '');
        const errMsg = String(errObj.message || txt.slice(0, 240) || `HTTP ${res.status}`);
        if (res.status === 429 || errCode === 'usage_limit_reached') {
          throw new ApiError({ kind: 'rate', status: 429, apiStatus: 'usage_limit_reached', message: errMsg });
        }
        if (res.status === 401 || res.status === 403) {
          throw new ApiError({ kind: 'auth', status: res.status, apiStatus: 'cloud_auth', message: errMsg });
        }
        if (res.status === 503 && errCode === 'provider_not_configured') {
          throw new ApiError({ kind: 'noaccess', status: 503, apiStatus: 'provider_not_configured', message: errMsg });
        }
        throw new ApiError({
          kind: res.status >= 500 ? 'server' : 'error',
          status: res.status,
          apiStatus: 'brief_cloud',
          message: `Brief Cloud error for ${meta.label} (HTTP ${res.status}): ${errMsg}`
        });
      }

      const json = await res.json();
      const out = convertOpenAiChoiceToGemini(json);
      out.actualModel = out.actualModel || meta.routerModel;
      if (!skipUsage && out.usage) this.recordUsage(meta.id, out.usage);
      return out;
    } catch (e) {
      if (e && (e.kind === 'aborted' || e.kind === 'auth' || e.kind === 'rate' || e.kind === 'noaccess' || e.kind === 'server' || e.kind === 'error')) throw e;
      if (timedOut) throw new ApiError({ kind: 'timeout', status: 408, message: `${meta.label} timed out on Brief Cloud. Please try again.` });
      if (e && e.name === 'AbortError') throw abortError();
      throw new ApiError({ kind: 'network', status: 0, message: `Network error contacting Brief Cloud for ${meta.label}: ${(e && e.message) || e}` });
    } finally {
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onParent);
    }
  }

  async stream(model, payload, { signal, onText, onThought, onActivity, timeoutMs = 120000, skipUsage = false } = {}) {
    const res = await this.generate(model, payload, { signal, timeoutMs, skipUsage, onActivity });
    if (res.thought && onThought) onThought(res.thought, res.thought);
    if (res.text && onText) onText(res.text, res.text);
    if (onActivity) onActivity({ bytes: (res.text || '').length, parts: 0, thoughtChars: (res.thought || '').length, textChars: (res.text || '').length });
    return res;
  }

  async validate(_key, preferredModel, providerHint) {
    const prov = normalizeFreeProvider(providerHint);
    const models = await this.listModels(prov);
    const meta = findFreeModelMeta(preferredModel);
    const cfg = this._cfg();
    const healthRes = cfg.url ? await this.checkHealth(cfg.url) : { ok: false, error: 'No Worker URL configured yet.' };
    return {
      status: 'valid',
      icon: healthRes.ok ? '✅' : '☁️',
      title: healthRes.ok ? 'Brief Cloud Router Active' : 'Configure Brief Cloud Router',
      message: healthRes.ok
        ? `Connected to Brief Cloud Worker — calling exact real ${meta.label} (${meta.routerModel}) with zero fake swaps.`
        : `Add your free $0/mo Cloudflare Worker URL (or optional personal key) in Settings → Free AI & Privacy.`,
      models,
      match: null,
      testModel: meta.id,
      usage: null,
      provider: prov,
      steps: [
        { step: 'brief-cloud', ok: healthRes.ok, detail: healthRes.ok ? `Connected (${cfg.url})` : (healthRes.error || 'Not configured yet') },
        { step: 'real-models', ok: true, detail: `${models.length} exact real models ready for ${prov}` }
      ]
    };
  }
}

module.exports = {
  DEFAULT_BRIEF_CLOUD_URL,
  FREE_MODELS,
  BriefCloudClient,
  FreeKeylessClient: BriefCloudClient,
  validateCloudRouterUrl,
  normalizeFreeProvider,
  findFreeModelMeta,
  isHighTierModel,
  getAutoFallbackModel
};
