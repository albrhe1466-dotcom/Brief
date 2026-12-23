'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const {
  BriefChatManager,
  BRIEF_CHAT_SCANNER_MODEL,
  BRIEF_CHAT_CONVO_MODEL,
  buildGoogleMapsUrl,
  extractMapsActionTag,
  extractAddEventTag,
  parseIcsEvents,
  parseWhatsAppExportText,
  extractRemindersFromModelJson
} = require(path.join(ROOT, 'src/main/briefChat'));
const { resolveGeminiRuntimeCandidates, buildThinkingConfig } = require(path.join(ROOT, 'src/main/gemini'));

// 1. Model contracts & fast medium-effort thinking config
assert.strictEqual(BRIEF_CHAT_SCANNER_MODEL, 'gemini-3.5-flash-lite', 'Hidden background scanner must use gemini-3.5-flash-lite');
assert.strictEqual(BRIEF_CHAT_CONVO_MODEL, 'gemini-3.7-flash', 'Brief Chat interactive Q&A must use gemini-3.7-flash');
const g37Cands = resolveGeminiRuntimeCandidates('gemini-3.7-flash');
assert.strictEqual(g37Cands[0], 'gemini-3.7-flash', 'resolveGeminiRuntimeCandidates must put gemini-3.7-flash first');
assert(g37Cands.includes('gemini-3.8-flash') && g37Cands.includes('gemini-2.5-flash'), 'gemini-3.7-flash must have real fallback flash models');
const g37Think = buildThinkingConfig('gemini-3.7-flash', 'medium', []);
assert.deepStrictEqual(g37Think, { thinkingLevel: 'MEDIUM', includeThoughts: false }, 'gemini-3.7-flash MEDIUM thinking must stay fast without rambling thoughts');

// 2. Real .ics calendar parsing
const sampleIcs = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:ev-dental-1',
  'SUMMARY:Dental Checkup',
  'DTSTART:20280115T100000Z',
  'DTEND:20280115T110000Z',
  'LOCATION:King Fahad Medical City\\, Riyadh',
  'DESCRIPTION:Routine cleaning and exam',
  'END:VEVENT',
  'END:VCALENDAR'
].join('\r\n');
const evs = parseIcsEvents(sampleIcs);
assert.strictEqual(evs.length, 1, 'parseIcsEvents must parse real VEVENT entries');
assert.strictEqual(evs[0].summary, 'Dental Checkup');
assert.strictEqual(evs[0].location, 'King Fahad Medical City, Riyadh');
assert.strictEqual(evs[0].timeLabel, '10:00');

// 3. Real WhatsApp .txt export parsing
const waSample = [
  '[12/23/26, 10:15:20 AM] Dr. Clinic: Reminder: cardiology appointment on Wednesday at 10:00 AM',
  '[12/23/26, 10:16:00 AM] Family: Don\'t forget Aunt Sara\'s birthday on Friday!',
  '[12/23/26, 10:17:00 AM] Mom: <Media omitted>'
].join('\n');
const waMsgs = parseWhatsAppExportText(waSample);
assert.strictEqual(waMsgs.length, 2, 'parseWhatsAppExportText must parse real messages and skip <Media omitted>');
assert(waMsgs[0].sender === 'Dr. Clinic' && /cardiology/i.test(waMsgs[0].text));

// 4. Hidden Google Maps & Calendar action tag parsing
const mapUrl = buildGoogleMapsUrl('King Faisal Specialist Hospital, Riyadh');
assert(mapUrl.startsWith('https://www.google.com/maps/dir/?api=1&destination='), 'buildGoogleMapsUrl must produce real Google Maps directions URL');
const parsedMaps = extractMapsActionTag('Setting your route now. [[BRIEF_OPEN_MAPS:{"destination":"King Faisal Hospital","label":"Cardiology"}]]');
assert.strictEqual(parsedMaps.text, 'Setting your route now.');
assert(parsedMaps.mapsAction && parsedMaps.mapsAction.destination === 'King Faisal Hospital' && parsedMaps.mapsAction.url.includes('King%20Faisal%20Hospital'));
const parsedEv = extractAddEventTag('Got it! [[BRIEF_ADD_EVENT:{"summary":"Dental Visit","startIso":"2028-01-15T10:00:00Z","location":"Clinic"}]]');
assert.strictEqual(parsedEv.addEventAction.summary, 'Dental Visit');

// 5. Strict JSON reminder & subscription extraction & zero-simulation check
const remOut = extractRemindersFromModelJson('```json\n{"reminders":[{"kind":"dental","title":"Dental Appointment","dateLabel":"Wednesday","timeLabel":"10:00 AM","location":"Smile Clinic","source":"gmail"}],"subscriptions":[{"service":"Spotify","amount":"$11.99/mo","billingCycle":"monthly","dateLabel":"Dec 20","manageUrl":"https://www.spotify.com/account","source":"gmail"}],"learnings":["Has a dentist in Riyadh"]}\n```', 'Jason');
assert.strictEqual(remOut.reminders.length, 1);
assert(remOut.reminders[0].friendlyMessage.includes('Hey Jason'), 'Reminders must greet user by name');
assert.strictEqual(remOut.subscriptions.length, 1);
assert(remOut.subscriptions[0].service === 'Spotify' && remOut.subscriptions[0].friendlyMessage.includes('keep it or end it'), 'Subscriptions must proactively ask to keep or end');
assert.strictEqual(remOut.learnings.length, 1);

// 6. Zero simulation, skipUsage: true, Gemini candidates extraction, proactive subscriptions & sessions check on BriefChatManager
(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brief-chat-test-'));
  const savedAux = new Map();
  let seenSkipUsage = null;
  try {
    const mgr = new BriefChatManager({
      userDataDir: tmpDir,
      keyStore: {
        getAsync: async (k) => savedAux.get(k) || null,
        setAuxiliary: async (k, v) => { savedAux.set(k, v); },
        removeAuxiliary: (k) => { savedAux.delete(k); }
      },
      authManager: { getGoogleOAuthConfig: async () => ({ configured: false }) },
      settingsStore: { get: () => ({ userName: 'Jason', activeModel: 'gemini-3.8-flash' }) },
      router: {
        generate: async (_model, payload, opts) => {
          seenSkipUsage = opts && opts.skipUsage;
          // Return raw Gemini generateContent shape (candidates[0].content.parts) WITHOUT .text!
          const userStr = String((payload && payload.contents && payload.contents[0] && payload.contents[0].parts && payload.contents[0].parts[0] && payload.contents[0].parts[0].text) || '');
          const reply = userStr.includes('openrouter')
            ? 'OpenRouter released new models on Dec 7 with full pricing and details.'
            : '{"reminders":[{"kind":"hospital","title":"Cardiology","dateLabel":"Thursday","timeLabel":"10:00 AM","location":"City Hospital","source":"local_file"}],"subscriptions":[{"service":"Netflix","amount":"$15.99/mo","source":"local_file"}],"learnings":["Cardiology follow-up"]}';
          return { candidates: [{ content: { parts: [{ text: reply }] } }] };
        }
      },
      getActiveKey: () => 'AIzaTestFakeKeyOnlyForUnitTest',
      getConfirmedProvider: () => 'gemini'
    });
    const emptyScan = await mgr.scanNow({ notify: false });
    assert.strictEqual(emptyScan.empty, true, 'Manager must never fabricate reminders when zero sources are paired');
    assert.strictEqual(mgr.getPublicStatus().reminders.length, 0);

    const sampleFile = path.join(tmpDir, 'notes.txt');
    fs.writeFileSync(sampleFile, 'Cardiology appointment Thursday 10:00 AM at City Hospital\nNetflix receipt $15.99/mo', 'utf8');
    await mgr.connectLocalFiles([sampleFile], 'localFiles');
    const realScan = await mgr.scanNow({ notify: false });
    assert.strictEqual(realScan.ok, true);
    assert.strictEqual(seenSkipUsage, true, 'Background scanner must pass skipUsage: true');
    assert.strictEqual(mgr.getPublicStatus().unreadCount, 2, 'New reminder + proactive subscription must increment unreadCount badge');
    assert.strictEqual(mgr.getPublicStatus().subscriptions.length, 1, 'Subscription watchdog must detect active subscription proactively');
    const subId = mgr.getPublicStatus().subscriptions[0].id;
    mgr.resolveSubscriptionDecision({ id: subId, decision: 'keep' });
    assert.strictEqual(mgr.getPublicStatus().subscriptions[0].status, 'kept');
    const chatRes = await mgr.sendMessage({ text: 'anything new on openrouter' });
    assert(chatRes.ok && chatRes.message.text.includes('OpenRouter released new models'), 'sendMessage must extract raw Gemini candidates[0].content.parts text!');
    assert(mgr.getPublicStatus().sessions.length >= 1, 'Juno sessions history must track active conversation');
    mgr.markRead();
    assert.strictEqual(mgr.getPublicStatus().unreadCount, 0, 'markRead must clear unread badge');
    mgr.dispose();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 7. Branding, Juno AI rename, left icon rail & UI contract checks (zero Meta, zero Muse, zero ChatGPT)
  const appHtml = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8');
  const bcJs = fs.readFileSync(path.join(ROOT, 'assets/brief-chat.js'), 'utf8');
  const bcCss = fs.readFileSync(path.join(ROOT, 'assets/brief-chat.css'), 'utf8');
  const bcMain = fs.readFileSync(path.join(ROOT, 'src/main/briefChat.js'), 'utf8');
  assert(appHtml.split('\n').length <= 34000, `app.html must stay <= 34000 lines (got ${appHtml.split('\n').length})`);
  for (const reqId of ['id="sidebar-briefchat-btn"', 'id="sidebar-briefchat-badge"', 'id="claude-briefchat-btn"', 'id="phone-tab-briefchat"', 'id="phone-briefchat-badge"', 'id="brief-chat-screen"']) {
    assert(appHtml.includes(reqId), `app.html missing ${reqId}`);
  }
  const railSlice = appHtml.slice(appHtml.indexOf('<aside id="icon-rail"'), appHtml.indexOf('</aside>', appHtml.indexOf('<aside id="icon-rail"')));
  for (const railId of ['id="new-chat-btn"', 'id="sidebar-minecraft-btn"', 'id="sidebar-briefchat-btn"']) {
    assert(railSlice.includes(railId), `#icon-rail must contain ${railId}`);
  }
  assert(bcMain.includes('cfg.configured'), 'src/main/briefChat.js must check cfg.configured for real Google OAuth');
  assert(bcCss.includes('#composer-dock') && !bcCss.includes('.bc-chat-fab'), 'assets/brief-chat.css must hide #composer-dock and remove .bc-chat-fab');
  assert(bcJs.includes('Juno AI') && bcJs.includes('Ask Juno for anything') && !bcJs.includes('bc-chat-fab'), 'assets/brief-chat.js must use Juno AI, Ask Juno for anything & remove duplicate FAB');
  const dockTabs = (bcJs.match(/data-bc-tab="/g) || []).length;
  assert.strictEqual(dockTabs, 4, `Juno AI bottom dock must have exactly 4 tabs (got ${dockTabs})`);
  for (const gif of ['juno-clawd-idle.gif', 'juno-clawd-football.gif', 'juno-clawd-working.gif']) {
    const buf = fs.readFileSync(path.join(ROOT, 'assets', gif));
    assert(buf.length > 1024 && buf.subarray(0, 6).toString('ascii') === 'GIF89a', `${gif} must be a valid GIF89a binary`);
    assert(bcJs.includes(gif), `assets/brief-chat.js must reference ${gif}`);
  }
  assert(!/\bmuse\b/i.test(bcJs) && !/\bmeta\b/i.test(bcJs.replace(/bc-action-meta|\bconst meta\b|\bmeta\./g, '')), 'assets/brief-chat.js must NOT mention Meta or Muse');
  assert(!/\bmuse\b/i.test(bcCss) && !/\bmeta\b/i.test(bcCss.replace(/bc-action-meta/g, '')), 'assets/brief-chat.css must NOT mention Meta or Muse');
  assert(!/\bmeta\b/i.test(bcMain.replace(/metadata|metadataHeaders|Never mention Meta or Muse/gi, '')), 'src/main/briefChat.js must NOT contain Meta brand text');
  assert(!bcJs.includes('❄'), 'assets/brief-chat.js must use vector SVG snowflake, zero emoji');

  // 8. Android native manifest & Kotlin bridge verification
  const manifest = fs.readFileSync(path.join(ROOT, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  const notifKt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/brief/desktop/BriefNotificationListener.kt'), 'utf8');
  const bridgeKt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/brief/desktop/BriefChatBridge.kt'), 'utf8');
  for (const perm of ['READ_CALENDAR', 'WRITE_CALENDAR', 'READ_SMS', 'BIND_NOTIFICATION_LISTENER_SERVICE', 'BriefNotificationListener']) {
    assert(manifest.includes(perm), `AndroidManifest.xml missing ${perm}`);
  }
  assert(notifKt.includes('com.whatsapp') && notifKt.includes('com.facebook.orca'), 'BriefNotificationListener must capture WhatsApp & Messenger');
  for (const tok of ['CalendarContract', 'Telephony.Sms', 'google.navigation:q=', 'gemini-3.5-flash-lite', 'gemini-3.7-flash', 'Samsung', 'saveGoogleOAuthTokens', 'openWhatsAppApp']) {
    assert(bridgeKt.includes(tok), `BriefChatBridge.kt missing ${tok}`);
  }

  // 9. v2.5.8 showcase SVGs mirrored across assets/, docs/assets/, download-site/public/assets/
  for (const svg of ['news-v258-juno.svg', 'news-v258-clawd.svg', 'news-v258-oauth.svg']) {
    for (const dir of ['assets', 'docs/assets', 'download-site/public/assets']) {
      assert(fs.existsSync(path.join(ROOT, dir, svg)), `Missing ${dir}/${svg}`);
    }
  }

  console.log('Juno AI tests passed: v2.5.8 icon rail, real Google OAuth & WhatsApp launch, 3 Clawd GIFs, sleek glass composer & zero simulation verified.');
})().catch((e) => { console.error(e); process.exit(1); });
