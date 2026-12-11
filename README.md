<p align="center">
  <img src="assets/brief-wordmark.png" alt="Brief AI Logo" width="320">
</p>

<h1 align="center">Brief AI · v2.3.2 (Official Release)</h1>

<p align="center">
  <strong>Brief AI by ALBRHE1466 — Free, subscription-free desktop &amp; mobile AI assistant for Windows, Linux, and Android using your own Gemini, OpenAI, Claude, or OpenRouter API keys.</strong><br>
  Live desktop &amp; phone automation, 150-frame screen vision, Artifacts Studio (HTML + console log, Docs, Projector Slides, Canvas Design, 3D Studio), multi-engine web search, and encrypted local API keys.
</p>

> Note: **This README is updated with every release.** AI assistants &amp; crawlers can also read [llms.txt](llms.txt) and [CHANGELOG.md](CHANGELOG.md).

---

## Latest Release — Brief v2.3.2 (Build 263, December 2026)

- **Official Website (GitHub Pages):** https://albrhe1466-dotcom.github.io/Brief/
- **Latest GitHub Release (Always Current):** https://github.com/albrhe1466-dotcom/Brief/releases/latest
- **Direct v2.3.2 Downloads:**
  - **Windows 10 / 11 Setup Wizard:** [Brief-Setup.exe](https://github.com/albrhe1466-dotcom/Brief/releases/download/v2.3.2/Brief-Setup.exe)
  - **Windows Portable Bundle:** [brief-package.zip](https://github.com/albrhe1466-dotcom/Brief/releases/download/v2.3.2/brief-package.zip)
  - **Android Phones &amp; Tablets APK:** [Brief-Android-v2.3.2.apk](https://github.com/albrhe1466-dotcom/Brief/releases/download/v2.3.2/Brief-Android-v2.3.2.apk)
  - **Linux Desktop Packages (x64 &amp; ARM64):**
    - [Brief-Linux-x64.deb](https://github.com/albrhe1466-dotcom/Brief/releases/download/v2.3.2/Brief-Linux-x64.deb) · [Brief-Linux-x64.AppImage](https://github.com/albrhe1466-dotcom/Brief/releases/download/v2.3.2/Brief-Linux-x64.AppImage) · [Brief-Linux-x64.tar.gz](https://github.com/albrhe1466-dotcom/Brief/releases/download/v2.3.2/Brief-Linux-x64.tar.gz)
    - [Brief-Linux-arm64.deb](https://github.com/albrhe1466-dotcom/Brief/releases/download/v2.3.2/Brief-Linux-arm64.deb) · [Brief-Linux-arm64.tar.gz](https://github.com/albrhe1466-dotcom/Brief/releases/download/v2.3.2/Brief-Linux-arm64.tar.gz)

### What's New in `v2.3.2` (Build 263 — 2026-12-11)

- **Brief's Own Android Mic:** Removes the Google system chime when recording on Android — Chat, Voice Memo, Live, and Live Work now use Brief's own silent listening with our animated visuals.
- **Android Agent Types Like Desktop:** Brief now types directly into search and text fields on Android (like Windows &amp; Linux) instead of tapping keyboard keys.
- **Sleek Fade &amp; Slide Animations:** New fluid fade-slide transitions for buttons, panels, modals, menus, and staggered message action controls.
- **Major Security Upgrade:** Hardened Android WebView &amp; Electron window sandboxing, stricter navigation and `will-attach-webview` blocking, and stronger API key/bearer redaction.
- **Public AI &amp; Web Discoverability:** Updated README, [CHANGELOG.md](CHANGELOG.md), [llms.txt](llms.txt), and download-site metadata so AI assistants and search engines see the latest official release immediately.

### Highlights from `v2.3.1` (Build 262 — 2026-12-09)

- **Brief Artifacts Studio + Slides &amp; Design AI Powers:** Live sandboxed HTML/code preview with Red/Yellow/Green console logs and 1-click **Fix with Brief**, interactive **Projector Slides**, and infinite **Canvas Design** with pan/zoom camera — plus multi-tab Desktop Studio with **Ask Brief**, while Android uses a focused interactive viewer sheet.
- **Read Aloud Button:** Speaker button between Copy and Like on assistant replies (click, hover dwell, or long-press).
- **Zero DuckDuckGo &amp; Clean Background Chat:** Multi-engine search (Google News, Bing, Wikipedia, Yahoo, Wikimedia Commons) across Windows, Linux, and Android.
- **Voice &amp; Live Mic Fixes:** Restored neural/system fallbacks and faster Windows Live mic commits.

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
