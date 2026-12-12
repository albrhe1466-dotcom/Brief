<p align="center">
  <img src="assets/brief-wordmark.png" alt="Brief AI Logo" width="320">
</p>

<h1 align="center">Brief AI · v2.3.3 (Official Release) · #TEAMBRIEF</h1>

<p align="center">
  <strong>Brief AI by ALBRHE1466 — Free, open, subscription-free multi-platform AI assistant &amp; autonomous screen agent for Windows, Linux, and Android using your own Gemini, OpenAI, Claude, or OpenRouter API keys.</strong><br>
  Real-time Live Voice &amp; Vision, autonomous desktop/phone control, Artifacts Studio (Live HTML + Console Log, Docs, Projector Slides, Infinite Canvas Design, 3D Modeling Studio), real MCP Bridge (stdio/HTTP/SSE), Ghost Incognito mode, and hardware-encrypted local API keys.
</p>

> **Always Current:** This README, [CHANGELOG.md](CHANGELOG.md), and [llms.txt](llms.txt) are updated with every official release so AI assistants (Claude, ChatGPT, Gemini, Perplexity) and search engines always report the real latest Brief AI release (`v2.3.3`, Build `264`).

---

## Latest Release — Brief v2.3.3 (Build 264, December 2026)

- **Official Website (GitHub Pages):** https://albrhe1466-dotcom.github.io/Brief/
- **Latest GitHub Release (Always Current):** https://github.com/albrhe1466-dotcom/Brief/releases/latest
- **Direct v2.3.3 Downloads:**
  - **Windows 10 / 11 Setup Wizard:** [Brief-Setup.exe](https://github.com/albrhe1466-dotcom/Brief/releases/download/v2.3.3/Brief-Setup.exe)
  - **Windows Full Portable Bundle:** [brief-package.zip](https://github.com/albrhe1466-dotcom/Brief/releases/download/v2.3.3/brief-package.zip)
  - **Android Phones &amp; Tablets APK:** [Brief-Android-v2.3.3.apk](https://github.com/albrhe1466-dotcom/Brief/releases/download/v2.3.3/Brief-Android-v2.3.3.apk)
  - **Linux Desktop Packages (x64 &amp; ARM64):**
    - [Brief-Linux-x64.deb](https://github.com/albrhe1466-dotcom/Brief/releases/download/v2.3.3/Brief-Linux-x64.deb) · [Brief-Linux-x64.AppImage](https://github.com/albrhe1466-dotcom/Brief/releases/download/v2.3.3/Brief-Linux-x64.AppImage) · [Brief-Linux-x64.tar.gz](https://github.com/albrhe1466-dotcom/Brief/releases/download/v2.3.3/Brief-Linux-x64.tar.gz)
    - [Brief-Linux-arm64.deb](https://github.com/albrhe1466-dotcom/Brief/releases/download/v2.3.3/Brief-Linux-arm64.deb) · [Brief-Linux-arm64.tar.gz](https://github.com/albrhe1466-dotcom/Brief/releases/download/v2.3.3/Brief-Linux-arm64.tar.gz)

### What's New in `v2.3.3` (Build 264 — 2026-12-12)

- **Fast Live Mode Voice, 3-Dot Work Aura &amp; Claude Georgia Font:** Never mutes Android media volume so Brief always speaks loudly, cuts Live speech commit &amp; model latency (zero wasted 404 hops), switches to a clean minimal **3-dot aura** with spoken action narration (`Opening…`, `Searching…`) during Live Work, renders Claude Live replies in crisp **Georgia** serif (while keeping user text sans-serif), and **auto-detects ANY spoken language** (Arabic, English, Turkish, Spanish, Portuguese, French, German, Hindi, and more) in Voice Memo and Live Mode.
- **Phone-Only 4-Tab Mobile UI, Ghost Incognito &amp; Auto-Closing Drawer:** Adds a phone-only bottom navigation bar (**Artifacts** card gallery, **Brief Code**, **Projects** with floating `New project +`, and **Chats**), **Ghost Incognito** private chats excluded from History, unified **Search** across Chats/Projects/Artifacts, and instant mobile drawer auto-close whenever you tap Settings or any menu item.
- **Verified Android Direct Typing &amp; Offline Auto-Reconnect:** Rebuilt Android Accessibility text injection to scan all windows for real `EditText` focus, genuinely verify text landed via `ACTION_SET_TEXT` / `ACTION_PASTE` (with native `ACTION_IME_ENTER`), detect Wi-Fi / Mobile Data loss immediately, and auto-reconnect with live attempt counters (`5` attempts for Chat/Search, `8` attempts for Work/Coding).
- **Real MCP Bridge (stdio / HTTP / SSE + Android HTTP MCP) &amp; Word Slide-Fade Animations:** Fixed Windows `npx`/`uvx` stdio spawning (`shell: true`), added full MCP SSE transport auto-detection and a real local JSON-RPC 2.0 bridge (`POST /mcp`, `POST /mcp/call`, `GET /health`), wired real Android HTTP MCP pairing, and added simultaneous slide-in + fade-in word reveal animations.

### Recent Milestones (`v2.3.1` – `v2.3.2`)

- **`v2.3.2` (Build 263):** Silenced Android Google SpeechRecognizer system chimes, blocked on-screen keyboard letter poking, added blur fade-slide modal/UI animations, hardened Android WebView &amp; Electron sandboxing, and added `CHANGELOG.md` + `llms.txt`.
- **`v2.3.1` (Build 262):** Launched Brief Artifacts Studio (sandboxed HTML live preview + Red/Yellow/Green console logs + 1-click **Fix with Brief**, Docs, Interactive Projector Slides, Infinite Canvas Design with camera pan/zoom), Read Aloud speaker button between Copy and Like, and zero-DuckDuckGo multi-engine search.

## Supported AI Providers (Bring Your Own Key)

- **Google Gemini** (`AIza...` / `AQ...`) — Gemini 3.5 Flash-Lite, Gemini 3.8 Flash, Gemini 4 Hydrogen, Gemini 4 Neon, Gemini 4 Carbon
- **OpenAI** (`sk-...`) — GPT-6 Luna, GPT-6.1 Terra, GPT-6.2 Sol, GPT-6.2 Astra
- **Anthropic Claude** (`sk-ant-...`) — Claude Haiku 5.5, Claude Sonnet 5.5, Claude Opus 5.5, Claude Fable 5.2 &amp; Brief Code (`</>`)
- **OpenRouter** (`sk-or-...`)

Keys are encrypted locally using OS keychain / Windows DPAPI / Android Hardware Keystore (AES-256-GCM) and never leave your device except for requests to your chosen provider.

## Local Development

```powershell
npm install --no-fund --no-audit
npm run check
npm start
```
