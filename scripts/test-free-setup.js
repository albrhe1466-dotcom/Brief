'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const appHtml = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8').replace(/\r\n/g, '\n');
const freeClientJs = fs.readFileSync(path.join(ROOT, 'src/main/freeClient.js'), 'utf8').replace(/\r\n/g, '\n');
const puterLoaderJs = fs.readFileSync(path.join(ROOT, 'assets/puter-loader.js'), 'utf8').replace(/\r\n/g, '\n');
const freeSetupCss = fs.readFileSync(path.join(ROOT, 'assets/free-setup.css'), 'utf8').replace(/\r\n/g, '\n');
const agentJs = fs.readFileSync(path.join(ROOT, 'src/main/agent.js'), 'utf8').replace(/\r\n/g, '\n');
const providersJs = fs.readFileSync(path.join(ROOT, 'src/main/providers.js'), 'utf8').replace(/\r\n/g, '\n');

// 1. Origin-safe Puter loader (never load js.puter.com directly inside file:/// app.html!)
assert(!appHtml.includes('https://js.puter.com/v2/'), 'app.html must NOT load js.puter.com directly on file:///');
assert(appHtml.includes('assets/puter-loader.js') && appHtml.includes('assets/free-setup.css'), 'app.html must load assets/puter-loader.js and assets/free-setup.css');
assert(puterLoaderJs.includes("proto === 'http:' || proto === 'https:'") && puterLoaderJs.includes('appassets.androidplatform.net'), 'puter-loader.js must restrict Puter script to http(s) non-Android origins');

// 2. HTTP 402 completely mitigated across freeClient.js & app.html
assert(freeClientJs.includes("pollinationsModel: 'openai-fast'"), 'freeClient.js must target anonymous openai-fast model');
assert(freeClientJs.includes('res.status === 402 || res.status === 429') && freeClientJs.includes('https://text.pollinations.ai/${q}?model=openai-fast'), 'freeClient.js must retry 402/429 and include lightweight GET fallback');
assert(!freeClientJs.includes('this._nextSlotAt = Date.now() + 46000;'), 'freeClient.js must not sleep 46s after a successful 200 OK reply');
assert(!appHtml.includes("lastErr = new Error('HTTP ' + resp.status);"), 'app.html must never throw raw HTTP 402 error text into the chat UI');
assert(appHtml.includes('cooling down|402|429'), 'runFreeChatWithPuterOrPollinations must not double-hammer Pollinations when 402/429 already happened');
assert(!agentJs.includes('this.running = false;\n    if (!agentModel.id)'), 'agent.js must not contain broken nested !agentModel.id block');

// 3. First-time setup after Sign In / Login + Settings & Model Popover switchers (Gemini / Claude / OpenAI; NO OpenRouter)
assert(appHtml.includes('id="onb-provider-grid"'), 'Slide 3 must show 3-provider chooser grid');
assert(appHtml.includes('id="settings-provider-grid"') && appHtml.includes('id="popover-ai-switcher"') && appHtml.includes('function switchFreeAiProvider('), 'Settings and Select model popover must both include 1-click Gemini / Claude / OpenAI switchers');
for (const prov of ['gemini', 'anthropic', 'openai']) {
  assert(appHtml.includes(`data-onb-provider="${prov}"`), `Onboarding chooser missing ${prov}`);
  assert(freeSetupCss.includes(`data-onb-provider="${prov}"`), `free-setup.css missing style for ${prov}`);
}
assert(!appHtml.includes('data-onb-provider="openrouter"'), 'OpenRouter must NOT appear in onboarding chooser');
assert(!appHtml.includes("State.provider = 'openrouter'"), 'Default State.provider must not be hardcoded to openrouter');
assert(!providersJs.includes("getProvider || (() => 'openrouter')"), 'ProviderRouter default must not be openrouter');
assert(appHtml.includes('const showOnboarding = !!data.firstRunRequested || (isSignedIn && !(State.settings && State.settings.onboardingCompleted));'), 'First-time setup must open right after sign-in when onboardingCompleted is false');
assert(appHtml.includes("if (!(State.settings && State.settings.onboardingCompleted)) {\n            setOnboardingStep(resolvedProfileName ? 2 : 0);"), 'completeAuthUnlockTransition must open setup right after first login');

// 4. Exact tier usage limit percentages verified in sandboxed VM
const usageStart = appHtml.indexOf('const USAGE_COST = {');
const usageEnd = appHtml.indexOf('function usageWaitWindowFor(', usageStart);
assert(usageStart > 0 && usageEnd > usageStart, 'Missing USAGE_COST / usageTierOf block in app.html');
const ctx = { String, RegExp };
vm.createContext(ctx);
vm.runInContext(appHtml.slice(usageStart, usageEnd) + '\nfunction testCost(m, l) { const lvl = l || "medium"; return USAGE_COST[usageTierOf(m)][lvl]; }', ctx);

// Light / Fast models: 2 / 3 / 4 normal, 10 Ultra
for (const m of ['gemini-3.5-flash-lite', 'gpt-6-luna', 'claude-haiku-5-5']) {
  assert.strictEqual(ctx.usageTierOf(m), 'fastest', `${m} must be fastest`);
  assert.strictEqual(ctx.testCost(m, 'low'), 2, `${m} low = 2%`);
  assert.strictEqual(ctx.testCost(m, 'medium'), 3, `${m} medium = 3%`);
  assert.strictEqual(ctx.testCost(m, 'high'), 4, `${m} high = 4%`);
  assert.strictEqual(ctx.testCost(m, 'ultra'), 10, `${m} ultra = 10%`);
}

// Balanced models: 5 / 6 / 7 normal, 35 Ultra (up to 50 on work)
for (const m of ['claude-sonnet-5-6', 'gpt-6.1-terra', 'gpt-6-sol', 'gemini-4-neon', 'gemini-helium', 'gemini-4-hydrogen', 'gemini-3.8-flash']) {
  assert.strictEqual(ctx.usageTierOf(m), 'balanced', `${m} must be balanced`);
  assert.strictEqual(ctx.testCost(m, 'low'), 5, `${m} low = 5%`);
  assert.strictEqual(ctx.testCost(m, 'medium'), 6, `${m} medium = 6%`);
  assert.strictEqual(ctx.testCost(m, 'high'), 7, `${m} high = 7%`);
  assert.strictEqual(ctx.testCost(m, 'ultra'), 35, `${m} ultra = 35%`);
}

// Flagship models: 15 / 20 / 28 normal, 55 Ultra (up to 70 on work)
for (const m of ['gpt-6.3-astra', 'claude-opus-5-6', 'gemini-4-carbon', 'claude-fable-5-2']) {
  assert.strictEqual(ctx.usageTierOf(m), 'flagship', `${m} must be flagship`);
  assert.strictEqual(ctx.testCost(m, 'low'), 15, `${m} low = 15%`);
  assert.strictEqual(ctx.testCost(m, 'medium'), 20, `${m} medium = 20%`);
  assert.strictEqual(ctx.testCost(m, 'high'), 28, `${m} high = 28%`);
  assert.strictEqual(ctx.testCost(m, 'ultra'), 55, `${m} ultra = 55%`);
}

// 5. v2.6.1 showcase SVGs mirrored across assets/, docs/assets/, download-site/public/assets/
for (const svg of ['news-v261-setup.svg', 'news-v261-usage.svg', 'news-v261-free402.svg']) {
  for (const dir of ['assets', 'docs/assets', 'download-site/public/assets']) {
    assert(fs.existsSync(path.join(ROOT, dir, svg)), `Missing ${dir}/${svg}`);
  }
}

console.log('Free Setup v2.6.1 tests passed: origin-safe Puter loader, HTTP 402 fix, 3-AI chooser (Gemini/Claude/OpenAI, zero OpenRouter), post-login onboarding & exact usage tiers verified.');
