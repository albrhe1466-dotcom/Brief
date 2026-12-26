'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const appHtml = fs.readFileSync(path.join(root, 'app.html'), 'utf8');
const main = fs.readFileSync(path.join(root, 'src/main/main.js'), 'utf8');
const preload = fs.readFileSync(path.join(root, 'src/preload/preload.js'), 'utf8');
const agent = fs.readFileSync(path.join(root, 'src/main/agent.js'), 'utf8');
const android = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/brief/desktop/MainActivity.kt'), 'utf8');
const androidClient = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/brief/desktop/BriefAiClient.kt'), 'utf8');
const overlay = fs.readFileSync(path.join(root, 'src/renderer/cursor-overlay.html'), 'utf8');

assert(!preload.includes('peekKey') && !main.includes("'key:peek'"), 'The renderer must never receive a saved API key');
assert(main.includes('function redactSecrets(') && appHtml.includes('function redactUiSecrets('), 'Both main process and UI must redact raw API keys from logs, errors, and chats');
assert(appHtml.includes('id="onb-provider-grid"') && appHtml.includes('safeCoveredUserText = redactUiSecrets(text)'), 'API-free setup must use the 3-provider chooser and chat messages must still redact any pasted API keys');
assert(!main.includes('?key=') && !android.includes('?key=') && !androidClient.includes('?key='), 'API keys must be transmitted via HTTP headers rather than URL query parameters');
assert(main.includes("ipcMain.handle('security:content-shield'"), 'Main process must expose OS screen-capture content shield for sensitive key/auth views');
assert(main.includes("setWindowOpenHandler(() => ({ action: 'deny' }))"), 'Unexpected Electron windows/tabs must be denied');
assert(main.includes("on('will-navigate'") && main.includes('event.preventDefault()'), 'The Brief renderer must not navigate to an untrusted page');
assert(main.includes('wc === mainWindow.webContents'), 'Microphone permissions must be limited to Brief’s own web contents');
assert(agent.includes('requiresBrowserConfirmation') && agent.includes("browserAction === 'new' || browserAction === 'navigate'"), 'Every new browser page or navigation must require a one-time approval');
assert(agent.includes('Opening a website can expose information shown in that page'), 'Browser approval must explain the website exposure risk');
assert(appHtml.includes('Brief Cloud · Multi-Provider Router (Zero Login · Zero Fake Swaps)'), 'Settings must display Brief Cloud Router status without exposing any secret key');
assert(android.includes('request.origin.host == "appassets.androidplatform.net"'), 'Android microphone access must be restricted to the local Brief origin');
assert(android.includes('return !isLocalApp') && android.includes('ByteArrayInputStream(ByteArray(0))'), 'Android WebView must block navigation and content from external pages');
assert(android.includes('host == "raw.githubusercontent.com"') && android.includes('host == "api.github.com"'), 'Android must retain only the trusted GitHub feed and release API resources it uses');
assert(overlay.includes('mouse-warning-active') && overlay.includes('}, 7000);'), 'The desktop overlay must show the mouse warning for seven seconds');
assert(!overlay.includes('layer.classList.toggle(\'controlling\', isWorkActive)'), 'The overlay must not show a persistent working banner');
const authJs = fs.readFileSync(path.join(root, 'src/main/auth.js'), 'utf8');
assert(authJs.includes('timingSafeEqual') && authJs.includes('no-store'), 'OAuth callbacks and 2FA hashes must use constant-time checks and strict no-store headers');

console.log('Security regression tests passed: renderer-safe keys, confirmed web navigation, and local-only Android WebView access.');
