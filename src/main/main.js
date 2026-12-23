'use strict';
/**
 * Locally — Electron main process.
 * Private local desktop AI agent. No telemetry, no cloud sync, no accounts.
 */
const path = require('path');
const { pathToFileURL } = require('url');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const dns = require('dns');
try { dns.setDefaultResultOrder('ipv4first'); } catch (_) { /* ignore */ }
const {
  app,
  BrowserWindow,
  Menu,
  ipcMain,
  globalShortcut,
  screen,
  session,
  shell,
  dialog,
  systemPreferences,
  Notification,
  clipboard
} = require('electron');

const { JsonStore, DEFAULT_SETTINGS, DEFAULT_CHATS } = require('./store');
const { KeyStore } = require('./keystore');
const { stripModelPrefix } = require('./gemini');
const { ProviderRouter, detectKeyProvider, providerMeta, matchPresetsForProvider, planTaskStepsWithHiddenModel, buildDeterministicStepPlan } = require('./providers');
const { ScreenService } = require('./screen');
const { createBackend, getOsPermissionsInfo } = require('./automation');
const { AgentRunner } = require('./agent');
const { McpManager } = require('./mcp');
const { AuthManager } = require('./auth');
const { BriefChatManager, buildGoogleMapsUrl } = require('./briefChat');
const { TOOLS, resolvePath, runLiveWebSearch } = require('./tools');
const {
  MinecraftController,
  getAllowedModels: getMcAllowedModels,
  resolveBuilderModel: resolveMcModel,
  getLocalLanIp,
  inferLauncherId,
  extractRequestedLauncher,
  detectInstalledLaunchers,
  detectRunningJavaMinecraft,
  pickPrimaryRunningJava,
  detectInstalledMinecraftVersion,
  fetchLatestMinecraftManifest,
  findGameWindow,
  extractWorldIntent,
  findBedrockWorlds,
  prepareWindowsBedrockSetup,
  autoConnectBedrockChat,
  visionNavigateMinecraft,
  extractBuildSubject,
  identifySubjectFromPhotos,
  researchBuildSubject,
  readBuilderSharedLinks,
  ensureGameRunningAndFocused,
  validateCommands,
  anchorCommandsToOrigin,
  commandsToVoxels,
  summarizeMinecraftBuild,
  generateMinecraftCommands,
  findJavaWorlds,
  writeJavaDatapack,
  runJavaBuild,
  launchMinecraftApp
} = require('./minecraft');

const ROOT = path.resolve(__dirname, '..', '..');
const IS_SELFTEST = process.argv.includes('--selftest');
const IS_FUNCTEST = process.argv.includes('--test-functional');
let firstRunPending = process.argv.includes('--first-run');

function migrateLegacyLocallyUserData() {
  try {
    const baseAppData = app.getPath('appData');
    const oldDir = path.join(baseAppData, 'LOCALLY');
    const newDir = path.join(baseAppData, 'Brief');
    if (!fs.existsSync(oldDir) || path.resolve(oldDir) === path.resolve(newDir)) return;
    const hasNew = fs.existsSync(path.join(newDir, 'settings.json')) || fs.existsSync(path.join(newDir, 'key.enc'));
    if (hasNew) return;
    fs.mkdirSync(newDir, { recursive: true });
    for (const entry of fs.readdirSync(oldDir, { withFileTypes: true })) {
      const src = path.join(oldDir, entry.name);
      const dst = path.join(newDir, entry.name);
      if (fs.existsSync(dst)) continue;
      if (entry.isFile() && (/^(?:settings|chats|auth|mcp|usage|automations).*\.(?:json|enc)$/i.test(entry.name) || /^key.*\.enc$/i.test(entry.name))) {
        try { fs.copyFileSync(src, dst); } catch (_) {}
      }
    }
  } catch (_) {}
}
migrateLegacyLocallyUserData();

app.setName('Brief');
try { app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required'); } catch (_) { /* ignore */ }
if (process.platform === 'linux') {
  try { app.commandLine.appendSwitch('enable-transparent-visuals'); } catch (_) { /* ignore */ }
}
if (process.platform === 'win32') {
  try { app.setAppUserModelId('com.brief.desktop'); } catch (_) { /* ignore */ }
}

let mainWindow = null;
let widgetWindow = null;
let cursorWindow = null;
let liveOrbWindow = null;
let liveAbortController = null;
let liveSessionState = {
  active: false,
  expanded: false,
  phase: 'idle',
  micMuted: false,
  cameraOn: false,
  screenShareOn: false,
  level: 0,
  controlling: false
};
let cursorDisplayBounds = null;
let nativeBlackCursorActive = false;
let blackCursorDesired = false;
let cursorFollowTimer = null;
let mouseWorkGuardTimer = null;
let mouseWorkGuardPoint = null;
let registeredHotkey = '';
let cachedModels = [];
let cachedMatch = null;
let currentStatus = { running: false, state: 'idle', mode: 'ask', permissionMode: 'ask', model: '', step: 0, maxSteps: 0, stepText: 'Ready', nativeCursor: false };
const actionLog = [];
let activeLiveDesktopHighlight = null;
let liveHighlightClearTimer = null;

function redactSecrets(input) {
  if (typeof input === 'string') {
    return input
      .replace(/\b(AIza[0-9A-Za-z_-]{12,})\b/g, 'AIza••••[COVERED]••••')
      .replace(/\b(AQ\.[0-9A-Za-z_.~-]{12,})\b/g, 'AQ.••••[COVERED]••••')
      .replace(/\b(sk-ant-[0-9A-Za-z_-]{10,})\b/g, 'sk-ant-••••[COVERED]••••')
      .replace(/\b(sk-or-[0-9A-Za-z_-]{10,})\b/g, 'sk-or-••••[COVERED]••••')
      .replace(/\b(sk-(?:proj-|live-|svcacct-|test-)?[0-9A-Za-z_-]{12,})\b/g, 'sk-••••[COVERED]••••')
      .replace(/\b(Bearer\s+[0-9A-Za-z_.~+/=-]{16,})\b/gi, 'Bearer ••••[COVERED]••••')
      .replace(/\b(re_[0-9A-Za-z_-]{14,})\b/g, 're_••••[COVERED]••••');
  }
  if (Array.isArray(input)) return input.map(redactSecrets);
  if (input && typeof input === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(input)) out[k] = redactSecrets(v);
    return out;
  }
  return input;
}

function showLiveDesktopHighlight(hl, displayObj, immediateHide = false) {
  if (liveHighlightClearTimer) {
    clearTimeout(liveHighlightClearTimer);
    liveHighlightClearTimer = null;
  }
  if (!hl) {
    activeLiveDesktopHighlight = null;
    if (cursorWindow && !cursorWindow.isDestroyed()) {
      try { cursorWindow.webContents.send('live:highlight', { clear: true }); } catch (_) {}
      if (!currentStatus.running) {
        if (immediateHide) {
          if (cursorWindow.isVisible()) cursorWindow.hide();
        } else {
          setTimeout(() => {
            if (!activeLiveDesktopHighlight && !currentStatus.running && cursorWindow && !cursorWindow.isDestroyed() && cursorWindow.isVisible()) {
              cursorWindow.hide();
            }
          }, 300);
        }
      }
    }
    return;
  }
  activeLiveDesktopHighlight = Object.assign({}, hl);
  if (cursorWindow && !cursorWindow.isDestroyed()) {
    const d = displayObj || screenSvc.currentDisplay() || screen.getPrimaryDisplay();
    const b = (d && d.bounds) || screen.getPrimaryDisplay().bounds;
    if (!cursorDisplayBounds || cursorDisplayBounds.x !== b.x || cursorDisplayBounds.y !== b.y || cursorDisplayBounds.width !== b.width || cursorDisplayBounds.height !== b.height) {
      cursorDisplayBounds = b;
      cursorWindow.setBounds(b);
    }
    showCursorOverlayAboveAll();
    try { cursorWindow.webContents.send('live:highlight', activeLiveDesktopHighlight); } catch (_) {}
    if (liveOrbWindow && !liveOrbWindow.isDestroyed() && liveOrbWindow.isVisible()) {
      try {
        liveOrbWindow.setAlwaysOnTop(true, 'screen-saver');
        liveOrbWindow.moveTop();
      } catch (_) {}
    }
    liveHighlightClearTimer = setTimeout(() => {
      showLiveDesktopHighlight(null);
    }, 10500);
  }
}

function pushLog(entry) {
  actionLog.push(redactSecrets(entry));
  if (actionLog.length > 600) actionLog.splice(0, actionLog.length - 600);
}

const gotLock = (IS_SELFTEST || IS_FUNCTEST) ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.exit(0);
  process.exit(0);
}

const userDataDir = app.getPath('userData');
const settingsStore = new JsonStore(path.join(userDataDir, 'settings.json'), DEFAULT_SETTINGS);
const chatsStore = new JsonStore(path.join(userDataDir, 'chats.json'), DEFAULT_CHATS);
const keyStore = new KeyStore(userDataDir);
const authManager = new AuthManager({
  userDataDir,
  keyStore,
  chatsStore,
  settingsStore,
  logoPath: path.join(ROOT, 'assets', 'logo.png')
});
const gemini = new ProviderRouter(() => getActiveProviderKey(), () => getConfirmedProvider());
const screenSvc = new ScreenService(() => settingsStore.get());
const automation = createBackend((m) => console.log('[automation]', m));
screenSvc.setAutomation(automation);
const mcpManager = new McpManager(() => settingsStore.get(), (patch) => settingsStore.set(patch));
mcpManager.on('updated', (servers) => broadcast('mcp:updated', servers));
const mcController = new MinecraftController();
const briefChat = new BriefChatManager({
  userDataDir,
  keyStore,
  authManager,
  settingsStore,
  router: gemini,
  getActiveKey: () => getActiveProviderKey(),
  getConfirmedProvider: () => getConfirmedProvider(),
  getLanIp: () => getLocalLanIp(),
  onNotify: ({ title, body }) => {
    try {
      if (Notification && typeof Notification.isSupported === 'function' && Notification.isSupported()) {
        new Notification({ title: title || 'Juno AI Reminder', body: body || '' }).show();
      }
    } catch (_) {}
  },
  onEvent: (ch, payload) => {
    if (ch === 'briefchat:open-maps' && payload && payload.url) {
      shell.openExternal(String(payload.url)).catch(() => {});
      return;
    }
    broadcast(ch, payload);
  }
});
let mcBannerWindow = null;

function ensureMcBannerWindow() {
  if (mcBannerWindow && !mcBannerWindow.isDestroyed()) return mcBannerWindow;
  const area = screen.getPrimaryDisplay().workArea;
  const w = 560;
  const h = 68;
  mcBannerWindow = new BrowserWindow({
    x: area.x + Math.round((area.width - w) / 2),
    y: area.y + 10,
    width: w,
    height: h,
    frame: false,
    transparent: true,
    resizable: false,
    focusable: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      preload: path.join(ROOT, 'src', 'preload', 'overlay-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mcBannerWindow.setAlwaysOnTop(true, 'screen-saver');
  mcBannerWindow.loadFile(path.join(ROOT, 'src', 'renderer', 'mc-banner.html'));
  mcBannerWindow.on('closed', () => { mcBannerWindow = null; });
  return mcBannerWindow;
}

function showMcBanner() {
  // Intentionally disabled in v2.4.6 so users can move, fly, and use Minecraft freely while Brief builds.
}

function hideMcBanner() {
  try {
    if (mcBannerWindow && !mcBannerWindow.isDestroyed() && mcBannerWindow.isVisible()) {
      mcBannerWindow.hide();
    }
  } catch (_) {}
}

function showMcEdgeAura(labelText) {
  if (IS_SELFTEST || IS_FUNCTEST) return;
  try {
    if (!cursorWindow || cursorWindow.isDestroyed()) return;
    const d = screenSvc.currentDisplay() || screen.getPrimaryDisplay();
    if (d && (!cursorDisplayBounds || cursorDisplayBounds.x !== d.bounds.x || cursorDisplayBounds.y !== d.bounds.y || cursorDisplayBounds.width !== d.bounds.width || cursorDisplayBounds.height !== d.bounds.height)) {
      cursorDisplayBounds = d.bounds;
      cursorWindow.setBounds(d.bounds);
    }
    showCursorOverlayAboveAll();
    cursorWindow.webContents.send('cursor:event', {
      kind: 'layer-only',
      provider: 'minecraft',
      nativeCursor: nativeBlackCursorActive,
      label: labelText || 'Brief Builder · Active'
    });
  } catch (_) {}
}

function hideMcEdgeAura() {
  try {
    if (cursorWindow && !cursorWindow.isDestroyed()) {
      cursorWindow.webContents.send('cursor:event', { kind: 'hide', nativeCursor: false });
      if (!currentStatus.running && !activeLiveDesktopHighlight && cursorWindow.isVisible()) {
        cursorWindow.hide();
      }
    }
  } catch (_) {}
}

mcController.onProgress((p) => {
  broadcast('mc:progress', p);
  if (p && (p.phase === 'done' || p.phase === 'error' || p.phase === 'stopped')) {
    hideMcBanner();
  }
});

function broadcast(channel, payload) {
  for (const win of [mainWindow, widgetWindow, cursorWindow]) {
    if (win && !win.isDestroyed() && win.webContents) {
      try { win.webContents.send(channel, payload); } catch (_) { /* ignore */ }
    }
  }
}

function showCursorOverlayAboveAll() {
  if (!cursorWindow || cursorWindow.isDestroyed()) return;
  if (!cursorWindow.isVisible()) cursorWindow.showInactive();
  try {
    cursorWindow.setAlwaysOnTop(true, 'screen-saver');
    cursorWindow.moveTop();
  } catch (_) { /* ignore */ }
}

function stopCursorFollow() {
  if (cursorFollowTimer) {
    clearInterval(cursorFollowTimer);
    cursorFollowTimer = null;
  }
}

function stopMouseWorkGuardTracking() {
  if (mouseWorkGuardTimer) clearInterval(mouseWorkGuardTimer);
  mouseWorkGuardTimer = null;
  mouseWorkGuardPoint = null;
}

function syncMouseWorkGuardTracking() {
  if (!currentStatus.running || currentStatus.mode !== 'work') {
    stopMouseWorkGuardTracking();
    return;
  }
  if (mouseWorkGuardTimer) return;
  try { mouseWorkGuardPoint = screen.getCursorScreenPoint(); } catch (_) { mouseWorkGuardPoint = null; }
  mouseWorkGuardTimer = setInterval(() => {
    if (!currentStatus.running || currentStatus.mode !== 'work') {
      stopMouseWorkGuardTracking();
      return;
    }
    let point;
    try { point = screen.getCursorScreenPoint(); } catch (_) { return; }
    const previous = mouseWorkGuardPoint;
    mouseWorkGuardPoint = point;
    // Agent-driven cursor moves happen while a tool is acting. Only surface
    // movement during its thinking/waiting periods as a user warning.
    if (currentStatus.state !== 'acting' && previous &&
        (Math.abs(point.x - previous.x) >= 1 || Math.abs(point.y - previous.y) >= 1)) {
      broadcast('agent:mouse-moved-during-work', {});
      if (cursorWindow && !cursorWindow.isDestroyed() && cursorWindow.isVisible()) {
        cursorWindow.webContents.send('cursor:event', { kind: 'mouse-warning' });
      }
    }
  }, 120);
}

function startCursorFollow() {
  if (cursorFollowTimer) return;
  cursorFollowTimer = setInterval(() => {
    const s = settingsStore.get();
    if (!currentStatus.running || currentStatus.mode !== 'work' || !s.showOverlay) {
      stopCursorFollow();
      return;
    }
    if (!cursorWindow || cursorWindow.isDestroyed() || !cursorWindow.isVisible()) return;
    try {
      const pt = screen.getCursorScreenPoint();
      const b = cursorDisplayBounds || (screenSvc.currentDisplay() && screenSvc.currentDisplay().bounds) || { x: 0, y: 0 };
      cursorWindow.webContents.send('cursor:event', {
        kind: 'layer-only',
        nativeCursor: nativeBlackCursorActive,
        provider: getConfirmedProvider(),
        x: pt.x - b.x,
        y: pt.y - b.y
      });
    } catch (_) { /* ignore */ }
  }, 16);
}

function getConfirmedProvider() {
  try {
    const sProv = settingsStore && settingsStore.get().provider;
    if (sProv) return String(sProv).toLowerCase();
    if (keyStore && keyStore.has()) return detectKeyProvider(keyStore.get()) || 'gemini';
  } catch (_) { /* ignore */ }
  return 'gemini';
}

function getActiveProviderKey() {
  try {
    if (!keyStore) return null;
    const p = getConfirmedProvider();
    return keyStore.get(p);
  } catch (_) {
    return null;
  }
}

let activeCursorStyle = '';
async function setNativeBlackCursor(enabled) {
  const want = !!enabled && process.platform === 'win32';
  const style = getConfirmedProvider();
  const logoPath = path.join(ROOT, 'assets', 'openai-logo.png');
  blackCursorDesired = !!enabled;
  if (!enabled) {
    nativeBlackCursorActive = false;
    activeCursorStyle = '';
    stopCursorFollow();
    currentStatus.nativeCursor = false;
    if (process.platform === 'win32') {
      await automation.setBlackCursor(false).catch(() => false);
    }
    return false;
  }
  if (process.platform === 'linux') {
    nativeBlackCursorActive = false;
    activeCursorStyle = style;
    currentStatus.nativeCursor = false;
    currentStatus.provider = style;
    startCursorFollow();
    return false;
  }
  if (!want) {
    nativeBlackCursorActive = false;
    activeCursorStyle = '';
    stopCursorFollow();
    currentStatus.nativeCursor = false;
    return false;
  }
  if (nativeBlackCursorActive && activeCursorStyle === style) return true;
  const ok = await automation.setBlackCursor(true, style, logoPath).catch(() => false);
  if (!blackCursorDesired) {
    await automation.setBlackCursor(false).catch(() => false);
    nativeBlackCursorActive = false;
    activeCursorStyle = '';
    return false;
  }
  nativeBlackCursorActive = !!ok;
  activeCursorStyle = ok ? style : '';
  currentStatus.nativeCursor = nativeBlackCursorActive;
  currentStatus.provider = style;
  if (nativeBlackCursorActive) {
    startCursorFollow();
    broadcast('agent:status', currentStatus);
  }
  return nativeBlackCursorActive;
}

function forwardCursorEvent(evt) {
  const s = settingsStore.get();
  const prov = getConfirmedProvider();
  const enriched = Object.assign({}, evt, { nativeCursor: nativeBlackCursorActive, provider: prov });
  const hasXY = typeof enriched.x === 'number' && typeof enriched.y === 'number';
  let mainEvt = evt;
  if (hasXY) {
    const targetDisplay = screen.getDisplayNearestPoint({ x: Math.round(enriched.x), y: Math.round(enriched.y) });
    const b = targetDisplay.bounds;
    const normX = Math.max(0, Math.min(1000, Math.round(((enriched.x - b.x) / Math.max(1, b.width)) * 1000)));
    const normY = Math.max(0, Math.min(1000, Math.round(((enriched.y - b.y) / Math.max(1, b.height)) * 1000)));
    mainEvt = Object.assign({}, evt, { normX, normY });
    if (s.showOverlay && cursorWindow && !cursorWindow.isDestroyed()) {
      if (!cursorDisplayBounds || cursorDisplayBounds.x !== b.x || cursorDisplayBounds.y !== b.y || cursorDisplayBounds.width !== b.width || cursorDisplayBounds.height !== b.height) {
        cursorDisplayBounds = b;
        cursorWindow.setBounds(b);
      }
      showCursorOverlayAboveAll();
      cursorWindow.webContents.send('cursor:event', Object.assign({}, enriched, {
        x: enriched.x - b.x,
        y: enriched.y - b.y,
        normX,
        normY
      }));
    }
  } else if (evt.kind === 'hide') {
    if (cursorWindow && !cursorWindow.isDestroyed()) {
      cursorWindow.webContents.send('cursor:event', { kind: 'hide', nativeCursor: false, provider: prov });
      if (!activeLiveDesktopHighlight && cursorWindow.isVisible()) cursorWindow.hide();
    }
  } else if (s.showOverlay && cursorWindow && !cursorWindow.isDestroyed()) {
    showCursorOverlayAboveAll();
    cursorWindow.webContents.send('cursor:event', enriched);
  }
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
    try { mainWindow.webContents.send('cursor:event', mainEvt); } catch (_) { /* ignore */ }
  }
}

let startupModelsPromise = null;

const agent = new AgentRunner({
  gemini,
  screen: screenSvc,
  automation,
  mcpManager,
  getSettings: () => settingsStore.get(),
  getMatch: () => cachedMatch,
  getModels: () => cachedModels,
  cursorEmitter: forwardCursorEvent,
  onStatus: (patch) => {
    const s = settingsStore.get();
    const nextRunning = patch && patch.running !== undefined ? patch.running : currentStatus.running;
    const nextMode = patch && patch.mode !== undefined ? patch.mode : currentStatus.mode;
    const prov = getConfirmedProvider();
    const wantOverlay = !!(s.showOverlay !== false && nextRunning && nextMode === 'work');
    if (wantOverlay && (!blackCursorDesired || activeCursorStyle !== prov)) {
      setNativeBlackCursor(true).catch(() => {});
    } else if (!nextRunning && (blackCursorDesired || nativeBlackCursorActive)) {
      setNativeBlackCursor(false).catch(() => {});
    }
    currentStatus = Object.assign({}, currentStatus, patch, {
      permissionMode: s.permissionMode,
      nativeCursor: nativeBlackCursorActive,
      provider: prov
    });
    syncMouseWorkGuardTracking();
    broadcast('agent:status', currentStatus);
    if (widgetWindow && !widgetWindow.isDestroyed()) {
      if (s.showWidget && nextRunning && nextMode === 'work') {
        if (!widgetWindow.isVisible()) widgetWindow.showInactive();
      } else if (widgetWindow.isVisible()) {
        widgetWindow.hide();
      }
    }
    if (cursorWindow && !cursorWindow.isDestroyed()) {
      if (wantOverlay) {
        const pt = screen.getCursorScreenPoint();
        const d = screenSvc.currentDisplay() || screen.getDisplayNearestPoint(pt);
        if (d && (!cursorDisplayBounds || cursorDisplayBounds.x !== d.bounds.x || cursorDisplayBounds.y !== d.bounds.y || cursorDisplayBounds.width !== d.bounds.width || cursorDisplayBounds.height !== d.bounds.height)) {
          cursorDisplayBounds = d.bounds;
          cursorWindow.setBounds(d.bounds);
        }
        showCursorOverlayAboveAll();
        const b = cursorDisplayBounds || (d && d.bounds) || { x: 0, y: 0 };
        cursorWindow.webContents.send('cursor:event', {
          kind: 'layer-only',
          nativeCursor: nativeBlackCursorActive,
          provider: prov,
          x: pt.x - b.x,
          y: pt.y - b.y,
          label: currentStatus.stepText || 'Brief'
        });
      } else if (!currentStatus.running) {
        cursorWindow.webContents.send('cursor:event', { kind: 'hide', nativeCursor: false });
        if (!activeLiveDesktopHighlight && cursorWindow.isVisible()) cursorWindow.hide();
      }
    }
  }
});

agent.on('log', (entry) => { pushLog(entry); broadcast('agent:log', entry); });
agent.on('chat-delta', (p) => broadcast('agent:chat-delta', p));
agent.on('work-plan', (p) => broadcast('agent:work-plan', p));
agent.on('work-thought', (p) => broadcast('agent:work-thought', p));
agent.on('work-note', (p) => broadcast('agent:work-note', p));
agent.on('work-step', (p) => broadcast('agent:work-step', p));
agent.on('command-output', (p) => broadcast('agent:command-output', p));
agent.on('prepare-desktop-eyes', () => {
  const s = settingsStore.get();
  if (s.minimizeDuringAgent !== false && mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()) {
    mainWindow.minimize();
  }
});
agent.on('restore-after-eyes', () => {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isMinimized()) {
    mainWindow.restore();
    mainWindow.showInactive();
  }
});
agent.on('before-screen-action', () => {
  const s = settingsStore.get();
  if (s.minimizeDuringAgent !== false && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMinimized()) {
    mainWindow.minimize();
  }
});
function focusMainWindowForUser() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

let winToastRegStarted = false;
function ensureWindowsToastRegistration() {
  if (winToastRegStarted || process.platform !== 'win32') return;
  winToastRegStarted = true;
  try {
    const { execFile } = require('child_process');
    const regKey = 'HKCU\\Software\\Classes\\AppUserModelId\\com.brief.desktop';
    const iconFile = process.platform === 'win32'
      ? path.join(ROOT, 'assets', 'icon.ico')
      : path.join(ROOT, 'assets', 'icon.png');
    execFile('reg.exe', ['add', regKey, '/v', 'DisplayName', '/t', 'REG_SZ', '/d', 'Brief', '/f'], { windowsHide: true }, () => {});
    if (fs.existsSync(iconFile)) {
      execFile('reg.exe', ['add', regKey, '/v', 'IconUri', '/t', 'REG_SZ', '/d', iconFile, '/f'], { windowsHide: true }, () => {});
    }
  } catch (_) { /* ignore */ }
}

if (process.platform === 'win32' && !IS_SELFTEST && !IS_FUNCTEST) {
  ensureWindowsToastRegistration();
}

function sendWindowsNotification({ title, body, urgency = 'normal', silent = false }) {
  try {
    ensureWindowsToastRegistration();
    if (!Notification || typeof Notification.isSupported !== 'function' || !Notification.isSupported()) return false;
    const iconFile = process.platform === 'win32'
      ? path.join(ROOT, 'assets', 'icon.ico')
      : path.join(ROOT, 'assets', 'icon.png');
    const cleanTitle = String(title || 'Brief').replace(/\s+/g, ' ').trim().slice(0, 90);
    const cleanBody = String(body || '').replace(/\s+/g, ' ').trim().slice(0, 220) || 'Open Brief for details.';
    const n = new Notification({
      title: cleanTitle,
      body: cleanBody,
      icon: fs.existsSync(iconFile) ? iconFile : undefined,
      urgency,
      silent
    });
    n.on('click', () => focusMainWindowForUser());
    n.show();
    return true;
  } catch (_) {
    return false;
  }
}

agent.on('approval-required', (req) => {
  focusMainWindowForUser();
  sendWindowsNotification({
    title: 'Brief needs your permission',
    body: (req && req.description) || 'Open Brief to Allow or Deny the pending action.',
    urgency: 'critical'
  });
  broadcast('agent:approval-required', req);
});
agent.on('approval-resolved', (p) => broadcast('agent:approval-resolved', p));
agent.on('web-sources', (p) => broadcast('agent:web-sources', p));
agent.on('doc-progress', (p) => broadcast('agent:doc-progress', p));
agent.on('set-watch-live', (watch) => {
  const next = settingsStore.set({ showOverlay: !!watch });
  if (!watch) {
    setNativeBlackCursor(false).catch(() => {});
    if (cursorWindow && !cursorWindow.isDestroyed()) {
      cursorWindow.webContents.send('cursor:event', { kind: 'hide', nativeCursor: false });
      if (cursorWindow.isVisible()) cursorWindow.hide();
    }
  } else if (currentStatus.running && currentStatus.mode === 'work') {
    setNativeBlackCursor(true).catch(() => {});
    showCursorOverlayAboveAll();
  }
  broadcast('settings:changed', next);
});
gemini.onUsage((u) => broadcast('usage:update', u));

let captureHookDepth = 0;
screenSvc.setCaptureHooks(
  async () => {
    captureHookDepth += 1;
    if (cursorWindow && !cursorWindow.isDestroyed() && cursorWindow.isVisible()) {
      cursorWindow.hide();
      await new Promise((r) => setTimeout(r, 35));
    }
    const s = settingsStore.get();
    if (currentStatus.running && currentStatus.mode === 'work' && !agent.pendingApproval && s.minimizeDuringAgent !== false && mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()) {
      mainWindow.minimize();
      await new Promise((r) => setTimeout(r, 170));
    }
  },
  async () => {
    captureHookDepth = Math.max(0, captureHookDepth - 1);
    if (captureHookDepth === 0 && cursorWindow && !cursorWindow.isDestroyed() && currentStatus.running && currentStatus.mode === 'work' && settingsStore.get().showOverlay !== false) {
      showCursorOverlayAboveAll();
      cursorWindow.webContents.send('cursor:event', {
        kind: 'layer-only',
        nativeCursor: nativeBlackCursorActive,
        provider: getConfirmedProvider()
      });
    }
  }
);

function createMainWindow() {
  const iconPath = process.platform === 'win32'
    ? path.join(ROOT, 'assets', 'icon.ico')
    : path.join(ROOT, 'assets', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 520,
    minHeight: 500,
    title: 'Brief',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#212121',
    show: !(IS_SELFTEST || IS_FUNCTEST),
    webPreferences: {
      preload: path.join(ROOT, 'src', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true
    }
  });
  if (process.platform === 'win32' && fs.existsSync(iconPath)) {
    try { mainWindow.setIcon(iconPath); } catch (_) { /* ignore */ }
  }

  try {
    const allowedMediaPerms = new Set(['media', 'audioCapture', 'videoCapture', 'microphone', 'camera', 'display-capture']);
    session.defaultSession.setPermissionCheckHandler((wc, permission) => {
      if (wc === mainWindow.webContents && allowedMediaPerms.has(permission)) return true;
      return false;
    });
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
      callback(wc === mainWindow.webContents && allowedMediaPerms.has(permission));
    });
  } catch (_) { /* ignore */ }

  const appUrl = pathToFileURL(path.join(ROOT, 'app.html')).href;
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (targetUrl === appUrl || targetUrl.startsWith(appUrl + '?') || targetUrl.startsWith(appUrl + '#')) return;
    event.preventDefault();
  });

  mainWindow.loadFile(path.join(ROOT, 'app.html'));
  mainWindow.on('blur', () => syncLiveOrbVisibility());
  mainWindow.on('minimize', () => syncLiveOrbVisibility());
  mainWindow.on('focus', () => syncLiveOrbVisibility());
  mainWindow.on('restore', () => syncLiveOrbVisibility());
  mainWindow.on('closed', () => {
    mainWindow = null;
    try { mcController.dispose(); } catch (_) {}
    for (const aux of [widgetWindow, cursorWindow, liveOrbWindow, mcBannerWindow]) {
      if (aux && !aux.isDestroyed()) {
        try { aux.destroy(); } catch (_) {}
      }
    }
    widgetWindow = null;
    cursorWindow = null;
    liveOrbWindow = null;
    mcBannerWindow = null;
  });
}

function createWidgetWindow() {
  const s = settingsStore.get();
  const primary = screen.getPrimaryDisplay().workArea;
  const w = 340;
  const h = 166;
  widgetWindow = new BrowserWindow({
    width: w,
    height: h,
    x: primary.x + primary.width - w - 20,
    y: primary.y + primary.height - h - 20,
    frame: false,
    transparent: true,
    resizable: false,
    focusable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      preload: path.join(ROOT, 'src', 'preload', 'overlay-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  widgetWindow.setAlwaysOnTop(true, 'screen-saver');
  widgetWindow.loadFile(path.join(ROOT, 'src', 'renderer', 'overlay-widget.html'));
  widgetWindow.webContents.once('did-finish-load', () => {
    widgetWindow.webContents.send('agent:status', currentStatus);
  });
}

function createCursorWindow() {
  const primary = screen.getPrimaryDisplay().bounds;
  cursorDisplayBounds = primary;
  cursorWindow = new BrowserWindow({
    x: primary.x,
    y: primary.y,
    width: primary.width,
    height: primary.height,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    focusable: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      preload: path.join(ROOT, 'src', 'preload', 'overlay-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  cursorWindow.setAlwaysOnTop(true, 'screen-saver');
  cursorWindow.setIgnoreMouseEvents(true, { forward: true });
  cursorWindow.loadFile(path.join(ROOT, 'src', 'renderer', 'cursor-overlay.html'));
}

function createLiveOrbWindow() {
  if (liveOrbWindow && !liveOrbWindow.isDestroyed()) return liveOrbWindow;
  const primary = screen.getPrimaryDisplay().workArea;
  const w = 108;
  const h = 108;
  liveOrbWindow = new BrowserWindow({
    x: primary.x + Math.round((primary.width - w) / 2),
    y: primary.y + primary.height - h - 20,
    width: w,
    height: h,
    frame: false,
    transparent: true,
    resizable: false,
    focusable: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      preload: path.join(ROOT, 'src', 'preload', 'overlay-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  liveOrbWindow.setAlwaysOnTop(true, 'screen-saver');
  liveOrbWindow.loadFile(path.join(ROOT, 'src', 'renderer', 'live-orb.html'));
  liveOrbWindow.webContents.once('did-finish-load', () => {
    if (liveOrbWindow && !liveOrbWindow.isDestroyed()) {
      liveOrbWindow.webContents.send('live:orb-state', liveSessionState);
    }
  });
  liveOrbWindow.on('closed', () => { liveOrbWindow = null; });
  return liveOrbWindow;
}

function computeLiveOrbTargetSize() {
  const cap = String(liveSessionState.caption || '').trim();
  const hasSub = !!(cap && (liveSessionState.subtitlesOn !== false || liveSessionState.silentMode || liveSessionState.screenShareOn || liveSessionState.controlling || liveSessionState.phase === 'speaking' || liveSessionState.captionIsUser));
  const width = liveSessionState.expanded ? 356 : (hasSub ? 344 : 108);
  const height = hasSub ? 228 : 108;
  return { width, height, hasSub };
}

function updateLiveOrbBounds() {
  if (!liveOrbWindow || liveOrbWindow.isDestroyed()) return;
  try {
    const b = liveOrbWindow.getBounds();
    const { width: nw, height: nh } = computeLiveOrbTargetSize();
    if (b.width === nw && b.height === nh) return;
    const cx = b.x + Math.round(b.width / 2);
    const bottomY = b.y + b.height;
    const area = screen.getDisplayNearestPoint({ x: cx, y: bottomY - 54 }).workArea;
    const nx = Math.max(area.x + 8, Math.min(area.x + area.width - nw - 8, cx - Math.round(nw / 2)));
    const ny = Math.max(area.y + 8, Math.min(area.y + area.height - nh - 8, bottomY - nh));
    liveOrbWindow.setBounds({ x: nx, y: ny, width: nw, height: nh });
  } catch (_) { /* ignore */ }
}

function syncLiveOrbVisibility() {
  if (IS_SELFTEST || IS_FUNCTEST) return;
  const mainHiddenOrUnfocused = !mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized() || !mainWindow.isFocused();
  const shouldShow = !!liveSessionState.active && mainHiddenOrUnfocused;
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.setBackgroundThrottling(!liveSessionState.active);
    }
  } catch (_) { /* ignore */ }
  if (shouldShow) {
    const win = createLiveOrbWindow();
    if (win && !win.isDestroyed()) {
      updateLiveOrbBounds();
      if (!win.isVisible()) win.showInactive();
      win.setAlwaysOnTop(true, 'screen-saver');
      win.webContents.send('live:orb-state', liveSessionState);
    }
  } else if (liveOrbWindow && !liveOrbWindow.isDestroyed()) {
    liveSessionState.expanded = false;
    try {
      const b = liveOrbWindow.getBounds();
      if (b.width !== 108 || b.height !== 108) {
        const cx = b.x + Math.round(b.width / 2);
        const bottomY = b.y + b.height;
        liveOrbWindow.setBounds({ x: cx - 54, y: bottomY - 108, width: 108, height: 108 });
      }
      liveOrbWindow.hide();
    } catch (_) { /* ignore */ }
  }
}

function pcm24kToWavBase64(pcmBuf, sampleRate = 24000) {
  const dataLen = pcmBuf.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataLen, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataLen, 40);
  return Buffer.concat([header, pcmBuf]).toString('base64');
}

function extractLiveHighlightFromText(raw) {
  let text = String(raw || '');
  let highlight = null;
  const re = /\[\[HIGHLIGHT:\s*(\{[\s\S]*?\})\s*\]\]/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    try {
      const normalized = m[1].replace(/'([^']*)'/g, '"$1"').replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":');
      const obj = JSON.parse(normalized);
      let ymin = Number(obj.ymin);
      let xmin = Number(obj.xmin);
      let ymax = Number(obj.ymax);
      let xmax = Number(obj.xmax);
      if ((!Number.isFinite(ymin) || !Number.isFinite(xmin)) && Array.isArray(obj.box_2d) && obj.box_2d.length === 4) {
        ymin = Number(obj.box_2d[0]);
        xmin = Number(obj.box_2d[1]);
        ymax = Number(obj.box_2d[2]);
        xmax = Number(obj.box_2d[3]);
      }
      ymin = Math.max(0, Math.min(990, ymin));
      xmin = Math.max(0, Math.min(990, xmin));
      ymax = Math.max(ymin + 15, Math.min(1000, ymax));
      xmax = Math.max(xmin + 15, Math.min(1000, xmax));
      if (Number.isFinite(ymin) && Number.isFinite(xmin) && Number.isFinite(ymax) && Number.isFinite(xmax)) {
        highlight = {
          label: String(obj.label || 'Target').trim().slice(0, 60),
          ymin,
          xmin,
          ymax,
          xmax,
          shape: obj.shape === 'rect' ? 'rect' : (obj.shape === 'oval' ? 'oval' : 'rect')
        };
      }
    } catch (_) { /* ignore malformed tag */ }
  }
  text = text.replace(re, '').replace(/\n{3,}/g, '\n\n').trim();
  return { text, highlight };
}

function extractLiveControlTask(raw) {
  let text = String(raw || '');
  let controlTask = '';
  const re = /\[\[CONTROL:\s*([^\]]+?)\s*\]\]/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[1] && m[1].trim()) controlTask = m[1].trim();
  }
  text = text.replace(re, '').replace(/\n{3,}/g, '\n\n').trim();
  return { text, controlTask };
}

function cleanLiveSpokenText(raw) {
  return String(raw || '')
    .replace(/\[\[SEARCH:[\s\S]*?\]\]/gi, '')
    .replace(/\[\[CONTROL:[\s\S]*?\]\]/gi, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>~]+/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

let cachedSttTarget = null;
let cachedTtsModel = null;
let cachedLiveTurnModel = null;
let ttsAbortController = null;
const deadTtsModels = new Set();
const deadLiveModels = new Set();
const deadSttModels = new Set();
const ttsPreviewCache = new Map();

async function fetchGoogleGenAi(apiKey, modelId, bodyObj, signalOrTimeoutMs, extraTimeoutMs = 0) {
  const key = String(apiKey || '').trim();
  const isAq = /^AQ\./i.test(key);
  let timeoutId = null;
  let ctrl = null;
  let signal = undefined;
  let parentSignal = null;
  let onParentAbort = null;
  if (signalOrTimeoutMs && typeof signalOrTimeoutMs === 'object' && 'aborted' in signalOrTimeoutMs) {
    parentSignal = signalOrTimeoutMs;
    if (extraTimeoutMs > 0) {
      ctrl = new AbortController();
      signal = ctrl.signal;
      if (parentSignal.aborted) ctrl.abort();
      else {
        onParentAbort = () => { try { ctrl.abort(); } catch (_) {} };
        parentSignal.addEventListener('abort', onParentAbort, { once: true });
      }
      timeoutId = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, extraTimeoutMs);
    } else {
      signal = parentSignal;
    }
  } else if (typeof signalOrTimeoutMs === 'number' && signalOrTimeoutMs > 0) {
    ctrl = new AbortController();
    signal = ctrl.signal;
    timeoutId = setTimeout(() => ctrl.abort(), signalOrTimeoutMs);
  }
  const primaryUrl = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(modelId) + ':generateContent';
  try {
    const res = await fetch(primaryUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key
      },
      signal,
      body: JSON.stringify(bodyObj)
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return { res, data };
    if (isAq && (res.status === 403 || res.status === 404 || res.status === 400) && !(parentSignal && parentSignal.aborted)) {
      try {
        const vxUrl = 'https://aiplatform.googleapis.com/v1/publishers/google/models/' + encodeURIComponent(modelId) + ':generateContent';
        const vRes = await fetch(vxUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          signal,
          body: JSON.stringify(bodyObj)
        });
        const vData = await vRes.json().catch(() => ({}));
        if (vRes.ok) return { res: vRes, data: vData };
      } catch (_) { /* ignore secondary Vertex Express error when Agent Platform API is disabled */ }
    }
    return { res, data };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    if (parentSignal && onParentAbort) {
      try { parentSignal.removeEventListener('abort', onParentAbort); } catch (_) {}
    }
  }
}

async function synthesizeWinRtNeuralTts(text, langHint) {
  if (process.platform !== 'win32') return null;
  const tmpWav = path.join(os.tmpdir(), 'brief-winrt-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6) + '.wav');
  try {
    const { execFile } = require('child_process');
    const wantArabic = /[\u0600-\u06FF]/.test(text) || /^ar/i.test(langHint);
    const wantHindi = /[\u0900-\u097F]/.test(text) || /^hi/i.test(langHint);
    const langPrefix = wantArabic ? 'ar' : (wantHindi ? 'hi' : 'en');
    const safeTextB64 = Buffer.from(String(text || ''), 'utf8').toString('base64');
    const ps = [
      'Add-Type -AssemblyName System.Runtime.WindowsRuntime',
      '$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq "IAsyncOperation`1" })[0]',
      'Function Await($WinRtTask, $ResultType) { $asTask = $asTaskGeneric.MakeGenericMethod($ResultType); $netTask = $asTask.Invoke($null, @($WinRtTask)); $netTask.Wait(-1) | Out-Null; $netTask.Result }',
      '[Windows.Media.SpeechSynthesis.SpeechSynthesizer,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime] | Out-Null',
      '$synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer',
      '$allV = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices',
      `$pick = $allV | Where-Object { $_.DisplayName -notmatch "Google|Android|Samsung|Naayf|David|Zira|Mark|Desktop" -and $_.Language -like "${langPrefix}*" -and $_.Gender -eq "Male" } | Select-Object -First 1`,
      `if (-not $pick) { $pick = $allV | Where-Object { $_.DisplayName -notmatch "Google|Android|Samsung|Naayf|David|Zira|Mark|Desktop" -and $_.Language -like "${langPrefix}*" } | Select-Object -First 1 }`,
      `if (-not $pick) { $pick = $allV | Where-Object { $_.DisplayName -notmatch "Google|Android|Samsung|Naayf" -and $_.Language -like "${langPrefix}*" } | Select-Object -First 1 }`,
      `if (-not $pick) { throw "No matching WinRT voice for ${langPrefix}" }`,
      '$synth.Voice = $pick',
      `$txt = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String("${safeTextB64}"))`,
      '$stream = Await ($synth.SynthesizeTextToStreamAsync($txt)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])',
      '$netStream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)',
      `$fs = [System.IO.File]::Create('${tmpWav.replace(/'/g, "''")}')`,
      '$netStream.CopyTo($fs)',
      '$fs.Dispose(); $netStream.Dispose(); $stream.Dispose(); $synth.Dispose()'
    ].join('; ');
    const encoded = Buffer.from(ps, 'utf16le').toString('base64');
    const ok = await new Promise((resolve) => {
      execFile('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true, timeout: 14000 }, (err) => resolve(!err));
    });
    if (ok && fs.existsSync(tmpWav)) {
      const buf = await fsp.readFile(tmpWav);
      if (buf.length > 100) {
        return { ok: true, audioBase64: buf.toString('base64'), mimeType: 'audio/wav', engine: 'winrt-onecore-tts' };
      }
    }
  } catch (_) {
    /* ignore */
  } finally {
    fsp.unlink(tmpWav).catch(() => {});
  }
  return null;
}

function registerStopHotkey(accelerator) {
  if (registeredHotkey) {
    try { globalShortcut.unregister(registeredHotkey); } catch (_) { /* ignore */ }
    registeredHotkey = '';
  }
  const accel = String(accelerator || 'CommandOrControl+Alt+Q').trim();
  if (!accel) return { ok: false, error: 'Hotkey cannot be empty.' };
  let ok = false;
  try {
    ok = globalShortcut.register(accel, () => {
      agent.stop('Global emergency stop hotkey (' + accel + ') pressed.');
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    });
  } catch (e) {
    return { ok: false, error: e.message };
  }
  if (ok) registeredHotkey = accel;
  return { ok, hotkey: accel, error: ok ? null : 'Could not register hotkey "' + accel + '" (it may already be in use by another app).' };
}

function buildAppMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ label: 'Brief', submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'quit' }] }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Chat', accelerator: 'CmdOrCtrl+N', click: () => mainWindow && mainWindow.webContents.executeJavaScript('window.__locallyMenuAction && window.__locallyMenuAction("new-chat")').catch(() => {}) },
        { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: () => mainWindow && mainWindow.webContents.executeJavaScript('window.__locallyMenuAction && window.__locallyMenuAction("settings")').catch(() => {}) },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' }
      ]
    },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Help',
      submenu: [
        { label: 'OS Permissions Guide', click: () => mainWindow && mainWindow.webContents.executeJavaScript('window.__locallyMenuAction && window.__locallyMenuAction("permissions")').catch(() => {}) },
        { label: 'Emergency Stop Now', click: () => agent.stop('Stopped from Help menu.') }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function chooseDefaultModelIfNeeded(match, models, provider) {
  const s = settingsStore.get();
  const prov = provider || (match && match.provider) || s.provider || 'gemini';
  const validIds = new Set((models || []).map((m) => m.id));
  const cleanPatch = {};
  if (s.customModel && !validIds.has(stripModelPrefix(s.customModel))) {
    cleanPatch.customModel = '';
  }
  if (s.roles && typeof s.roles === 'object') {
    const nextRoles = Object.assign({}, s.roles);
    let roleChanged = false;
    for (const rk of ['chat', 'agent', 'fast', 'planner']) {
      if (nextRoles[rk] && !validIds.has(stripModelPrefix(nextRoles[rk]))) {
        nextRoles[rk] = '';
        roleChanged = true;
      }
    }
    if (roleChanged) cleanPatch.roles = nextRoles;
  }
  if (Object.keys(cleanPatch).length) settingsStore.set(cleanPatch);

  if (s.activeModel && !/customtools/i.test(s.activeModel)) {
    const exists = validIds.has(stripModelPrefix(s.activeModel));
    if (exists) return;
  }
  const p = (match && match.presets) || {};
  let pick = '';
  if (prov === 'openai') {
    pick = (p.gpt61terra && p.gpt61terra.id) ||
      (p.gpt6luna && p.gpt6luna.id) ||
      (p.gpt6sol && p.gpt6sol.id) ||
      (p.gpt63astra && p.gpt63astra.id) ||
      (p.gpt62astra && p.gpt62astra.id) ||
      (match && match.bestFlash) ||
      (match && match.fast) ||
      ((models[0] || {}).id || '');
  } else if (prov === 'anthropic') {
    pick = (p.claudesonnet56 && p.claudesonnet56.id) ||
      (p.claudehaiku55 && p.claudehaiku55.id) ||
      (p.claudeopus56 && p.claudeopus56.id) ||
      (p.claudefable52 && p.claudefable52.id) ||
      (match && match.bestFlash) ||
      (match && match.fast) ||
      ((models[0] || {}).id || '');
  } else if (prov === 'openrouter') {
    pick = (p.or_flash38 && p.or_flash38.id) ||
      (p.or_flashlite35 && p.or_flashlite35.id) ||
      (p.or_gpt61terra && p.or_gpt61terra.id) ||
      (p.or_sonnet56 && p.or_sonnet56.id) ||
      ((models[0] || {}).id || 'google/gemini-3.8-flash');
  } else {
    pick = (p.flash38 && p.flash38.id) ||
      (p.flashlite35 && p.flashlite35.id) ||
      (p.hydrogen && p.hydrogen.id) ||
      (p.helium && p.helium.id) ||
      (p.neon && p.neon.id) ||
      (p.carbon && p.carbon.id) ||
      (match && match.bestFlash) ||
      (match && match.fast) ||
      (match && match.bestPro) ||
      ((models.find((m) => m.methods && m.methods.includes('generateContent')) || {}).id || '');
  }
  if (pick) settingsStore.set({ activeModel: pick, provider: prov });
}

/* ------------------------------------------------------------------ */
/* IPC handlers                                                       */
/* ------------------------------------------------------------------ */

function setupIpc() {
  ipcMain.handle('app:bootstrap', async () => {
    await keyStore.init();
    const s = settingsStore.get();
    const c = chatsStore.get();
    const diag = await Promise.race([
      getOsPermissionsInfo(automation, { systemPreferences }).catch(() => null),
      new Promise((r) => setTimeout(() => r(null), 300))
    ]);
    const activeProv = getConfirmedProvider();
    const activeKey = getActiveProviderKey();
    const provInfo = providerMeta(activeProv);
    const firstRunRequested = !!firstRunPending;
    firstRunPending = false;
    return {
      version: app.getVersion(),
      buildNumber: 289,
      auth: authManager.status(),
      userDataDir,
      firstRunRequested,
      os: { platform: process.platform, release: os.release(), type: os.type(), arch: os.arch(), backendName: automation.name },
      displays: screenSvc.displays(),
      diagnostics: diag,
      key: { has: !!activeKey, masked: activeKey ? keyStore.masked(activeProv) : '', backend: keyStore.backend(), available: await keyStore.available(), slots: keyStore.slots() },
      slots: keyStore.slots(),
      provider: activeProv,
      providerInfo: provInfo,
      settings: s,
      chatsData: c,
      models: cachedModels,
      match: cachedMatch,
      presets: provInfo.presets,
      usage: gemini.usage,
      status: currentStatus,
      hotkey: registeredHotkey || s.hotkey,
      log: actionLog,
      mcpServers: mcpManager.list(),
      mcpBridge: mcpManager.getBridgeInfo()
    };
  });

  ipcMain.handle('app:show-main', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
    return true;
  });

  ipcMain.handle('app:open-external', async (_e, url) => {
    if (typeof url === 'string' && /^(https?:|x-apple\.systempreferences:|ms-settings:)/i.test(url)) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });

  ipcMain.handle('app:open-path', async (_e, p) => {
    const resolved = resolvePath(p);
    const err = await shell.openPath(resolved);
    if (err) throw new Error(err);
    return resolved;
  });

  async function readAttachmentFiles(filePaths) {
    const out = [];
    for (const filePath of (filePaths || []).slice(0, 6)) {
      const name = path.basename(filePath);
      const ext = path.extname(name).toLowerCase();
      const st = await fsp.stat(filePath).catch(() => null);
      if (!st) continue;
      if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) {
        if (st.size > 8 * 1024 * 1024) continue;
        const buf = await fsp.readFile(filePath);
        const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg';
        out.push({ name, path: filePath, kind: 'image', mime, base64: buf.toString('base64'), size: st.size });
      } else {
        let txt = '';
        if (st.size <= 1024 * 1024) {
          txt = await fsp.readFile(filePath, 'utf8').catch(() => '');
        }
        if (txt && !txt.includes('\u0000')) {
          out.push({ name, path: filePath, kind: 'text', textContent: txt, size: st.size });
        } else {
          out.push({
            name,
            path: filePath,
            kind: 'file',
            textContent: `Attached file on disk:\nPath: ${filePath}\nSize: ${st.size} bytes\nExtension: ${ext || '(none)'}\n(Inspect, open, or process this path using your file/terminal/desktop tools if needed.)`,
            size: st.size
          });
        }
      }
    }
    return out;
  }

  ipcMain.handle('app:read-clipboard', async () => {
    try {
      const { clipboard } = require('electron');
      const img = clipboard.readImage();
      if (img && !img.isEmpty()) {
        const pngBuf = img.toPNG();
        if (pngBuf && pngBuf.length > 0 && pngBuf.length <= 12 * 1024 * 1024) {
          const sz = img.getSize();
          return {
            hasImage: true,
            attachment: {
              name: `Pasted photo (${sz.width}×${sz.height}).png`,
              kind: 'image',
              mime: 'image/png',
              base64: pngBuf.toString('base64'),
              size: pngBuf.length
            },
            text: clipboard.readText() || ''
          };
        }
      }
      return { hasImage: false, text: clipboard.readText() || '' };
    } catch (_) {
      return { hasImage: false, text: '' };
    }
  });

  ipcMain.handle('app:write-clipboard', async (_e, text) => {
    try {
      const { clipboard } = require('electron');
      clipboard.writeText(String(text || ''));
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err && err.message) || 'Clipboard write failed' };
    }
  });

  ipcMain.handle('app:pick-folder', async (_e, defaultPath) => {
    const opts = { properties: ['openDirectory'] };
    if (defaultPath && fs.existsSync(defaultPath)) opts.defaultPath = defaultPath;
    const res = await dialog.showOpenDialog(mainWindow, opts);
    if (res.canceled || !res.filePaths.length) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('app:pick-files', async (_e, opts) => {
    const dlgOpts = { properties: ['openFile', 'multiSelections'] };
    if (opts && opts.defaultPath && fs.existsSync(String(opts.defaultPath))) {
      dlgOpts.defaultPath = String(opts.defaultPath);
    }
    const res = await dialog.showOpenDialog(mainWindow, dlgOpts);
    if (res.canceled || !res.filePaths.length) return [];
    return await readAttachmentFiles(res.filePaths);
  });

  ipcMain.handle('app:pick-folder-attachment', async (_e, opts) => {
    const dlgOpts = { properties: ['openDirectory'] };
    if (opts && opts.defaultPath && fs.existsSync(String(opts.defaultPath))) {
      dlgOpts.defaultPath = String(opts.defaultPath);
    }
    const res = await dialog.showOpenDialog(mainWindow, dlgOpts);
    if (res.canceled || !res.filePaths.length) return null;
    const folderPath = res.filePaths[0];
    const entries = await fsp.readdir(folderPath, { withFileTypes: true }).catch(() => []);
    const listed = entries.slice(0, 80).map((ent) => (ent.isDirectory() ? '[DIR]  ' : '[FILE] ') + ent.name);
    if (entries.length > 80) listed.push(`... and ${entries.length - 80} more item(s)`);
    return {
      name: 'Folder: ' + (path.basename(folderPath) || folderPath),
      path: folderPath,
      kind: 'folder',
      textContent: `Attached Folder Path: ${folderPath}\nItems (${entries.length}):\n${listed.join('\n') || '(empty folder)'}`,
      size: entries.length
    };
  });

  ipcMain.handle('app:check-update', async () => {
    const ts = Date.now();
    let feed = null;
    for (const u of [
      'https://raw.githubusercontent.com/albrhe1466-dotcom/Brief/main/news.json?t=' + ts,
      'https://albrhe1466-dotcom.github.io/Brief/news.json?t=' + ts
    ]) {
      try {
        const r = await fetch(u, { headers: { 'Cache-Control': 'no-cache, no-store', 'Pragma': 'no-cache' } });
        if (r.ok) {
          const j = await r.json();
          if (j && j.version) { feed = j; break; }
        }
      } catch (_) { /* try next */ }
    }
    for (const apiUrl of [
      'https://api.github.com/repos/albrhe1466-dotcom/Brief/releases/latest',
      'https://api.github.com/repos/albrhe1466-dotcom/Brief/releases/tags/v2.5.8'
    ]) {
      try {
        const gr = await fetch(apiUrl, {
          headers: { 'Accept': 'application/vnd.github+json', 'Cache-Control': 'no-cache' }
        });
        if (!gr.ok) continue;
        const gh = await gr.json();
        const ghVer = String(gh.tag_name || '').replace(/^v/i, '');
        const assets = Array.isArray(gh.assets) ? gh.assets : [];
        const findAsset = (re) => {
          const a = assets.find((x) => x && re.test(String(x.name || '')));
          return a ? a.browser_download_url : '';
        };
        const apkHit = findAsset(/^Brief-Android-v.*\.apk$/i) || findAsset(/^Brief-Android\.apk$/i);
        const winHit = findAsset(/^Brief-Setup\.exe$/i);
        const debHit = findAsset(/^Brief-Linux-x64\.deb$/i);
        const cmpSem = (a, b) => {
          const p = (s) => {
            const [c, pre = ''] = String(s || '').replace(/^v/i, '').split('-', 2);
            const n = c.split('.').map((x) => parseInt(x, 10) || 0);
            return { n: [n[0] || 0, n[1] || 0, n[2] || 0], pre: pre.toLowerCase() };
          };
          const pa = p(a), pb = p(b);
          for (let i = 0; i < 3; i++) if (pa.n[i] !== pb.n[i]) return pa.n[i] - pb.n[i];
          if (!pa.pre && pb.pre) return 1;
          if (pa.pre && !pb.pre) return -1;
          return pa.pre.localeCompare(pb.pre);
        };
        const feedVer = feed && feed.version ? String(feed.version) : '';
        const ghSameOrNewer = !!ghVer && (!feedVer || cmpSem(ghVer, feedVer) >= 0);
        feed = Object.assign({}, feed || {}, {
          version: (ghVer && (!feedVer || cmpSem(ghVer, feedVer) > 0)) ? ghVer : (feedVer || ghVer),
          apkUrl: (ghSameOrNewer && apkHit) || (feed && feed.apkUrl),
          winUrl: (ghSameOrNewer && winHit) || (feed && feed.winUrl),
          linuxDebUrl: (ghSameOrNewer && debHit) || (feed && feed.linuxDebUrl)
        });
        break;
      } catch (_) { /* try next */ }
    }
    return feed || { ok: false };
  });

  ipcMain.handle('app:install-update', async (_e, rawUrl) => {
    const releaseTag = 'v' + app.getVersion();
    const cleanUrl = String(rawUrl || '').trim() ||
      (process.platform === 'linux'
        ? `https://github.com/albrhe1466-dotcom/Brief/releases/download/${releaseTag}/Brief-Linux-x64.deb`
        : `https://github.com/albrhe1466-dotcom/Brief/releases/download/${releaseTag}/Brief-Setup.exe`);
    if (process.platform !== 'win32') {
      await shell.openExternal(cleanUrl);
      return { ok: true, mode: 'browser' };
    }
    try {
      const destPath = path.join(os.tmpdir(), 'Brief-Setup-Update-' + Date.now() + '.exe');
      const resp = await fetch(cleanUrl, { redirect: 'follow' });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length < 40000) throw new Error('Downloaded installer was incomplete.');
      await fsp.writeFile(destPath, buf);
      const { spawn } = require('child_process');
      const child = spawn(destPath, [], { detached: true, stdio: 'ignore', windowsHide: false });
      child.unref();
      return { ok: true, mode: 'launched', path: destPath };
    } catch (err) {
      await shell.openExternal(cleanUrl);
      return { ok: true, mode: 'browser', fallbackError: err.message };
    }
  });

  ipcMain.handle('app:capture-screenshot-attachment', async () => {
    const wasVisible = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized();
    if (wasVisible) {
      mainWindow.minimize();
      await new Promise((r) => setTimeout(r, 180));
    }
    try {
      const shot = await screenSvc.capture({ format: 'png' });
      return {
        name: 'Screenshot-' + new Date().toISOString().replace(/[:.]/g, '-').slice(11, 19) + '.png',
        path: '',
        kind: 'image',
        mime: 'image/png',
        base64: shot.base64,
        size: Buffer.byteLength(shot.base64, 'base64')
      };
    } finally {
      if (wasVisible && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    }
  });

  ipcMain.handle('app:list-drives', async () => {
    const places = [];
    const quick = [
      { id: 'desktop', label: 'Desktop', kind: 'folder', path: resolvePath('Desktop') },
      { id: 'documents', label: 'Documents', kind: 'folder', path: resolvePath('Documents') },
      { id: 'downloads', label: 'Downloads', kind: 'folder', path: resolvePath('Downloads') }
    ];
    const cloudCandidates = [
      { id: 'onedrive', label: 'OneDrive', path: process.env.OneDrive || process.env.OneDriveConsumer || '' },
      { id: 'onedrive-work', label: 'OneDrive Work', path: process.env.OneDriveCommercial || '' },
      { id: 'gdrive', label: 'Google Drive', path: path.join(os.homedir(), 'Google Drive') },
      { id: 'gdrive-my', label: 'Google Drive', path: path.join(os.homedir(), 'My Drive') },
      { id: 'dropbox', label: 'Dropbox', path: path.join(os.homedir(), 'Dropbox') }
    ];
    for (const q of quick) {
      if (q.path && fs.existsSync(q.path)) places.push(q);
    }
    for (const c of cloudCandidates) {
      if (c.path && fs.existsSync(c.path) && !places.some((p) => p.path === c.path)) {
        places.push({ id: c.id, label: c.label, kind: 'cloud', path: c.path });
      }
    }
    const drives = [];
    if (process.platform === 'win32') {
      const { execFile } = require('child_process');
      const psOut = await new Promise((resolve) => {
        execFile('powershell.exe', [
          '-NoProfile',
          '-Command',
          "[System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady } | ForEach-Object { [pscustomobject]@{ path=$_.Name; label=$_.VolumeLabel; driveType=[string]$_.DriveType; freeGB=[math]::Round($_.AvailableFreeSpace/1GB,1); totalGB=[math]::Round($_.TotalSize/1GB,1) } } | ConvertTo-Json -Compress"
        ], { timeout: 3000 }, (err, stdout) => resolve(err ? '' : String(stdout || '').trim()));
      });
      if (psOut) {
        try {
          const parsed = JSON.parse(psOut);
          const arr = Array.isArray(parsed) ? parsed : [parsed];
          for (const d of arr) {
            if (!d || !d.path) continue;
            const letter = String(d.path).replace(/\\+$/, '');
            const vol = d.label ? `${letter} (${d.label})` : `${letter} Drive`;
            drives.push({
              id: 'drive-' + letter[0].toLowerCase(),
              label: vol,
              sub: `${d.freeGB} GB free of ${d.totalGB} GB`,
              kind: 'drive',
              path: d.path
            });
          }
        } catch (_) { /* ignore */ }
      }
    }
    return { drives, places };
  });

  let lastValidatedCandidate = null;

  ipcMain.handle('key:status', async () => {
    await keyStore.init();
    return {
      has: keyStore.has(),
      masked: keyStore.masked(),
      backend: keyStore.backend(),
      available: await keyStore.available(),
      slots: keyStore.slots()
    };
  });

  ipcMain.handle('key:slots', async () => {
    await keyStore.init();
    return keyStore.slots();
  });

  ipcMain.handle('key:switch-slot', async (_e, { provider }) => {
    await keyStore.init();
    const p = String(provider || '').toLowerCase();
    const provInfo = providerMeta(p);
    agent.clearModelCooldowns();
    settingsStore.set({ provider: p });
    const k = await keyStore.getAsync(p);
    if (!k) {
      keyStore.clearActivePointer();
      cachedModels = [];
      cachedMatch = null;
      chooseDefaultModelIfNeeded(matchPresetsForProvider(p, []), [], p);
      await authManager.syncCurrentAccountVault().catch(() => {});
      const outBundle = {
        validation: { status: 'nokey', icon: '🔑', title: `No ${provInfo.name} key saved`, message: `Add your ${provInfo.name} API key in Settings -> API Keys to run ${provInfo.name} models.`, steps: [], provider: p },
        provider: p,
        providerInfo: provInfo,
        presets: provInfo.presets,
        key: { has: false, masked: '', backend: keyStore.backend(), slots: keyStore.slots() },
        slots: keyStore.slots(),
        models: [],
        match: null,
        settings: settingsStore.get()
      };
      broadcast('models:updated', outBundle);
      return outBundle;
    }
    await keyStore.set(k, p);
    const res = await gemini.validate(k, settingsStore.get().activeModel);
    cachedModels = res.models || [];
    cachedMatch = res.match || null;
    if (cachedMatch) chooseDefaultModelIfNeeded(cachedMatch, cachedModels, p);
    await authManager.syncCurrentAccountVault().catch(() => {});
    settingsStore.set({
      lastValidation: { status: res.status, icon: res.icon, title: res.title, message: res.message, testModel: res.testModel, provider: p, at: new Date().toISOString() }
    });
    const outBundle = {
      validation: res,
      provider: p,
      providerInfo: provInfo,
      presets: provInfo.presets,
      key: { has: keyStore.has(p), masked: keyStore.masked(p), backend: keyStore.backend(), slots: keyStore.slots() },
      slots: keyStore.slots(),
      models: cachedModels,
      match: cachedMatch,
      settings: settingsStore.get()
    };
    broadcast('models:updated', outBundle);
    return outBundle;
  });

  ipcMain.handle('key:test-only', async (_e, { key, testModel }) => {
    const trimmed = String(key || '').trim();
    const prov = detectKeyProvider(trimmed);
    const provInfo = providerMeta(prov);
    if (!trimmed) {
      return { validation: { status: 'nokey', icon: '❌', title: 'No key entered', message: 'Paste your Gemini, OpenAI, or Claude API key first.', steps: [], provider: prov }, provider: prov, providerInfo: provInfo, presets: provInfo.presets, models: [], match: null };
    }
    const res = await gemini.validate(trimmed, testModel || settingsStore.get().activeModel);
    if (res.status !== 'invalid' && res.status !== 'nokey') {
      lastValidatedCandidate = {
        key: trimmed,
        provider: prov,
        validation: res,
        models: res.models || [],
        match: res.match || null
      };
    }
    return { validation: res, provider: prov, providerInfo: provInfo, presets: provInfo.presets, models: res.models || [], match: res.match || null };
  });

  ipcMain.handle('key:save-only', async (_e, { key, testModel }) => {
    const trimmed = String(key || '').trim();
    if (!trimmed) throw new Error('Enter an API key before saving.');
    const prov = detectKeyProvider(trimmed);
    const provInfo = providerMeta(prov);
    let res;
    let models = [];
    let match = null;
    if (lastValidatedCandidate && lastValidatedCandidate.key === trimmed) {
      res = lastValidatedCandidate.validation;
      models = lastValidatedCandidate.models || [];
      match = lastValidatedCandidate.match || null;
    } else {
      res = await gemini.validate(trimmed, testModel || settingsStore.get().activeModel);
      models = res.models || [];
      match = res.match || null;
    }
    if (res.status === 'invalid' || res.status === 'nokey') {
      return {
        validation: res,
        provider: prov,
        providerInfo: provInfo,
        presets: provInfo.presets,
        key: { has: keyStore.has(), masked: keyStore.masked(), backend: keyStore.backend() },
        models: cachedModels,
        match: cachedMatch,
        settings: settingsStore.get()
      };
    }
    if (models.length) {
      cachedModels = models;
      cachedMatch = match;
    }
    await keyStore.set(trimmed);
    agent.clearModelCooldowns();
    settingsStore.set({ provider: prov });
    if (cachedMatch) chooseDefaultModelIfNeeded(cachedMatch, cachedModels, prov);
    await authManager.syncCurrentAccountVault().catch(() => {});
    settingsStore.set({
      lastValidation: { status: res.status, icon: res.icon, title: res.title, message: res.message, testModel: res.testModel, provider: prov, at: new Date().toISOString() }
    });
    const outBundle = {
      validation: res,
      provider: prov,
      providerInfo: provInfo,
      presets: provInfo.presets,
      key: { has: keyStore.has(), masked: keyStore.masked(), backend: keyStore.backend(), slots: keyStore.slots() },
      slots: keyStore.slots(),
      models: cachedModels,
      match: cachedMatch,
      settings: settingsStore.get()
    };
    broadcast('models:updated', outBundle);
    return outBundle;
  });

  ipcMain.handle('key:save-validate', async (_e, { key, testModel }) => {
    const trimmed = String(key || '').trim();
    const prov = detectKeyProvider(trimmed);
    const provInfo = providerMeta(prov);
    const res = await gemini.validate(trimmed, testModel || settingsStore.get().activeModel);
    if (res.models && res.models.length) {
      cachedModels = res.models;
      cachedMatch = res.match;
    }
    // Save encrypted locally whenever key itself isn't invalid (e.g. valid, rate-limited, or model noaccess)
    if (res.status !== 'invalid' && res.status !== 'nokey') {
      await keyStore.set(trimmed);
      agent.clearModelCooldowns();
      settingsStore.set({ provider: prov });
      if (cachedMatch) chooseDefaultModelIfNeeded(cachedMatch, cachedModels, prov);
      await authManager.syncCurrentAccountVault().catch(() => {});
    }
    settingsStore.set({
      lastValidation: { status: res.status, icon: res.icon, title: res.title, message: res.message, testModel: res.testModel, provider: prov, at: new Date().toISOString() }
    });
    const outBundle = {
      validation: res,
      provider: prov,
      providerInfo: provInfo,
      presets: provInfo.presets,
      key: { has: keyStore.has(), masked: keyStore.masked(), backend: keyStore.backend(), slots: keyStore.slots() },
      slots: keyStore.slots(),
      models: cachedModels,
      match: cachedMatch,
      settings: settingsStore.get()
    };
    broadcast('models:updated', outBundle);
    return outBundle;
  });

  ipcMain.handle('key:validate-current', async (_e, { testModel }) => {
    const k = await keyStore.getAsync();
    if (!k) return { validation: { status: 'nokey', icon: '❌', title: 'No key saved', message: 'Enter an API key first.', steps: [] } };
    const prov = detectKeyProvider(k);
    const provInfo = providerMeta(prov);
    const res = await gemini.validate(k, testModel || settingsStore.get().activeModel);
    if (res.models && res.models.length) {
      cachedModels = res.models;
      cachedMatch = res.match;
      settingsStore.set({ provider: prov });
      chooseDefaultModelIfNeeded(cachedMatch, cachedModels, prov);
    }
    settingsStore.set({
      lastValidation: { status: res.status, icon: res.icon, title: res.title, message: res.message, testModel: res.testModel, provider: prov, at: new Date().toISOString() }
    });
    return { validation: res, provider: prov, providerInfo: provInfo, presets: provInfo.presets, models: cachedModels, match: cachedMatch, settings: settingsStore.get(), slots: keyStore.slots() };
  });

  ipcMain.handle('key:remove', (_e, opts) => {
    lastValidatedCandidate = null;
    agent.clearModelCooldowns();
    const targetProv = opts && opts.provider ? String(opts.provider) : undefined;
    keyStore.remove(targetProv);
    if (!targetProv) {
      cachedModels = [];
      cachedMatch = null;
      settingsStore.set({ lastValidation: null });
    }
    authManager.syncCurrentAccountVault().catch(() => {});
    return { has: keyStore.has(), masked: keyStore.masked(), slots: keyStore.slots() };
  });

  ipcMain.handle('models:refresh', async () => {
    const k = await keyStore.getAsync();
    if (!k) throw new Error('No API key is saved.');
    const prov = detectKeyProvider(k);
    const provInfo = providerMeta(prov);
    const models = await gemini.listModels(k);
    cachedModels = models;
    cachedMatch = matchPresetsForProvider(prov, models);
    settingsStore.set({ provider: prov });
    chooseDefaultModelIfNeeded(cachedMatch, cachedModels, prov);
    return { provider: prov, providerInfo: provInfo, presets: provInfo.presets, models: cachedModels, match: cachedMatch, settings: settingsStore.get() };
  });

  ipcMain.handle('models:test', async (_e, { modelId }) => {
    const k = await keyStore.getAsync();
    if (!k) throw new Error('No API key is saved.');
    return await gemini.validate(k, stripModelPrefix(modelId));
  });

  ipcMain.handle('usage:get', () => gemini.usage);
  ipcMain.handle('usage:reset', () => { gemini.resetUsage(); return gemini.usage; });

  ipcMain.handle('settings:update', (_e, patch) => {
    const clean = Object.assign({}, patch || {});
    delete clean.permissionMode; // permissionMode changes must go through permission:set
    const next = settingsStore.set(clean);
    if (clean.showWidget !== undefined && widgetWindow && !widgetWindow.isDestroyed()) {
      if (clean.showWidget && currentStatus.running && currentStatus.mode === 'work') widgetWindow.showInactive();
      else widgetWindow.hide();
    }
    authManager.syncCurrentAccountVault().catch(() => {});
    broadcast('settings:changed', next);
    return next;
  });

  ipcMain.handle('permission:set', (_e, { mode }) => {
    if (!['ask', 'full', 'chat'].includes(mode)) throw new Error('Unknown permission mode.');
    const next = settingsStore.set({ permissionMode: mode });
    currentStatus = Object.assign({}, currentStatus, { permissionMode: mode });
    broadcast('agent:status', currentStatus);
    broadcast('settings:changed', next);
    return { ok: true, settings: next };
  });

  ipcMain.handle('hotkey:set', (_e, { accelerator }) => {
    const res = registerStopHotkey(accelerator);
    if (res.ok) settingsStore.set({ hotkey: res.hotkey });
    return res;
  });

  ipcMain.handle('chats:save', (_e, data) => {
    chatsStore.replace(redactSecrets(data || { chats: [], projects: [] }));
    authManager.syncCurrentAccountVault().catch(() => {});
    return true;
  });

  ipcMain.handle('security:content-shield', (_e, p) => {
    if (mainWindow && !mainWindow.isDestroyed() && typeof mainWindow.setContentProtection === 'function') {
      try { mainWindow.setContentProtection(!!(p && p.active)); } catch (_) {}
    }
    return { ok: true };
  });

  ipcMain.handle('auth:status', () => authManager.status());
  ipcMain.handle('auth:signup', (_e, p) => authManager.signUp(p || {}));
  ipcMain.handle('auth:signin-step1', (_e, p) => authManager.signInStep1(p || {}));
  ipcMain.handle('auth:forgot-step1', (_e, p) => authManager.forgotPasswordStep1(p || {}));
  ipcMain.handle('auth:forgot-reset', async (_e, p) => {
    const out = await authManager.resetPasswordWith2fa(p || {});
    if (out && out.ok) {
      agent.clearModelCooldowns();
      const k = await keyStore.getAsync();
      if (k) {
        try {
          const v = await gemini.validate(k, settingsStore.get().activeModel);
          cachedModels = v.models || [];
          cachedMatch = v.match || null;
        } catch (_) {}
      }
    }
    return out;
  });
  ipcMain.handle('auth:verify-2fa', async (_e, p) => {
    const out = await authManager.verify2fa(p || {});
    if (out && out.ok) {
      agent.clearModelCooldowns();
      const k = await keyStore.getAsync();
      if (k) {
        try {
          const v = await gemini.validate(k, settingsStore.get().activeModel);
          cachedModels = v.models || [];
          cachedMatch = v.match || null;
        } catch (_) {}
      }
    }
    return out;
  });
  ipcMain.handle('auth:signout', () => {
    agent.clearModelCooldowns();
    cachedModels = [];
    cachedMatch = null;
    return authManager.signOut();
  });
  ipcMain.handle('auth:mailer-status', () => authManager.mailerStatus());
  ipcMain.handle('auth:configure-mailer', (_e, p) => authManager.configureMailer(p || {}));
  ipcMain.handle('auth:google-oauth-status', () => authManager.getGoogleOAuthConfig());
  ipcMain.handle('auth:google-oauth-configure', (_e, p) => authManager.configureGoogleOAuth(p || {}));
  ipcMain.handle('auth:google-oauth-clear', () => authManager.clearGoogleOAuth());
  ipcMain.handle('auth:google-cancel', () => authManager.cancelGoogleOAuth());
  ipcMain.handle('auth:google-signin', async () => {
    const out = await authManager.startGoogleOAuthSignIn({
      openExternal: (url) => shell.openExternal(url),
      onFocusWindow: () => focusMainWindowForUser()
    });
    if (out && out.ok) {
      agent.clearModelCooldowns();
      const k = await keyStore.getAsync();
      if (k) {
        try {
          const v = await gemini.validate(k, settingsStore.get().activeModel);
          cachedModels = v.models || [];
          cachedMatch = v.match || null;
        } catch (_) {}
      }
    }
    return out;
  });

  ipcMain.handle('os:diagnostics', async () => ({
    displays: screenSvc.displays(),
    diagnostics: await getOsPermissionsInfo(automation, { systemPreferences })
  }));

  ipcMain.handle('os:test-automation', async () => {
    const results = [];
    try {
      const shot = await screenSvc.capture({ maxWidth: 480, format: 'jpeg' });
      results.push({ test: 'Screenshot capture', ok: true, detail: `Captured ${shot.width}×${shot.height} (physical ${shot.physical.width}×${shot.physical.height}) on display #${shot.index}` });
    } catch (e) {
      results.push({ test: 'Screenshot capture', ok: false, detail: e.message });
    }
    try {
      const pos = await automation.position();
      const moved = await automation.move(pos.x + 12, pos.y + 8, 120);
      await automation.move(pos.x, pos.y, 120);
      results.push({ test: 'Real cursor control', ok: true, detail: `Moved pointer from (${pos.x}, ${pos.y}) → (${moved.x}, ${moved.y}) and back.` });
    } catch (e) {
      results.push({ test: 'Real cursor control', ok: false, detail: e.message });
    }
    return { results, displays: screenSvc.displays() };
  });

  ipcMain.handle('os:test-overlay', async () => {
    const d = screenSvc.currentDisplay();
    const b = d.bounds;
    const cx = b.x + Math.round(b.width * 0.5);
    const cy = b.y + Math.round(b.height * 0.45);
    const prevPt = screen.getCursorScreenPoint();
    await setNativeBlackCursor(true);
    try {
      const p1 = screen.dipToScreenPoint({ x: cx - 160, y: cy - 60 });
      const p2 = screen.dipToScreenPoint({ x: cx + 160, y: cy + 60 });
      forwardCursorEvent({ kind: 'move', x: cx - 160, y: cy - 60, ms: 200 });
      await automation.move(p1.x, p1.y, 200).catch(() => {});
      await new Promise((r) => setTimeout(r, 90));
      forwardCursorEvent({ kind: 'move', x: cx + 160, y: cy + 60, ms: 220 });
      await automation.move(p2.x, p2.y, 220).catch(() => {});
      forwardCursorEvent({ kind: 'click', x: cx + 160, y: cy + 60, button: 'left', count: 1 });
      await new Promise((r) => setTimeout(r, 600));
      const pBack = screen.dipToScreenPoint({ x: prevPt.x, y: prevPt.y });
      await automation.move(pBack.x, pBack.y, 160).catch(() => {});
    } finally {
      if (!agent.isRunning()) {
        await setNativeBlackCursor(false);
        forwardCursorEvent({ kind: 'hide' });
      }
    }
    return { ok: true, nativeCursor: process.platform === 'win32' };
  });

  ipcMain.handle('widget:toggle', (_e, show) => {
    const val = show === undefined ? !settingsStore.get().showWidget : !!show;
    settingsStore.set({ showWidget: val });
    if (widgetWindow && !widgetWindow.isDestroyed()) {
      if (val && currentStatus.running && currentStatus.mode === 'work') widgetWindow.showInactive();
      else widgetWindow.hide();
    }
    return val;
  });

  ipcMain.handle('cursor:toggle', (_e, show) => {
    const val = show === undefined ? !settingsStore.get().showOverlay : !!show;
    settingsStore.set({ showOverlay: val });
    if (!val && cursorWindow && !cursorWindow.isDestroyed()) cursorWindow.hide();
    return val;
  });

  ipcMain.handle('screenshare:list', async () => {
    return await screenSvc.listShareSources();
  });

  ipcMain.handle('screenshare:preview', async (_e, source) => {
    return await screenSvc.captureSharePreview(source);
  });

  ipcMain.handle('agent:plan-steps', async (_e, { prompt, mode, hasImages, hasLinks } = {}) => {
    const prov = getConfirmedProvider();
    const key = getActiveProviderKey();
    return await planTaskStepsWithHiddenModel({
      router: gemini,
      provider: prov,
      key,
      prompt: String(prompt || ''),
      mode: String(mode || 'chat'),
      hasImages: !!hasImages,
      hasLinks: !!hasLinks
    });
  });

  ipcMain.handle('agent:chat', async (_e, payload) => {
    const prov = getConfirmedProvider();
    const provInfo = providerMeta(prov);
    if (!getActiveProviderKey()) {
      throw new Error(`No ${provInfo.name} API key saved yet. Add your ${provInfo.name} API key in Settings -> API Keys to use ${provInfo.name} models.`);
    }
    if (!settingsStore.get().activeModel && cachedModels.length === 0 && startupModelsPromise) {
      await Promise.race([startupModelsPromise.catch(() => {}), new Promise((r) => setTimeout(r, 800))]);
    }
    try {
      const res = await agent.runChat(payload);
      if (mainWindow && !mainWindow.isDestroyed() && (!mainWindow.isFocused() || mainWindow.isMinimized())) {
        sendWindowsNotification({
          title: 'Brief replied',
          body: (res && res.text) ? String(res.text).slice(0, 180) : 'New message ready in Brief.'
        });
      }
      return res;
    } catch (err) {
      sendWindowsNotification({
        title: 'Brief encountered an error',
        body: (err && err.message) || 'Chat request failed.',
        urgency: 'critical'
      });
      throw err;
    }
  });

  ipcMain.handle('agent:work', async (_e, payload) => {
    const s = settingsStore.get();
    const prov = getConfirmedProvider();
    const provInfo = providerMeta(prov);
    if (!getActiveProviderKey()) {
      throw new Error(`No ${provInfo.name} API key saved yet. Add your ${provInfo.name} API key in Settings -> API Keys to use ${provInfo.name} models.`);
    }
    if (s.permissionMode === 'chat' && !(payload && payload.liveApprovedControl === true)) {
      throw new Error('Permission mode is set to "Chat only". Switch to "Ask for permission" or "Full access" (or the Work tab) to let Brief work on your computer.');
    }
    if (!settingsStore.get().activeModel && cachedModels.length === 0 && startupModelsPromise) {
      await Promise.race([startupModelsPromise.catch(() => {}), new Promise((r) => setTimeout(r, 800))]);
    }
    const isBgMode = String((payload && payload.workVisualMode) || s.briefWorkVisualMode || '').toLowerCase() === 'background';
    const shouldMin = !isBgMode && s.showOverlay !== false && s.minimizeDuringAgent !== false && mainWindow && !mainWindow.isDestroyed();
    if (shouldMin && s.permissionMode === 'full') mainWindow.minimize();
    try {
      const res = await agent.runWork(payload);
      const summary = (res && res.text) ? String(res.text).replace(/\s+/g, ' ').trim() : 'Desktop task finished.';
      const timePrefix = (res && res.elapsedLabel) ? ('Worked ' + res.elapsedLabel + ' · ') : '';
      sendWindowsNotification({
        title: res && res.stopped ? 'Brief stopped' : 'Brief finished working',
        body: (timePrefix + summary).slice(0, 200)
      });
      return res;
    } catch (err) {
      sendWindowsNotification({
        title: 'Brief encountered an error',
        body: (err && err.message) || 'Desktop task failed.',
        urgency: 'critical'
      });
      throw err;
    } finally {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isMinimized()) {
        mainWindow.restore();
        mainWindow.show();
      }
    }
  });

  ipcMain.handle('agent:stop', (_e, reason) => agent.stop(reason || 'Stopped by user.'));
  ipcMain.handle('agent:approval', (_e, decision) => agent.resolveApproval(decision));

  ipcMain.handle('voice:list-mics', async () => {
    const { execFile } = require('child_process');
    if (process.platform === 'win32') {
      const psCmd = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $eps = @(Get-PnpDevice -Class AudioEndpoint -Status OK -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -match 'Mic|Headset|Headphone|Line|Aux|Jack|Array|USB|Hands-Free|Input|Yeti|Fifine|HyperX|Rode|Shure|Elgato|Blue|Realtek' -and $_.FriendlyName -notmatch 'Speakers|Output|Monitor|HDMI|DisplayPort|Digital Output' } | Select-Object -ExpandProperty FriendlyName); $eps | ConvertTo-Json -Compress";
      const out = await new Promise((resolve) => {
        execFile('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', psCmd], { windowsHide: true, timeout: 3000 }, (err, stdout) => {
          resolve(err ? '' : String(stdout || '').trim());
        });
      });
      let devices = [];
      if (out) {
        try {
          const parsed = JSON.parse(out);
          devices = (Array.isArray(parsed) ? parsed : [parsed]).filter(Boolean).map((n) => ({ label: String(n).trim() }));
        } catch (_) {}
      }
      return { platform: 'win32', devices };
    }
    if (process.platform === 'linux') {
      const out = await new Promise((resolve) => {
        execFile('sh', ['-c', 'pactl list sources 2>/dev/null | grep -E "Name:|Description:" || arecord -l 2>/dev/null || true'], { timeout: 2500 }, (err, stdout) => {
          resolve(err ? '' : String(stdout || '').trim());
        });
      });
      const devices = [];
      for (const line of String(out || '').split(/\r?\n/)) {
        const m = /^\s*Description:\s*(.+)$/i.exec(line);
        if (m && m[1] && !/monitor of/i.test(m[1])) {
          devices.push({ label: m[1].trim() });
        }
      }
      return { platform: 'linux', devices };
    }
    return { platform: process.platform, devices: [] };
  });

  let warmLiveSpeechProc = null;
  let warmLiveSpeechListening = false;
  let warmLiveSpeechReady = false;

  function ensureWarmWindowsLiveSpeech() {
    if (process.platform !== 'win32') return null;
    if (warmLiveSpeechProc && !warmLiveSpeechProc.killed) return warmLiveSpeechProc;
    warmLiveSpeechReady = false;
    try {
      const { spawn } = require('child_process');
      // Compiled native C# SAPI host: events fire directly on SAPI's native audio thread (~80-150ms)
      // without ever being blocked by PowerShell's main-thread Console.In.ReadLine() loop!
      const csSource = [
        'using System;',
        'using System.Text;',
        'using System.Globalization;',
        'using System.Speech.Recognition;',
        'public static class BriefLiveSapi {',
        '  private static SpeechRecognitionEngine rec;',
        '  private static bool active = false;',
        '  private static readonly object gate = new object();',
        '  public static void Run() {',
        '    Console.InputEncoding = Encoding.UTF8;',
        '    Console.OutputEncoding = Encoding.UTF8;',
        '    try { rec = new SpeechRecognitionEngine(); } catch {',
        '      try {',
        '        var all = SpeechRecognitionEngine.InstalledRecognizers();',
        '        if (all != null && all.Count > 0) rec = new SpeechRecognitionEngine(all[0].Culture);',
        '      } catch {}',
        '    }',
        '    if (rec == null) { Console.Out.WriteLine("ERR:no-recognizer"); Console.Out.Flush(); return; }',
        '    rec.LoadGrammar(new DictationGrammar());',
        '    rec.InitialSilenceTimeout = TimeSpan.Zero;',
        '    rec.BabbleTimeout = TimeSpan.Zero;',
        '    rec.EndSilenceTimeout = TimeSpan.FromMilliseconds(260);',
        '    rec.EndSilenceTimeoutAmbiguous = TimeSpan.FromMilliseconds(160);',
        '    rec.SpeechHypothesized += (s, e) => {',
        '      if (active && e != null && e.Result != null && !string.IsNullOrWhiteSpace(e.Result.Text)) {',
        '        Console.Out.WriteLine("H:" + e.Result.Text.Trim());',
        '        Console.Out.Flush();',
        '      }',
        '    };',
        '    rec.SpeechRecognized += (s, e) => {',
        '      if (active && e != null && e.Result != null && !string.IsNullOrWhiteSpace(e.Result.Text)) {',
        '        Console.Out.WriteLine("F:" + e.Result.Text.Trim());',
        '        Console.Out.Flush();',
        '      }',
        '    };',
        '    Console.Out.WriteLine("READY");',
        '    Console.Out.Flush();',
        '    string line;',
        '    while ((line = Console.In.ReadLine()) != null) {',
        '      string cmd = line.Trim();',
        '      if (cmd == "QUIT") break;',
        '      lock (gate) {',
        '        if (cmd.StartsWith("START") && !active) {',
        '          try { rec.SetInputToDefaultAudioDevice(); rec.RecognizeAsync(RecognizeMode.Multiple); active = true; } catch {}',
        '        } else if (cmd == "STOP" && active) {',
        '          active = false;',
        '          try { rec.RecognizeAsyncCancel(); } catch {}',
        '        }',
        '      }',
        '    }',
        '    try { rec.RecognizeAsyncCancel(); rec.Dispose(); } catch {}',
        '  }',
        '}'
      ].join('\n');

      const psScript = [
        "$cs = @'",
        csSource,
        "'@",
        'Add-Type -ReferencedAssemblies System.Speech -TypeDefinition $cs',
        '[BriefLiveSapi]::Run()'
      ].join('\n');
      const encoded = Buffer.from(psScript, 'utf16le').toString('base64');

      const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore']
      });
      let lineBuf = '';
      child.stdout.on('data', (chunk) => {
        lineBuf += chunk.toString('utf8');
        const lines = lineBuf.split(/\r?\n/);
        lineBuf = lines.pop() || '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          if (line === 'READY') { warmLiveSpeechReady = true; continue; }
          if (line.startsWith('ERR:')) { warmLiveSpeechReady = false; continue; }
          if (!warmLiveSpeechListening) continue;
          if (line.startsWith('H:') || line.startsWith('F:')) {
            const isFinal = line.startsWith('F:');
            const text = line.slice(2).trim();
            if (text && mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('voice:partial', {
                text,
                isFinal,
                source: 'win-live',
                ts: Date.now()
              });
            }
          }
        }
      });
      child.on('exit', () => {
        if (warmLiveSpeechProc === child) {
          warmLiveSpeechProc = null;
          warmLiveSpeechListening = false;
          warmLiveSpeechReady = false;
        }
      });
      warmLiveSpeechProc = child;
      return child;
    } catch (_) {
      warmLiveSpeechProc = null;
      return null;
    }
  }

  function disposeWarmWindowsLiveSpeech() {
    warmLiveSpeechListening = false;
    if (warmLiveSpeechProc) {
      try { warmLiveSpeechProc.stdin.write('QUIT\n'); } catch (_) {}
      try { warmLiveSpeechProc.kill(); } catch (_) {}
      warmLiveSpeechProc = null;
    }
  }
  app.on('will-quit', disposeWarmWindowsLiveSpeech);
  if (process.platform === 'win32' && !IS_SELFTEST && !IS_FUNCTEST) {
    setTimeout(() => { ensureWarmWindowsLiveSpeech(); }, 900);
  }

  ipcMain.handle('voice:live-start', async () => {
    // Pre-warm HTTPS TLS socket to active cloud STT endpoint while user starts speaking so first chunk returns in ~350-600ms!
    (async () => {
      try {
        await keyStore.init();
        const activeProv = String(settingsStore.get().provider || 'gemini').toLowerCase();
        const order = [activeProv, 'openai', 'gemini', 'openrouter'];
        for (const p of order) {
          const k = await keyStore.getAsync(p);
          if (!k) continue;
          const pingUrl = p === 'openai'
            ? 'https://api.openai.com/v1/models'
            : p === 'openrouter'
              ? 'https://openrouter.ai/api/v1/models'
              : 'https://generativelanguage.googleapis.com/';
          fetch(pingUrl, { method: 'HEAD' }).catch(() => {});
          break;
        }
      } catch (_) {}
    })();
    if (process.platform !== 'win32') return { ok: false, unsupported: true };
    const proc = ensureWarmWindowsLiveSpeech();
    if (!proc || !proc.stdin || !warmLiveSpeechReady) return { ok: false, ready: warmLiveSpeechReady };
    warmLiveSpeechListening = true;
    try {
      proc.stdin.write('START\n');
      return { ok: true };
    } catch (_) {
      return { ok: false };
    }
  });

  ipcMain.handle('voice:live-stop', async () => {
    warmLiveSpeechListening = false;
    if (warmLiveSpeechProc && warmLiveSpeechProc.stdin) {
      try { warmLiveSpeechProc.stdin.write('STOP\n'); } catch (_) {}
    }
    return { ok: true };
  });

  ipcMain.handle('voice:transcribe', async (_e, payload) => {
    await keyStore.init();
    const isLivePreview = !!(payload && (payload.isLivePreview || payload.livePreview));
    const liveTimeoutMs = isLivePreview ? 4500 : 8500;
    const fetchWithLimit = async (url, opts) => {
      const ctrl = new AbortController();
      const tId = setTimeout(() => ctrl.abort(), liveTimeoutMs);
      try {
        return await fetch(url, Object.assign({}, opts, { signal: ctrl.signal }));
      } finally {
        clearTimeout(tId);
      }
    };
    const wavB64 = String((payload && (payload.wavBase64 || payload.audioBase64)) || '').trim();
    const rawLangHint = String((payload && payload.language) || '').trim();
    const isAutoLang = !rawLangHint || /^auto$/i.test(rawLangHint);
    const isoLang = (!isAutoLang && /^[a-z]{2}(?:[-_][a-z0-9]+)?$/i.test(rawLangHint)) ? rawLangHint.slice(0, 2).toLowerCase() : '';
    const langHintLine = isAutoLang
      ? ' Auto-detect ANY spoken language (English, Arabic, Turkish, Spanish, Portuguese, French, German, Hindi, etc.) and transcribe verbatim in its native script.'
      : ` Expected primary language hint: ${rawLangHint} (still transcribe exact spoken language if speaker switches).`;
    if (!wavB64 || wavB64.length < 120) {
      return { ok: false, error: 'Voice memo was too short or silent.' };
    }
    const wavBuf = Buffer.from(wavB64, 'base64');
    const primaryActiveKey = await keyStore.getAsync();
    const activeProv = primaryActiveKey
      ? keyStore.detectProvider(primaryActiveKey)
      : String(settingsStore.get().provider || 'gemini').toLowerCase();
    const order = [activeProv, 'gemini', 'openai', 'openrouter'].filter((v, idx, arr) => arr.indexOf(v) === idx);
    const cleanTranscript = (raw) => String(raw || '')
      .replace(/^```[a-z]*\s*/i, '')
      .replace(/\s*```$/i, '')
      .replace(/^["'“”]+|["'“”]+$/g, '')
      .trim();
    let hadCloudSttKey = false;
    let lastHttpStatus = 0;
    let lastHttpErr = '';

    for (const prov of order) {
      const apiKey = (prov === activeProv && primaryActiveKey) ? primaryActiveKey : await keyStore.getAsync(prov);
      if (!apiKey) continue;
      if (prov === 'openai') {
        hadCloudSttKey = true;
        const baseOai = isLivePreview
          ? ['gpt-4o-mini-transcribe']
          : ['gpt-4o-transcribe', 'gpt-4o-mini-transcribe', 'whisper-1'];
        const oaiModels = (cachedSttTarget && cachedSttTarget.prov === 'openai' && isLivePreview)
          ? [cachedSttTarget.model, ...baseOai.filter((m) => m !== cachedSttTarget.model)]
          : baseOai;
        for (const sttModel of oaiModels) {
          try {
            const fd = new FormData();
            fd.append('file', new Blob([wavBuf], { type: 'audio/wav' }), 'memo.wav');
            fd.append('model', sttModel);
            if (isoLang) fd.append('language', isoLang);
            fd.append('prompt', 'Accurate verbatim speech transcription with crisp punctuation and exact names or technical terms.');
            const r = await fetchWithLimit('https://api.openai.com/v1/audio/transcriptions', {
              method: 'POST',
              headers: { 'Authorization': 'Bearer ' + apiKey },
              body: fd
            });
            if (r.ok) {
              const j = await r.json();
              const t = cleanTranscript(j && j.text);
              cachedSttTarget = { prov: 'openai', model: sttModel };
              if (t) return { ok: true, text: t, engine: 'openai:' + sttModel };
              return { ok: true, text: '', silent: true, engine: 'openai:' + sttModel };
            } else {
              if (prov === activeProv) {
                lastHttpStatus = r.status;
                const ej = await r.json().catch(() => ({}));
                lastHttpErr = (ej && ej.error && ej.error.message) || '';
              }
              if (cachedSttTarget && cachedSttTarget.model === sttModel) cachedSttTarget = null;
              if (r.status === 401 || r.status === 403 || r.status === 429) break;
            }
          } catch (_) { /* try next */ }
        }
      } else if (prov === 'gemini') {
        hadCloudSttKey = true;
        const baseGem = (isLivePreview
          ? ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-3.1-flash-lite-preview', 'gemini-3.5-flash-lite']
          : ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3.1-flash-lite-preview', 'gemini-3.5-flash-lite']
        ).filter((m) => !deadSttModels.has(m));
        const gModels = (cachedSttTarget && cachedSttTarget.prov === 'gemini' && !deadSttModels.has(cachedSttTarget.model) && isLivePreview)
          ? [cachedSttTarget.model, ...baseGem.filter((m) => m !== cachedSttTarget.model)]
          : baseGem;
        for (const gModel of gModels) {
          try {
            const genCfg = {
              temperature: 0,
              maxOutputTokens: isLivePreview ? 420 : 4096
            };
            if (/^gemini-2\.5-/i.test(gModel)) {
              genCfg.thinkingConfig = { thinkingBudget: 0 };
            }
            const { res: r, data: j } = await fetchGoogleGenAi(apiKey, gModel, {
              contents: [{
                role: 'user',
                parts: [
                  { text: 'Transcribe ONLY the exact spoken words verbatim with accurate spelling, capitalization, and natural punctuation. Preserve exact spoken language(s), names, and technical terms. If the audio is silent or only background noise, output an empty string. Never invent filler words.' + langHintLine },
                  { inlineData: { mimeType: 'audio/wav', data: wavB64 } }
                ]
              }],
              generationConfig: genCfg
            }, liveTimeoutMs);
            if (r.ok) {
              if (Array.isArray(j && j.candidates)) {
                const parts = ((j.candidates[0] || {}).content) || {};
                const t = cleanTranscript((parts.parts || []).filter((p) => !p.thought && p.text).map((p) => p.text).join(' '));
                cachedSttTarget = { prov: 'gemini', model: gModel };
                if (t) return { ok: true, text: t, engine: 'gemini:' + gModel };
                return { ok: true, text: '', silent: true, engine: 'gemini:' + gModel };
              }
            } else {
              if (r.status === 404 || (r.status === 400 && /not found|unsupported|does not exist/i.test(JSON.stringify(j)))) {
                deadSttModels.add(gModel);
              }
              if (prov === activeProv || !lastHttpStatus) {
                lastHttpStatus = r.status;
                lastHttpErr = (j && j.error && j.error.message) || '';
              }
              if (cachedSttTarget && cachedSttTarget.model === gModel) cachedSttTarget = null;
              if (r.status === 401 || r.status === 403 || r.status === 429) break;
            }
          } catch (_) { /* try next */ }
        }
      } else if (prov === 'openrouter') {
        hadCloudSttKey = true;
        const baseOr = isLivePreview
          ? ['google/gemini-2.5-flash-lite', 'google/gemini-2.5-flash', 'openai/gpt-4o-mini-audio-preview']
          : ['google/gemini-2.5-flash', 'google/gemini-2.5-flash-lite', 'openai/gpt-4o-audio-preview'];
        const orModels = (cachedSttTarget && cachedSttTarget.prov === 'openrouter' && isLivePreview)
          ? [cachedSttTarget.model, ...baseOr.filter((m) => m !== cachedSttTarget.model)]
          : baseOr;
        for (const orModel of orModels) {
          try {
            const r = await fetchWithLimit('https://openrouter.ai/api/v1/chat/completions', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + apiKey,
                'HTTP-Referer': 'https://brief.app',
                'X-Title': 'Brief'
              },
              body: JSON.stringify({
                model: orModel,
                temperature: 0,
                max_tokens: isLivePreview ? 512 : 4096,
                messages: [{
                  role: 'user',
                  content: [
                    { type: 'text', text: 'Transcribe ONLY the exact spoken words verbatim with accurate spelling and natural punctuation. Output ONLY the spoken transcript, nothing else. If silent, output nothing.' + langHintLine },
                    { type: 'input_audio', input_audio: { data: wavB64, format: 'wav' } }
                  ]
                }]
              })
            });
            if (r.ok) {
              const j = await r.json();
              if (Array.isArray(j && j.choices)) {
                const msg = (j.choices[0] || {}).message || {};
                const t = cleanTranscript(msg.content);
                cachedSttTarget = { prov: 'openrouter', model: orModel };
                if (t) return { ok: true, text: t, engine: 'openrouter:' + orModel };
                return { ok: true, text: '', silent: true, engine: 'openrouter:' + orModel };
              }
            } else {
              if (prov === activeProv) {
                lastHttpStatus = r.status;
                const ej = await r.json().catch(() => ({}));
                lastHttpErr = (ej && ej.error && ej.error.message) || '';
              }
              if (cachedSttTarget && cachedSttTarget.model === orModel) cachedSttTarget = null;
              if (r.status === 401 || r.status === 403 || r.status === 429) break;
            }
          } catch (_) { /* try next */ }
        }
      }
    }

    // Native Windows offline speech recognition fallback (only if a local recognizer is installed)
    if (process.platform === 'win32') {
      const tmpWav = path.join(os.tmpdir(), 'brief-memo-' + Date.now() + '.wav');
      try {
        await fsp.writeFile(tmpWav, wavBuf);
        const { execFile } = require('child_process');
        const psText = await new Promise((resolve) => {
          const psCmd = `[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Speech; if ([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers().Count -eq 0) { exit 0 }; $rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine; $rec.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar)); $rec.SetInputToWaveFile('${tmpWav.replace(/'/g, "''")}'); $out = @(); while ($true) { $r = $rec.Recognize(); if (-not $r) { break }; if ($r.Text) { $out += $r.Text } }; $rec.Dispose(); ($out -join ' ')`;
          execFile('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', psCmd], { windowsHide: true, timeout: isLivePreview ? 3800 : 14000 }, (err, stdout) => {
            resolve(err ? '' : String(stdout || '').trim());
          });
        });
        const t = cleanTranscript(psText);
        if (t) return { ok: true, text: t, engine: 'windows-speech' };
      } catch (_) {
        /* ignore */
      } finally {
        fsp.unlink(tmpWav).catch(() => {});
      }
    }

    if (!hadCloudSttKey) {
      return {
        ok: false,
        needsSttKey: true,
        error: 'Voice subtitles need a Gemini, OpenAI, or OpenRouter key in Settings (or type your message in Live Mode).'
      };
    }

    if (lastHttpStatus === 401 || lastHttpStatus === 403 || lastHttpStatus === 429) {
      return {
        ok: false,
        sttApiError: true,
        error: 'Voice STT API error (' + lastHttpStatus + '): ' + (lastHttpErr || 'Check your API key or quota in Settings.')
      };
    }

    return { ok: false, error: 'Could not hear clear speech in the memo. Speak clearly near your microphone and try again.' };
  });

  ipcMain.handle('doc:export-pdf', async (_e, payload) => {
    const rawTitle = String((payload && payload.title) || 'Brief Document').trim() || 'Brief Document';
    const htmlBody = String((payload && payload.htmlBody) || '');
    const providerLabel = String((payload && payload.providerLabel) || 'Brief Docs');
    const safeName = rawTitle.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 72) || 'Brief-Document';
    let win = null;
    try {
      const saveRes = await dialog.showSaveDialog(mainWindow, {
        title: 'Convert & Save Document as PDF',
        defaultPath: path.join(app.getPath('downloads') || os.homedir(), safeName + '.pdf'),
        filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
      });
      if (!saveRes || saveRes.canceled || !saveRes.filePath) {
        return { ok: false, canceled: true };
      }
      const printHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${safeName.replace(/</g, '&lt;')}</title><style>
        @page { size: A4; margin: 18mm 17mm; }
        body { font-family: "Inter", "Segoe UI", system-ui, -apple-system, sans-serif; color: #111827; background: #ffffff; line-height: 1.66; font-size: 11.2pt; margin: 0; padding: 0; }
        .doc-pdf-header { border-bottom: 1.5px solid #e5e7eb; padding-bottom: 10px; margin-bottom: 18px; }
        .doc-pdf-title { font-size: 20pt; font-weight: 700; color: #0f172a; margin: 0 0 4px 0; line-height: 1.25; }
        .doc-pdf-meta { font-size: 9pt; color: #64748b; }
        h1 { font-size: 16pt; margin: 18px 0 8px; color: #0f172a; }
        h2 { font-size: 13.5pt; margin: 16px 0 6px; color: #1e293b; border-bottom: 1px solid #f1f5f9; padding-bottom: 3px; }
        h3 { font-size: 11.8pt; margin: 13px 0 5px; color: #1e293b; }
        p { margin: 8px 0; }
        ul, ol { margin: 8px 0 10px 22px; padding: 0; }
        li { margin: 4px 0; }
        pre { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; font-family: Consolas, monospace; font-size: 9.5pt; white-space: pre-wrap; word-break: break-word; }
        code { background: #f1f5f9; padding: 1px 4px; border-radius: 4px; font-family: Consolas, monospace; font-size: 9.8pt; }
        blockquote { border-left: 3px solid #cbd5e1; margin: 10px 0; padding: 4px 12px; color: #475569; }
        table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 10pt; }
        th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
        th { background: #f8fafc; font-weight: 700; }
        .math-display { text-align: center; margin: 10px 0; font-family: Cambria, "Times New Roman", serif; font-size: 12pt; }
        .math-inline { font-family: Cambria, "Times New Roman", serif; }
        .math-frac { display: inline-flex; flex-direction: column; align-items: center; vertical-align: middle; margin: 0 2px; font-size: 0.9em; }
        .math-frac-num { border-bottom: 1px solid #111827; padding: 0 3px 1px; }
        .math-frac-den { padding: 1px 3px 0; }
      </style></head><body>
        <div class="doc-pdf-header">
          <div class="doc-pdf-title">${rawTitle.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</div>
          <div class="doc-pdf-meta">${providerLabel.replace(/&/g, '&amp;').replace(/</g, '&lt;')} · Exported ${new Date().toLocaleString()}</div>
        </div>
        <div class="doc-pdf-body">${htmlBody}</div>
      </body></html>`;
      win = new BrowserWindow({
        show: false,
        width: 900,
        height: 1200,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false }
      });
      await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(printHtml));
      await new Promise((r) => setTimeout(r, 140));
      const pdfBuf = await win.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        margins: { top: 0.45, bottom: 0.45, left: 0.45, right: 0.45 }
      });
      await fsp.writeFile(saveRes.filePath, pdfBuf);
      return { ok: true, path: saveRes.filePath };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'PDF conversion failed' };
    } finally {
      if (win && !win.isDestroyed()) {
        try { win.destroy(); } catch (_) {}
      }
    }
  });

  ipcMain.handle('mcp:list', () => mcpManager.list());
  ipcMain.handle('mcp:detect-apps', () => mcpManager.detectRunningApps());
  ipcMain.handle('mcp:scan-live', () => mcpManager.scanAndConnectLive());
  ipcMain.handle('mcp:bridge-info', () => mcpManager.getBridgeInfo());
  ipcMain.handle('mcp:save-server', (_e, cfg) => mcpManager.saveServer(cfg));
  ipcMain.handle('mcp:connect', (_e, { id, config }) => mcpManager.connectServer(id, config));
  ipcMain.handle('mcp:disconnect', (_e, id) => mcpManager.disconnectServer(id));
  ipcMain.handle('mcp:remove', (_e, id) => mcpManager.removeServer(id));

  ipcMain.on('mc:banner-stop', () => {
    mcController.stop();
    hideMcBanner();
    hideMcEdgeAura();
    setNativeBlackCursor(false).catch(() => {});
  });

  ipcMain.handle('mc:status', async () => {
    const prov = getConfirmedProvider();
    const extraDirs = settingsStore.get().customMinecraftDirs || [];
    const [worlds, bedrockSetup] = await Promise.all([
      findJavaWorlds(extraDirs).catch(() => []),
      prepareWindowsBedrockSetup({ runUacLoopbackFix: false }).catch(() => ({ websocketsEnabledFixed: false, encryptionFixed: false, loopbackExempt: true }))
    ]);
    const bedrockWorlds = findBedrockWorlds();
    return {
      platform: process.platform,
      provider: prov,
      allowedModels: getMcAllowedModels(prov),
      launchers: detectInstalledLaunchers(),
      bedrockSetup,
      bedrockPort: mcController.wsPort || 19131,
      lanIp: getLocalLanIp(),
      bedrockPaired: mcController.isBedrockPaired(),
      javaWorlds: worlds.slice(0, 18),
      bedrockWorlds: bedrockWorlds.slice(0, 18),
      running: mcController.running,
      phase: mcController.phase
    };
  });

  ipcMain.handle('mc:list-worlds', async () => {
    const extraDirs = settingsStore.get().customMinecraftDirs || [];
    return await findJavaWorlds(extraDirs).catch(() => []);
  });

  ipcMain.handle('mc:pick-world', async () => {
    const pick = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Minecraft Instance, .minecraft, or World Folder',
      properties: ['openDirectory']
    });
    if (!pick || pick.canceled || !pick.filePaths || !pick.filePaths[0]) {
      return { ok: false, canceled: true };
    }
    const chosen = pick.filePaths[0];
    const prev = Array.isArray(settingsStore.get().customMinecraftDirs) ? settingsStore.get().customMinecraftDirs : [];
    const nextDirs = [chosen, ...prev.filter((d) => d !== chosen)].slice(0, 12);
    settingsStore.set({ customMinecraftDirs: nextDirs });
    const worlds = await findJavaWorlds(nextDirs).catch(() => []);
    return { ok: true, chosen, worlds: worlds.slice(0, 18), launchers: detectInstalledLaunchers() };
  });

  ipcMain.handle('mc:fix-bedrock', async () => {
    return await prepareWindowsBedrockSetup({ runUacLoopbackFix: true });
  });

  ipcMain.handle('mc:launch', async (_e, { edition, launcher, worldPath } = {}) => {
    const ed = String(edition || 'java').toLowerCase();
    if (ed === 'bedrock' || ed === 'pocket') {
      await prepareWindowsBedrockSetup({ runUacLoopbackFix: false }).catch(() => {});
    }
    return await launchMinecraftApp({ edition, launcher, worldPath, shell });
  });

  ipcMain.handle('mc:pair', async (_e, { edition, launcher, worldPath } = {}) => {
    const ed = String(edition || 'java').toLowerCase();
    if (ed === 'bedrock' || ed === 'pocket') {
      const started = await mcController.startBedrockServer(19131, '0.0.0.0');
      const connectHost = ed === 'pocket' ? (started.lanIp || '127.0.0.1') : '127.0.0.1';
      const connectCmd = `/connect ${connectHost}:${started.port}`;
      const setup = await prepareWindowsBedrockSetup({ runUacLoopbackFix: false }).catch(() => ({ loopbackExempt: true }));
      const bedrockWorlds = findBedrockWorlds().slice(0, 18);
      const verInfoRes = await detectInstalledMinecraftVersion(ed, settingsStore.get().customMinecraftDirs || []).catch(() => ({ detectedVersion: '', latestRelease: '26.4' }));
      return {
        ok: started.paired,
        paired: started.paired,
        listening: true,
        port: started.port,
        lanIp: started.lanIp,
        command: connectCmd,
        loopbackExempt: setup.loopbackExempt,
        bedrockWorlds,
        detectedVersion: verInfoRes.detectedVersion || '',
        latestRelease: verInfoRes.latestRelease || '26.4'
      };
    }

    const extraDirs = settingsStore.get().customMinecraftDirs || [];
    const launchers = detectInstalledLaunchers();
    const verInfoRes = await detectInstalledMinecraftVersion(ed, extraDirs).catch(() => ({ detectedVersion: '', latestRelease: '26.4' }));
    const worlds = await findJavaWorlds(extraDirs).catch(() => []);
    if (worlds.length > 0) {
      const chosenWorld = (worldPath && worlds.find((w) => w.path === worldPath))
        || (launcher && worlds.find((w) => inferLauncherId(w.mcRoot || w.launcher) === String(launcher).toLowerCase()))
        || worlds.find((w) => w.isOpen)
        || worlds[0];
      const gameWin = await findGameWindow(automation, 'java').catch(() => null);
      return {
        ok: true,
        paired: true,
        gameRunning: !!gameWin,
        world: chosenWorld,
        worlds: worlds.slice(0, 18),
        launchers,
        detectedVersion: (chosenWorld && chosenWorld.mcVersion) || verInfoRes.detectedVersion || '',
        latestRelease: verInfoRes.latestRelease || '26.4'
      };
    }
    return {
      ok: false,
      paired: false,
      worlds: [],
      launchers,
      detectedVersion: verInfoRes.detectedVersion || '',
      latestRelease: verInfoRes.latestRelease || '26.4'
    };
  });

  ipcMain.handle('mc:stop', () => {
    mcController.stop();
    hideMcBanner();
    hideMcEdgeAura();
    setNativeBlackCursor(false).catch(() => {});
    return { ok: true };
  });

  const RETRY_PROMPT_RE = /\b(?:uhm+|umm+|try\s+again|ruined|ruin|broken|redo|retry|fix\s+(?:it|this)|here\s+is\s+the\s+photo\s+again|make\s+it\s+better)\b/i;
  const pickPreviousSubject = (histArr) => {
    const arr = Array.isArray(histArr) ? histArr : [];
    for (let i = arr.length - 1; i >= 0; i--) {
      const item = arr[i];
      const txt = typeof item === 'string' ? item : String((item && (item.subject || item.prompt || item.title)) || '');
      const sub = extractBuildSubject(txt);
      if (sub && !RETRY_PROMPT_RE.test(sub)) return sub;
    }
    return '';
  };

  const resolvePhotoAwareResearch = async ({ cleanPrompt, userAttachments, userImgCount, chosenModel, prov, chosenEffort, stepPlan, signal }) => {
    const linkData = await readBuilderSharedLinks(cleanPrompt, signal).catch(() => ({ urls: [], sources: [], notesText: '', images: [], photoPreviews: [] }));
    const linkSources = Array.isArray(linkData && linkData.sources) ? linkData.sources : [];
    const linkNotes = (linkData && linkData.notesText) || '';
    const linkImages = Array.isArray(linkData && linkData.images) ? linkData.images : [];
    const linkPreviews = Array.isArray(linkData && linkData.photoPreviews) ? linkData.photoPreviews : [];
    const GENERIC_SITE_TITLE_RE = /^(?:tiktok|youtube|instagram|pinterest|facebook|x|twitter|reddit)\b|make your day|log in|sign up/i;
    const rawLinkTitle = (linkSources[0] && linkSources[0].title ? String(linkSources[0].title).replace(/\s*[-|•·—].*$/, '').trim() : '');
    const linkTitleSubject = (rawLinkTitle && !GENERIC_SITE_TITLE_RE.test(rawLinkTitle)) ? rawLinkTitle : '';
    const planRawQ = (stepPlan && stepPlan.searchQuery) ? String(stepPlan.searchQuery).trim() : '';
    const planSearchQuery = (planRawQ && !/^(?:your photo|3d build|linked build)$/i.test(planRawQ) && !RETRY_PROMPT_RE.test(planRawQ)) ? planRawQ : '';
    const rawExtSubj = extractBuildSubject(cleanPrompt) || '';
    const extractedSubj = RETRY_PROMPT_RE.test(rawExtSubj) ? '' : rawExtSubj;
    const qualifiedExtract = /^(?:house|home|castle|tower|bridge|elevator|escalator|launcher|pyramid|mansion)$/i.test(extractedSubj)
      ? `Minecraft ${extractedSubj}`
      : extractedSubj;
    const preferredSubjectQuery = planSearchQuery || qualifiedExtract;
    const mergeResearch = (r, fallbackSubj, fromPhotoSample) => {
      const merged = Object.assign(
        { query: fallbackSubj || '', fromPhotoSample: !!fromPhotoSample, fromUserPhotosOnly: !r && userImgCount > 0, photoCount: userImgCount, sources: [], images: [], photoPreviews: [] },
        r || {}
      );
      if (linkSources.length || linkNotes) {
        const seenU = new Set(linkSources.map((s) => s.url));
        merged.sources = [...linkSources, ...(merged.sources || []).filter((s) => s && !seenU.has(s.url))].slice(0, 8);
        if (!merged.query) merged.query = preferredSubjectQuery || linkTitleSubject;
        merged.fromUserLinks = true;
      }
      if (linkImages.length) {
        merged.images = [...linkImages, ...(merged.images || [])].slice(0, 4);
      }
      if (linkPreviews.length) {
        merged.photoPreviews = [...linkPreviews, ...(merged.photoPreviews || [])].slice(0, 4);
      }
      if (linkNotes) merged.linkNotes = linkNotes;
      return merged;
    };

    // CRITICAL FIX (v2.5.2): Step plan searchQuery wins over raw/generic social link titles ("TikTok - Make Your Day"), and if link text is short/generic we also run real subject search!
    if (linkData && Array.isArray(linkData.urls) && linkData.urls.length > 0) {
      const linkQuery = preferredSubjectQuery || linkTitleSubject || 'Minecraft Build';
      const linkTextLen = String(linkNotes || '').trim().length;
      const needsSubjectWebSearch = !rawLinkTitle || GENERIC_SITE_TITLE_RE.test(rawLinkTitle) || linkTextLen < 200;
      let subjectWebRes = null;
      if (needsSubjectWebSearch && linkQuery) {
        mcController.emitProgress({ phase: 'researching', sent: 15, total: 100, failed: 0, message: `Searching real subject & visuals for "${linkQuery}"…` });
        subjectWebRes = await researchBuildSubject(linkQuery, signal, chosenEffort, {
          userImageCount: userImgCount,
          directQuery: linkQuery
        }).catch(() => null);
      }
      const linkResearch = mergeResearch(Object.assign({
        query: linkQuery,
        fromUserLinks: true,
        sources: linkSources,
        images: linkImages,
        photoPreviews: linkPreviews
      }, subjectWebRes ? {
        summary: subjectWebRes.summary,
        howToBuild: subjectWebRes.howToBuild,
        sources: subjectWebRes.sources,
        images: subjectWebRes.images,
        photoPreviews: subjectWebRes.photoPreviews
      } : {}), linkQuery, false);
      linkResearch.query = linkQuery;
      mcController.emitProgress({
        phase: 'researching',
        sent: 18,
        total: 100,
        failed: 0,
        message: `Studied ${linkSources.length} shared link(s) & ${(linkResearch.images || []).length} visual frame(s) for "${linkQuery}"…`,
        research: {
          query: linkResearch.query,
          fromUserLinks: true,
          photoCount: userImgCount + (linkResearch.images ? linkResearch.images.length : 0),
          sources: linkResearch.sources.slice(0, 6),
          photoPreviews: linkResearch.photoPreviews.slice(0, 4)
        }
      });
      return { research: linkResearch, identifiedSubject: linkQuery };
    }

    if (userImgCount > 0) {
      mcController.emitProgress({ phase: 'researching', sent: 16, total: 100, failed: 0, message: `Studying your ${userImgCount} attached photo(s) for 3D rendering…` });
      const sampled = await identifySubjectFromPhotos({
        router: gemini,
        provider: prov,
        model: chosenModel,
        userAttachments,
        prompt: cleanPrompt,
        signal
      }).catch(() => '');
      const textSubj = preferredSubjectQuery || linkTitleSubject;
      const effectiveQuery = sampled || textSubj;
      if (effectiveQuery) {
        mcController.emitProgress({ phase: 'researching', sent: 18, total: 100, failed: 0, message: `Identified "${effectiveQuery}" from photo — searching guides & angles…` });
        const r = await researchBuildSubject(effectiveQuery, signal, chosenEffort, {
          userImageCount: userImgCount,
          directQuery: effectiveQuery,
          fromPhotoSample: !!sampled
        }).catch(() => null);
        return {
          research: mergeResearch(r, effectiveQuery, !!sampled),
          identifiedSubject: effectiveQuery
        };
      }
      const directInfo = mergeResearch(null, '', false);
      mcController.emitProgress({
        phase: 'researching',
        sent: 22,
        total: 100,
        failed: 0,
        message: `Rendering your ${userImgCount} attached photo(s) directly in 3D…`,
        research: directInfo
      });
      return { research: directInfo, identifiedSubject: '' };
    }
    mcController.emitProgress({
      phase: 'researching',
      sent: 12,
      total: 100,
      failed: 0,
      message: 'Searching web, Minecraft guides & reference photos…'
    });
    const baseSubj = preferredSubjectQuery || extractBuildSubject(cleanPrompt);
    const r = await researchBuildSubject(baseSubj || cleanPrompt, signal, chosenEffort, { userImageCount: 0, directQuery: baseSubj || '' }).catch(() => null);
    const merged = mergeResearch(r, baseSubj || '', false);
    if (planSearchQuery && !merged.query) merged.query = planSearchQuery;
    return { research: merged, identifiedSubject: (merged && merged.query) || baseSubj || '' };
  };

  ipcMain.handle('mc:build', async (_e, { edition, prompt, model, effort, worldPath, launcher, attachments, history } = {}) => {
    const ed = String(edition || 'java').toLowerCase();
    const prov = getConfirmedProvider();
    const provInfo = providerMeta(prov);
    const key = getActiveProviderKey();
    if (!key) {
      return { ok: false, error: `No ${provInfo.name} API key saved yet. Add your ${provInfo.name} API key in Settings -> API Keys before starting Brief Builder.` };
    }
    if (mcController.running) {
      return { ok: false, error: 'A build is already running. Stop it first before starting another.' };
    }

    const cleanPrompt = String(prompt || '').trim();
    if (/^\s*\/?(?:connect|wsserver)\b/i.test(cleanPrompt)) {
      const started = await mcController.startBedrockServer(19131, '0.0.0.0').catch(() => ({ port: 19131, lanIp: getLocalLanIp() }));
      const host = ed === 'pocket' ? (started.lanIp || getLocalLanIp()) : '127.0.0.1';
      return {
        ok: true,
        infoOnly: true,
        message: `No need to type ${cleanPrompt} here — Brief pairs automatically! Just describe what you want to build (e.g. "Build the Eiffel Tower" or "Open Lunar Client and build a medieval castle"). Pair command if playing over LAN: /connect ${host}:${started.port}`
      };
    }

    const chosenModel = resolveMcModel(prov, model);
    const chosenEffort = String(effort || 'low').toLowerCase();
    const requestedLauncher = extractRequestedLauncher(cleanPrompt) || String(launcher || '').toLowerCase();
    const userAttachments = Array.isArray(attachments) ? attachments : [];
    const ac = new AbortController();
    mcController.abortController = ac;
    mcController.running = true;
    const stopCheck = () => !mcController.running || ac.signal.aborted;

    showMcEdgeAura('Brief Builder · Researching & Designing');
    try {
      // Phase 1: Photo-Aware Background Research (samples user photo first if attached; never searches generic "photo"!)
      const userImgCount = userAttachments.filter((a) => a && (a.kind === 'image' || /^image\//i.test(String(a.mime || a.mimeType || '')))).length;
      const previousSubjectBuild = pickPreviousSubject(history);
      const histListBuild = (Array.isArray(history) ? history : []).slice(-3).map((h) => typeof h === 'string' ? h : String((h && h.prompt) || '')).filter(Boolean);
      const stepPlan = await planTaskStepsWithHiddenModel({
        router: gemini,
        provider: prov,
        key,
        prompt: cleanPrompt,
        mode: 'minecraft',
        hasImages: userImgCount > 0,
        hasLinks: /https?:\/\//i.test(cleanPrompt),
        previousSubject: previousSubjectBuild,
        history: histListBuild,
        signal: ac.signal
      }).catch(() => null);
      if (stepPlan) {
        mcController.emitProgress({ phase: 'plan', sent: 5, total: 100, failed: 0, plan: stepPlan, message: stepPlan.steps && stepPlan.steps[0] ? stepPlan.steps[0] : '' });
      }
      const effectivePrompt = (stepPlan && stepPlan.normalizedPrompt) ? stepPlan.normalizedPrompt : cleanPrompt;
      const { research, identifiedSubject } = await resolvePhotoAwareResearch({
        cleanPrompt: effectivePrompt,
        userAttachments,
        userImgCount,
        chosenModel,
        prov,
        chosenEffort,
        stepPlan,
        signal: ac.signal
      });
      if (identifiedSubject && (!stepPlan || /^(?:your photo|3d build|linked build)$/i.test(stepPlan.cleanTitle) || stepPlan.cleanTitle.toLowerCase() !== identifiedSubject.toLowerCase())) {
        const refPlan = buildDeterministicStepPlan('', {
          mode: 'minecraft',
          hasImages: userImgCount > 0,
          hasLinks: /https?:\/\//i.test(cleanPrompt),
          previousSubject: identifiedSubject
        });
        if (stepPlan && stepPlan.noFurniture) refPlan.steps[1] += ' (no furniture)';
        mcController.emitProgress({ phase: 'plan', sent: 19, total: 100, failed: 0, plan: refPlan, message: refPlan.steps[0] || '' });
      }
      if (research && research.query) {
        const guideCount = research.sources ? research.sources.length : 0;
        const photoCount = research.images ? research.images.length : 0;
        const photoNote = research.fromPhotoSample
          ? `Sampled "${research.query}" from photo · studied ${photoCount} ref(s) & ${guideCount} guide(s)`
          : (photoCount ? `Studied ${photoCount} photo(s) & ${guideCount} guide(s) for "${research.query}"` : `Researched ${guideCount} guide(s) for "${research.query}"`);
        mcController.emitProgress({
          phase: 'researching',
          sent: 20,
          total: 100,
          failed: 0,
          message: photoNote,
          research: {
            query: research.query,
            fromPhotoSample: !!research.fromPhotoSample,
            fromUserPhotosOnly: !!research.fromUserPhotosOnly,
            photoCount: userImgCount,
            sources: (research.sources || []).slice(0, 6),
            photoPreviews: (research.photoPreviews || []).slice(0, 4)
          }
        });
      }
      if (stopCheck()) return { ok: false, error: 'Stopped by user.' };

      // Pre-detect target world/version quietly in background for accurate block generation
      const extraDirs = settingsStore.get().customMinecraftDirs || [];
      let targetWorld = null;
      let jIntent = null;
      let beforeJavaWorldPaths = new Set();
      if (ed === 'java') {
        const liveGamePre = pickPrimaryRunningJava(await detectRunningJavaMinecraft().catch(() => []));
        const scanPre = liveGamePre && liveGamePre.gameDir ? [liveGamePre.gameDir, ...extraDirs] : extraDirs;
        const worlds = await findJavaWorlds(scanPre).catch(() => []);
        beforeJavaWorldPaths = new Set(worlds.map((w) => w.path));
        const filteredWorlds = requestedLauncher
          ? worlds.filter((w) => inferLauncherId(w.mcRoot || w.launcher) === requestedLauncher)
          : worlds;
        jIntent = extractWorldIntent(cleanPrompt, filteredWorlds.length ? filteredWorlds : worlds, worldPath);
        targetWorld = jIntent.matchedWorld;
      }

      // Phase 2: Generate 3D Blueprint & Build Commands COMPLETELY IN BACKGROUND (effort-scaled real passes)
      mcController.emitProgress({
        phase: 'generating',
        sent: 25,
        total: 100,
        failed: 0,
        message: (research && research.images && research.images.length) || userAttachments.length
          ? `Studying photos & designing 3D blueprint in background…`
          : `Designing 3D blueprint in background with ${chosenModel}…`
      });

      const buildRetrySubj = identifiedSubject || (stepPlan && !/^(?:your photo|3d build|linked build)$/i.test(stepPlan.cleanTitle) ? stepPlan.cleanTitle : '') || previousSubjectBuild;
      const finalBuildPrompt = (RETRY_PROMPT_RE.test(cleanPrompt) && buildRetrySubj)
        ? `Rebuild the ${buildRetrySubj} properly. User feedback: ${effectivePrompt}`
        : effectivePrompt;
      const gen = await generateMinecraftCommands({
        router: gemini,
        provider: prov,
        model: chosenModel,
        edition: ed,
        mcVersion: targetWorld ? targetWorld.mcVersion : '',
        effort: chosenEffort,
        prompt: finalBuildPrompt,
        research,
        userAttachments,
        onProgress: (p) => mcController.emitProgress(p),
        signal: ac.signal
      });
      if (!gen.commands.length) {
        throw new Error('Model returned zero valid build commands. Try describing the structure clearly.');
      }
      if (stopCheck()) return { ok: false, error: 'Stopped by user.' };

      // Helper to minimize Brief briefly only when Vision/UI focus is actually needed
      const minimizeSelfForVision = async () => {
        try {
          if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()) {
            mainWindow.minimize();
            await new Promise((r) => setTimeout(r, 320));
          }
        } catch (_) {}
      };

      // Phase 3: Connect (only if not already paired/open) & Execute
      if (ed === 'bedrock' || ed === 'pocket') {
        const started = await mcController.startBedrockServer(19131, '0.0.0.0');
        const host = ed === 'pocket' ? getLocalLanIp() : '127.0.0.1';
        const connectCmd = `/connect ${host}:${started.port}`;

        if (mcController.isBedrockPaired()) {
          // Already paired: restore/focus shrunken game window if open so build executes freely
          const gw = await findGameWindow(automation, ed).catch(() => null);
          if (gw && gw.title) await automation.focusWindow(gw.title).catch(() => {});
        } else if (ed === 'pocket') {
          try { if (clipboard && clipboard.writeText) clipboard.writeText(connectCmd); } catch (_) {}
          for (let waitIdx = 0; waitIdx < 13 && !mcController.isBedrockPaired(); waitIdx++) {
            if (stopCheck()) throw new Error('Stopped by user.');
            mcController.emitProgress({
              phase: 'pairing',
              sent: 30 + waitIdx * 4,
              total: 100,
              failed: 0,
              message: `Pocket Bridge listening (${connectCmd} copied) — paste in Minecraft Pocket chat…`
            });
            await new Promise((r) => setTimeout(r, 1500));
          }
        } else if (ed === 'bedrock' && process.platform === 'win32') {
          mcController.emitProgress({ phase: 'launching', sent: 40, total: 100, failed: 0, message: 'Opening Minecraft Bedrock & auto-pairing…' });
          await prepareWindowsBedrockSetup({ runUacLoopbackFix: true }).catch(() => {});
          await minimizeSelfForVision();
          showMcEdgeAura('Brief Builder · Seeing & Entering Bedrock World');
          await setNativeBlackCursor(true).catch(() => {});
          const bedrockWorlds = findBedrockWorlds();
          const bIntent = extractWorldIntent(cleanPrompt, bedrockWorlds, worldPath);
          await visionNavigateMinecraft({
            router: gemini,
            provider: prov,
            model: chosenModel,
            edition: 'bedrock',
            launcher: 'bedrock',
            world: bIntent.matchedWorld,
            createNew: bIntent.createNew,
            newWorldName: bIntent.newWorldName,
            prompt: cleanPrompt,
            automation,
            screenSvc,
            clipboard,
            shell,
            onProgress: (p) => mcController.emitProgress(p),
            shouldStop: stopCheck,
            signal: ac.signal
          }).catch(() => {});
          mcController.emitProgress({ phase: 'pairing', sent: 85, total: 100, failed: 0, message: `Connecting ${connectCmd}…` });
          await autoConnectBedrockChat({
            automation,
            screenSvc,
            clipboard,
            connectCmd,
            altCmds: [`/wsserver 127.0.0.1:${started.port}`, `/connect ${started.lanIp || '127.0.0.1'}:${started.port}`],
            router: gemini,
            provider: prov,
            model: chosenModel,
            onProgress: (p) => mcController.emitProgress(p),
            isPaired: () => mcController.isBedrockPaired(),
            shouldStop: stopCheck,
            signal: ac.signal
          }).catch(() => {});
          await setNativeBlackCursor(false).catch(() => {});
          showMcEdgeAura('Brief Builder · Placing Structure in Bedrock');
        }
        if (!mcController.isBedrockPaired()) {
          throw new Error(`Could not auto-pair yet — make sure Minecraft is in a world with Cheats ON, or run ${connectCmd} in game chat.`);
        }
      } else {
        // Java Edition: launch/enter world cleanly with Vision, then strictly resolve live --gameDir world!
        const existingWin = await findGameWindow(automation, 'java').catch(() => null);
        if (!existingWin || (jIntent && jIntent.createNew)) {
          await minimizeSelfForVision();
        }
        showMcEdgeAura('Brief Builder · Seeing & Entering Java World');
        await setNativeBlackCursor(true).catch(() => {});
        const launchRes = await visionNavigateMinecraft({
          router: gemini,
          provider: prov,
          model: chosenModel,
          edition: 'java',
          launcher: requestedLauncher || (targetWorld ? inferLauncherId(targetWorld.mcRoot || targetWorld.launcher) : 'official'),
          world: targetWorld,
          createNew: jIntent ? jIntent.createNew : false,
          newWorldName: jIntent ? jIntent.newWorldName : 'Brief Builder World',
          prompt: cleanPrompt,
          extraDirs,
          automation,
          screenSvc,
          clipboard,
          shell,
          onProgress: (p) => mcController.emitProgress(p),
          shouldStop: stopCheck,
          signal: ac.signal
        });
        // Re-resolve exact world from the live running Java process's `--gameDir` first so newly created/opened worlds in CurseForge/Lunar/etc. NEVER mismatch!
        const liveGameNow = pickPrimaryRunningJava(await detectRunningJavaMinecraft().catch(() => []));
        const liveScanDirs = liveGameNow && liveGameNow.gameDir ? [liveGameNow.gameDir, ...extraDirs] : extraDirs;
        const refreshed = await findJavaWorlds(liveScanDirs).catch(() => []);
        const inLiveGameDir = (liveGameNow && liveGameNow.gameDir)
          ? refreshed.filter((w) => path.resolve(w.mcRoot || '') === path.resolve(liveGameNow.gameDir))
          : [];
        const scopedRef = inLiveGameDir.length
          ? inLiveGameDir
          : (requestedLauncher ? refreshed.filter((w) => inferLauncherId(w.mcRoot || w.launcher) === requestedLauncher) : refreshed);
        const pool = scopedRef.length ? scopedRef : refreshed;
        const freshNewWorld = (jIntent && jIntent.createNew) ? pool.find((w) => !beforeJavaWorldPaths.has(w.path)) : null;
        targetWorld = freshNewWorld
          || pool.find((w) => w.isOpen)
          || (launchRes && launchRes.activeWorld)
          || targetWorld
          || pool[0]
          || null;
        if (!targetWorld) {
          throw new Error('Could not find or create an active Minecraft Java world yet. Enter your world and try again.');
        }
        showMcEdgeAura(`Brief Builder · Building in ${targetWorld.name}`);
      }

      if (ed === 'bedrock' || ed === 'pocket') {
        mcController.emitProgress({
          phase: 'building',
          sent: 0,
          total: gen.commands.length,
          failed: 0,
          message: `Building ${gen.commands.length} commands live in Minecraft…`
        });
        let execRes = await mcController.runBedrockCommands(gen.commands, { shouldStop: stopCheck });
        let repaired = 0;
        if (execRes.failures.length > 0 && !stopCheck()) {
          mcController.emitProgress({
            phase: 'repairing',
            sent: execRes.completed - execRes.failedCount,
            total: gen.commands.length,
            failed: execRes.failedCount,
            message: `Repairing ${execRes.failures.length} failed command(s)…`
          });
          const fixGen = await generateMinecraftCommands({
            router: gemini,
            provider: prov,
            model: chosenModel,
            edition: ed,
            effort: 'low',
            prompt,
            failedCommands: execRes.failures,
            signal: ac.signal
          });
          if (fixGen.commands.length && !stopCheck()) {
            const fixRes = await mcController.runBedrockCommands(fixGen.commands.slice(0, Math.min(80, execRes.failures.length * 2)), { shouldStop: stopCheck });
            repaired = fixRes.completed - fixRes.failedCount;
          }
        }
        const okCount = Math.max(0, (execRes.completed - execRes.failedCount) + repaired);
        mcController.emitProgress({
          phase: 'done',
          sent: gen.commands.length,
          total: gen.commands.length,
          failed: execRes.failedCount,
          message: `Done! Executed ${okCount} commands in Minecraft.`
        });
        return {
          ok: true,
          model: chosenModel,
          edition: ed,
          totalCommands: gen.commands.length,
          executed: okCount,
          failed: execRes.failedCount,
          repaired,
          rejected: gen.rejected.length,
          researched: !!(research && (research.summary || (research.images && research.images.length))),
          photoCount: research && research.images ? research.images.length : 0,
          usage: gen.usage || null,
          usageWeight: gen.usageWeight || 1,
          patienceLabel: gen.patienceLabel || '',
          passes: gen.passes || 1,
          sources: (research && research.sources) || []
        };
      }

      await setNativeBlackCursor(true).catch(() => {});
      let javaRes = await runJavaBuild({
        world: targetWorld,
        commands: gen.commands,
        automation,
        screenSvc,
        clipboard,
        onProgress: (p) => mcController.emitProgress(p),
        shouldStop: stopCheck
      });
      let repaired = 0;
      if (!javaRes.ok && javaRes.errors.length > 0 && !stopCheck()) {
        mcController.emitProgress({
          phase: 'repairing',
          sent: 0,
          total: gen.commands.length,
          failed: javaRes.errors.length,
          message: `Repairing ${javaRes.errors.length} Java command error(s)…`
        });
        const fixGen = await generateMinecraftCommands({
          router: gemini,
          provider: prov,
          model: chosenModel,
          edition: 'java',
          mcVersion: targetWorld.mcVersion,
          effort: 'low',
          prompt,
          failedCommands: javaRes.errors,
          signal: ac.signal
        });
        if (fixGen.commands.length && !stopCheck()) {
          javaRes = await runJavaBuild({
            world: targetWorld,
            commands: fixGen.commands,
            automation,
            screenSvc,
            clipboard,
            onProgress: (p) => mcController.emitProgress(p),
            shouldStop: stopCheck
          });
          if (javaRes.ok) repaired = fixGen.commands.length;
        }
      }
      if (!javaRes.ok || !javaRes.seenDone) {
        const errDetail = (javaRes.errors && javaRes.errors[0] && javaRes.errors[0].statusMessage)
          || (javaRes.logTail ? `Minecraft did not confirm execution in latest.log. Recent log: ${javaRes.logTail.slice(0, 220)}` : 'Minecraft did not confirm execution in latest.log. Make sure your Java world is loaded (not on the Title Screen) and Cheats are ON.');
        throw new Error(errDetail);
      }
      mcController.emitProgress({
        phase: 'done',
        sent: gen.commands.length,
        total: gen.commands.length,
        failed: 0,
        message: `Built in "${targetWorld.name}" (${gen.commands.length} commands)!`
      });
      return {
        ok: true,
        model: chosenModel,
        edition: 'java',
        world: targetWorld.name,
        totalCommands: gen.commands.length,
        executed: gen.commands.length,
        failed: 0,
        repaired,
        rejected: gen.rejected.length,
        researched: !!(research && (research.summary || (research.images && research.images.length))),
        photoCount: research && research.images ? research.images.length : 0,
        usage: gen.usage || null,
        usageWeight: gen.usageWeight || 1,
        patienceLabel: gen.patienceLabel || '',
        passes: gen.passes || 1,
        sources: (research && research.sources) || []
      };
    } catch (err) {
      const msg = (err && err.message) || 'Minecraft build failed';
      mcController.emitProgress({ phase: 'error', sent: 0, total: 0, failed: 1, message: msg });
      return { ok: false, error: msg };
    } finally {
      mcController.running = false;
      mcController.abortController = null;
      hideMcBanner();
      hideMcEdgeAura();
      await setNativeBlackCursor(false).catch(() => {});
    }
  });

  ipcMain.handle('mc:preview', async (_e, { edition, mcVersion, prompt, model, effort, attachments, history, feedback } = {}) => {
    const ed = String(edition || 'java').toLowerCase();
    const prov = getConfirmedProvider();
    const provInfo = providerMeta(prov);
    const key = getActiveProviderKey();
    if (!key) return { ok: false, error: `No ${provInfo.name} API key saved yet. Add your ${provInfo.name} API key in Settings -> API Keys before generating a 3D Workspace preview.` };
    if (mcController.running) return { ok: false, error: 'A build is already running. Stop it first.' };

    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) return { ok: false, error: 'Describe what you want Brief to build in 3D.' };
    const chosenModel = resolveMcModel(prov, model);
    const chosenEffort = String(effort || 'low').toLowerCase();
    const userAttachments = Array.isArray(attachments) ? attachments : [];
    const userImgCount = userAttachments.filter((a) => a && (a.kind === 'image' || /^image\//i.test(String(a.mime || a.mimeType || '')))).length;
    const ac = new AbortController();
    mcController.abortController = ac;
    mcController.running = true;
    const stopCheck = () => !mcController.running || ac.signal.aborted;

    try {
      const previousSubject = pickPreviousSubject(history);
      const histStrings = (Array.isArray(history) ? history : []).slice(-3).map((h) => typeof h === 'string' ? h : String((h && h.prompt) || '')).filter(Boolean);
      const stepPlan = await planTaskStepsWithHiddenModel({
        router: gemini,
        provider: prov,
        key,
        prompt: cleanPrompt,
        mode: 'minecraft',
        hasImages: userImgCount > 0,
        hasLinks: /https?:\/\//i.test(cleanPrompt),
        previousSubject,
        history: histStrings,
        signal: ac.signal
      }).catch(() => null);
      if (stepPlan) {
        mcController.emitProgress({ phase: 'plan', sent: 5, total: 100, failed: 0, plan: stepPlan, message: stepPlan.steps && stepPlan.steps[0] ? stepPlan.steps[0] : '' });
      }
      const effectivePrompt = (stepPlan && stepPlan.normalizedPrompt) ? stepPlan.normalizedPrompt : cleanPrompt;
      const { research, identifiedSubject } = await resolvePhotoAwareResearch({
        cleanPrompt: effectivePrompt,
        userAttachments,
        userImgCount,
        chosenModel,
        prov,
        chosenEffort,
        stepPlan,
        signal: ac.signal
      });
      if (identifiedSubject && (!stepPlan || /^(?:your photo|3d build|linked build)$/i.test(stepPlan.cleanTitle) || stepPlan.cleanTitle.toLowerCase() !== identifiedSubject.toLowerCase())) {
        const refPlan = buildDeterministicStepPlan('', {
          mode: 'minecraft',
          hasImages: userImgCount > 0,
          hasLinks: /https?:\/\//i.test(cleanPrompt),
          previousSubject: identifiedSubject
        });
        if (stepPlan && stepPlan.noFurniture) refPlan.steps[1] += ' (no furniture)';
        mcController.emitProgress({ phase: 'plan', sent: 19, total: 100, failed: 0, plan: refPlan, message: refPlan.steps[0] || '' });
      }
      if (research && research.query) {
        mcController.emitProgress({
          phase: 'researching',
          sent: 24,
          total: 100,
          failed: 0,
          message: research.fromPhotoSample
            ? `Sampled "${research.query}" from photo · studied ${(research.images || []).length} ref(s) & ${(research.sources || []).length} site(s)`
            : `Studied ${(research.images || []).length} photo(s) & ${(research.sources || []).length} site(s) for "${research.query}"`,
          research: {
            query: research.query,
            fromPhotoSample: !!research.fromPhotoSample,
            fromUserPhotosOnly: !!research.fromUserPhotosOnly,
            photoCount: userImgCount,
            sources: (research.sources || []).slice(0, 6),
            photoPreviews: (research.photoPreviews || []).slice(0, 4)
          }
        });
      }
      if (stopCheck()) return { ok: false, error: 'Stopped by user.' };

      const fbNote = feedback ? `\n\nUSER LIVE FEEDBACK TO APPLY IMMEDIATELY: ${String(feedback).slice(0, 400)}` : '';
      const isEditReq = !!feedback || /\b(change|modify|fix|update|add\s+to|remove|replace|make\s+it|bigger|smaller|taller|wider|darker|brighter|more\s+detail|same\s+build)\b/i.test(cleanPrompt);
      const histNote = (isEditReq && Array.isArray(history) && history.length)
        ? `\n\nRecent Workspace build history:\n${history.slice(-4).map((h) => '- ' + String(h).slice(0, 140)).join('\n')}`
        : '';

      const effPreviewSubj = identifiedSubject || (research && research.query) || (stepPlan && !/^(?:your photo|3d build|linked build)$/i.test(stepPlan.cleanTitle) ? stepPlan.cleanTitle : '') || previousSubject;
      const previewBasePrompt = (RETRY_PROMPT_RE.test(cleanPrompt) && effPreviewSubj)
        ? `Rebuild the ${effPreviewSubj} properly. User feedback: ${effectivePrompt}`
        : effectivePrompt;
      mcController.emitProgress({ phase: 'generating', sent: 35, total: 100, failed: 0, message: `Designing 3D Workspace voxels with ${chosenModel}…` });
      const gen = await generateMinecraftCommands({
        router: gemini,
        provider: prov,
        model: chosenModel,
        edition: ed,
        mcVersion: String(mcVersion || ''),
        effort: chosenEffort,
        prompt: previewBasePrompt + fbNote + histNote,
        research,
        userAttachments,
        onProgress: (p) => mcController.emitProgress(p),
        signal: ac.signal
      });
      if (!gen.commands.length) {
        throw new Error('Model returned zero valid build commands. Try describing the structure clearly.');
      }
      const voxels = commandsToVoxels(gen.commands, 140000);
      const summary = summarizeMinecraftBuild(effPreviewSubj || 'Custom Structure', voxels, gen.commands, research);
      const wordCount = cleanPrompt.split(/\s+/).filter(Boolean).length;
      const question = (!feedback && wordCount <= 2 && userImgCount === 0)
        ? {
            text: `Would you like Brief to furnish interiors and lighting inside "${cleanPrompt}" as well?`,
            options: ['Yes', 'No', 'Change of plans']
          }
        : null;
      mcController.emitProgress({ phase: 'done', sent: 100, total: 100, failed: 0, message: summary });
      return {
        ok: true,
        model: gen.model || chosenModel,
        edition: ed,
        mcVersion: String(mcVersion || ''),
        commands: gen.commands,
        voxels,
        summary,
        identifiedSubject: identifiedSubject || '',
        research: research ? {
          query: research.query || '',
          fromPhotoSample: !!research.fromPhotoSample,
          fromUserPhotosOnly: !!research.fromUserPhotosOnly,
          photoCount: userImgCount,
          sources: research.sources || [],
          photoPreviews: research.photoPreviews || []
        } : null,
        usage: gen.usage || null,
        usageWeight: gen.usageWeight || 1,
        patienceLabel: gen.patienceLabel || '',
        passes: gen.passes || 1,
        question
      };
    } catch (err) {
      return { ok: false, error: (err && err.message) || 'Workspace preview failed.' };
    } finally {
      mcController.running = false;
      mcController.abortController = null;
    }
  });

  ipcMain.handle('mc:export', async (_e, { edition, mcVersion, commands, worldPath, launcher, prompt } = {}) => {
    const ed = String(edition || 'java').toLowerCase();
    const list = Array.isArray(commands) ? commands.filter(Boolean) : [];
    if (!list.length) return { ok: false, error: 'Nothing built in Workspace yet to export.' };
    if (mcController.running) return { ok: false, error: 'Wait for current operation or press Stop first.' };

    const ac = new AbortController();
    mcController.abortController = ac;
    mcController.running = true;
    const stopCheck = () => !mcController.running || ac.signal.aborted;
    showMcEdgeAura('Brief Builder · Exporting Exact 3D Workspace Build');
    mcController.emitProgress({
      phase: 'exporting',
      sent: 0,
      total: list.length,
      failed: 0,
      message: `Starting export of ${list.length.toLocaleString()} exact blocks into Minecraft (${ed})…`
    });

    try {
      const cleanPrompt = String(prompt || '3D Workspace Export');
      const requestedLauncher = extractRequestedLauncher(cleanPrompt) || String(launcher || '').toLowerCase();
      const extraDirs = settingsStore.get().customMinecraftDirs || [];
      if (ed === 'bedrock' || ed === 'pocket') {
        const started = await mcController.startBedrockServer(19131, '0.0.0.0');
        const host = ed === 'pocket' ? getLocalLanIp() : '127.0.0.1';
        const connectCmd = `/connect ${host}:${started.port}`;
        if (!mcController.isBedrockPaired() && ed === 'bedrock' && process.platform === 'win32') {
          await prepareWindowsBedrockSetup({ runUacLoopbackFix: true }).catch(() => {});
          await autoConnectBedrockChat({
            automation,
            screenSvc,
            clipboard,
            connectCmd,
            altCmds: [`/wsserver 127.0.0.1:${started.port}`],
            router: gemini,
            provider: getConfirmedProvider(),
            model: resolveMcModel(getConfirmedProvider(), ''),
            onProgress: (p) => mcController.emitProgress(p),
            isPaired: () => mcController.isBedrockPaired(),
            shouldStop: stopCheck,
            signal: ac.signal
          }).catch(() => {});
        }
        if (!mcController.isBedrockPaired()) {
          throw new Error(`Not connected to Minecraft yet — run ${connectCmd} in world chat with Cheats ON.`);
        }
        const gw = await findGameWindow(automation, ed).catch(() => null);
        if (gw && gw.title) await automation.focusWindow(gw.title).catch(() => {});
        const execRes = await mcController.runBedrockCommands(list, { shouldStop: stopCheck });
        const okCount = Math.max(0, execRes.completed - execRes.failedCount);
        mcController.emitProgress({ phase: 'done', sent: list.length, total: list.length, failed: execRes.failedCount, message: `Exported ${okCount}/${list.length} commands!` });
        return { ok: true, edition: ed, executed: okCount, totalCommands: list.length, failed: execRes.failedCount };
      }

      const liveGame = pickPrimaryRunningJava(await detectRunningJavaMinecraft().catch(() => []));
      const scanDirs = liveGame && liveGame.gameDir ? [liveGame.gameDir, ...extraDirs] : extraDirs;
      const worlds = await findJavaWorlds(scanDirs).catch(() => []);
      const inLiveGameDir = (w) => liveGame && liveGame.gameDir && w && w.mcRoot && path.resolve(w.mcRoot) === path.resolve(liveGame.gameDir);
      const targetWorld = (worldPath && worlds.find((w) => w.path === worldPath))
        || (liveGame && liveGame.gameDir && worlds.find((w) => w.isOpen && inLiveGameDir(w)))
        || (liveGame && liveGame.gameDir && worlds.find((w) => inLiveGameDir(w)))
        || (requestedLauncher && worlds.find((w) => inferLauncherId(w.mcRoot || w.launcher) === requestedLauncher))
        || worlds.find((w) => w.isOpen)
        || worlds[0];
      if (!targetWorld) {
        throw new Error('No Minecraft Java world found. Open your Java world first, then click Export.');
      }
      if (!targetWorld.mcVersion && mcVersion && mcVersion !== 'auto') {
        targetWorld = Object.assign({}, targetWorld, { mcVersion });
      }
      const javaRes = await runJavaBuild({
        world: targetWorld,
        commands: list,
        automation,
        screenSvc,
        clipboard,
        onProgress: (p) => mcController.emitProgress(p),
        shouldStop: stopCheck
      });
      if (!javaRes.ok || !javaRes.seenDone) {
        throw new Error((javaRes.errors && javaRes.errors[0] && javaRes.errors[0].statusMessage) || 'Could not confirm Java export in latest.log.');
      }
      return { ok: true, edition: 'java', world: targetWorld.name, executed: list.length, totalCommands: list.length };
    } catch (err) {
      return { ok: false, error: (err && err.message) || 'Export failed.' };
    } finally {
      mcController.running = false;
      mcController.abortController = null;
      hideMcEdgeAura();
    }
  });

  ipcMain.handle('bc:status', () => briefChat.getPublicStatus());
  ipcMain.handle('bc:scan', async (_e, opts = {}) => briefChat.scanNow(opts));
  ipcMain.handle('bc:send-message', async (_e, payload = {}) => briefChat.sendMessage(payload));
  ipcMain.handle('bc:mark-read', () => briefChat.markRead());
  ipcMain.handle('bc:disconnect-source', (_e, { sourceId } = {}) => briefChat.disconnectSource(sourceId));
  ipcMain.handle('bc:delete-learning', (_e, { id } = {}) => briefChat.deleteLearning(id));
  ipcMain.handle('bc:update-prefs', (_e, patch = {}) => briefChat.updatePrefs(patch));
  ipcMain.handle('bc:phone-sync-info', () => briefChat.getPublicStatus().phoneSyncInfo);
  ipcMain.handle('bc:new-session', () => briefChat.startNewSession());
  ipcMain.handle('bc:switch-session', (_e, { sessionId } = {}) => briefChat.switchSession(sessionId));
  ipcMain.handle('bc:delete-session', (_e, { sessionId } = {}) => briefChat.deleteSession(sessionId));
  ipcMain.handle('bc:subscription-decision', async (_e, { id, decision } = {}) => {
    const res = briefChat.resolveSubscriptionDecision({ id, decision });
    if (res && decision === 'end' && res.manageUrl) {
      shell.openExternal(res.manageUrl).catch(() => {});
    }
    return res;
  });
  ipcMain.handle('bc:open-maps', async (_e, { destination, url } = {}) => {
    const targetUrl = (typeof url === 'string' && /^https:\/\/www\.google\.com\/maps/i.test(url))
      ? url
      : buildGoogleMapsUrl(destination || '');
    await shell.openExternal(targetUrl);
    return { ok: true, url: targetUrl };
  });
  ipcMain.handle('bc:confirm-add-event', async (_e, payload = {}) => briefChat.createRealCalendarEvent(payload));
  ipcMain.handle('bc:open-whatsapp', async () => {
    try {
      await shell.openExternal('whatsapp://');
      return { ok: true, launched: 'whatsapp://' };
    } catch (_) {
      try {
        await shell.openExternal('https://web.whatsapp.com');
        return { ok: true, launched: 'https://web.whatsapp.com' };
      } catch (err) {
        return { ok: false, error: err && err.message ? err.message : 'Could not open WhatsApp.' };
      }
    }
  });
  ipcMain.handle('bc:connect-source', async (_e, payload = {}) => {
    const kind = String((payload && payload.source) || '').trim();
    const mode = String((payload && payload.mode) || '').trim();
    if (kind === 'whatsapp' && mode !== 'export') {
      let launched = 'https://web.whatsapp.com';
      try {
        await shell.openExternal('whatsapp://');
        launched = 'whatsapp://';
      } catch (_) {
        try { await shell.openExternal('https://web.whatsapp.com'); } catch (__) {}
      }
      return { ok: true, openedWhatsApp: true, launched, status: briefChat.getPublicStatus() };
    }
    if (kind === 'gmail' && mode === 'imap') {
      return briefChat.connectGmailImap({ email: payload.email, appPassword: payload.appPassword });
    }
    if (kind === 'googleCalendar' && mode === 'ics') {
      return briefChat.connectCalendarIcsUrl({ icsUrl: payload.icsUrl, label: payload.label });
    }
    if (kind === 'gmail' || kind === 'googleCalendar' || kind === 'both') {
      return briefChat.connectGoogleOAuth({
        sourceKind: kind,
        openExternal: (u) => shell.openExternal(u),
        onFocusWindow: () => focusMainWindowForUser()
      });
    }
    if (kind === 'localFiles' || kind === 'whatsappExport' || kind === 'whatsapp') {
      const dlgRes = await dialog.showOpenDialog(mainWindow, {
        title: (kind === 'whatsappExport' || kind === 'whatsapp') ? 'Select WhatsApp Export (.txt)' : 'Select Files or Folder for Juno AI',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Messages & Documents', extensions: ['txt', 'ics', 'md', 'csv', 'eml', 'json'] }, { name: 'All Files', extensions: ['*'] }]
      });
      if (dlgRes.canceled || !dlgRes.filePaths.length) return { ok: false, canceled: true };
      return briefChat.connectLocalFiles(dlgRes.filePaths, kind === 'whatsapp' ? 'whatsappExport' : kind);
    }
    return { ok: false, error: 'Unsupported source type.' };
  });

  ipcMain.handle('live:orb-state', (_e, patch) => {
    liveSessionState = Object.assign({}, liveSessionState, patch || {});
    if (!liveSessionState.active || liveSessionState.cameraOn) {
      showLiveDesktopHighlight(null);
    }
    updateLiveOrbBounds();
    if (liveOrbWindow && !liveOrbWindow.isDestroyed()) {
      liveOrbWindow.webContents.send('live:orb-state', liveSessionState);
    }
    syncLiveOrbVisibility();
    return { ok: true };
  });

  ipcMain.handle('live:clear-highlight', () => {
    showLiveDesktopHighlight(null);
    return { ok: true };
  });

  ipcMain.handle('live:orb-expand', (_e, { expanded }) => {
    liveSessionState.expanded = !!expanded;
    if (liveOrbWindow && !liveOrbWindow.isDestroyed()) {
      updateLiveOrbBounds();
      liveOrbWindow.webContents.send('live:orb-state', liveSessionState);
    }
    return { ok: true, expanded: liveSessionState.expanded };
  });

  ipcMain.handle('live:orb-pos', () => {
    if (!liveOrbWindow || liveOrbWindow.isDestroyed()) return { ok: false };
    const b = liveOrbWindow.getBounds();
    return { ok: true, x: b.x, y: b.y, width: b.width, height: b.height };
  });

  ipcMain.handle('live:orb-move', (_e, payload) => {
    if (!liveOrbWindow || liveOrbWindow.isDestroyed()) return { ok: false };
    const b = liveOrbWindow.getBounds();
    const rawX = Math.round(Number(payload && payload.x));
    const rawY = Math.round(Number(payload && payload.y));
    if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) return { ok: false };
    const cx = rawX + Math.round(b.width / 2);
    const cy = rawY + Math.round(b.height / 2);
    const area = screen.getDisplayNearestPoint({ x: cx, y: cy }).workArea;
    const nx = Math.max(area.x - 12, Math.min(area.x + area.width - b.width + 12, rawX));
    const ny = Math.max(area.y - 12, Math.min(area.y + area.height - b.height + 12, rawY));
    liveOrbWindow.setPosition(nx, ny, false);
    return { ok: true, x: nx, y: ny };
  });

  ipcMain.handle('live:orb-action', (_e, payload) => {
    const action = String((payload && payload.action) || '').trim();
    if (action === 'focus-main' || action === 'close') {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    }
    if (action === 'minimize-to-orb') {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
      syncLiveOrbVisibility();
      return { ok: true };
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('live:orb-action', payload || {});
    }
    return { ok: true };
  });

  ipcMain.handle('live:abort', () => {
    if (liveAbortController) {
      try { liveAbortController.abort(); } catch (_) {}
      liveAbortController = null;
    }
    if (ttsAbortController) {
      try { ttsAbortController.abort(); } catch (_) {}
      ttsAbortController = null;
    }
    return { ok: true };
  });

  ipcMain.handle('live:tts-abort', () => {
    if (ttsAbortController) {
      try { ttsAbortController.abort(); } catch (_) {}
      ttsAbortController = null;
    }
    return { ok: true };
  });

  ipcMain.handle('live:elevenlabs-key', async () => ({ ok: true, has: false }));

  const BRIEF_VOICE_CATALOG = [
    // Built-In API-Free Voices (Zero Quota · Zero API Key Needed)
    { id: 'free:Brian', provider: 'free', voice: 'Brian', name: 'Brian (API-Free)', gender: 'Male', badge: 'British Natural · Free', desc: 'Crisp natural British male voice — 0 API quota used' },
    { id: 'free:Matthew', provider: 'free', voice: 'Matthew', name: 'Matthew (API-Free)', gender: 'Male', badge: 'Warm Clear · Free', desc: 'Smooth warm conversational male voice — 0 API quota used' },
    { id: 'free:Russell', provider: 'free', voice: 'Russell', name: 'Russell (API-Free)', gender: 'Male', badge: 'Deep Studio · Free', desc: 'Deep clear studio male voice — 0 API quota used' },
    { id: 'free:Amy', provider: 'free', voice: 'Amy', name: 'Amy (API-Free)', gender: 'Female', badge: 'British Clear · Free', desc: 'Natural British female voice — 0 API quota used' },
    { id: 'free:Joanna', provider: 'free', voice: 'Joanna', name: 'Joanna (API-Free)', gender: 'Female', badge: 'Natural Warm · Free', desc: 'Clear studio female voice — 0 API quota used' },
    { id: 'free:Multilingual', provider: 'free', voice: 'Multilingual', name: 'Brief Multilingual (API-Free)', gender: 'Neutral', badge: 'Global · Zero Quota', desc: 'Natural multilingual voice for English, Arabic, Hindi & more — 0 quota' },
    // All 30 Official Gemini Prebuilt Neural Voices
    { id: 'gemini:Orus', provider: 'gemini', voice: 'Orus', name: 'Orus', gender: 'Male', badge: 'British-Style · Default', desc: 'Firm, warm, clear conversational male voice' },
    { id: 'gemini:Puck', provider: 'gemini', voice: 'Puck', name: 'Puck', gender: 'Male', badge: 'Upbeat & Clear', desc: 'Friendly, bright, natural conversational male' },
    { id: 'gemini:Charon', provider: 'gemini', voice: 'Charon', name: 'Charon', gender: 'Male', badge: 'Deep & Calm', desc: 'Rich, calm, informative studio male' },
    { id: 'gemini:Fenrir', provider: 'gemini', voice: 'Fenrir', name: 'Fenrir', gender: 'Male', badge: 'Expressive', desc: 'Energetic, warm, dynamic male voice' },
    { id: 'gemini:Umbriel', provider: 'gemini', voice: 'Umbriel', name: 'Umbriel', gender: 'Male', badge: 'Velvety Smooth', desc: 'Easy-going, smooth mid-low male voice' },
    { id: 'gemini:Enceladus', provider: 'gemini', voice: 'Enceladus', name: 'Enceladus', gender: 'Male', badge: 'Soft & Intimate', desc: 'Gentle, breathy, relaxed male voice' },
    { id: 'gemini:Iapetus', provider: 'gemini', voice: 'Iapetus', name: 'Iapetus', gender: 'Male', badge: 'Crisp Studio', desc: 'Clear, articulate, balanced male voice' },
    { id: 'gemini:Algieba', provider: 'gemini', voice: 'Algieba', name: 'Algieba', gender: 'Male', badge: 'Resonant', desc: 'Smooth, resonant, polished male voice' },
    { id: 'gemini:Algenib', provider: 'gemini', voice: 'Algenib', name: 'Algenib', gender: 'Male', badge: 'Deep Baritone', desc: 'Deep, textured baritone male voice' },
    { id: 'gemini:Rasalgethi', provider: 'gemini', voice: 'Rasalgethi', name: 'Rasalgethi', gender: 'Male', badge: 'Steady & Clear', desc: 'Composed, informative male narrator' },
    { id: 'gemini:Achird', provider: 'gemini', voice: 'Achird', name: 'Achird', gender: 'Male', badge: 'Warm Friendly', desc: 'Approachable, natural everyday male' },
    { id: 'gemini:Alnilam', provider: 'gemini', voice: 'Alnilam', name: 'Alnilam', gender: 'Male', badge: 'Confident', desc: 'Firm, assured studio male voice' },
    { id: 'gemini:Schedar', provider: 'gemini', voice: 'Schedar', name: 'Schedar', gender: 'Male', badge: 'Balanced', desc: 'Even, calm, natural male cadence' },
    { id: 'gemini:Zubenelgenubi', provider: 'gemini', voice: 'Zubenelgenubi', name: 'Zubenelgenubi', gender: 'Male', badge: 'Casual', desc: 'Relaxed, conversational male voice' },
    { id: 'gemini:Sadachbia', provider: 'gemini', voice: 'Sadachbia', name: 'Sadachbia', gender: 'Male', badge: 'Lively', desc: 'Engaging, expressive male voice' },
    { id: 'gemini:Sadaltager', provider: 'gemini', voice: 'Sadaltager', name: 'Sadaltager', gender: 'Male', badge: 'Thoughtful', desc: 'Knowledgeable, measured male voice' },
    { id: 'gemini:Aoede', provider: 'gemini', voice: 'Aoede', name: 'Aoede', gender: 'Female', badge: 'Breezy Natural', desc: 'Warm, effortless conversational female' },
    { id: 'gemini:Kore', provider: 'gemini', voice: 'Kore', name: 'Kore', gender: 'Female', badge: 'Polished Clear', desc: 'Crisp, poised, articulate female voice' },
    { id: 'gemini:Zephyr', provider: 'gemini', voice: 'Zephyr', name: 'Zephyr', gender: 'Female', badge: 'Bright & Crisp', desc: 'Cheerful, clear modern female voice' },
    { id: 'gemini:Leda', provider: 'gemini', voice: 'Leda', name: 'Leda', gender: 'Female', badge: 'Warm Youthful', desc: 'Friendly, expressive female voice' },
    { id: 'gemini:Callirrhoe', provider: 'gemini', voice: 'Callirrhoe', name: 'Callirrhoe', gender: 'Female', badge: 'Easy-going', desc: 'Relaxed, natural female tone' },
    { id: 'gemini:Autonoe', provider: 'gemini', voice: 'Autonoe', name: 'Autonoe', gender: 'Female', badge: 'Articulate', desc: 'Bright, clear studio female' },
    { id: 'gemini:Despina', provider: 'gemini', voice: 'Despina', name: 'Despina', gender: 'Female', badge: 'Smooth Flowing', desc: 'Velvety, smooth conversational female' },
    { id: 'gemini:Erinome', provider: 'gemini', voice: 'Erinome', name: 'Erinome', gender: 'Female', badge: 'Clean Studio', desc: 'Precise, clear female voice' },
    { id: 'gemini:Laomedeia', provider: 'gemini', voice: 'Laomedeia', name: 'Laomedeia', gender: 'Female', badge: 'Upbeat', desc: 'Warm, upbeat conversational female' },
    { id: 'gemini:Achernar', provider: 'gemini', voice: 'Achernar', name: 'Achernar', gender: 'Female', badge: 'Soft Gentle', desc: 'Calm, soothing soft female voice' },
    { id: 'gemini:Gacrux', provider: 'gemini', voice: 'Gacrux', name: 'Gacrux', gender: 'Female', badge: 'Rich Mature', desc: 'Warm, grounded mature female voice' },
    { id: 'gemini:Pulcherrima', provider: 'gemini', voice: 'Pulcherrima', name: 'Pulcherrima', gender: 'Female', badge: 'Expressive', desc: 'Forward, vivid studio female' },
    { id: 'gemini:Vindemiatrix', provider: 'gemini', voice: 'Vindemiatrix', name: 'Vindemiatrix', gender: 'Female', badge: 'Calm Gentle', desc: 'Gentle, unhurried female voice' },
    { id: 'gemini:Sulafat', provider: 'gemini', voice: 'Sulafat', name: 'Sulafat', gender: 'Female', badge: 'Warm Soothing', desc: 'Warm, empathetic female voice' },
    // All 11 Official OpenAI Neural Voices
    { id: 'openai:ballad', provider: 'openai', voice: 'ballad', name: 'Ballad', gender: 'Male', badge: 'British Warm', desc: 'Smooth, warm British male conversational voice' },
    { id: 'openai:fable', provider: 'openai', voice: 'fable', name: 'Fable', gender: 'Male', badge: 'British Expressive', desc: 'Expressive British storyteller male voice' },
    { id: 'openai:ash', provider: 'openai', voice: 'ash', name: 'Ash', gender: 'Male', badge: 'Clear Deep', desc: 'Grounded, clear deep male voice' },
    { id: 'openai:onyx', provider: 'openai', voice: 'onyx', name: 'Onyx', gender: 'Male', badge: 'Deep Resonant', desc: 'Authoritative, rich bass male voice' },
    { id: 'openai:echo', provider: 'openai', voice: 'echo', name: 'Echo', gender: 'Male', badge: 'Smooth', desc: 'Balanced, mellow male voice' },
    { id: 'openai:verse', provider: 'openai', voice: 'verse', name: 'Verse', gender: 'Male', badge: 'Dynamic', desc: 'Natural, lively conversational male' },
    { id: 'openai:alloy', provider: 'openai', voice: 'alloy', name: 'Alloy', gender: 'Neutral', badge: 'Balanced', desc: 'Clean, neutral studio voice' },
    { id: 'openai:sage', provider: 'openai', voice: 'sage', name: 'Sage', gender: 'Female', badge: 'Calm Wise', desc: 'Calm, measured female voice' },
    { id: 'openai:coral', provider: 'openai', voice: 'coral', name: 'Coral', gender: 'Female', badge: 'Warm Friendly', desc: 'Warm, inviting conversational female' },
    { id: 'openai:nova', provider: 'openai', voice: 'nova', name: 'Nova', gender: 'Female', badge: 'Bright', desc: 'Energetic, crisp female voice' },
    { id: 'openai:shimmer', provider: 'openai', voice: 'shimmer', name: 'Shimmer', gender: 'Female', badge: 'Soft Clear', desc: 'Gentle, clear female voice' }
  ];

  ipcMain.handle('live:voices-list', () => ({ ok: true, voices: BRIEF_VOICE_CATALOG }));

  ipcMain.handle('live:tts', async (_e, payload) => {
    const rawText = cleanLiveSpokenText(payload && payload.text);
    const langHint = String((payload && payload.langHint) || '').trim();
    const isPreview = !!(payload && payload.isPreview);
    if (!rawText) return { ok: false, error: 'Nothing to speak.' };
    const spokenText = rawText.slice(0, 8000);
    let selectedVoiceRaw = String((payload && payload.voiceId) || settingsStore.get().selectedVoiceId || 'gemini:Orus').trim();
    if (/^(?:system:)|(?:naayf|zira|david|desktop|espeak|hazel|mark|richard)/i.test(selectedVoiceRaw)) {
      selectedVoiceRaw = 'gemini:Orus';
    }
    const cacheKey = selectedVoiceRaw + '|' + langHint + '|' + spokenText;
    if (spokenText.length <= 240 && ttsPreviewCache.has(cacheKey)) {
      return ttsPreviewCache.get(cacheKey);
    }
    if (ttsAbortController) {
      try { ttsAbortController.abort(); } catch (_) {}
    }
    const ttsAc = new AbortController();
    ttsAbortController = ttsAc;
    const cacheAndReturn = (obj) => {
      if (obj && obj.ok && spokenText.length <= 240 && obj.audioBase64) {
        if (ttsPreviewCache.size >= 60) {
          const oldest = ttsPreviewCache.keys().next().value;
          if (oldest) ttsPreviewCache.delete(oldest);
        }
        ttsPreviewCache.set(cacheKey, obj);
      }
      return obj;
    };

    const [selProv, ...selRest] = selectedVoiceRaw.includes(':') ? selectedVoiceRaw.split(':') : ['', selectedVoiceRaw];
    const selVoiceName = selRest.join(':').trim();

    // Persona hint + gentle WebAudio timbre profile when speaking via built-in Brian fallback
    const voiceEntry = BRIEF_VOICE_CATALOG.find((v) => v.id === selectedVoiceRaw) || null;
    const isFemaleWanted = !!(voiceEntry && /female/i.test(voiceEntry.gender)) || /sarah|nova|shimmer|coral|sage|aoede|kore|zephyr|leda|autonoe|despina|erinome|laomedeia|achernar|gacrux|pulcherrima|vindemiatrix|sulafat|callirrhoe|amy|joanna/i.test(selVoiceName);
    const isDeepWanted = /onyx|algenib|charon|russell|nPczCjzI2devNBz1zQrb|pNInz6obpgDQGcFmaJgB|umbriel|enceladus|ash/i.test(selVoiceName);
    const mappedGeminiVoice = selProv === 'gemini' && selVoiceName
      ? selVoiceName
      : (isFemaleWanted ? 'Aoede' : (selVoiceName === 'pNInz6obpgDQGcFmaJgB' || selVoiceName === 'onyx' || selVoiceName === 'Russell' ? 'Algenib' : (selVoiceName === 'nPczCjzI2devNBz1zQrb' ? 'Umbriel' : 'Orus')));
    const mappedOpenAiVoice = selProv === 'openai' && selVoiceName
      ? selVoiceName
      : (isFemaleWanted ? 'nova' : 'ballad');
    const buildFreeVoiceProfile = () => {
      if (selProv === 'free' && selVoiceName === 'Brian') return null;
      if (isFemaleWanted) {
        return /amy|aoede|nova|sarah|zephyr|laomedeia/i.test(selVoiceName)
          ? { detuneCents: 165, lowGainDb: -1.5, highGainDb: 2.2 }
          : { detuneCents: 120, lowGainDb: -1.0, highGainDb: 1.8 };
      }
      if (isDeepWanted) return { detuneCents: -115, lowGainDb: 2.5, highGainDb: -0.5 };
      if (/matthew|orus|ballad|puck|fenrir|george|daniel|fable|echo|verse/i.test(selVoiceName)) {
        return { detuneCents: -35, lowGainDb: 1.2, highGainDb: 0.5 };
      }
      return null;
    };

    const splitTtsChunks = (inputTxt, maxLen) => {
      const words = String(inputTxt || '').trim().split(/\s+/).filter(Boolean);
      const chunks = [];
      let cur = '';
      for (const w of words) {
        if ((cur + ' ' + w).trim().length > maxLen) {
          if (cur) chunks.push(cur.trim());
          cur = w.slice(0, maxLen);
        } else {
          cur = cur ? (cur + ' ' + w) : w;
        }
      }
      if (cur) chunks.push(cur.trim());
      return chunks;
    };

    const primaryKey = await keyStore.getAsync();
    const primaryProv = primaryKey ? keyStore.detectProvider(primaryKey) : String(settingsStore.get().provider || 'gemini').toLowerCase();

    const tryGeminiTts = async () => {
      const geminiKey = (primaryKey && keyStore.detectProvider(primaryKey) === 'gemini')
        ? primaryKey
        : await keyStore.getAsync('gemini');
      if (!geminiKey) return null;
      const discoveredTts = (Array.isArray(cachedModels) ? cachedModels : [])
        .map((m) => stripModelPrefix(m && m.id))
        .filter((id) => /tts/i.test(id));
      const baseTts = ['gemini-2.5-flash-preview-tts', 'gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-tts', ...discoveredTts, 'gemini-2.5-pro-preview-tts']
        .filter((m) => !deadTtsModels.has(m));
      const orderedBase = (cachedTtsModel && !deadTtsModels.has(cachedTtsModel))
        ? [cachedTtsModel, ...baseTts.filter((m) => m !== cachedTtsModel)]
        : baseTts;
      const ttsModels = [...new Set(orderedBase)];
      const preferredGemVoice = mappedGeminiVoice || 'Orus';
      const voiceCandidates = [...new Set([preferredGemVoice, 'Orus'])];
      const gemChunks = splitTtsChunks(spokenText, 900);
      let errNote = '';
      for (const ttsModel of ttsModels) {
        if (ttsAc.signal.aborted) return { ok: false, aborted: true };
        let deadModel = false;
        for (const voiceName of voiceCandidates) {
          if (ttsAc.signal.aborted) return { ok: false, aborted: true };
          const ttsTimeoutMs = isPreview ? 15000 : 24000;
          const pcmParts = [];
          let chunkSampleRate = 24000;
          let rawFallback = null;
          let chunkFailed = false;
          for (const ch of gemChunks) {
            if (ttsAc.signal.aborted) return { ok: false, aborted: true };
            const callGeminiTtsOnce = (textToRead) => fetchGoogleGenAi(geminiKey, ttsModel, {
              contents: [{ role: 'user', parts: [{ text: textToRead }] }],
              generationConfig: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: { prebuiltVoiceConfig: { voiceName } }
                }
              }
            }, ttsAc.signal, ttsTimeoutMs);
            try {
              let res;
              let j;
              try {
                ({ res, data: j } = await callGeminiTtsOnce(ch));
              } catch (firstNetErr) {
                if (ttsAc.signal.aborted) return { ok: false, aborted: true };
                ({ res, data: j } = await callGeminiTtsOnce(ch));
              }
              if (!res.ok && res.status === 400 && /voice/i.test(JSON.stringify(j))) {
                chunkFailed = true;
                break;
              }
              if (!res.ok && res.status === 400) {
                ({ res, data: j } = await callGeminiTtsOnce('Say aloud naturally and clearly:\n' + ch));
              }
              if (!res.ok) {
                const eMsg = redactSecrets((j && j.error && j.error.message) || ('HTTP ' + res.status));
                errNote = eMsg;
                if (res.status === 404) {
                  deadTtsModels.add(ttsModel);
                  if (cachedTtsModel === ttsModel) cachedTtsModel = null;
                  deadModel = true;
                } else if (res.status === 429 || res.status === 401 || res.status === 403 || res.status === 400) {
                  if (cachedTtsModel === ttsModel) cachedTtsModel = null;
                  deadModel = true;
                }
                chunkFailed = true;
                break;
              }
              let cand0 = (((j && j.candidates) || [])[0]) || {};
              let parts = (cand0.content && cand0.content.parts) || [];
              let aud = parts.find((p) => p && p.inlineData && p.inlineData.data);
              if (!aud || !aud.inlineData || !aud.inlineData.data) {
                const retry2 = await callGeminiTtsOnce('Say aloud naturally and clearly:\n' + ch).catch(() => null);
                if (retry2 && retry2.res && retry2.res.ok && retry2.data) {
                  j = retry2.data;
                  cand0 = (((j && j.candidates) || [])[0]) || {};
                  parts = (cand0.content && cand0.content.parts) || [];
                  aud = parts.find((p) => p && p.inlineData && p.inlineData.data);
                }
              }
              if (aud && aud.inlineData && aud.inlineData.data) {
                const mime = String(aud.inlineData.mimeType || 'audio/L16').toLowerCase();
                const rawB64 = aud.inlineData.data;
                if (mime.includes('l16') || mime.includes('pcm')) {
                  const rateM = /rate=(\d+)/.exec(mime);
                  chunkSampleRate = rateM ? Math.max(8000, parseInt(rateM[1], 10) || 24000) : 24000;
                  pcmParts.push(Buffer.from(rawB64, 'base64'));
                } else {
                  rawFallback = { rawB64, mimeType: aud.inlineData.mimeType || 'audio/wav' };
                }
              } else {
                errNote = cand0.finishReason ? ('finishReason ' + cand0.finishReason) : 'Empty audio response';
                deadModel = true;
                chunkFailed = true;
                break;
              }
            } catch (e) {
              if (ttsAc.signal.aborted) return { ok: false, aborted: true };
              errNote = redactSecrets((e && e.message) || errNote);
              chunkFailed = true;
              break;
            }
          }
          if (deadModel) break;
          if (!chunkFailed && (pcmParts.length === gemChunks.length || rawFallback)) {
            cachedTtsModel = ttsModel;
            const note = (selProv && selProv !== 'gemini')
              ? ('Playing via your active Gemini neural voice (' + voiceName + ').')
              : '';
            if (pcmParts.length) {
              const wavB64 = pcm24kToWavBase64(Buffer.concat(pcmParts), chunkSampleRate);
              return cacheAndReturn({ ok: true, audioBase64: wavB64, mimeType: 'audio/wav', engine: 'gemini-buttery-tts:' + ttsModel + ':' + voiceName, crossProviderNote: note });
            }
            return cacheAndReturn({ ok: true, audioBase64: rawFallback.rawB64, mimeType: rawFallback.mimeType, engine: 'gemini-buttery-tts:' + ttsModel + ':' + voiceName, crossProviderNote: note });
          }
        }
        if (deadModel) continue;
      }
      return errNote ? { ok: false, reason: 'Gemini TTS: ' + errNote } : null;
    };

    const tryOpenAiTts = async () => {
      const openaiKey = (primaryKey && keyStore.detectProvider(primaryKey) === 'openai')
        ? primaryKey
        : await keyStore.getAsync('openai');
      if (!openaiKey) return null;
      const prefOai = mappedOpenAiVoice || 'ballad';
      const oaiPairs = [
        ['gpt-4o-mini-tts', prefOai],
        ...(prefOai !== 'ballad' ? [['gpt-4o-mini-tts', 'ballad']] : []),
        ['tts-1', ['alloy', 'ash', 'coral', 'echo', 'fable', 'onyx', 'nova', 'sage', 'shimmer'].includes(prefOai) ? prefOai : 'fable']
      ];
      const oaiChunks = splitTtsChunks(spokenText, 3400);
      let errNote = '';
      for (const [ttsModel, voiceChoice] of oaiPairs) {
        if (ttsAc.signal.aborted) return { ok: false, aborted: true };
        try {
          const mp3Bufs = [];
          let failed = false;
          for (const ch of oaiChunks) {
            if (ttsAc.signal.aborted) return { ok: false, aborted: true };
            const bodyObj = {
              model: ttsModel,
              voice: voiceChoice,
              input: ch,
              response_format: 'mp3'
            };
            if (ttsModel === 'gpt-4o-mini-tts') {
              bodyObj.instructions = "Warm, clear, natural conversational cadence in the exact language of the text.";
            }
            const res = await fetch('https://api.openai.com/v1/audio/speech', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + openaiKey
              },
              signal: ttsAc.signal,
              body: JSON.stringify(bodyObj)
            });
            if (res.ok) {
              const buf = Buffer.from(await res.arrayBuffer());
              if (buf.length > 100) mp3Bufs.push(buf);
              else { failed = true; break; }
            } else {
              errNote = 'HTTP ' + res.status;
              failed = true;
              if (res.status === 401 || res.status === 403 || res.status === 429) {
                return { ok: false, reason: 'OpenAI TTS: ' + errNote };
              }
              break;
            }
          }
          if (!failed && mp3Bufs.length === oaiChunks.length && mp3Bufs.length > 0) {
            const note = (selProv && selProv !== 'openai')
              ? ('Playing via your active OpenAI neural voice (' + voiceChoice + ').')
              : '';
            return cacheAndReturn({ ok: true, audioBase64: Buffer.concat(mp3Bufs).toString('base64'), mimeType: 'audio/mpeg', engine: 'openai-buttery-tts:' + ttsModel + ':' + voiceChoice, crossProviderNote: note });
          }
        } catch (e) {
          if (ttsAc.signal.aborted) return { ok: false, aborted: true };
          errNote = redactSecrets((e && e.message) || errNote);
        }
      }
      return errNote ? { ok: false, reason: 'OpenAI TTS: ' + errNote } : null;
    };

    const tryOpenRouterTts = async () => {
      const openrouterKey = (primaryKey && keyStore.detectProvider(primaryKey) === 'openrouter')
        ? primaryKey
        : await keyStore.getAsync('openrouter');
      if (!openrouterKey) return null;
      const orVoice = mappedOpenAiVoice || 'ballad';
      let errNote = '';
      for (const orAudioModel of ['openai/gpt-4o-audio-preview', 'openai/gpt-4o-mini-audio-preview']) {
        if (ttsAc.signal.aborted) return { ok: false, aborted: true };
        try {
          const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + openrouterKey,
              'HTTP-Referer': 'https://brief.app',
              'X-Title': 'Brief'
            },
            signal: ttsAc.signal,
            body: JSON.stringify({
              model: orAudioModel,
              stream: true,
              modalities: ['text', 'audio'],
              audio: { voice: orVoice, format: 'pcm16' },
              messages: [
                {
                  role: 'system',
                  content: 'Speak verbatim only the user text in a warm, clear conversational voice.'
                },
                { role: 'user', content: spokenText }
              ]
            })
          });
          if (res.ok && res.body) {
            const reader = res.body.getReader();
            const decoder = new TextDecoder('utf-8');
            let sseBuf = '';
            const pcmChunks = [];
            for (;;) {
              if (ttsAc.signal.aborted) {
                try { reader.cancel(); } catch (_) {}
                return { ok: false, aborted: true };
              }
              const { done, value } = await reader.read();
              sseBuf += done ? (decoder.decode() + '\n') : decoder.decode(value, { stream: true });
              let nl;
              while ((nl = sseBuf.indexOf('\n')) >= 0) {
                const line = sseBuf.slice(0, nl).trim();
                sseBuf = sseBuf.slice(nl + 1);
                if (!line.startsWith('data:')) continue;
                const payloadStr = line.slice(5).trim();
                if (payloadStr === '[DONE]') continue;
                let chunkObj = null;
                try { chunkObj = JSON.parse(payloadStr); } catch (_) { continue; }
                const ch0 = chunkObj && chunkObj.choices && chunkObj.choices[0];
                const dAud = (ch0 && ch0.delta && ch0.delta.audio) || (ch0 && ch0.message && ch0.message.audio);
                if (dAud && dAud.data) {
                  pcmChunks.push(Buffer.from(dAud.data, 'base64'));
                }
              }
              if (done) break;
            }
            const totalPcm = Buffer.concat(pcmChunks);
            if (totalPcm.length > 200) {
              const wavB64 = pcm24kToWavBase64(totalPcm, 24000);
              return cacheAndReturn({ ok: true, audioBase64: wavB64, mimeType: 'audio/wav', engine: 'openrouter-buttery-audio:' + orAudioModel });
            }
          } else {
            errNote = 'HTTP ' + res.status;
          }
        } catch (e) {
          if (ttsAc.signal.aborted) return { ok: false, aborted: true };
          errNote = redactSecrets((e && e.message) || errNote);
        }
      }
      return errNote ? { ok: false, reason: 'OpenRouter TTS: ' + errNote } : null;
    };

    const tryFreeBuiltInTts = async (fallbackReasonNote) => {
      const wantAr = /[\u0600-\u06FF]/.test(spokenText) || /^ar/i.test(langHint);
      const wantHi = /[\u0900-\u097F]/.test(spokenText) || /^hi/i.test(langHint);
      const gLang = wantAr ? 'ar' : (wantHi ? 'hi' : ((langHint && /^[a-z]{2}/i.test(langHint)) ? langHint.slice(0, 2).toLowerCase() : 'en'));
      // StreamElements returns 200 for Brian and 401 for legacy Polly names; always use Brian for English so English never falls back to 2010 Google TTS.
      const seVoice = (wantAr || wantHi || gLang !== 'en') ? '' : 'Brian';
      const voiceProfile = buildFreeVoiceProfile();
      const cloudFallbackNote = (selProv && selProv !== 'free' && fallbackReasonNote)
        ? ('Cloud voice unavailable (' + fallbackReasonNote + ') — using Brief built-in voice.')
        : '';
      if (seVoice) {
        const seChunks = splitTtsChunks(spokenText, 420);
        const seVoicePool = ['Brian', 'Matthew', 'Amy'];
        for (const tryV of seVoicePool) {
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              const seBufs = [];
              for (const ch of seChunks) {
                if (ttsAc.signal.aborted) return { ok: false, aborted: true };
                const r = await fetch('https://api.streamelements.com/kappa/v2/speech?voice=' + encodeURIComponent(tryV) + '&text=' + encodeURIComponent(ch), {
                  headers: { 'User-Agent': 'Brief/2.3.1', 'Accept': 'audio/mpeg,*/*' },
                  signal: ttsAc.signal
                });
                if (!r.ok) { seBufs.length = 0; break; }
                const ab = Buffer.from(await r.arrayBuffer());
                if (ab.length <= 160) { seBufs.length = 0; break; }
                seBufs.push(ab);
              }
              if (seBufs.length === seChunks.length && seBufs.length > 0) {
                return cacheAndReturn({
                  ok: true,
                  audioBase64: Buffer.concat(seBufs).toString('base64'),
                  mimeType: 'audio/mpeg',
                  engine: 'brief-free-neural:' + tryV,
                  ...(voiceProfile ? { voiceProfile } : {}),
                  ...(cloudFallbackNote ? { crossProviderNote: cloudFallbackNote } : {})
                });
              }
            } catch (e) {
              if (ttsAc.signal.aborted) return { ok: false, aborted: true };
            }
            if (attempt === 0) await new Promise((r) => setTimeout(r, 180));
          }
        }
        return { ok: false, reason: 'Could not reach built-in English neural voice — falling back to local neural voice.' };
      }
      try {
        const gChunks = splitTtsChunks(spokenText, 180);
        const gBufs = [];
        for (const ch of gChunks) {
          if (ttsAc.signal.aborted) return { ok: false, aborted: true };
          const url = 'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=' + encodeURIComponent(gLang) + '&q=' + encodeURIComponent(ch);
          const r = await fetch(url, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
              'Referer': 'https://translate.google.com/'
            },
            signal: ttsAc.signal
          });
          if (!r.ok) { gBufs.length = 0; break; }
          const ab = Buffer.from(await r.arrayBuffer());
          if (ab.length <= 160) { gBufs.length = 0; break; }
          gBufs.push(ab);
        }
        if (gBufs.length === gChunks.length && gBufs.length > 0) {
          return cacheAndReturn({
            ok: true,
            audioBase64: Buffer.concat(gBufs).toString('base64'),
            mimeType: 'audio/mpeg',
            engine: 'brief-free-multilingual:' + gLang,
            ...(cloudFallbackNote ? { crossProviderNote: cloudFallbackNote } : {})
          });
        }
      } catch (e) {
        if (ttsAc.signal.aborted) return { ok: false, aborted: true };
      }
      return null;
    };

    const effectiveProv = selProv === 'free'
      ? 'free'
      : ((selProv === 'openai' || selProv === 'gemini' || selProv === 'openrouter') ? selProv : primaryProv);
    const ttsRunners = effectiveProv === 'free'
      ? [tryFreeBuiltInTts, tryOpenAiTts, tryGeminiTts, tryOpenRouterTts]
      : (effectiveProv === 'openai'
        ? [tryOpenAiTts, tryGeminiTts, tryOpenRouterTts, tryFreeBuiltInTts]
        : (effectiveProv === 'openrouter'
          ? [tryOpenRouterTts, tryOpenAiTts, tryGeminiTts, tryFreeBuiltInTts]
          : [tryGeminiTts, tryOpenAiTts, tryOpenRouterTts, tryFreeBuiltInTts]));
    let lastTtsReason = '';
    for (const runTts of ttsRunners) {
      if (ttsAc.signal.aborted) return { ok: false, aborted: true };
      const out = await runTts(lastTtsReason).catch(() => null);
      if (out && out.aborted) return out;
      if (out && out.ok) return out;
      if (out && out.reason) lastTtsReason = out.reason;
    }

    if (ttsAc.signal.aborted) return { ok: false, aborted: true };
    const winRtOut = await synthesizeWinRtNeuralTts(spokenText, langHint).catch(() => null);
    if (winRtOut && winRtOut.ok) return cacheAndReturn(winRtOut);

    if (!lastTtsReason && primaryProv === 'anthropic') {
      lastTtsReason = 'Anthropic has no audio endpoint — add an OpenAI or Gemini key for neural voice, or pick an API-Free voice.';
    }
    return { ok: false, fallback: 'browser-neural', langHint, reason: lastTtsReason || 'Neural voice unavailable — using browser natural voice.' };
  });

  ipcMain.handle('live:turn', async (_e, payload) => {
    const transcript = String((payload && payload.transcript) || '').trim();
    const history = Array.isArray(payload && payload.history) ? payload.history.slice(-10) : [];
    const sourceKind = String((payload && payload.sourceKind) || '').trim().toLowerCase();
    let frameBase64 = payload && payload.frameBase64 ? String(payload.frameBase64) : '';
    let frameMime = String((payload && payload.frameMime) || 'image/jpeg');
    const isCameraTurn = sourceKind === 'camera' || !!liveSessionState.cameraOn;
    const mainShrunkOrUnfocused = !mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized() || !mainWindow.isFocused();
    let capturedDesktopDisplay = null;
    let usedDesktopEyes = false;

    const wantsHighlight = /\b(where|highlight|show|find|point|locate|spot|which|icon|button|tab|menu|window|app|open|click|press|select|what is|audacity)\b/i.test(transcript);
    let desktopUiMapNote = '';
    const verifiedOnScreenBoxes = [];

    // When Brief is shrunk/minimized/unfocused on Desktop (or Desktop Screen Highlight is enabled) and NOT using Camera,
    // capture the user's real live desktop directly at high-clarity 1600px + 0..1000 coordinate grid!
    if (!isCameraTurn && (mainShrunkOrUnfocused || liveSessionState.screenShareOn || sourceKind === 'desktop')) {
      if (activeLiveDesktopHighlight) {
        showLiveDesktopHighlight(null, null, true);
        await new Promise((r) => setTimeout(r, 40));
      }
      if (!frameBase64 || mainShrunkOrUnfocused) {
        const deskShot = await screenSvc.capture({ maxWidth: 1600, format: 'jpeg' }).catch(() => null);
        if (deskShot && deskShot.base64) {
          let griddedB64 = deskShot.base64;
          if (automation && typeof automation.drawVisionGrid === 'function') {
            try {
              const g = await automation.drawVisionGrid(deskShot.base64);
              if (g && typeof g === 'string' && g.length > 200) griddedB64 = g;
            } catch (_) {}
          }
          frameBase64 = griddedB64;
          frameMime = deskShot.mime || 'image/jpeg';
          capturedDesktopDisplay = deskShot.display || null;
          usedDesktopEyes = true;
        }
      } else {
        usedDesktopEyes = true;
      }

      // Always run parallel DPI-accurate full-screen OCR + UIA scan when highlighting on desktop
      if (wantsHighlight && usedDesktopEyes && automation) {
        try {
          const dispObj = capturedDesktopDisplay || (screenSvc && typeof screenSvc.currentDisplay === 'function' && screenSvc.currentDisplay()) || screen.getPrimaryDisplay();
          const dispB = (dispObj && dispObj.bounds) || screen.getPrimaryDisplay().bounds || { x: 0, y: 0, width: 1920, height: 1080 };
          const sf = Number((dispObj && dispObj.scaleFactor) || (screen.getPrimaryDisplay() && screen.getPrimaryDisplay().scaleFactor) || 1);
          const physX = Math.round(dispB.x * sf);
          const physY = Math.round(dispB.y * sf);
          const physW = Math.max(1, Math.round(dispB.width * sf));
          const physH = Math.max(1, Math.round(dispB.height * sf));

          const [ocrRes, uiaElems] = await Promise.all([
            typeof automation.ocrScreen === 'function'
              ? Promise.race([
                  automation.ocrScreen(physX, physY, physW, physH).catch(() => null),
                  new Promise((r) => setTimeout(() => r(null), 1600))
                ])
              : Promise.resolve(null),
            typeof automation.inspectUi === 'function'
              ? Promise.race([
                  automation.inspectUi(60).catch(() => []),
                  new Promise((r) => setTimeout(() => r([]), 900))
                ])
              : Promise.resolve([])
          ]);

          const pushVerifiedBox = (labelText, x1, y1, x2, y2, sourceKindTag) => {
            const name = String(labelText || '').trim();
            if (!name || !Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) return;
            const xmin = Math.max(0, Math.min(990, Math.round(((x1 - physX) / physW) * 1000)));
            const ymin = Math.max(0, Math.min(990, Math.round(((y1 - physY) / physH) * 1000)));
            const xmax = Math.max(xmin + 8, Math.min(1000, Math.round(((x2 - physX) / physW) * 1000)));
            const ymax = Math.max(ymin + 8, Math.min(1000, Math.round(((y2 - physY) / physH) * 1000)));
            if ((xmax - xmin) > 960 && (ymax - ymin) > 940) return;
            verifiedOnScreenBoxes.push({ text: name, lower: name.toLowerCase(), xmin, ymin, xmax, ymax, source: sourceKindTag });
          };

          if (ocrRes) {
            for (const ln of (Array.isArray(ocrRes.lines) ? ocrRes.lines : [])) {
              const parts = String((ln && ln.rect) || '').split(',').map(Number);
              if (parts.length === 4) pushVerifiedBox(ln.text, parts[0], parts[1], parts[2], parts[3], 'ocr-line');
            }
            for (const wd of (Array.isArray(ocrRes.words) ? ocrRes.words : [])) {
              const parts = String((wd && wd.rect) || '').split(',').map(Number);
              if (parts.length === 4) pushVerifiedBox(wd.text, parts[0], parts[1], parts[2], parts[3], 'ocr-word');
            }
          }

          if (Array.isArray(uiaElems)) {
            for (const el of uiaElems.slice(0, 50)) {
              const r = el.bounds || el.rect || el;
              const rx = Number(r.x ?? r.left);
              const ry = Number(r.y ?? r.top);
              const rw = Number(r.width ?? ((r.right != null && rx != null) ? (r.right - rx) : 0));
              const rh = Number(r.height ?? ((r.bottom != null && ry != null) ? (r.bottom - ry) : 0));
              if (Number.isFinite(rx) && Number.isFinite(ry) && rw > 0 && rh > 0) {
                pushVerifiedBox(el.name || el.title || '', rx, ry, rx + rw, ry + rh, 'uia:' + (el.type || 'ui'));
              }
            }
          }

          if (verifiedOnScreenBoxes.length) {
            const mapLines = verifiedOnScreenBoxes.slice(0, 40).map((b) =>
              `- "${b.text.slice(0, 44)}" (${b.source}) box=[ymin:${b.ymin},xmin:${b.xmin},ymax:${b.ymax},xmax:${b.xmax}]`
            );
            desktopUiMapNote = '\n[Verified On-Screen OCR & UI Bounding Boxes (0-1000 physical DPI-aligned grid) — ALWAYS prefer matching labels here instead of guessing unrelated top bars or random windows]:\n' + mapLines.join('\n');
          }
        } catch (_) {}
      }
    }

    if (!transcript && !frameBase64) {
      return { ok: false, error: 'Nothing heard yet.' };
    }

    if (liveAbortController) {
      try { liveAbortController.abort(); } catch (_) {}
    }
    const ac = new AbortController();
    liveAbortController = ac;

    const systemPrompt = [
      'You are Brief — a razor-sharp, warm, deeply helpful real-time Live Mode voice and vision companion.',
      'Give direct, insightful, genuinely useful natural spoken answers — crisp (1 to 3 sentences) for quick questions, and rich, complete, thorough explanations whenever the user talks at length or asks for details. NEVER open with filler like "Oh, you mean that", "Oh, you mean...", "Based on my search", "According to my search", "I am speaking to you right now", or "What is on your mind today?" — jump straight into the real answer. Use ZERO markdown characters (*, #, $, backticks, bullet lists) so every word sounds natural out loud.',
      'Always reply in the EXACT language the user spoke (English, Arabic, Hindi, Spanish, French, etc.).',
      frameBase64 ? [
        isCameraTurn
          ? 'A live camera frame is attached (you are looking through the user\'s camera right now inside Brief).'
          : 'A live desktop screen frame is attached (Brief is shrunk to the floating aura while watching the user\'s real desktop).',
        'MANDATORY HIGHLIGHT RULE: Whenever the user asks where something is, asks which item/button to click or use, asks to find/locate/point/highlight/show/spot an object, text, icon, menu, tab, window, or app UI element, OR asks what something in view is, read EVERY visible app/window title carefully (do NOT confuse an unrelated window/icon at the top with what the user asked for!) and use the 0-1000 coordinate grid overlay + UI Map to append ONE exact [[HIGHLIGHT:...]] tag at the very end:',
        '[[HIGHLIGHT:{"label":"exact requested item","ymin":YMIN,"xmin":XMIN,"ymax":YMAX,"xmax":XMAX,"shape":"' + (isCameraTurn ? 'oval' : 'rect') + '"}]]',
        'Use "shape":"rect" for on-screen buttons, tabs, menus, links, windows, or icons, and "shape":"oval" for physical items in the camera. Double-check ymin/xmin/ymax/xmax on the grid lines so the cutout tightly wraps ONLY the requested target.'
      ].join(' ') : '',
      'RESEARCH RULE: If the user asks you to search, look up, verify, or check online, OR asks for specific real-world facts you are not 100% certain about (hotline numbers, current prices, schedules, news, live events, local services, obscure product details, or recent updates), respond ONLY with [[SEARCH:concise search query]] and nothing else so Brief can run live multi-source web research with logos immediately.',
      "CONTROL RULE: ONLY if the user explicitly asks you to control their PC/phone, do work for them, take the lead, or take over (e.g. 'please work', 'can you please take the lead', 'take the lead', 'can you do the work', 'can you control it', 'take over'), give a short warm spoken reply and append [[CONTROL:concise actionable task description]] at the very end. Never emit [[CONTROL:...]] when they only ask where something is on camera or screen share."
    ].filter(Boolean).join('\n\n');

    const callActiveProviderFallback = async (turnUserText, includeFrame, excludeProv) => {
      const s = settingsStore.get();
      const activeProv = String(s.provider || 'gemini').toLowerCase();
      const provCandidates = [activeProv, 'anthropic', 'openai', 'openrouter', 'gemini']
        .filter((v, idx, arr) => v !== excludeProv && arr.indexOf(v) === idx);
      let chosenProv = '';
      let chosenKey = '';
      for (const p of provCandidates) {
        const k = await keyStore.getAsync(p);
        if (k) { chosenProv = p; chosenKey = k; break; }
      }
      if (!chosenKey) return null;

      const defaultModels = {
        anthropic: 'claude-sonnet-4-6',
        openai: 'gpt-4o-mini',
        openrouter: 'anthropic/claude-sonnet-4.5',
        gemini: 'gemini-2.5-flash'
      };
      const curModel = String(s.activeModel || '').trim();
      const targetModel = (chosenProv === activeProv && curModel)
        ? curModel
        : defaultModels[chosenProv];

      const contents = [];
      for (const h of history) {
        if (!h || !h.text) continue;
        contents.push({
          role: h.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: String(h.text).slice(0, 1200) }]
        });
      }
      const userParts = [{ text: turnUserText || 'What do you see right now?' }];
      if (includeFrame && frameBase64) {
        userParts.push({ inlineData: { mimeType: frameMime, data: frameBase64 } });
      }
      contents.push({ role: 'user', parts: userParts });

      const body = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: { temperature: 0.55, maxOutputTokens: 1024 }
      };
      const provResp = await gemini.generate(targetModel, body, {
        signal: ac.signal,
        key: chosenKey,
        timeoutMs: 45000
      });
      const cand0 = (provResp && Array.isArray(provResp.candidates) && provResp.candidates[0]) || {};
      const parts = (cand0.content && Array.isArray(cand0.content.parts)) ? cand0.content.parts : [];
      const txt = parts.filter((p) => p && !p.thought && p.text).map((p) => p.text).join('').trim();
      return { text: txt, model: chosenProv + ':' + stripModelPrefix(targetModel) };
    };

    const callLiveModel = async (turnUserText, includeFrame) => {
      const activeKey = await keyStore.getAsync();
      const geminiKey = (activeKey && keyStore.detectProvider(activeKey) === 'gemini')
        ? activeKey
        : await keyStore.getAsync('gemini');
      if (!activeKey && !geminiKey) throw new Error('Add an API key in Settings to use Live Mode.');

      if (geminiKey) {
        const contents = [];
        for (const h of history) {
          if (!h || !h.text) continue;
          contents.push({
            role: h.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: String(h.text).slice(0, 1200) }]
          });
        }
        const userParts = [{ text: (turnUserText || 'What do you see right now?') + (desktopUiMapNote || '') }];
        if (includeFrame && frameBase64) {
          userParts.push({ inlineData: { mimeType: frameMime, data: frameBase64 } });
        }
        contents.push({ role: 'user', parts: userParts });

        // Fast guaranteed Live Mode model order (zero wasted 404 round-trips!)
        const needsDeepVision = !!(includeFrame && frameBase64);
        const discoveredFast = (Array.isArray(cachedModels) ? cachedModels : [])
          .map((m) => stripModelPrefix(m && m.id))
          .filter((id) => /flash-lite|flash/i.test(id) && !/tts|image|audio|live|thinking/i.test(id));
        const baseLiveOrder = ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite-preview', ...discoveredFast]
          .filter((m, idx, arr) => arr.indexOf(m) === idx && !deadLiveModels.has(m));
        const liveModelOrder = (cachedLiveTurnModel && !deadLiveModels.has(cachedLiveTurnModel))
          ? [cachedLiveTurnModel, ...baseLiveOrder.filter((m) => m !== cachedLiveTurnModel)]
          : (baseLiveOrder.length ? baseLiveOrder : ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-3.5-flash-lite']);
        let lastErr = null;
        for (const mId of liveModelOrder) {
          if (ac.signal.aborted) return { aborted: true };
          const tryGeminiOnce = async (withThinking) => {
            const genCfg = { temperature: wantsHighlight ? 0.35 : 0.42, maxOutputTokens: needsDeepVision ? 900 : 800 };
            if (withThinking) {
              if (mId.includes('3.5') || mId.includes('3.')) {
                if (wantsHighlight && needsDeepVision) {
                  genCfg.thinkingConfig = { thinkingLevel: 'MEDIUM' };
                } else {
                  genCfg.thinkingConfig = { thinkingLevel: 'LOW' };
                }
              } else if (mId.includes('2.5')) {
                genCfg.thinkingConfig = { thinkingBudget: 0 };
              }
            }
            return await fetchGoogleGenAi(geminiKey, mId, {
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents,
              generationConfig: genCfg
            }, ac.signal, (wantsHighlight && needsDeepVision) ? 11000 : 9000);
          };
          let { res, data } = await tryGeminiOnce(true);
          if (ac.signal.aborted) return { aborted: true };
          if (!res.ok && res.status === 400 && /thinking/i.test(JSON.stringify(data))) {
            ({ res, data } = await tryGeminiOnce(false));
          }
          if (res.ok && data && Array.isArray(data.candidates) && data.candidates.length) {
            cachedLiveTurnModel = mId;
            const parts = (data.candidates[0].content && data.candidates[0].content.parts) || [];
            const txt = parts.filter((p) => !p.thought && p.text).map((p) => p.text).join('');
            return { text: txt, model: mId };
          }
          if (cachedLiveTurnModel === mId) cachedLiveTurnModel = null;
          const errMsg = (data && data.error && data.error.message) || ('HTTP ' + res.status);
          lastErr = new Error(errMsg);
          if (res.status === 404 || (res.status === 400 && /not found|not supported|deprecated|does not exist/i.test(errMsg))) {
            deadLiveModels.add(mId);
            continue;
          }
          if (res.status === 400 || res.status === 403 || /not found|not supported|deprecated/i.test(errMsg)) continue;
          break;
        }
        if (ac.signal.aborted) return { aborted: true };
        // Fallback through GeminiClient router (handles runtime candidate aliases + Vertex fallback cleanly)
        try {
          const routerResp = await gemini.gemini.generate('gemini-3.5-flash-lite', {
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents,
            generationConfig: { temperature: 0.52, maxOutputTokens: 360 }
          }, { signal: ac.signal, key: geminiKey, timeoutMs: 12000 });
          const rCand = (routerResp && Array.isArray(routerResp.candidates) && routerResp.candidates[0]) || {};
          const rParts = (rCand.content && Array.isArray(rCand.content.parts)) ? rCand.content.parts : [];
          const rTxt = rParts.filter((p) => p && !p.thought && p.text).map((p) => p.text).join('').trim();
          if (rTxt) return { text: rTxt, model: 'gemini-3.5-flash-lite' };
        } catch (e) {
          if (ac.signal.aborted) return { aborted: true };
          lastErr = e || lastErr;
        }
        const fallbackOut = await callActiveProviderFallback(turnUserText, includeFrame, 'gemini').catch(() => null);
        if (fallbackOut && fallbackOut.text) return fallbackOut;
        throw lastErr || new Error('Gemini Live call failed');
      }

      const provOut = await callActiveProviderFallback(turnUserText, includeFrame, '');
      if (!provOut) throw new Error('Add an API key in Settings to use Live Mode.');
      return provOut;
    };

    try {
      let researched = false;
      let searchQuery = '';
      let sources = [];
      let images = [];

      let turnOut = await callLiveModel(transcript, true);
      let rawReply = String((turnOut && turnOut.text) || '').trim();

      const searchMatch = /\[\[SEARCH:\s*([^\]]+)\s*\]\]/i.exec(rawReply);
      if (searchMatch) {
        researched = true;
        searchQuery = String(searchMatch[1] || transcript).trim();
        broadcast('live:research', { status: 'searching', query: searchQuery, sources: [], images: [] });

        const rawResults = await runLiveWebSearch(searchQuery, 6, { includeImages: true }).catch(() => []);
        const imageUrls = [...new Set([
          ...rawResults.map((r) => r && r.image).filter(Boolean),
          ...(rawResults[0] && Array.isArray(rawResults[0].extraImages) ? rawResults[0].extraImages : [])
        ])].slice(0, 3);

        const thumbDataUris = [];
        await Promise.all(imageUrls.map(async (imgUrl) => {
          try {
            const ir = await fetch(imgUrl, { signal: AbortSignal.timeout ? AbortSignal.timeout(2200) : undefined });
            if (!ir.ok) return;
            const ct = String(ir.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
            if (!ct.startsWith('image/')) return;
            const ab = Buffer.from(await ir.arrayBuffer());
            if (ab.length > 200 && ab.length <= 260000) {
              thumbDataUris.push('data:' + ct + ';base64,' + ab.toString('base64'));
            }
          } catch (_) {}
        }));

        sources = rawResults.slice(0, 5).map((r) => ({
          title: r.title,
          url: r.url,
          domain: r.domain,
          engine: r.engine,
          snippet: r.snippet,
          favicon: r.favicon
        }));
        images = thumbDataUris;

        broadcast('live:research', { status: 'results', query: searchQuery, sources, images });

        const searchDigest = sources.map((s, idx) => `[${idx + 1}] (${s.domain}) ${s.title}: ${s.snippet}`).join('\n');
        const groundedPrompt = [
          'Original user question: "' + transcript + '"',
          'Live search query: "' + searchQuery + '"',
          'Verified multi-source web results:\n' + (searchDigest || '(No live web hits available; answer honestly.)'),
          'Do NOT say "Oh, you mean that", "Oh yes", or "According to my search". Deliver the verified, direct conversational answer immediately in clear natural speech in the user\'s language without any markdown symbols. If highlighting something in the attached image helps, include the [[HIGHLIGHT:...]] tag at the end.'
        ].join('\n\n');

        turnOut = await callLiveModel(groundedPrompt, true);
        rawReply = String((turnOut && turnOut.text) || '').trim();
        broadcast('live:research', { status: 'done', query: searchQuery, sources, images });
      }

      const { text: strippedHl, highlight } = extractLiveHighlightFromText(rawReply);
      const { text: cleanText, controlTask } = extractLiveControlTask(strippedHl);
      const finalSpoken = cleanLiveSpokenText(cleanText);
      let finalHighlight = highlight ? Object.assign({}, highlight) : null;
      if (usedDesktopEyes && !isCameraTurn && verifiedOnScreenBoxes.length) {
        const cleanQuery = (rawQ) => String(rawQ || '')
          .toLowerCase()
          .replace(/[^\p{L}\p{N}\s.+-]/gu, ' ')
          .replace(/\b(where|is|are|the|a|an|my|me|to|on|in|at|of|for|please|can|you|could|highlight|show|find|point|locate|spot|open|click|press|select|app|application|icon|button|window|tab|menu|shortcut|program)\b/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const queries = [
          cleanQuery(finalHighlight && finalHighlight.label),
          cleanQuery(transcript)
        ].filter((q) => q && q.length >= 2);
        let bestMatch = null;
        let bestScore = 0;
        for (const q of queries) {
          const escQ = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const wordRe = new RegExp('(?:^|\\s)' + escQ + '(?:\\s|$)', 'i');
          for (const box of verifiedOnScreenBoxes) {
            let sc = 0;
            if (box.lower === q) sc = 100;
            else if (wordRe.test(box.lower)) sc = 90;
            else if (box.lower.startsWith(q) || (q.length >= 3 && box.lower.includes(q))) sc = 76;
            if (sc <= 0) continue;
            if (String(box.source || '').startsWith('ocr')) sc += 6;
            const area = Math.max(1, (box.xmax - box.xmin) * (box.ymax - box.ymin));
            const tieBreak = sc - Math.min(12, area / 40000);
            if (tieBreak > bestScore) {
              bestScore = tieBreak;
              bestMatch = { box, rawScore: sc, query: q };
            }
          }
        }
        if (bestMatch && bestMatch.rawScore >= 75) {
          const m = bestMatch.box;
          const mCx = (m.xmin + m.xmax) * 0.5;
          const mCy = (m.ymin + m.ymax) * 0.5;
          const overlapsLlm = finalHighlight &&
            !(finalHighlight.xmax < m.xmin || finalHighlight.xmin > m.xmax || finalHighlight.ymax < m.ymin || finalHighlight.ymin > m.ymax);
          const llmCx = finalHighlight ? ((finalHighlight.xmin + finalHighlight.xmax) * 0.5) : 0;
          const llmCy = finalHighlight ? ((finalHighlight.ymin + finalHighlight.ymax) * 0.5) : 0;
          const centerDist = finalHighlight ? Math.hypot(llmCx - mCx, llmCy - mCy) : 999;
          if (!finalHighlight || !overlapsLlm || centerDist > 90) {
            const isSmallOcrLabel = String(m.source || '').startsWith('ocr') && (m.ymax - m.ymin) < 42;
            const snappedYmin = isSmallOcrLabel ? Math.max(0, m.ymin - 42) : Math.max(0, m.ymin - 6);
            const snappedYmax = isSmallOcrLabel ? Math.min(1000, m.ymax + 8) : Math.min(1000, m.ymax + 6);
            const snappedXmin = Math.max(0, m.xmin - (isSmallOcrLabel ? 14 : 6));
            const snappedXmax = Math.min(1000, m.xmax + (isSmallOcrLabel ? 14 : 6));
            finalHighlight = {
              label: (finalHighlight && finalHighlight.label) || m.text.slice(0, 48),
              ymin: snappedYmin,
              xmin: snappedXmin,
              ymax: snappedYmax,
              xmax: snappedXmax,
              shape: 'rect'
            };
          }
        }
      }
      if (finalHighlight && usedDesktopEyes && !isCameraTurn) {
        showLiveDesktopHighlight(finalHighlight, capturedDesktopDisplay);
      }
      return {
        ok: true,
        text: cleanText,
        spokenText: finalSpoken,
        highlight: isCameraTurn ? finalHighlight : (mainShrunkOrUnfocused ? null : finalHighlight),
        desktopHighlighted: !!(finalHighlight && usedDesktopEyes && !isCameraTurn),
        controlTask: controlTask || undefined,
        researched,
        searchQuery,
        sources,
        images,
        model: (turnOut && turnOut.model) || 'gemini-3.5-flash-lite'
      };
    } catch (err) {
      if (ac.signal.aborted) return { ok: false, aborted: true };
      return { ok: false, error: redactSecrets(err && err.message ? err.message : 'Live turn failed') };
    } finally {
      if (liveAbortController === ac) liveAbortController = null;
    }
  });
}

/* ------------------------------------------------------------------ */
/* Self-test mode (--selftest)                                        */
/* ------------------------------------------------------------------ */

async function runSelfTest() {
  const report = { ok: true, checks: [] };
  const record = (name, ok, detail) => {
    report.checks.push({ name, ok, detail });
    if (!ok) report.ok = false;
  };
  try {
    const diag = await getOsPermissionsInfo(automation, { systemPreferences });
    record('os-detect', true, `${diag.osLabel} · ${diag.backendName}`);
    record('keystore', await keyStore.available(), keyStore.backend());
    const displays = screenSvc.displays();
    record('displays', displays.length > 0, `${displays.length} display(s): ${displays.map((d) => `${d.physical.width}x${d.physical.height}@${Math.round(d.scaleFactor * 100)}%`).join(', ')}`);
    const mapped = screenSvc.mapPoint(500, 500);
    record('dpi-mapping', isFinite(mapped.native.x) && isFinite(mapped.native.y), `norm(500,500) -> dip(${mapped.dip.x},${mapped.dip.y}) -> native(${mapped.native.x},${mapped.native.y})`);
    try {
      const shot = await screenSvc.capture({ maxWidth: 640, format: 'jpeg' });
      record('screenshot', shot.base64.length > 1000, `${shot.width}x${shot.height} jpeg (${shot.base64.length} b64 chars)`);
    } catch (e) {
      record('screenshot', false, e.message);
    }
    record('tools', TOOLS.length >= 20, `${TOOLS.length} real desktop/file/code tools registered`);

    const errors = [];
    mainWindow.webContents.on('console-message', (e) => {
      if (e && (e.level === 'error' || Number(e.level) >= 3)) errors.push(e.message);
    });
    mainWindow.webContents.on('render-process-gone', (_e, d) => errors.push('render-process-gone: ' + d.reason));
    await new Promise((resolve) => {
      if (!mainWindow.webContents.isLoading()) resolve();
      else mainWindow.webContents.once('did-finish-load', resolve);
    });
    await new Promise((r) => setTimeout(r, 800));
    const uiStatus = await mainWindow.webContents.executeJavaScript('window.__locallySelfTest ? window.__locallySelfTest() : { ok: false, error: "missing __locallySelfTest" }');
    record('renderer-ui', !!uiStatus.ok && errors.length === 0, errors.length ? 'Console errors: ' + errors.join(' | ') : JSON.stringify(uiStatus));
    // Note: Windows headless/non-interactive runners return empty desktop capture; interactive desktop sessions pass screenshot natively.
    if (process.platform === 'win32' && !report.checks.find((c) => c.name === 'screenshot').ok) {
      const diagInfo = await getOsPermissionsInfo(automation, { systemPreferences });
      const winInput = diagInfo.checks.find((c) => c.id === 'win-input');
      if (winInput && winInput.status === 'error') {
        report.interactiveDesktop = false;
      }
    }
  } catch (e) {
    record('selftest-exception', false, e.message);
  }
  console.log(JSON.stringify(report, null, 2));
  app.exit(report.ok ? 0 : 1);
}

/* ------------------------------------------------------------------ */
/* App lifecycle                                                      */
/* ------------------------------------------------------------------ */

app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

app.on('web-contents-created', (_e, wc) => {
  try {
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-attach-webview', (ev) => ev.preventDefault());
  } catch (_) {}
});

app.whenReady().then(async () => {
  // Enable full desktop access by default (upgrade previous 'ask'-reset installs once, preserve explicit user choices thereafter).
  const initialSettings = settingsStore.get();
  if (!initialSettings.uiCleanV5) {
    settingsStore.set({ showWidget: false, cursorSpeedMs: 220, screenshotMaxWidth: 3840, soundChime: false, uiCleanV4: true, uiCleanV5: true });
  }
  if (!initialSettings.uiCleanV6) {
    settingsStore.set({ permissionMode: initialSettings.permissionMode === 'chat' ? 'chat' : 'full', uiCleanV6: true });
  }
  if (!initialSettings.uiCleanV7) {
    settingsStore.set({
      maxSteps: Math.max(45, Number(initialSettings.maxSteps) || 45),
      cursorSpeedProfile: initialSettings.cursorSpeedProfile || 'adaptive',
      alignCursorBack: initialSettings.alignCursorBack !== false,
      usePlanner: true,
      thinkingLevel: (initialSettings.thinkingLevel === 'low' || !initialSettings.thinkingLevel) ? 'medium' : initialSettings.thinkingLevel,
      uiCleanV7: true
    });
  }
  if (!initialSettings.uiCleanV8) {
    settingsStore.set({
      maxSteps: Math.min(45, Math.max(12, Number(initialSettings.maxSteps) || 45)),
      deepWorkMinMinutes: 0,
      deepWorkMaxMinutes: Number(initialSettings.deepWorkMaxMinutes) > 0 ? Number(initialSettings.deepWorkMaxMinutes) : 25,
      multiAgentParallel: true,
      verifyTaskBeforeFinish: true,
      uiCleanV8: true
    });
  }
  if (!initialSettings.uiCleanV9) {
    settingsStore.set({
      soundChime: false,
      pasteLongText: false,
      typingDelayMs: 42,
      deepWorkMinMinutes: 0,
      maxSteps: Math.min(45, Math.max(12, Number(initialSettings.maxSteps) || 45)),
      uiCleanV9: true
    });
  }
  {
    const legacyRe = /3\.7|2\.[05]|1\.[05]|gpt-?(?:3|4)|claude-(?:2|3)|pro-?3\.1|3\.1-?flash-?lite|gemini-?4-?argon/i;
    const fix = {};
    if (legacyRe.test(initialSettings.activeModel || '')) fix.activeModel = '';
    if (initialSettings.customModel) fix.customModel = '';
    if (/flash37|flashlite31|pro31|argon|gpt62sol/i.test(initialSettings.activePreset || '')) fix.activePreset = '';
    if (initialSettings.roles && typeof initialSettings.roles === 'object') {
      const nextR = Object.assign({}, initialSettings.roles);
      let rMod = false;
      for (const rk of ['chat', 'agent', 'fast', 'planner', 'screen']) {
        if (legacyRe.test(nextR[rk] || '')) { nextR[rk] = rk === 'screen' ? 'auto' : ''; rMod = true; }
      }
      if (rMod) fix.roles = nextR;
    }
    if (Object.keys(fix).length) settingsStore.set(fix);
  }
  currentStatus.permissionMode = settingsStore.get().permissionMode;

  buildAppMenu();
  setupIpc();
  createMainWindow();
  createWidgetWindow();
  createCursorWindow();
  registerStopHotkey(settingsStore.get().hotkey);

  // If a key is already encrypted locally, silently refresh model list (only talks to Google Gemini endpoint).
  await keyStore.init();
  const kNow = getActiveProviderKey();
  if (!IS_SELFTEST && !IS_FUNCTEST && kNow) {
    const prov = getConfirmedProvider();
    const provInfo = providerMeta(prov);
    startupModelsPromise = gemini.listModels(kNow).then((models) => {
      cachedModels = models;
      cachedMatch = matchPresetsForProvider(prov, models);
      settingsStore.set({ provider: prov });
      chooseDefaultModelIfNeeded(cachedMatch, cachedModels, prov);
      broadcast('models:updated', { provider: prov, providerInfo: provInfo, presets: provInfo.presets, models: cachedModels, match: cachedMatch, settings: settingsStore.get() });
      broadcast('settings:changed', settingsStore.get());
    }).catch((err) => {
      console.log('[startup listModels]', err.message);
    });
  }

  if (!IS_SELFTEST && !IS_FUNCTEST) {
    automation.init().catch(() => {});
    mcpManager.startBridge(3847).then(() => broadcast('mcp:updated', mcpManager.list())).catch(() => {});
    mcpManager.connectEnabledOnStartup().catch(() => {});
    briefChat.startPhoneSyncServer();
    briefChat.startBackgroundScanner();
    setTimeout(() => { mcpManager.scanAndConnectLive().catch(() => {}); }, 800);
  }

  if (IS_FUNCTEST) {
    const { runFunctionalTests } = require(path.join(ROOT, 'scripts', 'test-functional.js'));
    const funcReport = await runFunctionalTests(screenSvc, automation);
    console.log(JSON.stringify(funcReport, null, 2));
    app.exit(funcReport.ok ? 0 : 1);
    return;
  }

  if (IS_SELFTEST) {
    await runSelfTest();
  }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  stopCursorFollow();
  agent.stop('Application exiting.');
  mcController.dispose();
  briefChat.dispose();
  if (mcBannerWindow && !mcBannerWindow.isDestroyed()) {
    try { mcBannerWindow.destroy(); } catch (_) {}
  }
  mcpManager.dispose();
  automation.dispose();
  settingsStore.saveNow();
  chatsStore.saveNow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
});
