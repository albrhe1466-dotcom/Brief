/**
 * Brief Cloud Router — $0/mo Multi-Provider Cloudflare Worker (v2.7.0)
 *
 * Features:
 *  - Zero login, zero Puter, zero client-side secrets — all keys live safely as Worker secrets.
 *  - Preserves ALL 14 exact real models with ZERO older-model swaps:
 *      Google Gemini : gemini-3.5-flash-lite, gemini-3.8-flash, gemini-4-hydrogen,
 *                      gemini-helium, gemini-4-neon, gemini-4-carbon
 *      OpenAI        : gpt-6-luna, gpt-6.1-terra, gpt-6.2-sol, gpt-6.3-astra
 *      Anthropic     : claude-haiku-5-5, claude-sonnet-5-6, claude-opus-5-6, claude-fable-5-2
 *  - Multi-provider routing:
 *      - Direct official APIs when provider secrets are set (GEMINI_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY)
 *      - Exact-model OpenRouter failover when OPENROUTER_API_KEY is set (same exact model ID, never downgraded)
 *      - Free $0 open-weight pool (Groq -> Cerebras -> Cloudflare Workers AI -> OpenRouter :free)
 *        ONLY for explicit open-weight model IDs or when owner sets ALLOW_FREE_OPEN_WEIGHT_FALLBACK = "true"
 *  - Server-side shared 4–5 hour unified usage meter across all 3 AIs (KV-backed with in-memory fallback)
 *  - Zero API keys in URL query parameters (Google Gemini uses x-goog-api-key header)
 */

const EXACT_MODELS = [
  // Google Gemini (6)
  { id: 'gemini-3.5-flash-lite', routerModel: 'google/gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', provider: 'gemini', tier: 'fastest', windowMs: 4 * 3600 * 1000, thinking: true },
  { id: 'gemini-3.8-flash',      routerModel: 'google/gemini-3.8-flash',      label: 'Gemini 3.8 Flash',      provider: 'gemini', tier: 'balanced', windowMs: 4 * 3600 * 1000, thinking: true },
  { id: 'gemini-4-hydrogen',     routerModel: 'google/gemini-4-hydrogen',     label: 'Gemini 4 Hydrogen',     provider: 'gemini', tier: 'balanced', windowMs: 4 * 3600 * 1000, thinking: true },
  { id: 'gemini-helium',         routerModel: 'google/gemini-helium',         label: 'Gemini Helium',         provider: 'gemini', tier: 'balanced', windowMs: 4 * 3600 * 1000, thinking: true },
  { id: 'gemini-4-neon',         routerModel: 'google/gemini-4-neon',         label: 'Gemini 4 Neon',         provider: 'gemini', tier: 'balanced', windowMs: 4 * 3600 * 1000, thinking: true },
  { id: 'gemini-4-carbon',       routerModel: 'google/gemini-4-carbon',       label: 'Gemini 4 Carbon',       provider: 'gemini', tier: 'flagship', windowMs: 5 * 3600 * 1000, thinking: true },

  // OpenAI (4)
  { id: 'gpt-6-luna',            routerModel: 'openai/gpt-6-luna',            label: 'GPT-6 Luna',            provider: 'openai', tier: 'fastest', windowMs: 4 * 3600 * 1000, thinking: true },
  { id: 'gpt-6.1-terra',         routerModel: 'openai/gpt-6.1-terra',         label: 'GPT-6.1 Terra',         provider: 'openai', tier: 'balanced', windowMs: 4 * 3600 * 1000, thinking: true },
  { id: 'gpt-6.2-sol',           routerModel: 'openai/gpt-6.2-sol',           label: 'GPT-6.2 Sol',           provider: 'openai', tier: 'balanced', windowMs: 4 * 3600 * 1000, thinking: true },
  { id: 'gpt-6.3-astra',         routerModel: 'openai/gpt-6.3-astra',         label: 'GPT-6.3 Astra',         provider: 'openai', tier: 'flagship', windowMs: 5 * 3600 * 1000, thinking: true },

  // Anthropic Claude (4)
  { id: 'claude-haiku-5-5',      routerModel: 'anthropic/claude-haiku-5-5',   label: 'Claude Haiku 5.5',      provider: 'anthropic', tier: 'fastest', windowMs: 4 * 3600 * 1000, thinking: true },
  { id: 'claude-sonnet-5-6',     routerModel: 'anthropic/claude-sonnet-5-6',  label: 'Claude Sonnet 5.6',     provider: 'anthropic', tier: 'balanced', windowMs: 4 * 3600 * 1000, thinking: true },
  { id: 'claude-opus-5-6',       routerModel: 'anthropic/claude-opus-5-6',    label: 'Claude Opus 5.6',       provider: 'anthropic', tier: 'flagship', windowMs: 5 * 3600 * 1000, thinking: true },
  { id: 'claude-fable-5-2',      routerModel: 'anthropic/claude-fable-5-2',   label: 'Claude Fable 5.2',      provider: 'anthropic', tier: 'flagship', windowMs: 5 * 3600 * 1000, thinking: true }
];

const USAGE_COSTS = {
  fastest:  { low: 2,  medium: 3,  high: 4,  extra: 4,  ultra: 10 },
  balanced: { low: 5,  medium: 6,  high: 7,  extra: 7,  ultra: 35 },
  flagship: { low: 15, medium: 20, high: 28, extra: 28, ultra: 55 }
};

const OPEN_WEIGHT_RE = /^(?:llama|qwen|gemma|gpt-oss|deepseek|mistral|nemotron|@cf\/)/i;
const MEMORY_USAGE_STORE = new Map();

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Brief-Device, X-Brief-Thinking, X-Brief-Client-Token',
  'Cache-Control': 'no-store'
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS
    }
  });
}

function constantTimeEqual(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  const len = Math.max(sa.length, sb.length);
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < len; i++) {
    diff |= (sa.charCodeAt(i) || 0) ^ (sb.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function cleanModelId(raw) {
  return String(raw || '')
    .trim()
    .replace(/^models\//i, '')
    .replace(/^(?:google|openai|anthropic|openrouter)[:/]/i, '')
    .toLowerCase();
}

function findExactModel(rawModel) {
  const raw = String(rawModel || '').trim();
  const clean = cleanModelId(raw);
  if (!clean) return EXACT_MODELS[1];
  const byId = EXACT_MODELS.find((m) => m.id === clean || m.routerModel.toLowerCase() === raw.toLowerCase());
  if (byId) return byId;
  // Support dotted Claude aliases of the EXACT same version (e.g. claude-opus-5.6 -> claude-opus-5-6)
  const dashed = clean.replace(/(\d)\.(\d)/g, '$1-$2');
  return EXACT_MODELS.find((m) => m.id === dashed) || null;
}

function isExplicitOpenWeightModel(rawModel) {
  const clean = cleanModelId(rawModel);
  if (!clean) return false;
  if (findExactModel(clean)) return false;
  return OPEN_WEIGHT_RE.test(clean) || OPEN_WEIGHT_RE.test(String(rawModel || '').trim());
}

function normalizeThinkingLevel(raw) {
  const lvl = String(raw || 'medium').toLowerCase().trim();
  if (lvl === 'low' || lvl === 'minimal') return 'low';
  if (lvl === 'ultra') return 'ultra';
  if (lvl === 'extra') return 'extra';
  if (lvl === 'high') return 'high';
  return 'medium';
}

function getCallerUsageKey(request) {
  const device = String(request.headers.get('X-Brief-Device') || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const ip = String(request.headers.get('CF-Connecting-IP') || 'local').trim().replace(/[^a-fA-F0-9.:]/g, '').slice(0, 48);
  return `usage:${device || 'anon'}:${ip}`;
}

async function readUsage(env, key) {
  const now = Date.now();
  let rec = null;
  if (env && env.BRIEF_USAGE_KV && typeof env.BRIEF_USAGE_KV.get === 'function') {
    try {
      const raw = await env.BRIEF_USAGE_KV.get(key);
      if (raw) rec = JSON.parse(raw);
    } catch (_) {}
  } else {
    rec = MEMORY_USAGE_STORE.get(key) || null;
  }
  if (!rec || typeof rec !== 'object' || (rec.resetAt && now >= rec.resetAt)) {
    return { percent: 0, startedAt: 0, resetAt: 0, windowMs: 4 * 3600 * 1000 };
  }
  return {
    percent: Math.max(0, Math.min(100, Number(rec.percent) || 0)),
    startedAt: Number(rec.startedAt) || 0,
    resetAt: Number(rec.resetAt) || 0,
    windowMs: Number(rec.windowMs) || (4 * 3600 * 1000)
  };
}

async function writeUsage(env, key, rec) {
  const ttlSec = Math.max(60, Math.ceil(((rec.resetAt || (Date.now() + 4 * 3600 * 1000)) - Date.now()) / 1000) + 60);
  if (env && env.BRIEF_USAGE_KV && typeof env.BRIEF_USAGE_KV.put === 'function') {
    try {
      await env.BRIEF_USAGE_KV.put(key, JSON.stringify(rec), { expirationTtl: ttlSec });
      return;
    } catch (_) {}
  }
  MEMORY_USAGE_STORE.set(key, rec);
}

function getConfiguredProviders(env) {
  return {
    gemini: !!(env && env.GEMINI_API_KEY),
    anthropic: !!(env && env.ANTHROPIC_API_KEY),
    openai: !!(env && env.OPENAI_API_KEY),
    vercelGateway: !!(env && env.VERCEL_AI_GATEWAY_KEY),
    openrouter: !!(env && env.OPENROUTER_API_KEY),
    groq: !!(env && env.GROQ_API_KEY),
    cerebras: !!(env && env.CEREBRAS_API_KEY),
    workersAi: !!(env && env.AI && typeof env.AI.run === 'function')
  };
}

function parseDataUrl(url) {
  const m = /^data:([^;,]+);base64,(.+)$/i.exec(String(url || '').trim());
  return m ? { mimeType: m[1], data: m[2] } : null;
}

function toGeminiPayload(body, modelId, thinkingLevel) {
  let sysText = '';
  const contents = [];
  const msgs = Array.isArray(body.messages) ? body.messages : [];

  for (const m of msgs) {
    if (!m || !m.role) continue;
    if (m.role === 'system') {
      const t = typeof m.content === 'string' ? m.content : '';
      if (t.trim()) sysText += (sysText ? '\n' : '') + t.trim();
      continue;
    }
    if (m.role === 'tool') {
      let parsedResp = {};
      try { parsedResp = typeof m.content === 'string' ? JSON.parse(m.content) : (m.content || {}); } catch (_) { parsedResp = { result: String(m.content || '') }; }
      const fnPart = { functionResponse: { name: String(m.name || m.tool_call_id || 'tool'), response: parsedResp && typeof parsedResp === 'object' ? parsedResp : { result: parsedResp } } };
      const prev = contents[contents.length - 1];
      if (prev && prev.role === 'user') prev.parts.push(fnPart);
      else contents.push({ role: 'user', parts: [fnPart] });
      continue;
    }
    const role = m.role === 'assistant' ? 'model' : 'user';
    const parts = [];
    if (typeof m.content === 'string' && m.content) {
      parts.push({ text: m.content });
    } else if (Array.isArray(m.content)) {
      for (const c of m.content) {
        if (!c) continue;
        if (c.type === 'text' && c.text) parts.push({ text: String(c.text) });
        else if (c.type === 'image_url' && c.image_url && c.image_url.url) {
          const parsed = parseDataUrl(c.image_url.url);
          if (parsed) parts.push({ inlineData: { mimeType: parsed.mimeType, data: parsed.data } });
        }
      }
    }
    if (Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        if (!tc || !tc.function) continue;
        let args = {};
        try { args = JSON.parse(tc.function.arguments || '{}'); } catch (_) {}
        parts.push({ functionCall: { name: tc.function.name, args } });
      }
    }
    if (parts.length) contents.push({ role, parts });
  }

  if (!contents.length) contents.push({ role: 'user', parts: [{ text: 'Hello' }] });
  const payload = { contents };
  if (sysText) payload.systemInstruction = { parts: [{ text: sysText }] };

  const genCfg = {};
  if (/gemini-[34]|helium/i.test(modelId)) {
    const isLite = /lite/i.test(modelId);
    const mapped = (isLite && thinkingLevel === 'low') ? 'MINIMAL' : ((thinkingLevel === 'low' || thinkingLevel === 'medium') ? 'LOW' : 'HIGH');
    genCfg.thinkingConfig = { thinkingLevel: mapped };
  }
  if (Object.keys(genCfg).length) payload.generationConfig = genCfg;

  if (Array.isArray(body.tools) && body.tools.length) {
    const decls = [];
    for (const t of body.tools) {
      if (t && t.type === 'function' && t.function && t.function.name) {
        decls.push({
          name: t.function.name,
          description: t.function.description || '',
          parameters: t.function.parameters || { type: 'object', properties: {} }
        });
      }
    }
    if (decls.length) payload.tools = [{ functionDeclarations: decls }];
  }
  return payload;
}

function fromGeminiResponse(json, meta) {
  const cand = (json && Array.isArray(json.candidates) && json.candidates[0]) || {};
  const parts = (cand.content && Array.isArray(cand.content.parts)) ? cand.content.parts : [];
  let text = '';
  let thought = '';
  const toolCalls = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p) continue;
    if (p.thought && typeof p.text === 'string') {
      thought += (thought ? '\n' : '') + p.text;
    } else if (typeof p.text === 'string') {
      text += p.text;
    } else if (p.functionCall) {
      toolCalls.push({
        id: `call_${p.functionCall.name}_${i}`,
        type: 'function',
        function: {
          name: p.functionCall.name,
          arguments: JSON.stringify(p.functionCall.args || {})
        }
      });
    }
  }
  const um = (json && json.usageMetadata) || {};
  const msg = { role: 'assistant', content: text || (toolCalls.length ? null : '') };
  if (thought) msg.reasoning_content = thought;
  if (toolCalls.length) msg.tool_calls = toolCalls;
  return {
    id: `chatcmpl_brief_${Date.now()}`,
    object: 'chat.completion',
    model: meta.routerModel,
    choices: [{ index: 0, message: msg, finish_reason: cand.finishReason || 'stop' }],
    usage: {
      prompt_tokens: um.promptTokenCount || 0,
      completion_tokens: um.candidatesTokenCount || Math.ceil(text.length / 4),
      total_tokens: um.totalTokenCount || Math.ceil(text.length / 4)
    },
    brief_route: 'google-direct'
  };
}

function toAnthropicPayload(body, modelId, thinkingLevel) {
  let system = '';
  const messages = [];
  const msgs = Array.isArray(body.messages) ? body.messages : [];

  for (const m of msgs) {
    if (!m || !m.role) continue;
    if (m.role === 'system') {
      const t = typeof m.content === 'string' ? m.content : '';
      if (t.trim()) system += (system ? '\n' : '') + t.trim();
      continue;
    }
    if (m.role === 'tool') {
      const block = { type: 'tool_result', tool_use_id: m.tool_call_id || 'tool_0', content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content || {}) };
      const prev = messages[messages.length - 1];
      if (prev && prev.role === 'user' && Array.isArray(prev.content)) prev.content.push(block);
      else messages.push({ role: 'user', content: [block] });
      continue;
    }
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const content = [];
    if (typeof m.content === 'string' && m.content) {
      content.push({ type: 'text', text: m.content });
    } else if (Array.isArray(m.content)) {
      for (const c of m.content) {
        if (!c) continue;
        if (c.type === 'text' && c.text) content.push({ type: 'text', text: String(c.text) });
        else if (c.type === 'image_url' && c.image_url && c.image_url.url) {
          const parsed = parseDataUrl(c.image_url.url);
          if (parsed) content.push({ type: 'image', source: { type: 'base64', media_type: parsed.mimeType, data: parsed.data } });
        }
      }
    }
    if (Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        if (!tc || !tc.function) continue;
        let args = {};
        try { args = JSON.parse(tc.function.arguments || '{}'); } catch (_) {}
        content.push({ type: 'tool_use', id: tc.id || `tool_${Date.now()}`, name: tc.function.name, input: args });
      }
    }
    if (content.length) messages.push({ role, content });
  }

  if (!messages.length) messages.push({ role: 'user', content: [{ type: 'text', text: 'Hello' }] });
  const payload = {
    model: modelId,
    max_tokens: thinkingLevel === 'ultra' ? 16384 : 8192,
    messages
  };
  if (system) payload.system = system;
  if (Array.isArray(body.tools) && body.tools.length) {
    payload.tools = body.tools
      .filter((t) => t && t.type === 'function' && t.function && t.function.name)
      .map((t) => ({
        name: t.function.name,
        description: t.function.description || '',
        input_schema: t.function.parameters || { type: 'object', properties: {} }
      }));
  }
  return payload;
}

function fromAnthropicResponse(json, meta) {
  const blocks = Array.isArray(json && json.content) ? json.content : [];
  let text = '';
  let thought = '';
  const toolCalls = [];
  for (const b of blocks) {
    if (!b) continue;
    if (b.type === 'thinking' && b.thinking) thought += (thought ? '\n' : '') + b.thinking;
    else if (b.type === 'text' && b.text) text += b.text;
    else if (b.type === 'tool_use') {
      toolCalls.push({
        id: b.id || `call_${b.name}`,
        type: 'function',
        function: { name: b.name, arguments: JSON.stringify(b.input || {}) }
      });
    }
  }
  const u = (json && json.usage) || {};
  const msg = { role: 'assistant', content: text || (toolCalls.length ? null : '') };
  if (thought) msg.reasoning_content = thought;
  if (toolCalls.length) msg.tool_calls = toolCalls;
  return {
    id: (json && json.id) || `chatcmpl_brief_${Date.now()}`,
    object: 'chat.completion',
    model: meta.routerModel,
    choices: [{ index: 0, message: msg, finish_reason: (json && json.stop_reason) || 'stop' }],
    usage: {
      prompt_tokens: u.input_tokens || 0,
      completion_tokens: u.output_tokens || Math.ceil(text.length / 4),
      total_tokens: (u.input_tokens || 0) + (u.output_tokens || Math.ceil(text.length / 4))
    },
    brief_route: 'anthropic-direct'
  };
}

async function callOpenAiCompat(url, apiKey, body, extraHeaders = {}) {
  return await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
}

async function callVercelGatewayExact(env, meta, body) {
  if (!env || !env.VERCEL_AI_GATEWAY_KEY) return { ok: false, skipped: true };
  // Vercel AI Gateway uses dotted versions for Anthropic (e.g. anthropic/claude-opus-5.6)
  // and exact routerModel IDs for Google Gemini & OpenAI (zero older-model swaps!).
  const vercelModel = meta.provider === 'anthropic'
    ? meta.routerModel.replace(/-(\d+)-(\d+)$/, '-$1.$2')
    : meta.routerModel;
  const outBody = { ...body, model: vercelModel, stream: false };
  delete outBody.brief_thinking_level;
  const res = await callOpenAiCompat(
    'https://ai-gateway.vercel.sh/v1/chat/completions',
    env.VERCEL_AI_GATEWAY_KEY,
    outBody
  );
  if (res.ok) {
    const json = await res.json();
    json.model = json.model || vercelModel;
    json.brief_route = 'vercel-ai-gateway-exact';
    return { ok: true, data: json };
  }
  const errText = (await res.text().catch(() => '')).slice(0, 240);
  return { ok: false, status: res.status, error: errText };
}

async function callOpenRouterExact(env, meta, body) {
  if (!env || !env.OPENROUTER_API_KEY) return { ok: false, skipped: true };
  const candidates = [meta.routerModel];
  // Include dotted version alias of the EXACT same Claude version (e.g. anthropic/claude-opus-5.6)
  if (meta.provider === 'anthropic') {
    const dotted = meta.routerModel.replace(/-(\d+)-(\d+)$/, '-$1.$2');
    if (dotted !== meta.routerModel) candidates.push(dotted);
  }
  let lastStatus = 502;
  let lastError = 'OpenRouter exact-model route failed.';
  for (const cand of candidates) {
    const outBody = { ...body, model: cand, stream: false };
    delete outBody.brief_thinking_level;
    const res = await callOpenAiCompat(
      'https://openrouter.ai/api/v1/chat/completions',
      env.OPENROUTER_API_KEY,
      outBody,
      { 'HTTP-Referer': 'https://albrhe1466-dotcom.github.io/Brief/', 'X-Title': 'Brief Cloud Router' }
    );
    if (res.ok) {
      const json = await res.json();
      json.model = json.model || cand;
      json.brief_route = 'openrouter-exact';
      return { ok: true, data: json };
    }
    lastStatus = res.status;
    lastError = (await res.text().catch(() => '')).slice(0, 240);
    if (res.status === 401 || res.status === 403) break;
  }
  return { ok: false, status: lastStatus, error: lastError };
}

async function callOpenWeightPool(env, requestedModel, body) {
  const clean = String(requestedModel || '').trim();
  const baseBody = {
    messages: Array.isArray(body.messages) && body.messages.length ? body.messages : [{ role: 'user', content: 'Hello' }],
    stream: false
  };
  if (Array.isArray(body.tools) && body.tools.length) baseBody.tools = body.tools;

  // 1. Groq (ultra-fast free tier open-weight models, no training on prompts)
  if (env && env.GROQ_API_KEY) {
    const groqModel = /llama|qwen|gemma|gpt-oss|deepseek|mistral/i.test(clean) && !clean.startsWith('@cf/')
      ? clean.replace(/^(?:groq|openrouter)[:/]/i, '')
      : 'llama-3.3-70b-versatile';
    const res = await callOpenAiCompat('https://api.groq.com/openai/v1/chat/completions', env.GROQ_API_KEY, { ...baseBody, model: groqModel });
    if (res.ok) {
      const data = await res.json();
      data.brief_route = 'groq-free-pool';
      data.model = data.model || groqModel;
      return { ok: true, data };
    }
  }

  // 2. Cerebras (ultra-fast free tier)
  if (env && env.CEREBRAS_API_KEY) {
    const cerModel = /llama|qwen|gpt-oss/i.test(clean) && !clean.startsWith('@cf/')
      ? clean.replace(/^(?:cerebras|openrouter)[:/]/i, '')
      : 'llama-3.3-70b';
    const res = await callOpenAiCompat('https://api.cerebras.ai/v1/chat/completions', env.CEREBRAS_API_KEY, { ...baseBody, model: cerModel });
    if (res.ok) {
      const data = await res.json();
      data.brief_route = 'cerebras-free-pool';
      data.model = data.model || cerModel;
      return { ok: true, data };
    }
  }

  // 3. Cloudflare Workers AI (10,000 free Neurons/day built into the Worker)
  if (env && env.AI && typeof env.AI.run === 'function') {
    const cfModel = clean.startsWith('@cf/') ? clean : '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
    const out = await env.AI.run(cfModel, { messages: baseBody.messages });
    const text = (out && typeof out.response === 'string') ? out.response : '';
    return {
      ok: true,
      data: {
        id: `chatcmpl_cf_${Date.now()}`,
        object: 'chat.completion',
        model: cfModel,
        choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 0, completion_tokens: Math.ceil(text.length / 4), total_tokens: Math.ceil(text.length / 4) },
        brief_route: 'cloudflare-workers-ai'
      }
    };
  }

  // 4. OpenRouter :free rotating pool
  if (env && env.OPENROUTER_API_KEY) {
    const freeModel = /:free$/i.test(clean) ? clean : 'meta-llama/llama-3.3-70b-instruct:free';
    const res = await callOpenAiCompat(
      'https://openrouter.ai/api/v1/chat/completions',
      env.OPENROUTER_API_KEY,
      { ...baseBody, model: freeModel },
      { 'HTTP-Referer': 'https://albrhe1466-dotcom.github.io/Brief/', 'X-Title': 'Brief Cloud Router' }
    );
    if (res.ok) {
      const data = await res.json();
      data.brief_route = 'openrouter-free-pool';
      data.model = data.model || freeModel;
      return { ok: true, data };
    }
  }

  return { ok: false, status: 503, error: 'No free open-weight provider (Groq, Cerebras, Workers AI, or OpenRouter) is configured on this Worker.' };
}

export async function handleBriefCloudRequest(request, env = {}) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const configuredProviders = getConfiguredProviders(env);

  if (request.method === 'GET' && path === '/health') {
    return jsonResponse({
      ok: true,
      service: 'brief-cloud-router',
      version: '2.7.0',
      zeroFakeSwaps: true,
      usageWindowHours: '4-5',
      modelCount: EXACT_MODELS.length,
      allowFreeOpenWeightFallback: String(env.ALLOW_FREE_OPEN_WEIGHT_FALLBACK || 'false').toLowerCase() === 'true',
      configuredProviders
    });
  }

  if (request.method === 'GET' && path === '/v1/models') {
    const models = EXACT_MODELS.map((m) => ({
      id: m.routerModel,
      shortId: m.id,
      object: 'model',
      label: m.label,
      provider: m.provider,
      tier: m.tier,
      thinking: m.thinking,
      available: !!(configuredProviders[m.provider] || configuredProviders.vercelGateway || configuredProviders.openrouter)
    }));
    return jsonResponse({ object: 'list', data: models, zeroFakeSwaps: true, configuredProviders });
  }

  if (request.method === 'GET' && path === '/v1/usage') {
    const usage = await readUsage(env, getCallerUsageKey(request));
    return jsonResponse({ ok: true, usage });
  }

  if (request.method === 'POST' && path === '/v1/chat/completions') {
    if (env && env.BRIEF_APP_SECRET) {
      const authHeader = String(request.headers.get('Authorization') || '');
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const headerTok = String(request.headers.get('X-Brief-Client-Token') || '').trim();
      const supplied = headerTok || bearer;
      if (!supplied || !constantTimeEqual(supplied, env.BRIEF_APP_SECRET)) {
        return jsonResponse({ error: { code: 'unauthorized', message: 'Invalid or missing Brief Cloud client token.' } }, 401);
      }
    }

    let body = null;
    try {
      body = await request.json();
    } catch (_) {
      return jsonResponse({ error: { code: 'bad_request', message: 'Invalid JSON request body.' } }, 400);
    }

    const requestedModel = String((body && body.model) || '').trim();
    const thinkingLevel = normalizeThinkingLevel(
      (body && body.brief_thinking_level) || request.headers.get('X-Brief-Thinking') || (body && body.reasoning_effort) || 'medium'
    );
    const meta = findExactModel(requestedModel);
    const explicitOpenWeight = !meta && isExplicitOpenWeightModel(requestedModel);

    // Server-side shared 4–5h unified usage limit
    const usageKey = getCallerUsageKey(request);
    const currentUsage = await readUsage(env, usageKey);
    const now = Date.now();
    if (currentUsage.percent >= 100 && (!currentUsage.resetAt || now < currentUsage.resetAt)) {
      return jsonResponse({
        error: {
          code: 'usage_limit_reached',
          message: 'Brief Cloud shared 4–5 hour usage limit reached (100%). Please wait for the reset timer.',
          percent: 100,
          resetAt: currentUsage.resetAt
        },
        brief_usage: currentUsage
      }, 429);
    }

    let upstream = null;
    let lastUpstreamError = null;

    if (explicitOpenWeight) {
      upstream = await callOpenWeightPool(env, requestedModel, body);
    } else {
      const targetMeta = meta || EXACT_MODELS[1];
      // 1. Direct official provider APIs (EXACT model IDs, zero older-model swaps)
      if (targetMeta.provider === 'gemini' && env.GEMINI_API_KEY) {
        const gPayload = toGeminiPayload(body, targetMeta.id, thinkingLevel);
        const gUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetMeta.id)}:generateContent`;
        let gRes = await fetch(gUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
          body: JSON.stringify(gPayload)
        });
        if (gRes.status === 400 && gPayload.generationConfig && gPayload.generationConfig.thinkingConfig) {
          const errText = await gRes.clone().text().catch(() => '');
          if (/thinkingConfig|thinking_config|thinking/i.test(errText)) {
            const retryPayload = { ...gPayload };
            delete retryPayload.generationConfig;
            gRes = await fetch(gUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
              body: JSON.stringify(retryPayload)
            });
          }
        }
        if (gRes.ok) {
          upstream = { ok: true, data: fromGeminiResponse(await gRes.json(), targetMeta) };
        } else {
          lastUpstreamError = { status: gRes.status, error: (await gRes.text().catch(() => '')).slice(0, 240) };
        }
      } else if (targetMeta.provider === 'anthropic' && env.ANTHROPIC_API_KEY) {
        const aPayload = toAnthropicPayload(body, targetMeta.id, thinkingLevel);
        const aRes = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': env.ANTHROPIC_API_KEY,
            'anthropic-version': '2023-06-01'
          },
          body: JSON.stringify(aPayload)
        });
        if (aRes.ok) {
          upstream = { ok: true, data: fromAnthropicResponse(await aRes.json(), targetMeta) };
        } else {
          lastUpstreamError = { status: aRes.status, error: (await aRes.text().catch(() => '')).slice(0, 240) };
        }
      } else if (targetMeta.provider === 'openai' && env.OPENAI_API_KEY) {
        const oBody = { ...body, model: targetMeta.id, stream: false };
        delete oBody.brief_thinking_level;
        const oRes = await callOpenAiCompat('https://api.openai.com/v1/chat/completions', env.OPENAI_API_KEY, oBody);
        if (oRes.ok) {
          const data = await oRes.json();
          data.model = data.model || targetMeta.id;
          data.brief_route = 'openai-direct';
          upstream = { ok: true, data };
        } else {
          lastUpstreamError = { status: oRes.status, error: (await oRes.text().catch(() => '')).slice(0, 240) };
        }
      }

      // 2. Exact-model Vercel AI Gateway route (all 14 exact models, zero older-model swaps!)
      if ((!upstream || !upstream.ok) && env.VERCEL_AI_GATEWAY_KEY) {
        const vRes = await callVercelGatewayExact(env, targetMeta, body);
        if (vRes.ok) upstream = vRes;
        else if (!vRes.skipped) lastUpstreamError = { status: vRes.status, error: vRes.error };
      }

      // 3. Exact-model OpenRouter failover (NEVER swaps to an older model!)
      if ((!upstream || !upstream.ok) && env.OPENROUTER_API_KEY) {
        const orRes = await callOpenRouterExact(env, targetMeta, body);
        if (orRes.ok) upstream = orRes;
        else if (!orRes.skipped) lastUpstreamError = { status: orRes.status, error: orRes.error };
      }

      // 4. Optional open-weight fallback ONLY if owner explicitly enabled it (default: false -> zero fake swaps!)
      const allowPoolFallback = String(env.ALLOW_FREE_OPEN_WEIGHT_FALLBACK || 'false').toLowerCase() === 'true';
      if ((!upstream || !upstream.ok) && allowPoolFallback) {
        const poolRes = await callOpenWeightPool(env, '', body);
        if (poolRes.ok) upstream = poolRes;
      }

      if (!upstream || !upstream.ok) {
        const provLabel = targetMeta.provider === 'anthropic' ? 'Anthropic (Claude)' : (targetMeta.provider === 'openai' ? 'OpenAI' : 'Google Gemini');
        const detail = lastUpstreamError ? ` Upstream HTTP ${lastUpstreamError.status}: ${lastUpstreamError.error}` : '';
        return jsonResponse({
          error: {
            code: 'provider_not_configured',
            provider: targetMeta.provider,
            model: targetMeta.routerModel,
            message: `Brief Cloud Worker needs a ${provLabel}, Vercel AI Gateway, or OpenRouter secret configured for real ${targetMeta.label}, or add your own optional key in Settings → Free AI & Privacy.${detail}`
          }
        }, 503);
      }
    }

    // Charge shared 4–5h usage meter after a successful response
    const tierKey = meta ? meta.tier : 'fastest';
    const windowMs = meta ? meta.windowMs : (4 * 3600 * 1000);
    const delta = (USAGE_COSTS[tierKey] && USAGE_COSTS[tierKey][thinkingLevel]) || 3;
    const nextStartedAt = currentUsage.startedAt > 0 ? currentUsage.startedAt : now;
    const nextWindowMs = Math.max(currentUsage.windowMs || 0, windowMs);
    const nextPercent = Math.min(100, currentUsage.percent + delta);
    const nextUsage = {
      percent: nextPercent,
      startedAt: nextStartedAt,
      resetAt: nextStartedAt + nextWindowMs,
      windowMs: nextWindowMs
    };
    await writeUsage(env, usageKey, nextUsage);

    const payloadOut = upstream.data && typeof upstream.data === 'object' ? upstream.data : {};
    payloadOut.brief_usage = nextUsage;
    return jsonResponse(payloadOut, 200);
  }

  return jsonResponse({ error: { code: 'not_found', message: `Unknown route: ${request.method} ${path}` } }, 404);
}

export default {
  async fetch(request, env, _ctx) {
    return handleBriefCloudRequest(request, env);
  }
};
