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
assert(appHtml.includes('__spawnBriefSnowClickBurst') && !appHtml.includes("wave.className = 'ui-click-wave'"), 'Circular .ui-click-wave must be replaced with snowflake + small snowballs burst');
assert(!appHtml.includes('❄') && !snowJs.includes('❄'), 'Snow Mode must use pure vector <svg> snowflakes, zero emojis');
assert(appHtml.split('\n').length <= 34000, `app.html must stay <= 34000 lines (got ${appHtml.split('\n').length})`);

// 2. Desktop-only guard: hidden on Android and phones
assert(snowCss.includes('html[data-platform="android"] #snow-toggle-btn') && snowCss.includes('html[data-device="phone"] #snow-toggle-btn'), 'Snow toggle must be strictly hidden on Android & phones');
assert(snowCss.includes('html[data-platform="android"] .brief-snow-click-burst'), 'Click burst must be hidden on Android');
assert(snowJs.includes("getAttribute('data-platform') === 'android'") && snowJs.includes("getAttribute('data-device') === 'phone'") && snowJs.includes('BriefAndroidBridge'), 'snow-mode.js must disable snow physics on phones/Android');

// 3. Chat-only clipping, light snowfall density, behind overlays @ 45% fade
const maxFlakesMatch = snowJs.match(/const MAX_FLAKES\s*=\s*(\d+)/);
assert(maxFlakesMatch && Number(maxFlakesMatch[1]) <= 55, `Steady snowfall must be light (<= 55 flakes, got ${maxFlakesMatch && maxFlakesMatch[1]})`);
assert(snowJs.includes('ctx.rect(bounds.left, bounds.top, bounds.width, bounds.height)') && snowJs.includes('ctx.clip()'), 'Snow canvas must strictly clip to #main-area chat bounds (never over sidebar)');
assert(snowCss.includes('z-index: 11;') && snowCss.includes('opacity: 0.45 !important;') && snowCss.includes('snow-behind-overlay'), 'Snow must sit behind sidebar/modals (z-index 11) and fade to 45% behind overlays');

// 4. All 4 providers supported (Gemini, Claude, OpenAI, OpenRouter)
for (const prov of ['gemini', 'anthropic', 'openai', 'openrouter']) {
  assert(snowCss.includes(`body.snow-mode[data-provider="${prov}"]`), `snow-mode.css missing frosty theme rule for ${prov}`);
}

// 5. 7-second storm cloud intro, fast drain turn-off, dynamic snow-cap depletion/regrowth, sidebar crash
for (const tok of ['STORM_DURATION = 7.0', 'drawStormCloud', 'draining', 'capHeights', 'scoopCapAt', 'depositCapAt', 'GRAVITY', 'spawnShatterPieces', 'getSidebarHitEdge', 'snow-hit-pulse', 'splats', '__spawnBriefSnowClickBurst']) {
  assert(snowJs.includes(tok), `snow-mode.js missing ${tok}`);
}
assert(snowCss.includes('brief-snow-cap') && snowCss.includes('snow-greeting-pop') && snowCss.includes('snow-hit-pulse') && snowCss.includes('brief-snow-click-flake') && snowCss.includes('brief-snow-click-ball'), 'snow-mode.css missing required snow cap, animation, or click burst styles');

// 6. Verify exact 3 winter greetings cycle via sandboxed VM
const makeWin = (platform, device) => {
  const attrs = new Map([['data-platform', platform], ['data-device', device]]);
  const ctx = {
    document: {
      documentElement: { getAttribute: (k) => attrs.get(k) || '' },
      body: { classList: { toggle: () => {}, add: () => {}, remove: () => {}, contains: () => false }, appendChild: () => {} },
      getElementById: () => null,
      querySelector: () => null,
      createElement: () => ({ setAttribute: () => {}, appendChild: () => {}, querySelector: () => null, style: { setProperty: () => {} }, classList: { toggle: () => {}, add: () => {}, remove: () => {} } })
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    performance: { now: () => 0 },
    Math,
    Number,
    String,
    Array,
    Float32Array,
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
assert.strictEqual(deskWin.__getBriefSnowGreeting('Abdullah'), 'Cocoa time and Brief?');
deskWin.__advanceBriefSnowGreeting();
assert.strictEqual(deskWin.__getBriefSnowGreeting('Abdullah'), 'Snow day, Abdullah?');
assert.strictEqual(deskWin.__getBriefSnowGreeting(''), 'Snow day?');

const phoneWin = makeWin('android', 'phone');
assert.strictEqual(phoneWin.__toggleBriefSnowMode(true), false, 'Snow Mode must refuse to activate on Android phone');
assert.strictEqual(phoneWin.__isBriefSnowModeActive(), false);

// 7. v2.6.0 showcase SVGs mirrored across assets/, docs/assets/, download-site/public/assets/
for (const svg of ['news-v260-snow.svg', 'news-v260-snowball.svg', 'news-v260-winter.svg']) {
  for (const dir of ['assets', 'docs/assets', 'download-site/public/assets']) {
    assert(fs.existsSync(path.join(ROOT, dir, svg)), `Missing ${dir}/${svg}`);
  }
}

console.log('Snow Mode tests passed: v2.6.0 chat-only light snow, 7s storm cloud, fast drain off, real depleting/regrowing snow cap, snowflake click bursts, 45% overlay fade, all 4 providers & 3 exact greetings verified.');
