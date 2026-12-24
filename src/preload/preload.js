'use strict';
/**
 * Brief — Preload bridge (contextIsolation = true).
 * Exposes only explicit local desktop & AI IPC actions to the UI. No remote eval or node globals.
 */
const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, handler) {
  const fn = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
}

const bridgeApi = {
  // App & state
  bootstrap: () => ipcRenderer.invoke('app:bootstrap'),
  showMain: () => ipcRenderer.invoke('app:show-main'),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  checkRemoteUpdate: () => ipcRenderer.invoke('app:check-update'),
  installDesktopUpdate: (url) => ipcRenderer.invoke('app:install-update', url),
  openPath: (p) => ipcRenderer.invoke('app:open-path', p),
  pickFolder: (defaultPath) => ipcRenderer.invoke('app:pick-folder', defaultPath),
  pickFiles: (opts) => ipcRenderer.invoke('app:pick-files', opts),
  pickFolderAttachment: (opts) => ipcRenderer.invoke('app:pick-folder-attachment', opts),
  captureScreenAttachment: () => ipcRenderer.invoke('app:capture-screenshot-attachment'),
  readClipboard: () => ipcRenderer.invoke('app:read-clipboard'),
  writeClipboard: (text) => ipcRenderer.invoke('app:write-clipboard', text),
  listDrives: () => ipcRenderer.invoke('app:list-drives'),

  // API key & validation
  getKeyStatus: () => ipcRenderer.invoke('key:status'),
  getKeySlots: () => ipcRenderer.invoke('key:slots'),
  switchKeySlot: (provider) => ipcRenderer.invoke('key:switch-slot', { provider }),
  testKeyOnly: (key, testModel) => ipcRenderer.invoke('key:test-only', { key, testModel }),
  saveKeyOnly: (key, testModel) => ipcRenderer.invoke('key:save-only', { key, testModel }),
  saveAndValidateKey: (key, testModel) => ipcRenderer.invoke('key:save-validate', { key, testModel }),
  validateCurrentKey: (testModel) => ipcRenderer.invoke('key:validate-current', { testModel }),
  removeKey: (provider) => ipcRenderer.invoke('key:remove', provider ? { provider } : {}),
  testCustomModel: (modelId) => ipcRenderer.invoke('models:test', { modelId }),
  refreshModels: () => ipcRenderer.invoke('models:refresh'),

  // Encrypted Accounts, Dual 2FA & Official Google OAuth
  authStatus: () => ipcRenderer.invoke('auth:status'),
  authSignUp: (payload) => ipcRenderer.invoke('auth:signup', payload),
  authSignInStep1: (payload) => ipcRenderer.invoke('auth:signin-step1', payload),
  authVerify2fa: (payload) => ipcRenderer.invoke('auth:verify-2fa', payload),
  authForgotStep1: (payload) => ipcRenderer.invoke('auth:forgot-step1', payload),
  authForgotReset: (payload) => ipcRenderer.invoke('auth:forgot-reset', payload),
  authGoogleOAuthStatus: () => ipcRenderer.invoke('auth:google-oauth-status'),
  authConfigureGoogleOAuth: (payload) => ipcRenderer.invoke('auth:google-oauth-configure', payload),
  authClearGoogleOAuth: () => ipcRenderer.invoke('auth:google-oauth-clear'),
  authSignInGoogle: () => ipcRenderer.invoke('auth:google-signin'),
  authCancelGoogle: () => ipcRenderer.invoke('auth:google-cancel'),
  authSignOut: () => ipcRenderer.invoke('auth:signout'),
  authMailerStatus: () => ipcRenderer.invoke('auth:mailer-status'),
  authConfigureMailer: (payload) => ipcRenderer.invoke('auth:configure-mailer', payload),

  // Usage & settings
  getUsage: () => ipcRenderer.invoke('usage:get'),
  resetUsage: () => ipcRenderer.invoke('usage:reset'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  setPermissionMode: (mode, confirmedFull) => ipcRenderer.invoke('permission:set', { mode, confirmedFull }),
  setHotkey: (accelerator) => ipcRenderer.invoke('hotkey:set', { accelerator }),

  // Chats & projects
  saveChatsData: (data) => ipcRenderer.invoke('chats:save', data),

  // OS diagnostics & testing
  getDiagnostics: () => ipcRenderer.invoke('os:diagnostics'),
  testAutomation: () => ipcRenderer.invoke('os:test-automation'),
  testOverlay: () => ipcRenderer.invoke('os:test-overlay'),
  toggleWidget: (show) => ipcRenderer.invoke('widget:toggle', show),
  toggleCursorOverlay: (show) => ipcRenderer.invoke('cursor:toggle', show),
  listShareSources: () => ipcRenderer.invoke('screenshare:list'),
  captureSharePreview: (source) => ipcRenderer.invoke('screenshare:preview', source),

  // Chat / Work agent execution & Voice Memo Speech-to-Text
  runChat: (payload) => ipcRenderer.invoke('agent:chat', payload),
  runWork: (payload) => ipcRenderer.invoke('agent:work', payload),
  planSteps: (payload) => ipcRenderer.invoke('agent:plan-steps', payload),
  runLiveTurn: (payload) => ipcRenderer.invoke('live:turn', payload),
  synthesizeLiveVoice: (payload) => ipcRenderer.invoke('live:tts', payload),
  abortLiveTts: () => ipcRenderer.invoke('live:tts-abort'),
  saveElevenLabsVoiceKey: (key) => ipcRenderer.invoke('live:elevenlabs-key', { key }),
  puterStatus: () => ipcRenderer.invoke('puter:status'),
  puterSignIn: () => ipcRenderer.invoke('puter:signin'),
  puterCancelSignIn: () => ipcRenderer.invoke('puter:cancel-signin'),
  puterSaveToken: (token) => ipcRenderer.invoke('puter:save-token', { token }),
  puterSignOut: () => ipcRenderer.invoke('puter:signout'),
  onPuterUpdated: (fn) => subscribe('puter:updated', fn),
  abortLiveMode: () => ipcRenderer.invoke('live:abort'),
  clearLiveDesktopHighlight: () => ipcRenderer.invoke('live:clear-highlight'),
  listLiveVoices: () => ipcRenderer.invoke('live:voices-list'),
  setSensitiveScreenShield: (active) => ipcRenderer.invoke('security:content-shield', { active }),
  syncLiveOrbState: (state) => ipcRenderer.invoke('live:orb-state', state),
  minimizeToLiveOrb: () => ipcRenderer.invoke('live:orb-action', { action: 'minimize-to-orb' }),
  exportDocumentPdf: (payload) => ipcRenderer.invoke('doc:export-pdf', payload),
  stopAgent: (reason) => ipcRenderer.invoke('agent:stop', reason),
  resolveApproval: (decision) => ipcRenderer.invoke('agent:approval', decision),
  transcribeVoice: (payload) => ipcRenderer.invoke('voice:transcribe', payload),
  startLiveVoice: (lang) => ipcRenderer.invoke('voice:live-start', { lang }),
  stopLiveVoice: () => ipcRenderer.invoke('voice:live-stop'),
  listMics: () => ipcRenderer.invoke('voice:list-mics'),

  // MCP Servers
  mcpList: () => ipcRenderer.invoke('mcp:list'),
  mcpDetectApps: () => ipcRenderer.invoke('mcp:detect-apps'),
  mcpScanLive: () => ipcRenderer.invoke('mcp:scan-live'),
  mcpBridgeInfo: () => ipcRenderer.invoke('mcp:bridge-info'),
  mcpSaveServer: (cfg) => ipcRenderer.invoke('mcp:save-server', cfg),
  mcpConnect: (payload) => ipcRenderer.invoke('mcp:connect', payload),
  mcpDisconnect: (id) => ipcRenderer.invoke('mcp:disconnect', id),
  mcpRemove: (id) => ipcRenderer.invoke('mcp:remove', id),

  // Brief Builder · Minecraft
  minecraft: {
    status: () => ipcRenderer.invoke('mc:status'),
    listWorlds: () => ipcRenderer.invoke('mc:list-worlds'),
    pickWorld: () => ipcRenderer.invoke('mc:pick-world'),
    fixBedrock: () => ipcRenderer.invoke('mc:fix-bedrock'),
    launch: (payload) => ipcRenderer.invoke('mc:launch', payload),
    pair: (payload) => ipcRenderer.invoke('mc:pair', payload),
    preview: (payload) => ipcRenderer.invoke('mc:preview', payload),
    exportBuild: (payload) => ipcRenderer.invoke('mc:export', payload),
    build: (payload) => ipcRenderer.invoke('mc:build', payload),
    stop: () => ipcRenderer.invoke('mc:stop'),
    onProgress: (fn) => subscribe('mc:progress', fn)
  },

  // Brief Chat · Proactive Reminders & Real Connected Sources
  briefChat: {
    status: () => ipcRenderer.invoke('bc:status'),
    scan: (opts) => ipcRenderer.invoke('bc:scan', opts || {}),
    sendMessage: (payload) => ipcRenderer.invoke('bc:send-message', payload || {}),
    markRead: () => ipcRenderer.invoke('bc:mark-read'),
    connectSource: (payload) => ipcRenderer.invoke('bc:connect-source', payload || {}),
    disconnectSource: (sourceId) => ipcRenderer.invoke('bc:disconnect-source', { sourceId }),
    openMaps: (payload) => ipcRenderer.invoke('bc:open-maps', payload || {}),
    openWhatsApp: () => ipcRenderer.invoke('bc:open-whatsapp'),
    confirmAddEvent: (payload) => ipcRenderer.invoke('bc:confirm-add-event', payload || {}),
    deleteLearning: (id) => ipcRenderer.invoke('bc:delete-learning', { id }),
    updatePrefs: (patch) => ipcRenderer.invoke('bc:update-prefs', patch || {}),
    newSession: () => ipcRenderer.invoke('bc:new-session'),
    switchSession: (sessionId) => ipcRenderer.invoke('bc:switch-session', { sessionId }),
    deleteSession: (sessionId) => ipcRenderer.invoke('bc:delete-session', { sessionId }),
    resolveSubscription: (payload) => ipcRenderer.invoke('bc:subscription-decision', payload || {}),
    getPhoneSyncInfo: () => ipcRenderer.invoke('bc:phone-sync-info'),
    onUpdated: (fn) => subscribe('briefchat:updated', fn),
    onStatus: (fn) => subscribe('briefchat:status', fn)
  },

  // Events from main process
  onStatus: (fn) => subscribe('agent:status', fn),
  onWorkMouseMove: (fn) => subscribe('agent:mouse-moved-during-work', fn),
  onLog: (fn) => subscribe('agent:log', fn),
  onChatDelta: (fn) => subscribe('agent:chat-delta', fn),
  onWorkPlan: (fn) => subscribe('agent:work-plan', fn),
  onWorkThought: (fn) => subscribe('agent:work-thought', fn),
  onWorkNote: (fn) => subscribe('agent:work-note', fn),
  onWorkStep: (fn) => subscribe('agent:work-step', fn),
  onCommandOutput: (fn) => subscribe('agent:command-output', fn),
  onApprovalRequired: (fn) => subscribe('agent:approval-required', fn),
  onApprovalResolved: (fn) => subscribe('agent:approval-resolved', fn),
  onUsage: (fn) => subscribe('usage:update', fn),
  onSettingsChanged: (fn) => subscribe('settings:changed', fn),
  onModelsUpdated: (fn) => subscribe('models:updated', fn),
  onMcpUpdated: (fn) => subscribe('mcp:updated', fn),
  onCursorEvent: (fn) => subscribe('cursor:event', fn),
  onWebSources: (fn) => subscribe('agent:web-sources', fn),
  onDocProgress: (fn) => subscribe('agent:doc-progress', fn),
  onVoicePartial: (fn) => subscribe('voice:partial', fn),
  onLiveResearch: (fn) => subscribe('live:research', fn),
  onLiveOrbAction: (fn) => subscribe('live:orb-action', fn)
};

contextBridge.exposeInMainWorld('locallyAPI', bridgeApi);
contextBridge.exposeInMainWorld('briefAPI', bridgeApi);
