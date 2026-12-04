'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const appHtml = fs.readFileSync(path.join(root, 'app.html'), 'utf8');
const geminiJs = fs.readFileSync(path.join(root, 'src/main/gemini.js'), 'utf8');
const mainJs = fs.readFileSync(path.join(root, 'src/main/main.js'), 'utf8');
const screenJs = fs.readFileSync(path.join(root, 'src/main/screen.js'), 'utf8');
const toolsJs = fs.readFileSync(path.join(root, 'src/main/tools.js'), 'utf8');
const winputPs1 = fs.readFileSync(path.join(root, 'src/main/native/winput.ps1'), 'utf8');
const providerModelsKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/brief/desktop/ProviderModels.kt'), 'utf8');
const briefAiClientKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/brief/desktop/BriefAiClient.kt'), 'utf8');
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

// 1. Gemini 4 Carbon 404 fix & live model auto-discovery
assert(!geminiJs.includes('gemini-2.0-flash'), 'gemini.js must not reference retired gemini-2.0-flash');
assert(!mainJs.includes('gemini-2.0-flash'), 'main.js must not reference retired gemini-2.0-flash');
assert(!providerModelsKt.includes('gemini-2.0-flash'), 'ProviderModels.kt must not reference retired gemini-2.0-flash');
assert(geminiJs.includes('ensureLiveModelsDiscovered'), 'gemini.js must auto-discover live models on active keys');
assert(briefAiClientKt.includes('discoveredGeminiModels'), 'BriefAiClient.kt must support live Gemini model discovery');

// 2. Circle & button click precision
assert(screenJs.includes('originPhys.x + Math.round((cx / scale) * d.bounds.width * sf)'), 'screen.js mapPoint must map directly against physical originPhys without DIP pre-rounding drift');
assert(winputPs1.includes('FindVisualShapeCenter'), 'winput.ps1 must define FindVisualShapeCenter');
assert(winputPs1.includes('$nx1') && winputPs1.includes('$nx2'), 'winput.ps1 CaptureRegionBase64 must label global coordinates');
assert(toolsJs.includes('findShapeCenter') && toolsJs.includes('prefer_shape_center'), 'tools.js must support visual shape centroid snapping');

// 3. Live voice close-mic anti-clipping & top transcript placement
const wavCtx = {
  btoa: (bin) => Buffer.from(bin, 'binary').toString('base64'),
  MAX_VOICE_BUFFER_SECONDS: 45,
  Float32Array,
  Int16Array,
  Uint8Array,
  ArrayBuffer,
  DataView,
  Math,
  Number,
  String,
  Error
};
vm.createContext(wavCtx);
vm.runInContext(extractFunction(appHtml, 'encodeFloat32ToWavBase64'), wavCtx, { filename: 'app.html:encodeFloat32ToWavBase64' });
const hotSamples = new Float32Array(8000);
for (let i = 0; i < hotSamples.length; i += 1) {
  hotSamples[i] = Math.sin(i * 0.2) * 3.2;
}
const wavB64 = wavCtx.encodeFloat32ToWavBase64([hotSamples], 48000);
const wavBuf = Buffer.from(wavB64, 'base64');
let maxPcmAbs = 0;
let hardClippedCount = 0;
for (let off = 44; off + 1 < wavBuf.length; off += 2) {
  const sample = wavBuf.readInt16LE(off);
  const abs = Math.abs(sample);
  if (abs > maxPcmAbs) maxPcmAbs = abs;
  if (abs === 32767) hardClippedCount += 1;
}
assert(maxPcmAbs < 32767 && maxPcmAbs > 20000, `Soft-limited WAV peak must stay strong without hard clipping (got ${maxPcmAbs})`);
assert.strictEqual(hardClippedCount, 0, 'Close/loud mic audio must not hit flat hard-clipping walls');
const liveWrapIdx = appHtml.indexOf('id="voice-memo-live-wrap"');
const controlsRowIdx = appHtml.indexOf('class="voice-memo-controls-row"');
assert(liveWrapIdx > 0 && controlsRowIdx > liveWrapIdx, '#voice-memo-live-wrap must render above .voice-memo-controls-row');
assert(appHtml.includes('order: -1;'), '.voice-memo-live-wrap CSS must pin live transcript at the top with order: -1');

// 4. OpenRouter dynamic UI morphing & crafted Bezier star animation (zero star emojis)
const morphCtx = { String, RegExp, Math, Number };
vm.createContext(morphCtx);
vm.runInContext(extractFunction(appHtml, 'resolveEffectiveUiProvider'), morphCtx, { filename: 'app.html:resolveEffectiveUiProvider' });
vm.runInContext(extractFunction(appHtml, 'buildCraftedStarSvg'), morphCtx, { filename: 'app.html:buildCraftedStarSvg' });
assert.strictEqual(morphCtx.resolveEffectiveUiProvider('openrouter', 'openai/gpt-5.4'), 'openai');
assert.strictEqual(morphCtx.resolveEffectiveUiProvider('openrouter', 'anthropic/claude-opus-4.7'), 'anthropic');
assert.strictEqual(morphCtx.resolveEffectiveUiProvider('openrouter', 'google/gemini-3.1-pro-preview'), 'gemini');
assert.strictEqual(morphCtx.resolveEffectiveUiProvider('openrouter', 'deepseek/deepseek-r1'), 'openrouter');
const starSvg = morphCtx.buildCraftedStarSvg(24, '#60a5fa', '#c084fc');
assert(starSvg.includes('<svg') && starSvg.includes('<path') && starSvg.includes('C17.4'), 'Custom morph star must be a crafted Bezier SVG path');
assert(!/[✨⭐]/u.test(starSvg), 'Crafted morph star SVG must not contain star emojis');

// 5. Chat Document Studio + 50% split pane + PDF/Download/Share
const docCtx = { String, Array, RegExp };
vm.createContext(docCtx);
vm.runInContext(extractFunction(appHtml, 'extractBriefDocsFromText'), docCtx, { filename: 'app.html:extractBriefDocsFromText' });
const parsedDoc = docCtx.extractBriefDocsFromText('Intro text\n<brief_doc title="Spec" action="create">Hello **Brief**</brief_doc>\nOutro');
assert.strictEqual(parsedDoc.docs.length, 1);
assert.strictEqual(parsedDoc.docs[0].title, 'Spec');
assert.strictEqual(parsedDoc.docs[0].action, 'create');
assert.strictEqual(parsedDoc.docs[0].content, 'Hello **Brief**');
assert(!parsedDoc.cleanChatText.includes('<brief_doc'), 'cleanChatText must strip raw <brief_doc> markup');
for (const token of ['id="doc-split-pane"', 'exportCurrentDocAsPdf', 'downloadCurrentDoc', 'shareCurrentDoc', 'createDocumentFromMessage']) {
  assert(appHtml.includes(token), `app.html must include Document Studio integration: ${token}`);
}
assert(mainJs.includes("'doc:export-pdf'") && mainJs.includes('printToPDF'), 'main.js must export documents via printToPDF');
assert(mainActivityKt.includes('exportDocumentPdfAsync'), 'MainActivity.kt must expose Android PDF export');

// 6. 125+ real SVG tech logos, custom purple photo icon, #L1-N trace & natural 4-step checklist
const badgeStart = appHtml.indexOf('const _badgeLogo =');
const traceEnd = appHtml.indexOf('function detectTechKinds(');
assert(badgeStart > 0 && traceEnd > badgeStart, 'Missing TECH_LOGO_DEFS block in app.html');
const logoCode = appHtml.slice(badgeStart, traceEnd) + '\n' + extractFunction(appHtml, 'detectTechKinds');
const logoCtx = { String, Number, Array, Map, RegExp };
vm.createContext(logoCtx);
vm.runInContext(logoCode + '\nglobalThis.__TECH_COUNT = Object.keys(TECH_LOGO_DEFS).length;', logoCtx, { filename: 'app.html:techLogos' });
assert(logoCtx.__TECH_COUNT >= 120, `Expected >= 120 crisp SVG logos in TECH_LOGO_DEFS, got ${logoCtx.__TECH_COUNT}`);
const photoSvg = logoCtx.techLogoSvg('photo', 15);
assert(photoSvg.includes('<svg') && photoSvg.includes('#c084fc'), 'Custom photo icon must render purple SVG frame');
assert.strictEqual(logoCtx.fileLogoForPath('DougPlayerController.cs').kind, 'csharp');
assert.strictEqual(logoCtx.fileLogoForPath('Power_Magnet.png').kind, 'photo');
assert.strictEqual(logoCtx.fileLogoForPath('ProjectVersion.txt').kind, 'textfile');
assert.strictEqual(logoCtx.fileLogoForPath('Assembly-CSharp.csproj').kind, 'visualstudio');
const traced = logoCtx.collectTouchedFilesFromSteps([
  { tool: 'read_file', args: { path: 'Scripts/DougPlayerController.cs' }, result: { lineCount: 379 } },
  { tool: 'read_file', args: { path: 'Sprites/Power_Magnet.png' }, result: {} }
]);
assert.strictEqual(traced[0].lineLabel, '#L1-379');
assert.strictEqual(traced[1].lineLabel, '');
assert(!appHtml.includes('📷') && !appHtml.includes('📸'), 'app.html must contain zero photo camera emojis');
assert(appHtml.includes('deriveNaturalTopicPlan'), 'app.html must include deriveNaturalTopicPlan for natural 4-step checklists');

console.log(`Docs/Logos/Morphing/Voice/Precision tests passed (${logoCtx.__TECH_COUNT} crisp SVG logos verified).`);
