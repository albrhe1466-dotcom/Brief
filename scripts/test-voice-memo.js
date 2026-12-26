'use strict';

// Focused regression tests for the browser-side voice transcript reducer.
// These run without Electron or a microphone, so CI can prove that interim and
// final recognizer callbacks cannot duplicate or discard the last spoken words.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const appHtml = fs.readFileSync(path.join(root, 'app.html'), 'utf8');
const androidSource = fs.readFileSync(path.join(root, 'android', 'app', 'src', 'main', 'java', 'com', 'brief', 'desktop', 'MainActivity.kt'), 'utf8');
const systemPrompt = fs.readFileSync(path.join(root, 'src', 'main', 'systemPrompt.js'), 'utf8');
const agentSource = fs.readFileSync(path.join(root, 'src', 'main', 'agent.js'), 'utf8');
const { ProviderRouter } = require('../src/main/providers');

function extractFunction(source, name) {
  const marker = `function ${name}(`;
  const start = source.indexOf(marker);
  assert(start >= 0, `Missing ${name} in app.html`);
  const endMarker = '\n      function ';
  const nextFn = source.indexOf(endMarker, start + marker.length);
  const candidate = (nextFn > start ? source.slice(start, nextFn) : source.slice(start)).trimEnd();
  // Trim trailing comments between functions if any
  const lines = candidate.split(/\r?\n/);
  while (lines.length && /^\s*(?:\/\/|\/\*|\*)/.test(lines[lines.length - 1])) {
    lines.pop();
  }
  const fnCode = lines.join('\n');
  new vm.Script(fnCode);
  return fnCode;
}

const context = {
  escapeHtml: (v) => String(v || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
  detectTechKinds: () => [],
  techLogoSvg: () => '',
  VoiceMemoState: {
    webSpeechFinal: '', webSpeechInterim: '', liveServerText: '', liveCurrentSegmentText: '',
    liveSegmentStartSample: 0, liveSegmentId: 0, liveInFlightCount: 0, liveReqSeq: 0, lastAppliedSeq: 0,
    renderedWordTokens: [], lastSpeechVoiceMs: 0, lastNativeSpeechMs: 0,
    pcmChunks: [], pcmSampleCount: 0, pcmTotalSamples: 0, sampleRate: 10
  }
};
vm.createContext(context);
vm.runInContext('const MAX_VOICE_BUFFER_SECONDS = 45; const MATH_SYMBOL_MAP = { times: "×", div: "÷", pm: "±", leq: "≤", geq: "≥", neq: "≠", pi: "π" }; const MATH_UPRIGHT_FNS = new Set(["sin","cos","tan","log","ln"]);', context);
for (const name of ['usageTierOf', 'effortLabelForTier', 'modelSupportsUltraEffort', 'getEffortStopsForModel', 'readBraceGroup', 'renderMathTokens', 'renderMathLatexToHtml', 'looksLikeRealInlineMath', 'renderInlineMarkdown', 'normalizeVoiceTranscript', 'mergeVoiceTranscript', 'commitVoiceFinalText', 'getCombinedLiveMemoText', 'appendVoicePcmChunk', 'getRecentVoicePcmSnapshot', 'getVoicePcmSliceFromSample', 'encodeFloat32ToWavBase64']) {
  vm.runInContext(extractFunction(appHtml, name), context, { filename: `app.html:${name}` });
}

// Verify built-in academic serif LaTeX math renderer (eliminates raw $ money signs!)
const mathInlineOut = context.renderInlineMarkdown('First subtract $3x$ from $-12 + 5 = -7$');
assert(!mathInlineOut.includes('$'), 'Inline math must never leak raw dollar signs');
assert(mathInlineOut.includes('class="math-inline"') && mathInlineOut.includes('<var class="math-var">x</var>') && mathInlineOut.includes('−12'), 'Inline math must italicize variables and render typographic minus');
const mathFracOut = context.renderInlineMarkdown('$$x = \\frac{15}{5}$$');
assert(!mathFracOut.includes('$') && mathFracOut.includes('class="math-frac"') && mathFracOut.includes('math-frac-num') && mathFracOut.includes('15'), 'Fractions must render as real vertical stacked fractions');
assert(appHtml.includes('attach-photo-card') && appHtml.includes('msg-photo-card') && appHtml.includes("document.addEventListener('paste'"), 'Real photo thumbnails and Ctrl+V paste must be active');
assert(appHtml.includes('brief_auto_news_shown') && /\.voice-memo-live-wrap\.is-empty\s*\{\s*display:\s*none\s*!important;/.test(appHtml) && appHtml.includes('voiceWordSpringPop'), 'One-time news guard, hidden empty voice box, and spring word pop-in must be active');

function makeClassList(initial = []) {
  const values = new Set(initial);
  return {
    add: (...names) => names.forEach((name) => values.add(name)),
    remove: (...names) => names.forEach((name) => values.delete(name)),
    toggle: (name, force) => {
      const add = force === undefined ? !values.has(name) : !!force;
      if (add) values.add(name); else values.delete(name);
      return add;
    },
    contains: (name) => values.has(name)
  };
}

const transcriptElement = { textContent: '', classList: makeClassList(['is-empty']) };
const transcriptWrap = { scrollTop: 0, scrollHeight: 88, classList: makeClassList() };
context.DOM = { composerInput: { value: '' } };
context.$ = (id) => id === 'voice-memo-live-text' ? transcriptElement : id === 'voice-memo-live-wrap' ? transcriptWrap : null;
vm.runInContext(extractFunction(appHtml, 'renderVoiceMemoLiveText'), context, { filename: 'app.html:renderVoiceMemoLiveText' });
context.renderVoiceMemoLiveText();
assert.strictEqual(transcriptElement.textContent, '', 'The transcript must not invent placeholder words before recognition begins');
assert(transcriptWrap.classList.contains('is-empty'), 'The memo panel must remain clean before transcript text arrives');
assert(!appHtml.includes('voice-memo-empty-wave') && !/Listening[.…]*\s*speak clearly/i.test(appHtml), 'No Listening filler or extra inner waveform may clutter the live transcript box');
context.VoiceMemoState.webSpeechInterim = 'These are my live words';
context.renderVoiceMemoLiveText();
assert.strictEqual(transcriptElement.textContent, 'These are my live words', 'Interim speech must render immediately in the transcript panel');
assert(!transcriptElement.classList.contains('is-empty') && !transcriptWrap.classList.contains('is-empty'), 'Transcript container must mark active speech as non-empty');

// Verify Select effort naming, Fast-vs-Balanced/Strong/Challenger Ultra gating, and Forever Rainbow + Moving Dots UI!
assert.strictEqual(context.effortLabelForTier('low'), 'Light', 'Low tier must be renamed to Light in Select effort');
assert.strictEqual(context.effortLabelForTier('extra'), 'Extra High');
assert.strictEqual(context.effortLabelForTier('ultra'), 'Ultra');
assert.deepStrictEqual(Array.from(context.getEffortStopsForModel('gpt-6-luna')), ['low', 'medium', 'high', 'extra'], 'Fast GPT-6 Luna must cap at Extra High (100% full bar)');
assert.deepStrictEqual(Array.from(context.getEffortStopsForModel('gemini-3.5-flash-lite')), ['low', 'medium', 'high', 'extra'], 'Fast Gemini 3.5 Flash-Lite must cap at Extra High');
assert.deepStrictEqual(Array.from(context.getEffortStopsForModel('claude-haiku-5-5')), ['low', 'medium', 'high', 'extra'], 'Fast Claude Haiku 5.5 must cap at Extra High');
assert.deepStrictEqual(Array.from(context.getEffortStopsForModel('gpt-6.1-terra')), ['low', 'medium', 'high', 'extra', 'ultra'], 'Balanced GPT-6.1 Terra must unlock Ultra');
assert.deepStrictEqual(Array.from(context.getEffortStopsForModel('gemini-4-carbon')), ['low', 'medium', 'high', 'extra', 'ultra'], 'Flagship Gemini 4 Carbon must unlock Ultra');
assert.deepStrictEqual(Array.from(context.getEffortStopsForModel('claude-fable-5-2')), ['low', 'medium', 'high', 'extra', 'ultra'], 'Challenger Claude Fable 5.2 must unlock Ultra');
assert(appHtml.includes('effort-analog-track') && appHtml.includes('is-ultra-rainbow') && appHtml.includes('effort-rainbow-dots') && appHtml.includes('effortModelsExpand'), 'Select effort must include analog slider, Ultra forever rainbow + moving dots, and expanding model view');

// A partial result and the matching final result must render exactly once.
context.commitVoiceFinalText('hello world');
context.VoiceMemoState.webSpeechInterim = 'world';
assert.strictEqual(context.getCombinedLiveMemoText(), 'hello world');
context.commitVoiceFinalText('world');
assert.strictEqual(context.getCombinedLiveMemoText(), 'hello world');

// Engines may resend all prior text; the newer full transcript must replace it.
context.VoiceMemoState.webSpeechFinal = 'hello world';
context.commitVoiceFinalText('hello world again');
assert.strictEqual(context.getCombinedLiveMemoText(), 'hello world again');

// Overlapping recognizer chunks preserve the new word while avoiding a duplicate.
context.VoiceMemoState.webSpeechFinal = 'one two three';
context.commitVoiceFinalText('three four');
assert.strictEqual(context.getCombinedLiveMemoText(), 'one two three four');

// Continuous dictation retains transcript indefinitely while audio stays bounded.
context.appendVoicePcmChunk(new Float32Array(400).fill(1));
context.appendVoicePcmChunk(new Float32Array(200).fill(2));
assert.strictEqual(context.VoiceMemoState.pcmSampleCount, 450, 'PCM history must be capped at 45 seconds');
assert.strictEqual(context.VoiceMemoState.pcmTotalSamples, 600, 'Total captured samples must remain monotonic after trimming');
const latestSamples = context.getRecentVoicePcmSnapshot(10).reduce((n, chunk) => n + chunk.length, 0);
assert.strictEqual(latestSamples, 100, 'Live transcription snapshots must stay within their requested window');
assert.throws(() => context.encodeFloat32ToWavBase64([new Float32Array(451)], 10), /safe size/, 'Oversized audio must fail with a controlled error before allocating a typed array');

// Live speech is not subject to the audio fallback buffer's size limit.
const longTranscript = Array.from({ length: 260 }, (_, i) => `word${i}`).join(' ');
context.VoiceMemoState.webSpeechFinal = '';
context.VoiceMemoState.webSpeechInterim = '';
context.commitVoiceFinalText(longTranscript);
assert.strictEqual(context.getCombinedLiveMemoText().split(/\s+/).length, 260, 'Long live transcripts must not be truncated to a fixed word count');

assert(appHtml.includes('waitForNativeVoiceFinal(1800)'), 'Android final-result wait must replace the former fixed 420 ms delay');
assert(appHtml.includes('}, 340);') && appHtml.includes('reqSeq > (VoiceMemoState.lastAppliedSeq || 0)'), 'Desktop pipelined sub-second live speech loop must stream ordered segments every 340ms');
assert(appHtml.includes('getVoicePcmSliceFromSample(VoiceMemoState.liveSegmentStartSample'), 'Locked spoken phrases must never be re-sent or repeated');
assert(appHtml.includes('const pushIntervalMs = 64;'), 'Memo waveform must use the slightly faster 64 ms tape cadence');
assert(appHtml.includes('voiceSurfaceExpand'), 'Voice memo must expand from the normal composer into the larger live speech surface');
assert(appHtml.includes('animateVoiceMemoToComposer'), 'Final dictation must visibly become a solid transcript before returning to the normal composer');
assert(appHtml.includes('voiceSurfaceCollapse') && appHtml.includes('voiceMemoCollapse'), 'Closing dictation must animate the live words back into the text composer');
assert(appHtml.includes('.composer-capsule.is-closing-memo #composer-input') && appHtml.includes('.composer-capsule.is-closing-memo .composer-bottom-bar'), 'The reverse animation must crossfade the normal composer back in while the voice surface closes');
assert(appHtml.includes('const spoken = getCombinedLiveMemoText();') && appHtml.includes('insertTranscribedVoiceText(spoken);'), 'Closing dictation with X must preserve recognized words in the regular composer');
assert(appHtml.includes('opacity: 0.6;'), 'Live voice words must remain readable at the requested 60% fade');
assert(!appHtml.includes('Listening… speak clearly') && !appHtml.includes('Converting speech to text…'), 'The voice surface must show spoken words without listening or converting placeholder copy');
assert(!appHtml.includes('voice-memo-status'), 'The voice transcript panel must not show a separate listening status line');
assert(!appHtml.includes("DOM.composerStatusHint.textContent = st.stepText"), 'The generic running/thinking status must not be shown in the composer header');
assert(appHtml.includes('mouse-work-guard'), 'The old top-right running status must be replaced with the mouse-movement guard');
assert(!appHtml.includes('task-running-pill'), 'The old top-right task-running pill must not remain in the interface');
assert(appHtml.includes('}, 7000);'), 'Mouse-movement notice must remain visible for seven seconds');
assert(appHtml.includes("onWorkMouseMove(() => showMouseWorkGuard())"), 'The warning must react to desktop pointer movement while the app is minimized');
const mainSource = fs.readFileSync(path.join(root, 'src', 'main', 'main.js'), 'utf8');
assert(mainSource.includes('syncMouseWorkGuardTracking') && mainSource.includes('screen.getCursorScreenPoint()'), 'Desktop Work mode must detect mouse movement outside the Brief window');
assert(androidSource.includes('transientRetryCount < 4'), 'Android must retry transient recognizer failures');
assert(androidSource.includes('ERROR_NETWORK_TIMEOUT'), 'Android network timeouts must be handled as retryable');
assert(androidSource.includes('voiceMemoCycle'), 'Late recognizer callbacks must be isolated per dictation cycle');
assert(androidSource.includes('RecognizerIntent.EXTRA_LANGUAGE, speechLanguage'), 'Android recognition must use Brief’s app language instead of the device locale');
assert(appHtml.includes('rec.lang = rawLang'), 'Desktop recognition must use Brief’s app language');
assert(appHtml.includes('VoiceMemoState.webSpeechRec !== rec'), 'Continuous desktop recognition must safely restart after a recognition cycle ends');
assert(appHtml.includes('await waitForDesktopVoiceFinal(700)'), 'Desktop dictation must briefly collect final recognizer words before closing');
assert(systemPrompt.includes('SEARCH WHEN GENUINELY UNCERTAIN'), 'Unknown people/topics must trigger a search instead of a guess');
assert(systemPrompt.includes('EXPLAIN CAUSES CLEARLY'), 'Chat answers must explain causes and distinguish verified facts from possibilities');
assert(agentSource.includes('? 180000'), 'Ultra Chat requests must receive a deep 180s reasoning timeout so answers never cut off');
assert(agentSource.includes('Math.min(8000, Math.max(1200, retryMs'), 'Busy-provider retries must not leave Chat waiting for an excessive backoff');

// Verify key selection still routes Chat to each of the four supported providers.
const providerRouter = new ProviderRouter(() => '', () => 'gemini');
for (const [key, expected] of [
  ['AIzaTestKey', 'gemini'],
  ['sk-test-openai', 'openai'],
  ['sk-ant-test-key', 'anthropic'],
  ['sk-or-test-key', 'openrouter']
]) {
  assert.strictEqual(providerRouter.activeProvider(key), expected, `${expected} key must route to its provider`);
  assert(providerRouter.clientFor(expected), `${expected} client must be registered`);
}

console.log('Voice memo regression tests passed: transcript merging, bounded endless recording, language selection, continuous recognizer recovery, expanded live voice UI, and mouse-movement guard.');
