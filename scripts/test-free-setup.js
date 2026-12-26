'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const appHtml = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8').replace(/\r\n/g, '\n');
const freeClientJs = fs.readFileSync(path.join(ROOT, 'src/main/freeClient.js'), 'utf8').replace(/\r\n/g, '\n');
const puterAuthJs = fs.readFileSync(path.join(ROOT, 'src/main/puterAuth.js'), 'utf8').replace(/\r\n/g, '\n');
const puterConnectJs = fs.readFileSync(path.join(ROOT, 'assets/puter-connect.js'), 'utf8').replace(/\r\n/g, '\n');
const puterLoaderJs = fs.readFileSync(path.join(ROOT, 'assets/puter-loader.js'), 'utf8').replace(/\r\n/g, '\n');
const freeSetupCss = fs.readFileSync(path.join(ROOT, 'assets/free-setup.css'), 'utf8').replace(/\r\n/g, '\n');
const agentJs = fs.readFileSync(path.join(ROOT, 'src/main/agent.js'), 'utf8').replace(/\r\n/g, '\n');
const providersJs = fs.readFileSync(path.join(ROOT, 'src/main/providers.js'), 'utf8').replace(/\r\n/g, '\n');

// 1. Origin-safe Puter loader + dedicated connect UI + official loopback auth
assert(!appHtml.includes('https://js.puter.com/v2/'), 'app.html must NOT load js.puter.com directly on file:///');
assert(appHtml.includes('assets/puter-loader.js') && appHtml.includes('assets/puter-connect.js') && appHtml.includes('assets/free-setup.css'), 'app.html must load puter-loader.js, puter-connect.js, and free-setup.css');
assert(puterLoaderJs.includes("proto === 'http:' || proto === 'https:'") && puterLoaderJs.includes('appassets.androidplatform.net'), 'puter-loader.js must restrict Puter script to http(s) non-Android origins');
assert(puterAuthJs.includes('timingSafeEqual') && puterAuthJs.includes("signInUrl.searchParams.set('action', 'authme')") && puterAuthJs.includes("'127.0.0.1'"), 'puterAuth.js must use official Puter loopback auth with constant-time state check');
assert(puterConnectJs.includes('__briefPuter') && puterConnectJs.includes('settings-puter-bar') && puterConnectJs.includes('onb-puter-bar') && puterConnectJs.includes('popover-puter-bar'), 'puter-connect.js must manage all 3 Puter connect bars');

// 2. ZERO fake / older model mappings anywhere in freeClient.js or app.html!
const { FREE_MODELS, PUTER_OPENAI_CHAT_URL } = require(path.join(ROOT, 'src/main/freeClient.js'));
assert.strictEqual(PUTER_OPENAI_CHAT_URL, 'https://api.puter.com/puterai/openai/v1/chat/completions');
assert.strictEqual(FREE_MODELS.length, 14, 'Must define all 14 real models');
const forbiddenFakes = ['gemini-2.5-flash', 'gemini-2.5-pro', 'gpt-4o-mini', 'gpt-4.1', "'o3-mini'", "puter: 'o3'", "puterModel: 'o3'", 'claude-3-5-haiku', 'claude-sonnet-4', 'claude-opus-4', 'openai-fast'];
for (const fake of forbiddenFakes) {
  assert(!freeClientJs.includes(fake), `freeClient.js must NEVER secretly map to older model ${fake}`);
  assert(!appHtml.includes(fake), `app.html must NEVER secretly map to older model ${fake}`);
}
for (const m of FREE_MODELS) {
  assert(m.puterModel.includes(m.id.replace(/^(?:gemini|gpt|claude)/, '$&')), `Model ${m.id} must map to its exact real Puter ID (got ${m.puterModel})`);
}
assert(freeClientJs.includes('puter_not_connected'), 'freeClient.js must ask user to connect Puter instead of faking replies when disconnected');
assert(!agentJs.includes('this.running = false;\n    if (!agentModel.id)'), 'agent.js must not contain broken nested !agentModel.id block');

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

// 4. Shared unified usage meter across Gemini, Claude & OpenAI verified in sandboxed VM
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

// 5. Exact tier usage limit percentages verified in sandboxed VM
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

// 6. Single boot splash (no duplicate breathing Brief logo veil) & 4-5h timezone-aware usage reset window
assert(!appHtml.includes('id="brief-boot-veil"') && !appHtml.includes('briefBootPulse') && appHtml.includes('assets/boot-splash.js'), 'Duplicate breathing Brief logo veil must be removed so only boot-splash.js plays');
assert(appHtml.includes('USAGE_WAIT_4H_MS = 4 * 60 * 60 * 1000') && appHtml.includes('USAGE_WAIT_5H_MS = 5 * 60 * 60 * 1000') && appHtml.includes("timeZoneName: 'short'"), 'Usage reset window must be 4-5 hours with local timezone display');

// 7. v2.7.0 showcase SVGs mirrored across assets/, docs/assets/, download-site/public/assets/
for (const svg of ['news-v270-realmodels.svg', 'news-v270-puter.svg', 'news-v270-sharedusage.svg']) {
  for (const dir of ['assets', 'docs/assets', 'download-site/public/assets']) {
    assert(fs.existsSync(path.join(ROOT, dir, svg)), `Missing ${dir}/${svg}`);
  }
}

console.log('Real Models v2.7.0 tests passed: ALL 14 exact real models via Puter (zero older-model swaps), official loopback OAuth, shared unified usage meter across all 3 AIs & exact tiers verified.');
