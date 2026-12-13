# Brief AI Changelog

All notable official releases of **Brief AI** by **ALBRHE1466** (`https://github.com/albrhe1466-dotcom/Brief`, `#TEAMBRIEF`).

## v2.3.6 (Build 267) — 2026-12-13
- **Real Java 1.7–26.4 Datapacks & Verified Execution (Zero Simulation):** Generates version-exact `pack.mcmeta` (array `min_format` / `max_format` without banned `supported_formats` for `1.21.9`–`26.4+`), focuses actual `javaw.exe` / `Minecraft.Windows.exe` windows instead of launchers, fixes double-offset OCR click coordinates, pastes commands safely via clipboard regardless of keyboard layout (Arabic/English), falls back to live chat execution if datapack reload fails, and never claims success unless `latest.log` confirms execution.
- **Exact Launcher Control & Auto-Pair for Bedrock / Pocket:** Maps installed clients accurately (**CurseForge, Official Launcher, Lunar Client, Modrinth App, PrismLauncher, Dawn, Feather, Badlion**), launches the exact client selected or named in your prompt, unlocks Windows Bedrock `websocket_encryption:0` & `CheckNetIsolation` loopback + auto-connects, adds direct Android `com.mojang.minecraftpe` launch & clipboard copy, and pushes instant `paired` / `disconnected` UI transitions.
- **Reactive Minecraft Spectrum & Minecraft News:** Adds a live canvas spectrum visualizer inside Brief Builder (white user voice RMS bars, 3 orbiting search/pair dots, blue-emerald building spectrum) plus bespoke Minecraft Builder Mode news artwork & highlights across app, Android, and website.

## v2.3.5 (Build 266) — 2026-12-13
- **Single-Instance Zombie Fix & Idle Animation Optimization:** Fixed invisible zombie `mcBannerWindow` holding the Windows single-instance lock so launching Brief no longer closes in 1ms or spikes CPU/FPS for 5s; paused off-screen CSS-3D voxel cube animations when Brief Builder is closed.
- **Universal Launcher, World Name (`level.dat`) & Version (`1.7`–`26.4+`) Engine:** Auto-detects live Java `--gameDir` / `--version` across Official, CurseForge, Lunar Client, Dawn, Modrinth, PrismLauncher, MultiMC, Feather, Badlion, and custom browsed folders; parses gzipped `level.dat` NBT for true `LevelName`, game version (`26.4` etc.), and `allowCommands`; auto-unpauses (`Back to Game`) and auto-enables Cheats live via `Open to LAN` OCR clicks; and exposes Pocket Edition on Android + PC LAN Wi-Fi (`0.0.0.0:19131`).
- **BlockGPT 3D Voxel Blueprint Compiler & Redesigned Builder UI:** Added sandboxed `briefmc` compiler (`clear`, `box`, `hollowBox`, `pillars`, `dome`, `sphere`, `pyramid`, `roofGable`, `sign`, `railTransit`) + oversized `fill` auto-chunking across Desktop & Kotlin; added Minecraft composer capsule matching Brief's signature layout with **Model + Effort (`Light`–`Ultra`)** and **Voice Mic dictation** (zero Live button).

## v2.3.4 (Build 265) — 2026-12-13
- **Brief Builder · Minecraft (Java · Bedrock · Pocket):** Dedicated Minecraft Builder mode on Desktop Sidebar, Claude Sidebar Nav, and centered 5th phone bottom tab featuring 12 animated CSS-3D voxel cubes, bundled Press Start 2P block typography, one-time welcome guide, and Minecraft-styled chat bubbles.
- **Real Java Datapack Writer + Live Execution:** Writes dual-format `data/brief/function` (1.21+) & `data/brief/functions` (1.13–1.20) datapacks into `.minecraft/saves/*`, triggers `/reload` & `/execute as @p at @s run function brief:build`, verifies output in `logs/latest.log`, and displays a desktop always-on-top Do Not Touch status bar.
- **Real Bedrock & Android Pocket RFC 6455 WebSocket Bridge:** Hand-written loopback WebSocket servers (`src/main/minecraft.js` & `MinecraftBridge.kt`) binding `127.0.0.1:19131` so Bedrock (Windows) and Pocket (Android) execute real `commandRequest` packets via `/connect 127.0.0.1:19131` with strict command whitelisting and 1-shot AI error repair.
- **Fast & Balanced Model Filtering + Quota Guardrails:** Limits Builder to Gemini (`gemini-3.5-flash-lite`, `gemini-4-hydrogen`), Claude (`claude-haiku-5-5`, `claude-sonnet-5-5`), OpenAI (`gpt-6-luna`, `gpt-6.1-terra`), or all 6 on OpenRouter, with shared usage tracking and a 30/day cap.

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
