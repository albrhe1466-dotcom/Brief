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

function extractFunction(source, name) {
  const marker = `function ${name}(`;
  const start = source.indexOf(marker);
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

const context = {
  VoiceMemoState: { webSpeechFinal: '', webSpeechInterim: '', liveServerText: '' }
};
vm.createContext(context);
for (const name of ['normalizeVoiceTranscript', 'mergeVoiceTranscript', 'commitVoiceFinalText', 'getCombinedLiveMemoText']) {
  vm.runInContext(extractFunction(appHtml, name), context, { filename: `app.html:${name}` });
}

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

assert(appHtml.includes('waitForNativeVoiceFinal(1800)'), 'Android final-result wait must replace the former fixed 420 ms delay');
assert(appHtml.includes('}, 1100);'), 'Desktop fallback must refresh live previews faster than the former 2.6 s loop');
assert(appHtml.includes('const pushIntervalMs = 64;'), 'Memo waveform must use the slightly faster 64 ms tape cadence');
assert(androidSource.includes('transientRetryCount < 4'), 'Android must retry transient recognizer failures');
assert(androidSource.includes('ERROR_NETWORK_TIMEOUT'), 'Android network timeouts must be handled as retryable');
assert(androidSource.includes('voiceMemoCycle'), 'Late recognizer callbacks must be isolated per dictation cycle');
assert(systemPrompt.includes('SEARCH WHEN GENUINELY UNCERTAIN'), 'Unknown people/topics must trigger a search instead of a guess');

console.log('Voice memo regression tests passed: final-word wait, overlap de-duplication, retries, live cadence, and uncertainty search rule.');
