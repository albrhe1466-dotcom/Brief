'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const appHtml = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8').replace(/\r\n/g, '\n');
const freeClientJs = fs.readFileSync(path.join(ROOT, 'src/main/freeClient.js'), 'utf8').replace(/\r\n/g, '\n');
const briefCloudJs = fs.readFileSync(path.join(ROOT, 'assets/brief-cloud.js'), 'utf8').replace(/\r\n/g, '\n');
const freeSetupCss = fs.readFileSync(path.join(ROOT, 'assets/free-setup.css'), 'utf8').replace(/\r\n/g, '\n');
const agentJs = fs.readFileSync(path.join(ROOT, 'src/main/agent.js'), 'utf8').replace(/\r\n/g, '\n');
const providersJs = fs.readFileSync(path.join(ROOT, 'src/main/providers.js'), 'utf8').replace(/\r\n/g, '\n');
const workerJs = fs.readFileSync(path.join(ROOT, 'worker/index.js'), 'utf8').replace(/\r\n/g, '\n');
const mainActivityKt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/brief/desktop/MainActivity.kt'), 'utf8').replace(/\r\n/g, '\n');

(async () => {
  // 1. ZERO Puter runtime files/references anywhere in Brief app runtime
  for (const dead of ['src/main/puterAuth.js', 'assets/puter-loader.js', 'assets/puter-connect.js']) {
    assert(!fs.existsSync(path.join(ROOT, dead)), `Puter file must be deleted: ${dead}`);
  }
  assert(!appHtml.includes('js.puter.com') && !appHtml.includes('api.puter.com') && !appHtml.includes('puter-loader.js') && !appHtml.includes('puter-connect.js'), 'app.html must contain ZERO Puter runtime references');
  assert(!mainActivityKt.includes('api.puter.com') && !mainActivityKt.includes('puterStatusJson') && !mainActivityKt.includes('getPuterToken'), 'MainActivity.kt must contain ZERO Puter runtime references');
  assert(appHtml.includes('assets/brief-cloud.js') && appHtml.includes('assets/free-setup.css'), 'app.html must load brief-cloud.js and free-setup.css');
  assert(briefCloudJs.includes('__briefCloud') && briefCloudJs.includes('settings-cloud-bar') && briefCloudJs.includes('onb-cloud-bar') && briefCloudJs.includes('popover-cloud-bar'), 'brief-cloud.js must manage all 3 Brief Cloud bars');
  assert(appHtml.includes('https://*.workers.dev') && mainActivityKt.includes('host.endsWith(".workers.dev")'), 'Desktop CSP and Android WebView allowlist must permit Cloudflare Workers URLs');

  // 2. ZERO fake / older model mappings anywhere in freeClient.js, worker/index.js, or app.html!
  const { FREE_MODELS, BriefCloudClient, validateCloudRouterUrl, DEFAULT_BRIEF_CLOUD_URL } = require(path.join(ROOT, 'src/main/freeClient.js'));
  assert.strictEqual(DEFAULT_BRIEF_CLOUD_URL, 'https://brief-cloud-router.albrhe1466.workers.dev', 'Default Brief Cloud Worker URL must be baked in');
  assert(!/vck_[A-Za-z0-9]{16,}/.test(workerJs + freeClientJs + appHtml + mainActivityKt + briefCloudJs), 'No raw Vercel AI Gateway key may EVER be committed');
  assert.strictEqual(FREE_MODELS.length, 14, 'Must define all 14 real models');
  const forbiddenFakes = ['gemini-2.5-flash', 'gemini-2.5-pro', 'gpt-4o-mini', 'gpt-4.1', "'o3-mini'", "routerModel: 'o3'", 'claude-3-5-haiku', 'claude-sonnet-4', 'claude-opus-4', 'openai-fast'];
  for (const fake of forbiddenFakes) {
    assert(!freeClientJs.includes(fake), `freeClient.js must NEVER secretly map to older model ${fake}`);
    assert(!workerJs.includes(fake), `worker/index.js must NEVER secretly map to older model ${fake}`);
    assert(!appHtml.includes(fake), `app.html must NEVER secretly map to older model ${fake}`);
  }
  for (const m of FREE_MODELS) {
    assert(m.routerModel === `${m.provider === 'gemini' ? 'google' : m.provider}/${m.id}`, `Model ${m.id} must map to its exact real routerModel ID (got ${m.routerModel})`);
    assert(workerJs.includes(m.routerModel), `worker/index.js missing exact real model ${m.routerModel}`);
  }
  assert(freeClientJs.includes('cloud_not_configured'), 'freeClient.js must clearly guide setup instead of faking replies when Worker URL is unset');
  assert.strictEqual(validateCloudRouterUrl('https://brief-cloud-router.demo.workers.dev/').url, 'https://brief-cloud-router.demo.workers.dev');
  assert.strictEqual(validateCloudRouterUrl('http://evil.example.com').ok, false, 'Non-HTTPS remote Worker URLs must be rejected');
  assert.strictEqual(validateCloudRouterUrl('http://127.0.0.1:8787').ok, true, 'Localhost Worker testing URL must be allowed');
  assert(!agentJs.includes('this.running = false;\n    if (!agentModel.id)'), 'agent.js must not contain broken nested !agentModel.id block');
  assert(typeof BriefCloudClient === 'function', 'BriefCloudClient must be exported');

  // 3. First-time setup after Sign In / Login + Settings & Model Popover switchers (Gemini / Claude / OpenAI; NO OpenRouter)
  assert(appHtml.includes('id="onb-provider-grid"') && appHtml.includes('id="settings-provider-grid"') && appHtml.includes('id="popover-ai-switcher"') && appHtml.includes('function switchFreeAiProvider('), 'Onboarding, Settings, and Select model popover must all include 1-click Gemini / Claude / OpenAI switchers');
  for (const prov of ['gemini', 'anthropic', 'openai']) {
    assert(appHtml.includes(`data-onb-provider="${prov}"`), `Onboarding chooser missing ${prov}`);
    assert(freeSetupCss.includes(`data-onb-provider="${prov}"`), `free-setup.css missing style for ${prov}`);
  }
  assert(!appHtml.includes('data-onb-provider="openrouter"'), 'OpenRouter must NOT appear in onboarding chooser');
  assert(!appHtml.includes("State.provider = 'openrouter'"), 'Default State.provider must not be hardcoded to openrouter');
  assert(!providersJs.includes("getProvider || (() => 'openrouter')"), 'ProviderRouter default must not be openrouter');
  assert(appHtml.includes('const showOnboarding = !!data.firstRunRequested || (isSignedIn && !(State.settings && State.settings.onboardingCompleted));'), 'First-time setup must open right after sign-in when onboardingCompleted is false');
  assert(appHtml.includes("if (!(State.settings && State.settings.onboardingCompleted)) {\n            setOnboardingStep(resolvedProfileName ? 2 : 0);"), 'completeAuthUnlockTransition must open setup right after first login');

  // 4. Live Cloudflare Worker tests (mocked globalThis.fetch — zero network dependency!)
  const workerMod = await import(pathToFileURL(path.join(ROOT, 'worker/index.js')).href);
  const { handleBriefCloudRequest } = workerMod;
  assert.strictEqual(typeof handleBriefCloudRequest, 'function', 'worker/index.js must export handleBriefCloudRequest');

  const origFetch = globalThis.fetch;
  const seenCalls = [];
  globalThis.fetch = async (url, init = {}) => {
    seenCalls.push({ url: String(url), headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
    const u = String(url);
    if (u.includes('generativelanguage.googleapis.com')) {
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'Hello from real Gemini!' }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 6, totalTokenCount: 11 }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('api.anthropic.com')) {
      return new Response(JSON.stringify({
        id: 'msg_test',
        content: [{ type: 'text', text: 'Hello from real Claude!' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 4, output_tokens: 5 }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('api.openai.com')) {
      return new Response(JSON.stringify({
        id: 'chatcmpl_test',
        model: 'gpt-6.3-astra',
        choices: [{ index: 0, message: { role: 'assistant', content: 'Hello from real Astra!' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 4, completion_tokens: 5, total_tokens: 9 }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('ai-gateway.vercel.sh')) {
      return new Response(JSON.stringify({
        id: 'vck_test_resp',
        model: JSON.parse(init.body).model,
        choices: [{ index: 0, message: { role: 'assistant', content: 'Hello from exact Vercel AI Gateway!' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('openrouter.ai')) {
      return new Response(JSON.stringify({
        id: 'or_test',
        model: JSON.parse(init.body).model,
        choices: [{ index: 0, message: { role: 'assistant', content: 'Hello from exact OpenRouter!' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('api.groq.com')) {
      return new Response(JSON.stringify({
        id: 'groq_test',
        model: 'llama-3.3-70b-versatile',
        choices: [{ index: 0, message: { role: 'assistant', content: 'Hello from Groq pool!' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('Unexpected URL: ' + u, { status: 500 });
  };

  try {
    // /health & /v1/models
    const healthRes = await handleBriefCloudRequest(new Request('https://brief.workers.dev/health'), { GEMINI_API_KEY: 'g-test' });
    const healthJson = await healthRes.json();
    assert.strictEqual(healthJson.ok, true);
    assert.strictEqual(healthJson.zeroFakeSwaps, true);
    assert.strictEqual(healthJson.modelCount, 14);
    assert.strictEqual(healthJson.configuredProviders.gemini, true);
    assert.strictEqual(healthJson.configuredProviders.anthropic, false);

    const modelsRes = await handleBriefCloudRequest(new Request('https://brief.workers.dev/v1/models'), { GEMINI_API_KEY: 'g-test' });
    const modelsJson = await modelsRes.json();
    assert.strictEqual(modelsJson.data.length, 14);

    // Exact Gemini routing using x-goog-api-key header (NEVER ?key=)
    const gRes = await handleBriefCloudRequest(new Request('https://brief.workers.dev/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Brief-Device': 'test-dev-gemini' },
      body: JSON.stringify({ model: 'google/gemini-3.8-flash', messages: [{ role: 'user', content: 'hi' }], brief_thinking_level: 'low' })
    }), { GEMINI_API_KEY: 'g-test' });
    assert.strictEqual(gRes.status, 200);
    const gJson = await gRes.json();
    assert.strictEqual(gJson.brief_route, 'google-direct');
    assert.strictEqual(gJson.model, 'google/gemini-3.8-flash');
    assert.strictEqual(gJson.brief_usage.percent, 5);
    assert(!seenCalls[0].url.includes('?key='), 'Worker must NEVER send Gemini API key in URL query string');
    assert.strictEqual(seenCalls[0].headers['x-goog-api-key'], 'g-test');

    // Exact Claude routing
    const cRes = await handleBriefCloudRequest(new Request('https://brief.workers.dev/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Brief-Device': 'test-dev-claude' },
      body: JSON.stringify({ model: 'anthropic/claude-opus-5-6', messages: [{ role: 'user', content: 'hi' }], brief_thinking_level: 'medium' })
    }), { ANTHROPIC_API_KEY: 'a-test' });
    assert.strictEqual(cRes.status, 200);
    const cJson = await cRes.json();
    assert.strictEqual(cJson.brief_route, 'anthropic-direct');
    assert.strictEqual(cJson.model, 'anthropic/claude-opus-5-6');
    assert.strictEqual(cJson.brief_usage.percent, 20);

    // Exact OpenAI routing
    const oRes = await handleBriefCloudRequest(new Request('https://brief.workers.dev/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Brief-Device': 'test-dev-openai' },
      body: JSON.stringify({ model: 'openai/gpt-6.3-astra', messages: [{ role: 'user', content: 'hi' }], brief_thinking_level: 'ultra' })
    }), { OPENAI_API_KEY: 'o-test' });
    assert.strictEqual(oRes.status, 200);
    const oJson = await oRes.json();
    assert.strictEqual(oJson.brief_route, 'openai-direct');
    assert.strictEqual(oJson.brief_usage.percent, 55);

    // Server-side 4–5h shared usage limit hits 100% and blocks across providers with HTTP 429
    const oRes2 = await handleBriefCloudRequest(new Request('https://brief.workers.dev/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Brief-Device': 'test-dev-openai' },
      body: JSON.stringify({ model: 'openai/gpt-6.3-astra', messages: [{ role: 'user', content: 'hi' }], brief_thinking_level: 'ultra' })
    }), { OPENAI_API_KEY: 'o-test' });
    assert.strictEqual(oRes2.status, 200);
    const blockedRes = await handleBriefCloudRequest(new Request('https://brief.workers.dev/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Brief-Device': 'test-dev-openai' },
      body: JSON.stringify({ model: 'google/gemini-3.5-flash-lite', messages: [{ role: 'user', content: 'switch AI' }] })
    }), { GEMINI_API_KEY: 'g-test', OPENAI_API_KEY: 'o-test' });
    assert.strictEqual(blockedRes.status, 429, 'Worker must block cross-provider switching once shared usage reaches 100%');

    // Zero fake swaps by default (ALLOW_FREE_OPEN_WEIGHT_FALLBACK defaults to false)
    const noFakeRes = await handleBriefCloudRequest(new Request('https://brief.workers.dev/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Brief-Device': 'test-dev-nofake' },
      body: JSON.stringify({ model: 'anthropic/claude-opus-5-6', messages: [{ role: 'user', content: 'hi' }] })
    }), { GROQ_API_KEY: 'groq-test' });
    assert.strictEqual(noFakeRes.status, 503, 'Worker must NEVER silently fall back to open-weight pool for flagship models');
    const noFakeJson = await noFakeRes.json();
    assert.strictEqual(noFakeJson.error.code, 'provider_not_configured');

    // Exact Vercel AI Gateway routing (all 14 exact models, dotted Claude versions!)
    const vClaudeRes = await handleBriefCloudRequest(new Request('https://brief.workers.dev/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Brief-Device': 'test-dev-vercel-c' },
      body: JSON.stringify({ model: 'anthropic/claude-opus-5-6', messages: [{ role: 'user', content: 'hi' }] })
    }), { VERCEL_AI_GATEWAY_KEY: 'vck-test' });
    assert.strictEqual(vClaudeRes.status, 200);
    const vClaudeJson = await vClaudeRes.json();
    assert.strictEqual(vClaudeJson.brief_route, 'vercel-ai-gateway-exact');
    assert.strictEqual(vClaudeJson.model, 'anthropic/claude-opus-5.6');

    const vGptRes = await handleBriefCloudRequest(new Request('https://brief.workers.dev/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Brief-Device': 'test-dev-vercel-g' },
      body: JSON.stringify({ model: 'openai/gpt-6.3-astra', messages: [{ role: 'user', content: 'hi' }] })
    }), { VERCEL_AI_GATEWAY_KEY: 'vck-test' });
    assert.strictEqual(vGptRes.status, 200);
    const vGptJson = await vGptRes.json();
    assert.strictEqual(vGptJson.brief_route, 'vercel-ai-gateway-exact');
    assert.strictEqual(vGptJson.model, 'openai/gpt-6.3-astra');

    // Exact OpenRouter failover preserves exact model ID
    const orRes = await handleBriefCloudRequest(new Request('https://brief.workers.dev/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Brief-Device': 'test-dev-or' },
      body: JSON.stringify({ model: 'anthropic/claude-sonnet-5-6', messages: [{ role: 'user', content: 'hi' }] })
    }), { OPENROUTER_API_KEY: 'or-test' });
    assert.strictEqual(orRes.status, 200);
    const orJson = await orRes.json();
    assert.strictEqual(orJson.brief_route, 'openrouter-exact');
    assert.strictEqual(orJson.model, 'anthropic/claude-sonnet-5-6');

    // Explicit open-weight pool request uses Groq cleanly
    const owRes = await handleBriefCloudRequest(new Request('https://brief.workers.dev/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Brief-Device': 'test-dev-ow' },
      body: JSON.stringify({ model: 'llama-3.3-70b-versatile', messages: [{ role: 'user', content: 'hi' }] })
    }), { GROQ_API_KEY: 'groq-test' });
    assert.strictEqual(owRes.status, 200);
    const owJson = await owRes.json();
    assert.strictEqual(owJson.brief_route, 'groq-free-pool');
  } finally {
    globalThis.fetch = origFetch;
  }

  // 5. Shared unified usage meter across Gemini, Claude & OpenAI verified in sandboxed VM
  const sharedCtx = {
    State: { settings: { usageMeters: { gemini: { percent: 72, startedAt: 10, resetAt: 999999 }, openai: { percent: 0, startedAt: 0, resetAt: 0 }, anthropic: { percent: 15, startedAt: 10, resetAt: 999999 } } } },
    api: null,
    Math, Object, Number
  };
  vm.createContext(sharedCtx);
  const gmStart = appHtml.indexOf('function getUsageMeter(');
  const gmEnd = appHtml.indexOf('// Records the user\'s local session start', gmStart);
  vm.runInContext(appHtml.slice(gmStart, gmEnd), sharedCtx);
  assert.strictEqual(sharedCtx.getUsageMeter().percent, 72, 'Migrating legacy per-provider meters must keep highest shared usage');
  sharedCtx.saveUsageMeter({ percent: 100, startedAt: 20, resetAt: 999999 });
  assert.strictEqual(sharedCtx.State.settings.usageMeters.gemini.percent, 100);
  assert.strictEqual(sharedCtx.State.settings.usageMeters.openai.percent, 100);
  assert.strictEqual(sharedCtx.State.settings.usageMeters.anthropic.percent, 100);
  assert.strictEqual(sharedCtx.State.settings.usageMeters.shared.percent, 100);

  // 6. Exact tier usage limit percentages verified in sandboxed VM
  const usageStart = appHtml.indexOf('const USAGE_COST = {');
  const usageEnd = appHtml.indexOf('function usageWaitWindowFor(', usageStart);
  const ctx = { String, RegExp };
  vm.createContext(ctx);
  vm.runInContext(appHtml.slice(usageStart, usageEnd) + '\nfunction testCost(m, l) { const lvl = l || "medium"; return USAGE_COST[usageTierOf(m)][lvl]; }', ctx);

  for (const m of ['gemini-3.5-flash-lite', 'gpt-6-luna', 'claude-haiku-5-5']) {
    assert.strictEqual(ctx.testCost(m, 'low'), 2);
    assert.strictEqual(ctx.testCost(m, 'medium'), 3);
    assert.strictEqual(ctx.testCost(m, 'high'), 4);
    assert.strictEqual(ctx.testCost(m, 'ultra'), 10);
  }
  for (const m of ['claude-sonnet-5-6', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gemini-4-neon', 'gemini-helium', 'gemini-4-hydrogen', 'gemini-3.8-flash']) {
    assert.strictEqual(ctx.testCost(m, 'low'), 5);
    assert.strictEqual(ctx.testCost(m, 'medium'), 6);
    assert.strictEqual(ctx.testCost(m, 'high'), 7);
    assert.strictEqual(ctx.testCost(m, 'ultra'), 35);
  }
  for (const m of ['gpt-6.3-astra', 'claude-opus-5-6', 'gemini-4-carbon', 'claude-fable-5-2']) {
    assert.strictEqual(ctx.testCost(m, 'low'), 15);
    assert.strictEqual(ctx.testCost(m, 'medium'), 20);
    assert.strictEqual(ctx.testCost(m, 'high'), 28);
    assert.strictEqual(ctx.testCost(m, 'ultra'), 55);
  }

  // 7. Single boot splash (no duplicate breathing Brief logo veil) & 4-5h timezone-aware usage reset window
  assert(!appHtml.includes('id="brief-boot-veil"') && !appHtml.includes('briefBootPulse') && appHtml.includes('assets/boot-splash.js'), 'Duplicate breathing Brief logo veil must be removed so only boot-splash.js plays');
  assert(appHtml.includes('USAGE_WAIT_4H_MS = 4 * 60 * 60 * 1000') && appHtml.includes('USAGE_WAIT_5H_MS = 5 * 60 * 60 * 1000') && appHtml.includes("timeZoneName: 'short'"), 'Usage reset window must be 4-5 hours with local timezone display');

  // 8. v2.7.0 showcase SVGs mirrored across assets/, docs/assets/, download-site/public/assets/
  for (const svg of ['news-v270-realmodels.svg', 'news-v270-cloud.svg', 'news-v270-sharedusage.svg']) {
    for (const dir of ['assets', 'docs/assets', 'download-site/public/assets']) {
      assert(fs.existsSync(path.join(ROOT, dir, svg)), `Missing ${dir}/${svg}`);
    }
  }

  console.log('Brief Cloud v2.7.0 tests passed: ZERO Puter, ALL 14 exact real models via Cloudflare Worker (zero older-model swaps), direct + OpenRouter + Groq pool routing, server-side & client shared 4-5h usage limits verified.');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
