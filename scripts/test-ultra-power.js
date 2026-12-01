'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { buildThinkingConfig, adaptGeminiPayloadForTarget } = require('../src/main/gemini');
const { OpenAIClient, AnthropicClient, OpenRouterClient } = require('../src/main/providers');

const root = path.resolve(__dirname, '..');
const appHtml = fs.readFileSync(path.join(root, 'app.html'), 'utf8');
const { DEFAULT_SETTINGS } = require('../src/main/store');

const geminiUltra = buildThinkingConfig('gemini-4-hydrogen', 'ultra', []);
assert.strictEqual(geminiUltra.thinkingLevel, 'MEDIUM', 'Gemini Ultra must use bounded provider reasoning');
assert.strictEqual(geminiUltra.ultra, true, 'The internal Ultra marker must distinguish it for provider adapters');
const gemini25Ultra = buildThinkingConfig('gemini-2.5-pro', 'ultra', []);
assert.strictEqual(gemini25Ultra.thinkingBudget, 8192, 'Gemini 2.5 Ultra must use a bounded reasoning budget');
const geminiWire = adaptGeminiPayloadForTarget({ generationConfig: { thinkingConfig: geminiUltra } }, 'gemini-4-hydrogen');
assert.strictEqual(geminiWire.generationConfig.thinkingConfig.extra, undefined, 'Brief-only metadata must not leak into Gemini API requests');
assert.strictEqual(geminiWire.generationConfig.thinkingConfig.ultra, undefined, 'Ultra metadata must not leak into Gemini API requests');
const geminiMediumWire = adaptGeminiPayloadForTarget({ generationConfig: { thinkingConfig: buildThinkingConfig('gemini-4-hydrogen', 'medium', []) } }, 'gemini-4-hydrogen');
assert.strictEqual(geminiMediumWire.generationConfig.thinkingConfig.extra, undefined, 'The provider payload must not contain internal reasoning metadata at other tiers either');

const openaiUltra = buildThinkingConfig('gpt-6.1-terra', 'ultra', []);
assert.strictEqual(openaiUltra.thinkingLevel, 'MEDIUM', 'The shared runner must build bounded reasoning for OpenAI models');
assert.strictEqual(openaiUltra.ultra, true, 'The shared runner must preserve the Ultra marker for OpenAI adapters');
const payload = {
  systemInstruction: { parts: [{ text: 'Be useful.' }] },
  contents: [{ role: 'user', parts: [{ text: 'Solve this carefully.' }] }],
  generationConfig: { thinkingConfig: openaiUltra }
};
const openaiBody = new OpenAIClient(() => '', () => {}).buildChatPayload('gpt-6.1-terra', payload);
assert.strictEqual(openaiBody.reasoning_effort, 'medium', 'OpenAI Ultra must use bounded reasoning effort');
assert.strictEqual(openaiBody.max_completion_tokens, 6144, 'OpenAI Ultra must enforce a response-token cap');
const routerBody = new OpenRouterClient(() => '', () => {}).buildChatPayload('openai/gpt-6.1-terra', payload);
assert.deepStrictEqual(routerBody.reasoning, { effort: 'medium' }, 'OpenRouter Ultra must use bounded reasoning effort');
assert.strictEqual(routerBody.max_completion_tokens, 6144, 'OpenRouter Ultra must enforce a response-token cap');

const routerGemini25 = new OpenRouterClient(() => '', () => {}).buildChatPayload('google/gemini-2.5-pro', {
  contents: [{ role: 'user', parts: [{ text: 'Solve this carefully.' }] }],
  generationConfig: { thinkingConfig: gemini25Ultra }
});
assert.deepStrictEqual(routerGemini25.reasoning, { effort: 'medium' }, 'OpenRouter must honor the bounded Gemini 2.5 Ultra setting');
const flashLiteUltra = buildThinkingConfig('gemini-2.5-flash-lite', 'ultra', []);
assert.strictEqual(flashLiteUltra.thinkingBudget, 4096, 'Gemini Flash-Lite Ultra must use a bounded reasoning budget');
const routerFlashLite = new OpenRouterClient(() => '', () => {}).buildChatPayload('google/gemini-2.5-flash-lite', {
  contents: [{ role: 'user', parts: [{ text: 'Solve this carefully.' }] }],
  generationConfig: { thinkingConfig: flashLiteUltra }
});
assert.deepStrictEqual(routerFlashLite.reasoning, { effort: 'medium' }, 'OpenRouter Ultra must remain enabled with bounded effort on Flash-Lite');

const anthropicUltra = buildThinkingConfig('claude-sonnet-5-5', 'ultra', []);
assert.strictEqual(anthropicUltra.thinkingLevel, 'MEDIUM', 'The shared runner must build bounded reasoning for Anthropic models');
const anthropicPayload = Object.assign({}, payload, { generationConfig: { thinkingConfig: anthropicUltra } });
const anthropicBody = new AnthropicClient(() => '', () => {}).buildMessagesPayload('claude-sonnet-5-5', anthropicPayload, false, true);
assert.deepStrictEqual(anthropicBody.thinking, { type: 'adaptive' }, 'Modern Claude Ultra must use adaptive thinking');
assert.deepStrictEqual(anthropicBody.output_config, { effort: 'medium' }, 'Modern Claude Ultra must use bounded adaptive effort');
assert.strictEqual(anthropicBody.max_tokens, 8192, 'Modern Claude Ultra must cap its total generated tokens');
const claude47 = new AnthropicClient(() => '', () => {}).buildMessagesPayload('claude-sonnet-4-7', anthropicPayload, false, true);
assert.deepStrictEqual(claude47.thinking, { type: 'adaptive' }, 'Claude 4.7 and later must use adaptive thinking');
const haiku45Ultra = buildThinkingConfig('claude-haiku-4-5', 'ultra', []);
const haiku45Body = new AnthropicClient(() => '', () => {}).buildMessagesPayload('claude-haiku-4-5', {
  contents: [{ role: 'user', parts: [{ text: 'Solve this carefully.' }] }],
  generationConfig: { thinkingConfig: haiku45Ultra }
}, false, true);
assert.deepStrictEqual(haiku45Body.thinking, { type: 'enabled', budget_tokens: 6144 }, 'Claude Haiku 4.5 Ultra must use a bounded extended-thinking budget');
assert.strictEqual(haiku45Body.max_tokens, 8192, 'Claude Haiku Ultra must cap total generated tokens');
const routerHaiku45 = new OpenRouterClient(() => '', () => {}).buildChatPayload('anthropic/claude-haiku-4-5', {
  contents: [{ role: 'user', parts: [{ text: 'Solve this carefully.' }] }],
  generationConfig: { thinkingConfig: haiku45Ultra }
});
assert.deepStrictEqual(routerHaiku45.reasoning, { effort: 'medium' }, 'OpenRouter Ultra must remain enabled with bounded reasoning for Claude Haiku');

const androidProvider = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/brief/desktop/BriefAiClient.kt'), 'utf8');
assert(androidProvider.includes('if (isOpenRouter) {'), 'Android must request OpenRouter reasoning for supported lightweight and Haiku models too');
assert(androidProvider.includes('thinking == ThinkingLevel.ULTRA -> "MEDIUM"'), 'Android Gemini 3/4 Ultra must stay within moderate provider reasoning');
assert(androidProvider.includes('lowerModel.contains("lite") -> 2048') && androidProvider.includes('lowerModel.contains("flash") -> 4096'), 'Android Gemini 2.5 Ultra must use bounded reasoning budgets');
assert(androidProvider.includes('max_completion_tokens", 6144') && androidProvider.includes('budget_tokens", thinkingBudget'), 'Android Ultra must cap OpenAI output and Claude reasoning budgets');

assert.strictEqual(DEFAULT_SETTINGS.powerSavingMode, true, 'Power Saving must be enabled by default for safety');
assert(appHtml.includes('function isPowerSavingModeEnabled()'), 'The UI must gate local request limits on the saved setting');
assert(appHtml.includes('if (!isPowerSavingModeEnabled()) return false;'), 'Endless Mode must bypass only Brief’s local cap');
assert(appHtml.includes('renderPowerSavingProviderUsage'), 'The UI must show per-provider local estimates');
assert(appHtml.includes('Power Saving Mode is off'), 'Turning off the guard must show a quota warning');

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert(start >= 0, `Missing ${name} in app.html`);
  const open = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unterminated ${name} in app.html`);
}

const meterContext = {
  State: { settings: { powerSavingMode: false } },
  isPowerSavingModeEnabled: () => meterContext.State.settings.powerSavingMode !== false,
  syncBackgroundUsageTimer: () => {},
  getUsageMeter: () => ({ percent: 100, resetAt: Date.now() + 60000 })
};
vm.createContext(meterContext);
vm.runInContext(extractFunction(appHtml, 'isUsageLimitReached'), meterContext);
assert.strictEqual(meterContext.isUsageLimitReached(), false, 'Endless Mode must bypass Brief’s local 100% cap');
meterContext.State.settings.powerSavingMode = true;
assert.strictEqual(meterContext.isUsageLimitReached(), true, 'Power Saving must restore Brief’s local usage cap');

console.log('Ultra and Power Saving tests passed: real provider-specific reasoning payloads, local-only usage safeguards, and honest quota messaging.');
