# Brief AI Changelog

All notable official releases of **Brief AI** by **ALBRHE1466** (`https://github.com/albrhe1466-dotcom/Brief`).

## v2.3.2 (Build 263) — 2026-12-11
- **Brief's Own Android Mic:** Silences Android Google SpeechRecognizer system chimes during Chat, Voice Memo, Live, and Live Work listening while preserving Brief's live RMS wave & animations.
- **Android Agent Types Directly Like Desktop:** Defaults Android Work/Live typing to direct keyboard injection, blocks on-screen letter-key poking (leaving only Enter/Search/Go/Send), excludes IME letter keys from Accessibility snapshots, and nudges `type_text` whenever an input is focused.
- **Sleek Fade & Slide Animations:** Adds `briefFadeSlideIn` / `briefFadeSlideOut` transitions across modals, popovers, views, sidebar rows, toasts, message rows, staggered action buttons, button active press scaling, and pill sheen (`prefers-reduced-motion` respected).
- **Major Security Upgrade:** Hardens Android WebView (`safeBrowsingEnabled`, geolocation disabled, `javaScriptCanOpenWindowsAutomatically = false`, `setSupportMultipleWindows(false)`), enforces `web-contents-created` popup & `<webview>` denial and isolated print windows in Electron, and expands API key/bearer secret redaction.
- **AI & Search Discoverability:** Updates `README.md`, `CHANGELOG.md`, `llms.txt`, and website meta tags for `v2.3.2`.

## v2.3.1 (Build 262) — 2026-12-09
- **Brief Artifacts Studio:** Live sandboxed HTML/Code preview with Red/Yellow/Green console logs and 1-click **Fix with Brief**, multi-tab Desktop Studio with **Outputs / Make something new** hub (**Docs**, **Projector Slides**, **Canvas Design** with pan/zoom camera, and **Ask Brief**), and clean interactive viewer on Android.
- **Read Aloud Button:** Speaker button between Copy and Like on assistant replies triggered by click, hover dwell, or long-press.
- **Zero DuckDuckGo & Chat vs Work Separation:** Replaced remaining DuckDuckGo emitters with Bing, Wikipedia, and Google News RSS; kept Chat focused on background research and creation.
- **Voice & Windows Live Mic Fixes:** Multi-voice neural fallbacks and improved Windows Live VAD/WebSpeech commit timing.

## v2.3.0 (Build 261) — 2026-12-08
- **Instant New UI Launch:** Eliminated the 3-second startup old-UI flash across Windows, Linux, and Android.
- **Futuristic Live Mode & Endless Voices:** Caption-free cosmic aura Live view, fixed Android Live mic RMS timing, removed ElevenLabs, and upgraded encrypted vault backups.
