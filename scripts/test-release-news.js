'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const appHtml = fs.readFileSync(path.join(root, 'app.html'), 'utf8');
const version = '2.7.5';
const feeds = [
  'news.json',
  'docs/news.json',
  'download-site/public/news.json'
].map((rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8')));

assert(feeds.every((feed) => feed.version === version && feed.build === 294), 'All public feeds must advertise v2.7.5 build 294');
assert(feeds.every((feed) => feed.photos.some((p) => String(p.src).includes('news-v275-practice-exam.svg')) && feed.photos.some((p) => String(p.src).includes('news-v275-liquid-live.svg')) && feed.photos.some((p) => String(p.src).includes('news-v275-security-speed.svg'))), 'All news feeds must highlight v2.7.5 Practice Exams, Liquid Slide & API Security');
assert(feeds.every((feed) => !/\b(?:force|forced|forcing|fixed)\b/i.test(JSON.stringify(feed))), 'News feeds must not contain force/forced/forcing/fixed wording');
assert(feeds.every((feed) => !feed.photos.some((p) => /news-v23[67]-mc/i.test(String(p.src)))), 'All news feeds must remove old Minecraft What\'s New photos');
assert(feeds.every((feed) => feed.headline && feed.bullets.length && feed.photos.length), 'Every platform feed must contain the new release notes');
assert.strictEqual(new Set(feeds.map((feed) => JSON.stringify(feed))).size, 1, 'Root, GitHub Pages, and download-site feeds must match');
assert(feeds.every((feed) => feed.apkUrl.includes(`/releases/download/v${version}/`)), 'Android news must link directly to the v2.2.0-beta APK');
assert(feeds.every((feed) => feed.winUrl.includes(`/releases/download/v${version}/`)), 'Windows news must link directly to the v2.2.0-beta installer');
assert(feeds.every((feed) => feed.linuxDebUrl.includes(`/releases/download/v${version}/`)), 'Linux news must link directly to the v2.2.0-beta package');
assert(appHtml.includes(`const BRIEF_NEWS_VERSION = '${version}'`), 'The installed app must mark v2.2.0-beta as its current news version');
assert(appHtml.includes('setTimeout(() => checkGlobalNewsFeed(false), 900)'), 'Every platform must fetch release news automatically shortly after startup');
assert(appHtml.includes('setInterval(() => checkGlobalNewsFeed(false), 5 * 60 * 1000)'), 'Every platform must refresh release news automatically while running');
assert(appHtml.includes('if (!showOnboarding && !data.firstRunRequested && shouldShowWhatsNew())'), 'A returning user must see the current release news on the first launch after updating');
assert(feeds.every((feed) => feed.mandatoryAndroid === false), 'Android APK delivery must stay separate from the Windows/Linux in-app updater');
assert(appHtml.includes("if (hdrBtn) hdrBtn.style.display = isAndroid ? 'none' : 'inline-flex'"), 'Android must not show the desktop auto-update indicator');
assert(appHtml.includes('const mandatoryLock = !!(isAndroid && feed.mandatoryAndroid !== false)'), 'Android update policy must remain separate from the cross-platform news popup');
for (const rel of ['index.html', 'docs/index.html', 'download-site/public/index.html']) {
  const site = fs.readFileSync(path.join(root, rel), 'utf8');
  assert(site.includes('/releases/tags/v2.7.5'), `${rel} must inspect the v2.7.5 release tag directly`);
}
assert(appHtml.includes('/releases/tags/v2.7.5'), 'The installed app must inspect the v2.7.5 tag directly');
const desktopUpdater = fs.readFileSync(path.join(root, 'src/main/main.js'), 'utf8');
const androidUpdater = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/brief/desktop/MainActivity.kt'), 'utf8');
const releaseWorkflow = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
const installerBuilder = fs.readFileSync(path.join(root, 'scripts/build-installer.js'), 'utf8');
const androidGradle = fs.readFileSync(path.join(root, 'android/app/build.gradle.kts'), 'utf8');
assert(androidUpdater.includes('app.html?v=294') && androidGradle.includes('versionCode = 294'), 'Android build and embedded UI cache versions must both be build 294');
for (const [label, source] of [['Windows/Linux updater', desktopUpdater], ['Android updater', androidUpdater]]) {
  assert(source.includes('/releases/tags/v2.7.5'), `${label} must inspect the v2.7.5 release tag directly`);
}
assert(releaseWorkflow.includes('--prerelease=false') && releaseWorkflow.includes('--latest'), 'Release workflow must publish v2.7.5 as a full official Latest Release');
assert(releaseWorkflow.includes('/releases/download/v2.7.5/brief-package.zip'), 'The Windows installer must fetch the package from the v2.7.5 release');
assert(installerBuilder.includes('/releases/download/v2.7.5/brief-package.zip'), 'The Windows installer fallback must fetch the package from the v2.7.5 release');
assert(releaseWorkflow.includes('Brief-Android-v2.7.5.apk'), 'The Android artifact must carry the versioned APK name');
assert(appHtml.includes('data-thinking="ultra"') && appHtml.includes('ultra-activate-btn'), 'The app must offer Ultra with an explicit proceed confirmation');
assert(appHtml.includes('id="opt-power-saving"') && appHtml.includes('modal-power-saving-warning'), 'The app must expose a confirmed Power Saving / Endless Mode toggle');
assert(appHtml.includes('Always allow this conversation') && appHtml.includes('Technical details'), 'Permission requests must use plain-language choices and tuck raw arguments away');
assert(appHtml.includes('voiceSurfaceCollapse') && appHtml.includes('voiceMemoCollapse'), 'Closing voice dictation must animate back into the composer');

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

const storage = new Map();
const context = {
  State: { settings: { seenNewsVersion: '2.1.6-beta' } },
  localStorage: {
    getItem: (key) => storage.has(key) ? storage.get(key) : null,
    setItem: (key, value) => storage.set(key, String(value))
  },
  api: { updateSettings: async (patch) => Object.assign(context.State.settings, patch) }
};
vm.createContext(context);
vm.runInContext(`const BRIEF_NEWS_VERSION = '${version}';`, context);
for (const name of ['shouldShowWhatsNew', 'dismissWhatsNewPermanently']) {
  vm.runInContext(extractFunction(appHtml, name), context, { filename: `app.html:${name}` });
}

assert.strictEqual(context.shouldShowWhatsNew(), true, 'An upgrade from v2.1.6-beta must open the v2.1.7-beta news');
context.dismissWhatsNewPermanently();
assert.strictEqual(context.shouldShowWhatsNew(), false, 'The new-release news should show once after the user closes it');
assert.strictEqual(storage.get('brief_seen_news_version'), version, 'Dismissal must persist on the current platform');

console.log('Release-news regression tests passed: synced Windows/Linux/Android feeds and automatic once-per-version display.');
