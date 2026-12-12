# Brief AI Changelog

All notable official releases of **Brief AI** by **ALBRHE1466** (`https://github.com/albrhe1466-dotcom/Brief`, `#TEAMBRIEF`).

## v2.3.3 (Build 264) — 2026-12-12
- **Fast Live Mode Voice, 3-Dot Work Aura & Claude Georgia Serif:** Stops muting `STREAM_MUSIC` during Android SpeechRecognizer listening so Brief's Live voice is always audible; cuts Android speech commit latency and eliminates 404 model hops; captures live Android frames for Live highlighting; activates a clean minimal 3-dot aura with spoken narration (`Opening…`, `Searching…`) during Live Work; applies Georgia serif to Claude Live replies while keeping user messages clean sans-serif.
- **Auto-Detect Any Spoken Language:** Defaults Voice Memo and Live Mode recognition to `auto` (supporting Arabic, English, Turkish, Spanish, Portuguese, French, German, Hindi, and more via Android 13+ language detection and Whisper/Gemini auto-detection).
- **Phone-Only 4-Tab Mobile UI, Ghost Incognito & Instant Drawer Auto-Close:** Adds phone-only bottom tabs (**Artifacts** card gallery, **Brief Code**, **Projects** with `New project +`, and **Chats**), **Incognito Mode** (Ghost toggle, not saved to History), unified Search across Chats/Projects/Artifacts, and automatic phone sidebar close when tapping Settings or any item.
- **Verified Android Direct Typing & Offline Auto-Reconnect:** Scans all windows for genuine `EditText` focus, verifies typed text actually landed (`ACTION_SET_TEXT` / `ACTION_PASTE` + `ACTION_IME_ENTER`), monitors real Wi-Fi / Mobile Data connectivity (`ConnectivityManager`), and auto-reconnects across multiple attempts during Chat, Search, Work, and Coding.
- **Real MCP Bridge & Word Slide-Fade Animations:** Supports Windows `npx`/`uvx` stdio spawning, LSP Content-Length + JSON-RPC framing, Streamable HTTP + SSE transport auto-detection, real local JSON-RPC 2.0 HTTP Bridge (`/mcp`, `/mcp/call`), Android HTTP MCP pairing, and combined slide-in + fade-in word reveal animations.

## v2.3.2 (Build 263) — 2026-12-11
- **Brief's Own Android Mic:** Silenced Android Google SpeechRecognizer system chimes while preserving Brief's live RMS visuals.
- **Android Agent Types Directly Like Desktop:** Blocked on-screen letter-key tapping and filtered IME letter nodes from Accessibility maps.
- **Sleek Fade & Slide Animations + Security Hardening:** Added fluid modal/view/message transitions, hardened Android WebView and Electron sandboxing, and expanded API secret redaction.

## v2.3.1 (Build 262) — 2026-12-09
- **Brief Artifacts Studio:** Live sandboxed HTML/Code preview with Red/Yellow/Green console logs and 1-click **Fix with Brief**, Docs, Interactive Projector Slides, and Infinite Canvas Design with pan/zoom camera.
- **Read Aloud Button & Zero DuckDuckGo:** Added speaker button between Copy and Like; replaced remaining DuckDuckGo search emitters with Bing, Wikipedia, and Google News RSS.
