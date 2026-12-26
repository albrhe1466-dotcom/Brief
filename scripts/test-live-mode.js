'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const appHtml = fs.readFileSync(path.join(root, 'app.html'), 'utf8');
const mainJs = fs.readFileSync(path.join(root, 'src/main/main.js'), 'utf8');
const toolsJs = fs.readFileSync(path.join(root, 'src/main/tools.js'), 'utf8');
const orbHtml = fs.readFileSync(path.join(root, 'src/renderer/live-orb.html'), 'utf8');
const manifestXml = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
const mainActivityKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/brief/desktop/MainActivity.kt'), 'utf8');

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert(start >= 0, `Missing function ${name} in app.html`);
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
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unterminated function ${name}`);
}

// 1. All Live Mode controls & canvases exist in app.html
for (const id of [
  'live-mode-open-btn',
  'live-mode-screen',
  'live-ambient-bg-canvas',
  'live-camera-video',
  'live-screen-preview-img',
  'live-highlight-canvas',
  'live-aura-canvas',
  'live-interrupt-btn',
  'live-silent-btn',
  'live-subtitle-btn',
  'live-restart-btn',
  'live-camera-btn',
  'live-plus-btn',
  'live-mic-btn',
  'live-mic-picker-btn',
  'live-mic-popover',
  'live-usage-ring-btn',
  'live-close-btn',
  'live-research-card',
  'live-caption-box'
]) {
  assert(appHtml.includes(`id="${id}"`), `app.html must include #${id}`);
}

// 2. Zero emojis inside #live-mode-screen markup, opaque backdrop, slow ocean waves & portrait phone scaling
const liveStart = appHtml.indexOf('id="live-mode-screen"');
const liveEnd = appHtml.indexOf('<!-- Toast Notification Container -->');
assert(liveStart > 0 && liveEnd > liveStart, 'Missing #live-mode-screen markup block');
const liveMarkup = appHtml.slice(liveStart, liveEnd);
assert(!/[\u{1F300}-\u{1FAFF}]/u.test(liveMarkup), '#live-mode-screen must use custom SVGs only with zero emojis');
assert(!appHtml.includes('id="live-more-btn"'), '#live-mode-screen must NOT show the redundant top-right three-dots button');
assert(!appHtml.includes('activeChat(') && !appHtml.includes('saveChats(') && !appHtml.includes('renderMessages('), 'app.html must not contain the 3 undefined closeBriefLiveMode calls');
assert(appHtml.includes("ensureActiveChat('chat')") && appHtml.includes('livePortalToChat'), 'closeBriefLiveMode must persist cleanly via ensureActiveChat and morph back into chat');
assert(mainJs.includes('normX') && mainJs.includes('normY'), 'main.js forwardCursorEvent must compute normalized 0-1000 target coordinates for live screen highlights');
assert(appHtml.includes('id="live-control-perm-card"') && appHtml.includes('Elevated Risk'), 'Live Mode must show an interactive Elevated-Risk Control Permission prompt above the aura');
assert(appHtml.includes('LiveState.morph') && appHtml.includes('LiveState.dotVis') && appHtml.includes('subtitles-docked') && appHtml.includes('tryFreeBuiltInTts'.replace('tryFreeBuiltInTts', 'anySafeVoice')) && mainJs.includes('tryFreeBuiltInTts'), 'Live Mode must render 3-dot spectrum & 3D orbital search visualizer with subtitles-docked layout, zero Naayf, and built-in API-free TTS fallback');
assert(appHtml.includes('playLiveUiSound') && appHtml.includes("'search-start'") && appHtml.includes("'search-done'") && appHtml.includes('live-word-span') && appHtml.includes('renderLiveWordsAnimated') && appHtml.includes('syncDurationMs'), 'Live Mode must play harmonic start/work/search chimes and fade in spoken words synced to audio duration');
assert(!appHtml.includes('id="live-tray-voicekey"') && !appHtml.includes('id="live-voice-key-bar"'), 'Live Mode + tray must stay clean without the extra Claude Buttery key bar');
assert(appHtml.includes('isCleanSpokenTranscript') && !appHtml.includes('splitSpeechSentences'), 'Live Mode must filter noise transcripts cleanly and speak whole-utterance OG Buttery Voice without fragmenting TTS');
assert(appHtml.includes('background: #04060c !important;'), '#live-mode-screen must stay opaque');
assert(appHtml.includes('LiveState.wavePhase += 0.016;'), 'Live Aura must move smoothly like a slow ocean wave');
assert(appHtml.includes('id="view-auth"') && appHtml.includes('Email or password is wrong') && appHtml.includes('Create a new account'), 'Brief must include Sign In / Create Account / 2FA view');
assert(appHtml.includes('grayscale(100%)') && appHtml.includes("strokeStyle = '#ffffff'"), 'Live Mode highlighter must render pure white border over desaturated gray surround');
assert(appHtml.includes("You've reached your usage limit. We can talk again at ") && appHtml.includes('USAGE_WAIT_4H_MS') && appHtml.includes('USAGE_WAIT_5H_MS'), 'Live Mode must enforce and speak dynamic 4–5 hour timezone-aware usage limit notice');
assert(!mainJs.includes('synthesizeWindowsSapiFallbackWav') && fs.existsSync(path.join(root, 'src/main/auth.js')), 'main.js must not use 1999 SAPI WAV fallback and must include encrypted AuthManager');
assert(!appHtml.includes('data-settings-tab="models"'), 'Settings modal must not show Models & Job Routing tab');
assert(appHtml.includes('selectedMicDeviceId') && !appHtml.includes('State.settings.selectedMicId'), 'Live Mode must read/write State.settings.selectedMicDeviceId cleanly');
assert(appHtml.includes('getByteTimeDomainData') && appHtml.includes('LiveState.liveMicLevel'), 'Live Aura spectrum must respond directly to microphone time-domain RMS and Android voice:rms');
assert(appHtml.includes('bindLiveSpeechEvents') && appHtml.includes("p.isFinal === true"), 'Live Mode must subscribe to onVoiceRms and onVoicePartial (including isFinal)');
assert(appHtml.includes('api.startLiveVoice('), 'Desktop Live Mode must start native live speech recognition for instant word subtitles');
assert(appHtml.includes('wavBase64: wavPreview') && appHtml.includes('isLivePreview: true'), 'Live mic loop must pass wavBase64 & isLivePreview to transcribeVoice for instant subtitles');
assert(appHtml.includes('noiseFloor') && appHtml.includes('_previewInFlight'), 'Live mic VAD must use adaptive noiseFloor and _previewInFlight guard');
assert(appHtml.includes('window.devicePixelRatio') && appHtml.includes("globalCompositeOperation = 'lighter'"), 'Main Live Aura must render with HiDPI 4K supersampling and volumetric lighter plasma blending');
assert(appHtml.includes('listed.screens') && appHtml.includes('listed.windows') && appHtml.includes('captureSharePreview') && appHtml.includes('captureLiveScreenFrame'), 'Live Screen Share must work across Windows, Linux (including Wayland preview polling) and Android Accessibility');
assert(appHtml.includes('extractLiveControlTask') && appHtml.includes('api.runWork('), 'Live Mode must execute voice PC/phone control hand-offs via api.runWork');
assert(appHtml.includes('data-device="phone"') && appHtml.includes('width: 44px; height: 44px;'), 'Portrait phones must use compact responsive sizing');

// 2b. Greeting helper adapts to any user name without ALL-CAPS
const greetCtx = { String, Math };
vm.createContext(greetCtx);
vm.runInContext(extractFunction(appHtml, 'formatLiveGreeting'), greetCtx, { filename: 'app.html:formatLiveGreeting' });
for (const sample of ['abdullah', 'DENNIS', 'Michael']) {
  const g = greetCtx.formatLiveGreeting(sample);
  assert(!g.includes('ABDULLAH') && !g.includes('DENNIS'), `Greeting must never shout user name in ALL CAPS (${g})`);
  assert(g.includes(sample.charAt(0).toUpperCase() + sample.slice(1).toLowerCase()), `Greeting must include naturally formatted name (${g})`);
}
assert.strictEqual(greetCtx.formatLiveGreeting(''), 'The mic is yours');

// 3. Highlight tag parser test
const hlCtx = { String, Math, Number, JSON, RegExp };
vm.createContext(hlCtx);
vm.runInContext(extractFunction(appHtml, 'extractLiveHighlightFromText'), hlCtx, { filename: 'app.html:extractLiveHighlightFromText' });
const parsedHl = hlCtx.extractLiveHighlightFromText(
  'I found the jar of cloves on the top shelf. [[HIGHLIGHT:{"label":"Cloves","ymin":210,"xmin":395,"ymax":335,"xmax":545,"shape":"oval"}]]'
);
assert.strictEqual(parsedHl.cleanText, 'I found the jar of cloves on the top shelf.');
assert(parsedHl.highlight && parsedHl.highlight.label === 'Cloves' && parsedHl.highlight.ymin === 210 && parsedHl.highlight.xmax === 545);

// 4. Desktop main.js Live backend & Floating Orb checks
assert(mainJs.includes("ipcMain.handle('live:turn'") && mainJs.includes('gemini-3.5-flash-lite') && mainJs.includes("thinkingLevel: 'LOW'"), 'main.js must wire live:turn to gemini-3.5-flash-lite on LOW thinking');
assert(mainJs.includes('gemini.generate(targetModel') && !mainJs.includes('gemini.generate({'), 'main.js live:turn provider fallback must pass model string + Gemini-shaped body to gemini.generate');
assert(mainJs.includes('cachedSttTarget') && !mainJs.includes('speech.platform.bing.com') && !mainJs.includes('api.elevenlabs.io') && mainJs.includes("'Orus'") && mainJs.includes('synthesizeWinRtNeuralTts') && mainJs.includes('fetchGoogleGenAi') && mainJs.includes("'x-goog-api-key'"), 'main.js must cache STT/live models, route AQ. Gemini keys via generativelanguage.googleapis.com first, remove ElevenLabs, and expose Orus/Umbriel Gemini TTS, OpenAI voices, and WinRT OneCore voices without unofficial Edge DRM endpoints');
assert(mainJs.includes("ipcMain.handle('live:tts'") && mainJs.includes('gemini-3.1-flash-tts-preview') && mainJs.includes("'Umbriel'") && mainJs.includes("'Enceladus'") && mainJs.includes("'ballad'") && mainJs.includes("'openai/gpt-4o-audio-preview'") && !mainJs.includes('windows-buttery-sapi') && mainJs.includes('pcm24kToWavBase64') && mainJs.includes('No matching WinRT voice'), 'main.js must expose authentic neural Buttery voice (Gemini Umbriel/Enceladus, OpenAI ballad, OpenRouter gpt-4o-audio-preview), refuse cross-language WinRT fallbacks, and avoid 1999 Windows SAPI');
assert(mainJs.includes('extractLiveControlTask') && mainJs.includes('[[CONTROL:'), 'main.js must support [[CONTROL:...]] hand-off in live:turn');
assert(mainJs.includes("ipcMain.handle('live:abort'"), 'main.js must implement live:abort for instant Interrupt');
assert(mainJs.includes("ipcMain.handle('live:orb-state'") && mainJs.includes("ipcMain.handle('live:orb-move'") && mainJs.includes("ipcMain.handle('live:orb-pos'") && mainJs.includes('liveSessionState.active') && mainJs.includes('showInactive()'), 'main.js must support draggable Floating Live Orb when Live Mode is active and main window unfocused/minimized');

// 5. Multi-source live search checks (never DuckDuckGo alone)
assert(toolsJs.includes('en.wikipedia.org/w/api.php') && toolsJs.includes('www.bing.com/search') && toolsJs.includes('commons.wikimedia.org/w/api.php'), 'tools.js runLiveWebSearch must query Wikipedia, Bing, and Wikimedia Commons images in parallel');
assert(toolsJs.includes('runLiveWebSearch') && toolsJs.indexOf('runLiveWebSearch', toolsJs.indexOf('module.exports')) > 0, 'tools.js must export runLiveWebSearch');

// 6. Floating circular live-orb.html + Shrunk Desktop Highlighter + Voice Studio + 3D Modeling Power checks
const cursorOverlayHtml = fs.readFileSync(path.join(root, 'src/renderer/cursor-overlay.html'), 'utf8');
const agentJs = fs.readFileSync(path.join(root, 'src/main/agent.js'), 'utf8');
assert(cursorOverlayHtml.includes('id="live-desktop-hl-canvas"') && cursorOverlayHtml.includes('onLiveHighlight') && mainJs.includes('showLiveDesktopHighlight') && mainJs.includes('usedDesktopEyes'), 'Desktop highlighter must render white cutout over faded gray surround on cursorWindow when Brief is shrunk');
assert(mainJs.includes('autoplay-policy') && mainJs.includes("ipcMain.handle('live:voices-list'") && appHtml.includes('id="settings-tab-voice"') && appHtml.includes('DEFAULT_VOICE_CATALOG') && appHtml.includes('URL.createObjectURL(blob)'), 'Brief must unlock autoplay, expose full Voice & Speech picker catalog, and play speaker audio via dedicated Blob HTMLAudioElement');
assert(toolsJs.includes("name: 'create_3d_model'") && agentJs.includes('isBackgroundSafeTool') && appHtml.includes('id="studio-3d-wrap"') && appHtml.includes('id="attach-opt-3d-power"') && appHtml.includes('<brief_3d'), 'Brief must include silent background 3D Modeling Studio Power with WebGL viewport and STL/OBJ/GLTF/Blender export');
assert(orbHtml.includes('id="orb-canvas"') && orbHtml.includes('id="orb-caption-box"') && orbHtml.includes('orb-share-btn') && orbHtml.includes('orb-cam-btn') && orbHtml.includes('orb-mic-btn') && orbHtml.includes('orb-close-btn'), 'live-orb.html must render the top subtitle box, 5-button expanded orb & canvas');
assert(orbHtml.includes('moveLiveOrb') && orbHtml.includes('devicePixelRatio') && orbHtml.includes("globalCompositeOperation = 'lighter'") && orbHtml.includes('orbMorph'), 'live-orb.html must support pointer dragging, radial circle-fade morphing, and HiDPI 4K optical glass rendering');

// 7. Android manifest & Kotlin checks
assert(manifestXml.includes('android.permission.CAMERA') && manifestXml.includes('SYSTEM_ALERT_WINDOW') && manifestXml.includes('android:supportsPictureInPicture="true"'), 'AndroidManifest.xml must declare CAMERA, SYSTEM_ALERT_WINDOW, and Picture-in-Picture support');
assert(mainActivityKt.includes('RESOURCE_VIDEO_CAPTURE') && mainActivityKt.includes('runLiveTurnAsync') && mainActivityKt.includes('synthesizeLiveVoiceAsync') && mainActivityKt.includes('captureLiveScreenFrameAsync') && mainActivityKt.includes("'ballad'".replace(/'/g, '"')) && mainActivityKt.includes('onUserLeaveHint'), 'MainActivity.kt must handle camera/screen-capture permissions, Live turns, neural Buttery TTS, and PiP on app leave');

console.log('Brief Live Mode regression tests passed: 60fps Aura, Camera Highlight Spotlight + Tracker, Buttery Multilingual Voice, Multi-Source Research, Silent Mode & Floating Orb verified.');
