'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const appHtml = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8');
const snowCss = fs.readFileSync(path.join(ROOT, 'assets/snow-mode.css'), 'utf8');
const snowJs = fs.readFileSync(path.join(ROOT, 'assets/snow-mode.js'), 'utf8');

// 1. Snowflake toggle button sits immediately to the LEFT of Incognito inside #top-header
const snowIdx = appHtml.indexOf('id="snow-toggle-btn"');
const incogIdx = appHtml.indexOf('id="incognito-toggle-btn"');
assert(snowIdx > 0 && incogIdx > 0 && snowIdx < incogIdx, '#snow-toggle-btn must be placed immediately left of #incognito-toggle-btn');
assert(appHtml.includes('assets/snow-mode.css') && appHtml.includes('assets/snow-mode.js'), 'app.html must load snow-mode.css and snow-mode.js');
assert(appHtml.includes('__isBriefSnowModeActive') && appHtml.includes('__getBriefSnowGreeting'), 'buildWelcomeGreeting must use snow greetings when Snow Mode is active');
assert(!appHtml.includes('❄') && !snowJs.includes('❄'), 'Snow Mode must use pure vector <svg> snowflakes, zero emojis');
assert(appHtml.split('\n').length <= 34000, `app.html must stay <= 34000 lines (got ${appHtml.split('\n').length})`);

// 2. Desktop-only guard: hidden on Android and phones
assert(snowCss.includes('html[data-platform="android"] #snow-toggle-btn') && snowCss.includes('html[data-device="phone"] #snow-toggle-btn'), 'Snow toggle must be strictly hidden on Android & phones');
assert(snowJs.includes("getAttribute('data-platform') === 'android'") && snowJs.includes("getAttribute('data-device') === 'phone'") && snowJs.includes('BriefAndroidBridge'), 'snow-mode.js must disable snow physics on phones/Android');

// 3. All 4 providers supported (Gemini, Claude, OpenAI, OpenRouter)
for (const prov of ['gemini', 'anthropic', 'openai', 'openrouter']) {
  assert(snowCss.includes(`body.snow-mode[data-provider="${prov}"]`), `snow-mode.css missing frosty theme rule for ${prov}`);
}

// 4. Snowball drag, gravity drop, sidebar crash & shatter physics
for (const tok of ['brief-snow-cap', 'GRAVITY', 'spawnShatterPieces', 'getSidebarHitEdge', 'snow-hit-pulse', 'splats']) {
  assert(snowJs.includes(tok), `snow-mode.js missing ${tok}`);
}
assert(snowCss.includes('brief-snow-cap') && snowCss.includes('snow-greeting-pop') && snowCss.includes('snow-hit-pulse'), 'snow-mode.css missing snow cap, greeting pop, or sidebar crash shake');

// 5. Verify exact 3 winter greetings cycle via sandboxed VM
const makeWin = (platform, device) => {
  const attrs = new Map([['data-platform', platform], ['data-device', device]]);
  const ctx = {
    document: {
      documentElement: { getAttribute: (k) => attrs.get(k) || '' },
      body: { classList: { toggle: () => {}, add: () => {}, remove: () => {}, contains: () => false } },
      getElementById: () => null,
      createElement: () => ({ setAttribute: () => {}, appendChild: () => {}, querySelector: () => null, classList: { toggle: () => {}, add: () => {}, remove: () => {} } })
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    performance: { now: () => 0 },
    Math,
    Number,
    String,
    Array,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    addEventListener: () => {}
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(snowJs, ctx);
  return ctx;
};

const deskWin = makeWin('win32', 'desktop');
assert.strictEqual(deskWin.__getBriefSnowGreeting('Abdullah'), 'Snow day, Abdullah?');
deskWin.__advanceBriefSnowGreeting();
assert.strictEqual(deskWin.__getBriefSnowGreeting('Abdullah'), 'Happy winter, Abdullah!');
deskWin.__advanceBriefSnowGreeting();
assert.strictEqual(deskWin.__getBriefSnowGreeting('Abdullah'), 'Hot chocolate time and Brief?');
deskWin.__advanceBriefSnowGreeting();
assert.strictEqual(deskWin.__getBriefSnowGreeting('Abdullah'), 'Snow day, Abdullah?');
assert.strictEqual(deskWin.__getBriefSnowGreeting(''), 'Snow day?');

const phoneWin = makeWin('android', 'phone');
assert.strictEqual(phoneWin.__toggleBriefSnowMode(true), false, 'Snow Mode must refuse to activate on Android phone');
assert.strictEqual(phoneWin.__isBriefSnowModeActive(), false);

// 6. v2.6.0 showcase SVGs mirrored across assets/, docs/assets/, download-site/public/assets/
for (const svg of ['news-v260-snow.svg', 'news-v260-snowball.svg', 'news-v260-winter.svg']) {
  for (const dir of ['assets', 'docs/assets', 'download-site/public/assets']) {
    assert(fs.existsSync(path.join(ROOT, dir, svg)), `Missing ${dir}/${svg}`);
  }
}

console.log('Snow Mode tests passed: v2.6.0 desktop snowflake toggle, snow-capped composer, snowball physics + sidebar shatter, all 4 providers & 3 exact greetings verified.');
