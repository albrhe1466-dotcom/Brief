'use strict';
/**
 * Brief Builder · Universal Minecraft Engine (Java 1.0–26.4 · Bedrock · Pocket)
 * - Detects Official, CurseForge, Lunar Client, Dawn, Modrinth, Prism, MultiMC, Feather, Badlion & custom folders
 * - Parses gzipped NBT `level.dat` for real LevelName, Version (incl. 26.4), DataVersion & allowCommands
 * - Auto-unpauses ("Back to Game") and auto-enables Cheats via "Open to LAN" OCR clicks
 * - Supports 1.21–26.4 (`data/brief/function/`), 1.13–1.20 (`data/brief/functions/`), 1.12 (`data/functions/`), and <1.12 direct chat
 * - Brief 3D Voxel Blueprint compiler (`briefmc`) with live web + reference photo replication
 * - Vision-guided autonomous client/world navigation (`visionNavigateMinecraft`) + strict command validator
 * - RFC 6455 Bedrock/Pocket WebSocket server bound for both local 127.0.0.1 and LAN Wi-Fi Pocket Edition
 */
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const vm = require('vm');
const zlib = require('zlib');
const { spawn, execFile } = require('child_process');
const { runLiveWebSearch, fetchWebPageText } = require('./tools');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_COMMANDS = 25000;
const BEDROCK_INFLIGHT_LIMIT = 6;

const MINECRAFT_MODELS = Object.freeze({
  gemini: Object.freeze([
    Object.freeze({ id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', speed: 'fast' }),
    Object.freeze({ id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', speed: 'balanced' }),
    Object.freeze({ id: 'gemini-helium', label: 'Gemini Helium', speed: 'advanced' }),
    Object.freeze({ id: 'gemini-4-neon', label: 'Gemini 4 Neon', speed: 'strong' })
  ]),
  anthropic: Object.freeze([
    Object.freeze({ id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', speed: 'fast' }),
    Object.freeze({ id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', speed: 'balanced' }),
    Object.freeze({ id: 'claude-opus-5-6', label: 'Claude Opus 5.6', speed: 'strong' })
  ]),
  openai: Object.freeze([
    Object.freeze({ id: 'gpt-6-luna', label: 'GPT-6 Luna', speed: 'fast' }),
    Object.freeze({ id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', speed: 'balanced' }),
    Object.freeze({ id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', speed: 'strong' })
  ]),
  openrouter: Object.freeze([
    Object.freeze({ id: 'google/gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', speed: 'fast' }),
    Object.freeze({ id: 'google/gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', speed: 'balanced' }),
    Object.freeze({ id: 'google/gemini-helium', label: 'Gemini Helium', speed: 'advanced' }),
    Object.freeze({ id: 'google/gemini-4-neon', label: 'Gemini 4 Neon', speed: 'strong' }),
    Object.freeze({ id: 'anthropic/claude-haiku-5-5', label: 'Claude Haiku 5.5', speed: 'fast' }),
    Object.freeze({ id: 'anthropic/claude-sonnet-5-6', label: 'Claude Sonnet 5.6', speed: 'balanced' }),
    Object.freeze({ id: 'anthropic/claude-opus-5-6', label: 'Claude Opus 5.6', speed: 'strong' }),
    Object.freeze({ id: 'openai/gpt-6-luna', label: 'GPT-6 Luna', speed: 'fast' }),
    Object.freeze({ id: 'openai/gpt-6.1-terra', label: 'GPT-6.1 Terra', speed: 'balanced' }),
    Object.freeze({ id: 'openai/gpt-6.2-sol', label: 'GPT-6.2 Sol', speed: 'strong' })
  ])
});

function getAllowedModels(provider) {
  const key = String(provider || 'gemini').toLowerCase();
  return (MINECRAFT_MODELS[key] || MINECRAFT_MODELS.gemini).slice();
}

function resolveBuilderModel(provider, requestedModel) {
  const allowed = getAllowedModels(provider);
  const req = String(requestedModel || '').trim();
  const hit = allowed.find((m) => m.id === req);
  return hit ? hit.id : allowed[0].id;
}

function getLocalLanIp() {
  try {
    const nets = os.networkInterfaces();
    for (const ifaces of Object.values(nets)) {
      for (const info of ifaces || []) {
        if (info && info.family === 'IPv4' && !info.internal && !String(info.address).startsWith('169.254.')) {
          return info.address;
        }
      }
    }
  } catch (_) {}
  return '127.0.0.1';
}

function parseMcVersion(verStr) {
  const raw = String(verStr || '').trim();
  if (!raw || /^(?:auto|automatic|latest)$/i.test(raw)) {
    return { raw: 'auto', major: 26, minor: 4, patch: 0, family: '26plus' };
  }
  if (/^(?:alpha|beta|inf-|rd-|c0\.)/i.test(raw)) {
    return { raw, major: 0, minor: 0, patch: 0, family: 'legacy' };
  }
  const snapM = raw.match(/^(\d{2})w\d{2}[a-z]?$/i);
  if (snapM) {
    const sy = parseInt(snapM[1], 10);
    return { raw, major: sy, minor: 0, patch: 0, family: sy >= 25 ? '26plus' : '1.21plus' };
  }
  const m = raw.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!m) return { raw, major: 1, minor: 21, patch: 0, family: '1.21plus' };
  const major = parseInt(m[1], 10);
  const minor = parseInt(m[2], 10);
  const patch = m[3] ? parseInt(m[3], 10) : 0;
  // Year-based drops (25.x, 26.x, 27.x...) & 1.22+ use modern datapack (`function/`) & front_text sign format!
  if (major >= 25 || (major === 1 && minor >= 22)) return { raw, major, minor, patch, family: '26plus' };
  if (major === 1 && minor >= 21) return { raw, major, minor, patch, family: '1.21plus' };
  if (major === 1 && minor === 20) return { raw, major, minor, patch, family: '1.20' };
  if (major === 1 && minor >= 17) return { raw, major, minor, patch, family: '1.17_1.19' };
  if (major === 1 && minor >= 13) return { raw, major, minor, patch, family: '1.13_1.16' };
  if (major === 1 && minor === 12) return { raw, major, minor, patch, family: '1.12' };
  return { raw, major, minor, patch, family: 'legacy' };
}

/**
 * Reads gzipped binary NBT `level.dat` for `LevelName`, `Version.Name`, `DataVersion`, and `allowCommands`.
 */
function parseLevelDatBuffer(buf) {
  const out = { levelName: '', versionName: '', dataVersion: 0, allowCommands: null };
  if (!buf || !buf.length) return out;
  let raw = buf;
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    try { raw = zlib.gunzipSync(buf); } catch (_) { return out; }
  }

  function findStringTag(tagName) {
    const key = Buffer.from(tagName, 'utf8');
    const needle = Buffer.allocUnsafe(3 + key.length);
    needle[0] = 0x08;
    needle.writeUInt16BE(key.length, 1);
    key.copy(needle, 3);
    const idx = raw.indexOf(needle);
    if (idx < 0 || idx + needle.length + 2 > raw.length) return '';
    const vLen = raw.readUInt16BE(idx + needle.length);
    const start = idx + needle.length + 2;
    if (vLen <= 0 || start + vLen > raw.length) return '';
    return raw.subarray(start, start + vLen).toString('utf8').trim();
  }

  function findByteTag(tagName) {
    const key = Buffer.from(tagName, 'utf8');
    const needle = Buffer.allocUnsafe(3 + key.length);
    needle[0] = 0x01;
    needle.writeUInt16BE(key.length, 1);
    key.copy(needle, 3);
    const idx = raw.indexOf(needle);
    if (idx < 0 || idx + needle.length >= raw.length) return null;
    return raw[idx + needle.length] !== 0;
  }

  function findIntTag(tagName) {
    const key = Buffer.from(tagName, 'utf8');
    const needle = Buffer.allocUnsafe(3 + key.length);
    needle[0] = 0x03;
    needle.writeUInt16BE(key.length, 1);
    key.copy(needle, 3);
    const idx = raw.indexOf(needle);
    if (idx < 0 || idx + needle.length + 4 > raw.length) return 0;
    return raw.readInt32BE(idx + needle.length);
  }

  out.levelName = findStringTag('LevelName');
  out.allowCommands = findByteTag('allowCommands');
  out.dataVersion = findIntTag('DataVersion');

  const verKey = Buffer.from('\x0a\x00\x07Version', 'latin1');
  const vIdx = raw.indexOf(verKey);
  if (vIdx >= 0) {
    const slice = raw.subarray(vIdx, Math.min(raw.length, vIdx + 240));
    const nameTag = Buffer.from('\x08\x00\x04Name', 'latin1');
    const nIdx = slice.indexOf(nameTag);
    if (nIdx >= 0 && nIdx + nameTag.length + 2 <= slice.length) {
      const len = slice.readUInt16BE(nIdx + nameTag.length);
      const start = nIdx + nameTag.length + 2;
      if (len > 0 && start + len <= slice.length) {
        out.versionName = slice.subarray(start, start + len).toString('utf8').trim();
      }
    }
  }
  return out;
}

function parseLevelDat(levelDatPath) {
  try {
    return parseLevelDatBuffer(fs.readFileSync(levelDatPath));
  } catch (_) {
    return { levelName: '', versionName: '', dataVersion: 0, allowCommands: null };
  }
}

function pickPrimaryRunningJava(procs) {
  if (!procs) return null;
  if (Array.isArray(procs)) {
    return procs.find((p) => p && p.gameDir) || procs[0] || null;
  }
  return procs.gameDir ? procs : null;
}

function extractCleanMcVersion(rawVerStr) {
  const s = String(rawVerStr || '').trim();
  if (!s) return '';
  const mDrop = s.match(/(?:^|[-_/ ])((?:2[5-9]|3\d)\.\d+(?:\.\d+)?)/);
  if (mDrop) return mDrop[1];
  const mOne = s.match(/(?:^|[-_/ ])(1\.\d{1,2}(?:\.\d{1,2})?)/);
  if (mOne) return mOne[1];
  const mSnap = s.match(/\b(\d{2}w\d{2}[a-z]?)\b/i);
  if (mSnap) return mSnap[1];
  return '';
}

function defaultJavaGameDir() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.join(appData, '.minecraft');
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'minecraft');
  }
  return path.join(home, '.minecraft');
}

function detectRunningJavaMinecraft() {
  return new Promise((resolve) => {
    const parseJavaProcessCmd = (pid, cmdStr) => {
      const cmd = String(cmdStr || '');
      if (!/minecraft|mojang|lwjgl|net\.minecraft|net\.fabricmc|cpw\.mods|lunar|feather|badlion|fabric|forge|neoforge|quilt|optifine/i.test(cmd)) {
        return null;
      }
      const gd = cmd.match(/--gameDir\s+(?:"([^"]+)"|([^\s]+))/i);
      const verM = cmd.match(/--version\s+(?:"([^"]+)"|([^\s]+))/i);
      const libM = cmd.match(/-Djava\.library\.path=(?:"([^"]+)"|([^\s;]+))/i);
      const cpM = cmd.match(/(?:^|\s)(?:"([^"]*[\\/]\.minecraft[^"]*)"|([^\s]*[\\/]\.minecraft[^\s]*))/i);
      let dir = gd ? (gd[1] || gd[2] || '').trim() : '';
      if ((!dir || !fs.existsSync(dir)) && libM) {
        const lp = (libM[1] || libM[2] || '').trim();
        const vIdx = lp.toLowerCase().lastIndexOf(`${path.sep}versions${path.sep}`);
        if (vIdx > 0) dir = lp.slice(0, vIdx);
      }
      if ((!dir || !fs.existsSync(dir)) && cpM) {
        const cpPath = (cpM[1] || cpM[2] || '').trim();
        const mIdx = cpPath.toLowerCase().indexOf('.minecraft');
        if (mIdx >= 0) dir = cpPath.slice(0, mIdx + '.minecraft'.length);
      }
      if (!dir || !fs.existsSync(dir)) {
        const defDir = defaultJavaGameDir();
        if (fs.existsSync(defDir)) dir = defDir;
      }
      if (!dir || !fs.existsSync(dir)) return null;
      const rawVer = verM ? (verM[1] || verM[2] || '').trim() : '';
      let cleanVer = extractCleanMcVersion(rawVer);
      if (!cleanVer) {
        try {
          const logP = path.join(dir, 'logs', 'latest.log');
          if (fs.existsSync(logP)) {
            const head = fs.readFileSync(logP, 'utf8').slice(0, 6000);
            const lm = head.match(/Starting integrated minecraft server version\s+([^\s\r\n]+)|Minecraft\s+((?:2[5-9]|3\d|1)\.\d+(?:\.\d+)?)/i);
            if (lm) cleanVer = extractCleanMcVersion(lm[1] || lm[2] || '') || (lm[1] || lm[2] || '').trim();
          }
        } catch (_) {}
      }
      return { pid, gameDir: dir, version: cleanVer || rawVer };
    };

    if (process.platform === 'win32') {
      execFile(
        'powershell.exe',
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
          "Get-CimInstance Win32_Process -Filter \"Name='javaw.exe' OR Name='java.exe'\" -ErrorAction SilentlyContinue | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress"],
        { windowsHide: true, timeout: 2800 },
        (err, stdout) => {
          if (err || !stdout) return resolve([]);
          try {
            let parsed = JSON.parse(stdout.trim());
            if (!Array.isArray(parsed)) parsed = parsed ? [parsed] : [];
            const found = [];
            for (const p of parsed) {
              const info = parseJavaProcessCmd(p && p.ProcessId, p && p.CommandLine);
              if (info) found.push(info);
            }
            resolve(found);
          } catch (_) { resolve([]); }
        }
      );
      return;
    }
    const out = [];
    try {
      for (const pid of fs.readdirSync('/proc')) {
        if (!/^\d+$/.test(pid)) continue;
        try {
          const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ');
          const info = parseJavaProcessCmd(Number(pid), cmd);
          if (info) out.push(info);
        } catch (_) {}
      }
    } catch (_) {}
    resolve(out);
  });
}

let cachedMojangLatest = { latestRelease: '26.4', fetchedAt: 0 };
const cachedInstalledVersionByEdition = new Map();
async function fetchLatestMinecraftManifest() {
  if (cachedMojangLatest.fetchedAt && (Date.now() - cachedMojangLatest.fetchedAt) < 6 * 3600 * 1000) {
    return cachedMojangLatest.latestRelease;
  }
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 3000);
  try {
    const resp = await fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json', { signal: ac.signal });
    if (resp.ok) {
      const data = await resp.json();
      const rel = String(data && data.latest && data.latest.release || '').trim();
      if (rel) {
        cachedMojangLatest = { latestRelease: rel, fetchedAt: Date.now() };
        return rel;
      }
    }
  } catch (_) {
  } finally {
    clearTimeout(t);
  }
  return cachedMojangLatest.latestRelease || '26.4';
}

function compareSemverTuple(a, b) {
  const pa = parseMcVersion(a);
  const pb = parseMcVersion(b);
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  return pa.patch - pb.patch;
}

async function detectInstalledMinecraftVersion(edition = 'java', extraDirs = []) {
  const ed = String(edition || 'java').toLowerCase();
  const cacheKey = ed + ':' + (Array.isArray(extraDirs) ? extraDirs.join('|') : '');
  const prevCached = cachedInstalledVersionByEdition.get(cacheKey);
  if (prevCached && (Date.now() - prevCached.ts) < 300000) {
    return prevCached.val;
  }
  // Never block edition selection on Mojang's remote JSON fetch — refresh quietly in background
  fetchLatestMinecraftManifest().catch(() => {});
  const latestRelease = cachedMojangLatest.latestRelease || '26.4';
  let detectedVersion = '';

  if (ed === 'java') {
    const live = pickPrimaryRunningJava(await detectRunningJavaMinecraft().catch(() => []));
    if (live && live.version) {
      detectedVersion = extractCleanMcVersion(live.version) || live.version;
    }
    if (!detectedVersion) {
      const worlds = await findJavaWorlds(extraDirs).catch(() => []);
      const openW = worlds.find((w) => w.isOpen && w.mcVersion) || worlds.find((w) => w.mcVersion);
      if (openW && openW.mcVersion) detectedVersion = openW.mcVersion;
    }
    if (!detectedVersion) {
      try {
        const verDir = path.join(defaultJavaGameDir(), 'versions');
        if (fs.existsSync(verDir)) {
          const dirs = fs.readdirSync(verDir, { withFileTypes: true })
            .filter((d) => d.isDirectory())
            .map((d) => extractCleanMcVersion(d.name))
            .filter(Boolean)
            .sort((a, b) => compareSemverTuple(b, a));
          if (dirs.length) detectedVersion = dirs[0];
        }
      } catch (_) {}
    }
  } else if (ed === 'bedrock' && process.platform === 'win32') {
    detectedVersion = await new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
          "(Get-AppxPackage -Name 'Microsoft.MinecraftUWP','Microsoft.MinecraftWindowsBeta' -ErrorAction SilentlyContinue | Select-Object -First 1).Version"],
        { windowsHide: true, timeout: 1200 },
        (err, stdout) => {
          if (err || !stdout) return resolve('');
          const raw = String(stdout || '').trim();
          const m = raw.match(/^(\d+)\.(\d+)\.(\d+)/);
          if (!m) return resolve(raw);
          const maj = parseInt(m[1], 10);
          const min = parseInt(m[2], 10);
          const bld = parseInt(m[3], 10);
          if (maj === 1 && min >= 10) {
            const patch = bld >= 100 ? Math.floor(bld / 100) : bld;
            return resolve(`${maj}.${min}.${patch}`);
          }
          resolve(`${maj}.${min}`);
        }
      );
    });
  }

  const out = {
    edition: ed,
    detectedVersion: detectedVersion || latestRelease,
    latestRelease,
    displayVersion: detectedVersion || latestRelease
  };
  cachedInstalledVersionByEdition.set(cacheKey, { ts: Date.now(), val: out });
  return out;
}

function inferLauncherName(mcRoot) {
  const s = String(mcRoot || '').toLowerCase();
  if (s.includes('curseforge')) return 'CurseForge';
  if (s.includes('lunarclient')) return 'Lunar Client';
  if (s.includes('modrinth') || s.includes('theseus')) return 'Modrinth';
  if (s.includes('prismlauncher')) return 'PrismLauncher';
  if (s.includes('polymc')) return 'PolyMC';
  if (s.includes('multimc')) return 'MultiMC';
  if (s.includes('feather')) return 'Feather';
  if (s.includes('badlion')) return 'Badlion';
  if (s.includes('atlauncher')) return 'ATLauncher';
  if (s.includes('gdlauncher')) return 'GDLauncher';
  if (s.includes('dawn')) return 'Dawn';
  if (s.includes('tlauncher')) return 'TLauncher';
  return 'Official / Vanilla';
}

function findJavaMinecraftDirs(extraDirs = []) {
  const home = os.homedir();
  const candidates = [];
  const subContainers = [];

  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const localApp = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    candidates.push(path.join(appData, '.minecraft'));
    candidates.push(path.join(appData, '.dawn', 'minecraft'));
    candidates.push(path.join(appData, '.dawn'));
    candidates.push(path.join(appData, '.feather', 'player-profiles'));
    candidates.push(path.join(home, '.lunarclient', 'offline', 'multiver'));
    candidates.push(path.join(appData, '.tlauncher', 'legacy', 'Minecraft', 'game'));
    subContainers.push(
      path.join(home, 'curseforge', 'minecraft', 'Instances'),
      path.join(appData, 'ModrinthApp', 'profiles'),
      path.join(appData, 'com.modrinth.theseus', 'profiles'),
      path.join(appData, 'PrismLauncher', 'instances'),
      path.join(appData, 'PolyMC', 'instances'),
      path.join(appData, 'MultiMC', 'instances'),
      path.join(appData, 'ATLauncher', 'instances'),
      path.join(appData, 'gdlauncher_next', 'instances'),
      path.join(localApp, 'ModrinthApp', 'profiles'),
      path.join(home, '.lunarclient', 'profiles')
    );
  } else if (process.platform === 'darwin') {
    candidates.push(path.join(home, 'Library', 'Application Support', 'minecraft'));
    subContainers.push(path.join(home, 'Library', 'Application Support', 'PrismLauncher', 'instances'));
  } else {
    candidates.push(
      path.join(home, '.minecraft'),
      path.join(home, '.var', 'app', 'com.mojang.Minecraft', '.minecraft'),
      path.join(home, '.lunarclient', 'offline', 'multiver'),
      path.join(home, '.dawn')
    );
    subContainers.push(
      path.join(home, 'curseforge', 'minecraft', 'Instances'),
      path.join(home, '.local', 'share', 'PrismLauncher', 'instances'),
      path.join(home, '.local', 'share', 'PolyMC', 'instances'),
      path.join(home, '.local', 'share', 'multimc', 'instances'),
      path.join(home, '.config', 'ModrinthApp', 'profiles'),
      path.join(home, '.lunarclient', 'profiles')
    );
  }

  for (const x of (Array.isArray(extraDirs) ? extraDirs : [])) {
    if (x && typeof x === 'string') candidates.push(x);
  }

  const found = [];
  const pushIfValidRoot = (dir) => {
    try {
      if (!dir || !fs.existsSync(dir)) return;
      if (fs.existsSync(path.join(dir, 'saves'))) { found.push(dir); return; }
      if (fs.existsSync(path.join(dir, 'level.dat'))) { found.push(path.dirname(path.dirname(dir))); return; }
      if (fs.existsSync(path.join(dir, '.minecraft', 'saves'))) found.push(path.join(dir, '.minecraft'));
      if (fs.existsSync(path.join(dir, 'minecraft', 'saves'))) found.push(path.join(dir, 'minecraft'));
    } catch (_) {}
  };

  for (const c of candidates) pushIfValidRoot(c);
  for (const box of subContainers) {
    try {
      if (!fs.existsSync(box)) continue;
      for (const entry of fs.readdirSync(box, { withFileTypes: true })) {
        if (entry.isDirectory()) pushIfValidRoot(path.join(box, entry.name));
      }
    } catch (_) {}
  }

  return [...new Set(found)];
}

async function findJavaWorlds(extraDirs = []) {
  const runningProcs = await detectRunningJavaMinecraft().catch(() => []);
  const runningByDir = new Map();
  for (const rp of runningProcs) {
    runningByDir.set(path.normalize(rp.gameDir).toLowerCase(), rp);
  }
  const roots = findJavaMinecraftDirs([
    ...runningProcs.map((p) => p.gameDir),
    ...(Array.isArray(extraDirs) ? extraDirs : [])
  ]);

  const worlds = [];
  for (const mcRoot of roots) {
    const normRoot = path.normalize(mcRoot).toLowerCase();
    const activeProc = runningByDir.get(normRoot) || null;
    const savesDir = path.join(mcRoot, 'saves');
    const logPath = path.join(mcRoot, 'logs', 'latest.log');
    let logTail = '';
    let logRecent = false;
    try {
      if (fs.existsSync(logPath)) {
        const lst = fs.statSync(logPath);
        logRecent = (Date.now() - lst.mtimeMs) < 180000;
        const size = lst.size;
        const start = Math.max(0, size - 16384);
        const fd = fs.openSync(logPath, 'r');
        try {
          const buf = Buffer.allocUnsafe(size - start);
          fs.readSync(fd, buf, 0, buf.length, start);
          logTail = buf.toString('utf8');
        } finally {
          fs.closeSync(fd);
        }
      }
    } catch (_) {}

    try {
      for (const entry of fs.readdirSync(savesDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const wPath = path.join(savesDir, entry.name);
        const levelDat = path.join(wPath, 'level.dat');
        if (!fs.existsSync(levelDat)) continue;
        const st = fs.statSync(levelDat);
        const meta = parseLevelDat(levelDat);
        const displayName = meta.levelName || entry.name;
        const mcVersion = meta.versionName || (activeProc && activeProc.version) || '';
        const sessionLockPath = path.join(wPath, 'session.lock');
        let sessionActive = false;
        try {
          if (fs.existsSync(sessionLockPath)) {
            const sst = fs.statSync(sessionLockPath);
            sessionActive = !!activeProc || ((Date.now() - sst.mtimeMs) < 120000);
          }
        } catch (_) {}
        const mentionedInLog = logRecent && displayName && logTail.includes(displayName);
        const isOpen = !!activeProc && (sessionActive || mentionedInLog);

        worlds.push({
          name: displayName,
          folderName: entry.name,
          path: wPath,
          mcRoot,
          launcher: inferLauncherName(mcRoot),
          mcVersion,
          dataVersion: meta.dataVersion || 0,
          allowCommands: meta.allowCommands,
          isOpen,
          mtimeMs: st.mtimeMs
        });
      }
    } catch (_) {}
  }

  for (const extra of (Array.isArray(extraDirs) ? extraDirs : [])) {
    try {
      const levelDat = path.join(extra, 'level.dat');
      if (extra && fs.existsSync(levelDat) && !worlds.some((w) => path.normalize(w.path) === path.normalize(extra))) {
        const st = fs.statSync(levelDat);
        const meta = parseLevelDat(levelDat);
        worlds.push({
          name: meta.levelName || path.basename(extra),
          folderName: path.basename(extra),
          path: extra,
          mcRoot: path.dirname(path.dirname(extra)),
          launcher: 'Custom Folder',
          mcVersion: meta.versionName || '',
          dataVersion: meta.dataVersion || 0,
          allowCommands: meta.allowCommands,
          isOpen: false,
          mtimeMs: st.mtimeMs
        });
      }
    } catch (_) {}
  }

  worlds.sort((a, b) => {
    if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
    return b.mtimeMs - a.mtimeMs;
  });
  return worlds;
}

function computeWebSocketAccept(secWebSocketKey) {
  return crypto
    .createHash('sha1')
    .update(String(secWebSocketKey || '').trim() + WS_GUID, 'utf8')
    .digest('base64');
}

function encodeWsFrame(payload, opcode = 0x1) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload || ''), 'utf8');
  const len = data.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, data]);
}

function createWsDecoderState() {
  return { buffer: Buffer.alloc(0), fragChunks: null, fragOpcode: 0 };
}

function decodeWsFrames(chunk, state) {
  const st = state || createWsDecoderState();
  st.buffer = st.buffer.length ? Buffer.concat([st.buffer, chunk]) : Buffer.from(chunk);
  const frames = [];

  while (st.buffer.length >= 2) {
    const b0 = st.buffer[0];
    const b1 = st.buffer[1];
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let offset = 2;

    if (payloadLen === 126) {
      if (st.buffer.length < 4) break;
      payloadLen = st.buffer.readUInt16BE(2);
      offset = 4;
    } else if (payloadLen === 127) {
      if (st.buffer.length < 10) break;
      const bigLen = st.buffer.readBigUInt64BE(2);
      if (bigLen > BigInt(16 * 1024 * 1024)) throw new Error('WebSocket frame too large');
      payloadLen = Number(bigLen);
      offset = 10;
    }

    const maskLen = masked ? 4 : 0;
    if (st.buffer.length < offset + maskLen + payloadLen) break;

    let payload = st.buffer.subarray(offset + maskLen, offset + maskLen + payloadLen);
    if (masked) {
      const mask = st.buffer.subarray(offset, offset + 4);
      const unmasked = Buffer.allocUnsafe(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        unmasked[i] = payload[i] ^ mask[i & 3];
      }
      payload = unmasked;
    } else {
      payload = Buffer.from(payload);
    }

    st.buffer = st.buffer.subarray(offset + maskLen + payloadLen);

    if (opcode >= 0x8) {
      frames.push({ opcode, payload, fin: true });
      continue;
    }

    if (opcode !== 0x0) {
      if (fin) {
        frames.push({ opcode, payload, text: payload.toString('utf8'), fin: true });
      } else {
        st.fragOpcode = opcode;
        st.fragChunks = [payload];
      }
    } else if (st.fragChunks) {
      st.fragChunks.push(payload);
      if (fin) {
        const joined = Buffer.concat(st.fragChunks);
        const origOpcode = st.fragOpcode || 0x1;
        st.fragChunks = null;
        st.fragOpcode = 0;
        frames.push({ opcode: origOpcode, payload: joined, text: joined.toString('utf8'), fin: true });
      }
    }
  }

  return frames;
}

const ALLOWED_CMDS = new Set([
  'fill', 'setblock', 'clone', 'summon', 'say', 'title', 'tellraw', 'gamerule', 'tp', 'teleport', 'particle'
]);

const DYE_COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const WOOD_FAMILIES = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'bamboo', 'crimson', 'warped', 'pale_oak'];
const VALID_JAVA_BLOCKS = (() => {
  const set = new Set([
    'air', 'cave_air', 'void_air', 'water', 'lava', 'stone', 'smooth_stone', 'smooth_stone_slab', 'cobblestone', 'cobblestone_slab', 'cobblestone_stairs', 'cobblestone_wall',
    'mossy_cobblestone', 'mossy_cobblestone_slab', 'mossy_cobblestone_stairs', 'mossy_cobblestone_wall',
    'stone_bricks', 'stone_brick_slab', 'stone_brick_stairs', 'stone_brick_wall', 'mossy_stone_bricks', 'cracked_stone_bricks', 'chiseled_stone_bricks',
    'granite', 'polished_granite', 'diorite', 'polished_diorite', 'andesite', 'polished_andesite',
    'deepslate', 'cobbled_deepslate', 'polished_deepslate', 'deepslate_bricks', 'cracked_deepslate_bricks', 'deepslate_tiles', 'chiseled_deepslate',
    'tuff', 'polished_tuff', 'tuff_bricks', 'chiseled_tuff', 'calcite', 'dripstone_block', 'pointed_dripstone',
    'bricks', 'brick_slab', 'brick_stairs', 'brick_wall', 'mud', 'packed_mud', 'mud_bricks', 'mud_brick_slab', 'mud_brick_stairs', 'mud_brick_wall',
    'sandstone', 'cut_sandstone', 'chiseled_sandstone', 'smooth_sandstone', 'sandstone_slab', 'sandstone_stairs', 'sandstone_wall',
    'red_sandstone', 'cut_red_sandstone', 'chiseled_red_sandstone', 'smooth_red_sandstone', 'red_sandstone_slab', 'red_sandstone_stairs', 'red_sandstone_wall',
    'quartz_block', 'smooth_quartz', 'smooth_quartz_slab', 'smooth_quartz_stairs', 'quartz_pillar', 'quartz_bricks', 'chiseled_quartz_block', 'quartz_slab', 'quartz_stairs',
    'prismarine', 'prismarine_bricks', 'dark_prismarine', 'prismarine_slab', 'prismarine_stairs', 'prismarine_wall', 'dark_prismarine_slab', 'dark_prismarine_stairs',
    'netherrack', 'nether_bricks', 'red_nether_bricks', 'cracked_nether_bricks', 'chiseled_nether_bricks', 'nether_brick_slab', 'nether_brick_stairs', 'nether_brick_fence', 'nether_brick_wall',
    'basalt', 'polished_basalt', 'smooth_basalt', 'blackstone', 'polished_blackstone', 'polished_blackstone_bricks', 'cracked_polished_blackstone_bricks', 'chiseled_polished_blackstone',
    'polished_blackstone_slab', 'polished_blackstone_stairs', 'polished_blackstone_wall', 'polished_blackstone_button', 'polished_blackstone_pressure_plate',
    'end_stone', 'end_stone_bricks', 'end_stone_brick_slab', 'end_stone_brick_stairs', 'end_stone_brick_wall', 'purpur_block', 'purpur_pillar', 'purpur_slab', 'purpur_stairs',
    'obsidian', 'crying_obsidian', 'bedrock', 'soul_sand', 'soul_soil', 'magma_block', 'glowstone', 'sea_lantern', 'lantern', 'soul_lantern', 'shroomlight',
    'torch', 'wall_torch', 'soul_torch', 'soul_wall_torch', 'end_rod', 'ochre_froglight', 'pearlescent_froglight', 'verdant_froglight', 'beacon', 'conduit',
    'glass', 'glass_pane', 'tinted_glass', 'iron_bars', 'chain', 'iron_door', 'iron_trapdoor', 'heavy_weighted_pressure_plate', 'light_weighted_pressure_plate',
    'stone_button', 'stone_pressure_plate', 'stone_slab', 'stone_stairs', 'lever', 'tripwire_hook', 'tripwire', 'target', 'daylight_detector', 'lightning_rod',
    'redstone_wire', 'redstone_block', 'redstone_torch', 'redstone_wall_torch', 'redstone_lamp', 'repeater', 'comparator', 'piston', 'sticky_piston', 'piston_head',
    'observer', 'hopper', 'dispenser', 'dropper', 'crafter', 'note_block', 'jukebox', 'sculk_sensor', 'calibrated_sculk_sensor',
    'slime_block', 'honey_block', 'honeycomb_block', 'rail', 'powered_rail', 'detector_rail', 'activator_rail',
    'iron_block', 'gold_block', 'diamond_block', 'emerald_block', 'lapis_block', 'coal_block', 'netherite_block', 'amethyst_block', 'budding_amethyst',
    'raw_iron_block', 'raw_gold_block', 'raw_copper_block', 'ancient_debris', 'gilded_blackstone',
    'coal_ore', 'deepslate_coal_ore', 'iron_ore', 'deepslate_iron_ore', 'gold_ore', 'deepslate_gold_ore', 'diamond_ore', 'deepslate_diamond_ore',
    'emerald_ore', 'deepslate_emerald_ore', 'lapis_ore', 'deepslate_lapis_ore', 'redstone_ore', 'deepslate_redstone_ore', 'copper_ore', 'deepslate_copper_ore', 'nether_quartz_ore', 'nether_gold_ore',
    'bookshelf', 'chiseled_bookshelf', 'chest', 'trapped_chest', 'ender_chest', 'barrel', 'crafting_table', 'furnace', 'blast_furnace', 'smoker',
    'anvil', 'chipped_anvil', 'damaged_anvil', 'enchanting_table', 'brewing_stand', 'lectern', 'bell', 'cauldron', 'water_cauldron', 'lava_cauldron',
    'campfire', 'soul_campfire', 'flower_pot', 'loom', 'cartography_table', 'smithing_table', 'fletching_table', 'grindstone', 'stonecutter', 'composter', 'beehive', 'bee_nest',
    'scaffolding', 'ladder', 'hay_block', 'tnt', 'sponge', 'wet_sponge', 'bone_block', 'clay', 'gravel', 'sand', 'red_sand', 'dirt', 'coarse_dirt', 'rooted_dirt',
    'grass_block', 'podzol', 'mycelium', 'moss_block', 'moss_carpet', 'snow_block', 'snow', 'ice', 'packed_ice', 'blue_ice', 'sculk', 'sculk_vein', 'sculk_catalyst', 'sculk_shrieker',
    'short_grass', 'tall_grass', 'fern', 'dandelion', 'poppy', 'blue_orchid', 'allium', 'oxeye_daisy', 'sunflower', 'rose_bush', 'peony', 'vine', 'glow_lichen',
    'azalea', 'flowering_azalea', 'azalea_leaves', 'flowering_azalea_leaves', 'lily_pad', 'sugar_cane', 'cactus', 'pumpkin', 'carved_pumpkin', 'jack_o_lantern', 'melon', 'cobweb',
    'respawn_anchor', 'lodestone', 'heavy_core', 'trial_spawner', 'vault', 'barrier', 'light'
  ]);
  for (const c of DYE_COLORS) {
    for (const suf of ['wool', 'carpet', 'concrete', 'concrete_powder', 'terracotta', 'glazed_terracotta', 'stained_glass', 'stained_glass_pane', 'bed', 'banner', 'wall_banner', 'candle', 'shulker_box']) {
      set.add(`${c}_${suf}`);
    }
  }
  for (const w of WOOD_FAMILIES) {
    for (const suf of ['planks', 'slab', 'stairs', 'fence', 'fence_gate', 'door', 'trapdoor', 'button', 'pressure_plate', 'sign', 'wall_sign', 'hanging_sign', 'wall_hanging_sign']) {
      set.add(`${w}_${suf}`);
    }
    if (w === 'crimson' || w === 'warped') {
      set.add(`${w}_stem`); set.add(`stripped_${w}_stem`); set.add(`${w}_hyphae`); set.add(`stripped_${w}_hyphae`);
    } else if (w === 'bamboo') {
      set.add('bamboo_block'); set.add('stripped_bamboo_block'); set.add('bamboo_mosaic'); set.add('bamboo_mosaic_slab'); set.add('bamboo_mosaic_stairs');
    } else {
      set.add(`${w}_log`); set.add(`stripped_${w}_log`); set.add(`${w}_wood`); set.add(`stripped_${w}_wood`); set.add(`${w}_leaves`); set.add(`${w}_sapling`);
    }
  }
  for (const pre of ['', 'exposed_', 'weathered_', 'oxidized_']) {
    for (const wax of ['', 'waxed_']) {
      for (const suf of ['copper_block', 'cut_copper', 'cut_copper_slab', 'cut_copper_stairs', 'chiseled_copper', 'copper_grate', 'copper_door', 'copper_trapdoor', 'copper_bulb']) {
        if (pre === '' && suf === 'copper_block') { set.add(`${wax}copper_block`); }
        else if (pre && suf === 'copper_block') { set.add(`${wax}${pre}copper`); }
        else { set.add(`${wax}${pre}${suf}`); }
      }
    }
  }
  for (const b of ['granite', 'diorite', 'andesite', 'deepslate_brick', 'deepslate_tile', 'cobbled_deepslate', 'polished_deepslate', 'tuff_brick', 'polished_tuff', 'tuff']) {
    set.add(`${b}_slab`); set.add(`${b}_stairs`); set.add(`${b}_wall`);
  }
  return set;
})();

const JAVA_BLOCK_ALIASES = {
  iron_fence: 'iron_bars', steel_bars: 'iron_bars', steel_fence: 'iron_bars', metal_bars: 'iron_bars', metal_fence: 'iron_bars', grate: 'copper_grate',
  iron_fence_gate: 'iron_trapdoor', iron_gate: 'iron_door', chain_link: 'iron_bars', security_bars: 'iron_bars',
  redstone_dust: 'redstone_wire', redstone: 'redstone_wire', redstone_repeater: 'repeater', redstone_comparator: 'comparator',
  redstone_piston: 'piston', slime: 'slime_block', honey: 'honey_block', magma: 'magma_block', noteblock: 'note_block',
  brick_block: 'bricks', brick: 'bricks', stone_brick: 'stone_bricks', stonebrick: 'stone_bricks', mossy_stone_brick: 'mossy_stone_bricks',
  deepslate_brick: 'deepslate_bricks', deepslate_tile: 'deepslate_tiles', nether_brick: 'nether_bricks', end_bricks: 'end_stone_bricks',
  wood_planks: 'oak_planks', wooden_planks: 'oak_planks', planks: 'oak_planks', wood_fence: 'oak_fence', wooden_fence: 'oak_fence', fence: 'oak_fence', fence_gate: 'oak_fence_gate',
  wooden_door: 'oak_door', wood_door: 'oak_door', trapdoor: 'oak_trapdoor', wooden_trapdoor: 'oak_trapdoor', standing_sign: 'oak_sign', sign: 'oak_sign', wall_sign: 'oak_wall_sign',
  wooden_slab: 'oak_slab', wood_slab: 'oak_slab', wooden_stairs: 'oak_stairs', wood_stairs: 'oak_stairs', wooden_button: 'oak_button', button: 'stone_button', pressure_plate: 'stone_pressure_plate',
  log: 'oak_log', wood: 'oak_wood', leaves: 'oak_leaves', glass_block: 'glass', clear_glass: 'glass', window_glass: 'glass_pane',
  concrete: 'white_concrete', wool: 'white_wool', carpet: 'white_carpet', bed: 'red_bed', hardened_clay: 'terracotta', stained_hardened_clay: 'terracotta',
  smooth_quartz_block: 'smooth_quartz', quartz: 'quartz_block', block_of_quartz: 'quartz_block', quartz_pillar_block: 'quartz_pillar',
  iron: 'iron_block', steel_block: 'iron_block', gold: 'gold_block', diamond: 'diamond_block', emerald: 'emerald_block', lapis: 'lapis_block', copper: 'copper_block',
  grass: 'grass_block', snow: 'snow_block', golden_rail: 'powered_rail', booster_rail: 'powered_rail',
  light_block: 'sea_lantern', glow_lamp: 'glowstone', ceiling_light: 'sea_lantern', light_fixture: 'sea_lantern', lamp: 'redstone_lamp', elevator_panel: 'stone_button'
};

function sanitizeJavaBlockSpec(blockSpec, verInfo) {
  let raw = String(blockSpec || 'stone').trim();
  let nbt = '';
  const nbtIdx = raw.indexOf('{');
  if (nbtIdx >= 0) { nbt = raw.slice(nbtIdx).trim(); raw = raw.slice(0, nbtIdx).trim(); }
  let statePart = '';
  const stIdx = raw.indexOf('[');
  if (stIdx >= 0) { statePart = raw.slice(stIdx).trim(); raw = raw.slice(0, stIdx).trim(); }

  let id = raw.toLowerCase().replace(/^minecraft:/, '').replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  if (!id) id = 'stone';
  const revM = id.match(/^(concrete|concrete_powder|wool|carpet|terracotta|glazed_terracotta|stained_glass|stained_glass_pane|bed|banner|shulker_box)_(white|orange|magenta|light_blue|yellow|lime|pink|gray|light_gray|cyan|purple|blue|brown|green|red|black)$/);
  if (revM) id = `${revM[2]}_${revM[1]}`;

  if (JAVA_BLOCK_ALIASES[id]) id = JAVA_BLOCK_ALIASES[id];
  if (id === 'flowing_water') id = 'water';
  if (id === 'flowing_lava') id = 'lava';

  const fam = (verInfo && verInfo.family) || '26plus';
  if (fam === '1.13_1.16') {
    const map116 = {
      deepslate_bricks: 'stone_bricks', polished_deepslate: 'polished_andesite', deepslate_tiles: 'stone_bricks', cobbled_deepslate: 'cobblestone',
      deepslate: 'basalt', tinted_glass: 'black_stained_glass', amethyst_block: 'purpur_block', copper_block: 'terracotta', mud_bricks: 'bricks',
      cherry_planks: 'birch_planks', mangrove_planks: 'dark_oak_planks', bamboo_planks: 'oak_planks', sculk_sensor: 'observer', copper_bulb: 'redstone_lamp'
    };
    if (map116[id]) id = map116[id];
  } else if (fam === '1.12' || fam === 'legacy') {
    if (/^[a-z_]+_planks$/i.test(id)) id = 'planks';
    else if (/^[a-z_]+_(?:log|wood)$/i.test(id)) id = 'log';
    else if (/^[a-z_]+_stained_glass$/i.test(id)) id = 'glass';
    else if (/^oak_slab$|^wooden_slab$/i.test(id)) id = 'wooden_slab';
    else if (/_slab$/i.test(id)) id = 'stone_slab';
    else {
      const mapLegacy = {
        smooth_stone: 'stone', polished_andesite: 'stone', polished_deepslate: 'stone', stone_bricks: 'stonebrick', deepslate_bricks: 'stonebrick',
        deepslate_tiles: 'stonebrick', cobbled_deepslate: 'cobblestone', mud_bricks: 'brick_block', bricks: 'brick_block', oak_fence: 'fence',
        oak_door: 'wooden_door', powered_rail: 'golden_rail', sea_lantern: 'glowstone', lantern: 'glowstone', shroomlight: 'glowstone', terracotta: 'hardened_clay'
      };
      id = mapLegacy[id] || id;
    }
    return nbt ? `${id}${nbt}` : id;
  }

  if (!VALID_JAVA_BLOCKS.has(id)) {
    if (/(?:iron|steel|metal|chain).*(?:fence|bar|grate|rail)/i.test(id)) id = 'iron_bars';
    else if (id.endsWith('_fence')) id = 'oak_fence';
    else if (id.endsWith('_fence_gate')) id = 'oak_fence_gate';
    else if (id.endsWith('_stairs')) id = 'stone_brick_stairs';
    else if (id.endsWith('_slab')) id = 'smooth_stone_slab';
    else if (id.endsWith('_wall')) id = 'stone_brick_wall';
    else if (id.endsWith('_glass_pane') || id.endsWith('_pane')) id = 'glass_pane';
    else if (id.endsWith('_glass')) id = 'glass';
    else if (id.endsWith('_lamp') || id.endsWith('_light')) id = 'sea_lantern';
    else if (id.endsWith('_door')) id = /(?:iron|steel|metal)/.test(id) ? 'iron_door' : 'oak_door';
    else if (id.endsWith('_trapdoor')) id = /(?:iron|steel|metal)/.test(id) ? 'iron_trapdoor' : 'oak_trapdoor';
    else if (id.endsWith('_button')) id = 'stone_button';
    else if (id.endsWith('_pressure_plate') || id.endsWith('_plate')) id = 'stone_pressure_plate';
    else if (id.endsWith('_planks')) id = 'oak_planks';
    else if (id.endsWith('_pillar') || id.endsWith('_column')) id = 'quartz_pillar';
    else if (id.endsWith('_concrete')) id = 'white_concrete';
    else if (id.endsWith('_terracotta')) id = 'terracotta';
    else if (id.endsWith('_wool')) id = 'white_wool';
    else id = 'stone_bricks';
  }

  if (statePart && /^\[[^\]]+\]$/.test(statePart)) {
    const isStateful = /(?:_stairs|_slab|_door|_trapdoor|_button|_pressure_plate|_fence|_gate|_wall|_pane|_log|_stem|pillar|piston|observer|repeater|comparator|hopper|dispenser|dropper|lever|_rail|^rail$|redstone_wire|redstone_lamp|redstone_torch|redstone_wall_torch|note_block|crafter|target|tripwire_hook|tripwire|lightning_rod|_sign|_banner|lantern|campfire|bell|lectern|barrel|chest|furnace|smoker|_torch|bed|candle|bulb|grate|chain|sculk_sensor|daylight_detector|water|lava)$/.test(id);
    if (isStateful) {
      const inner = statePart.slice(1, -1);
      const kvMap = {};
      for (const pair of inner.split(',')) {
        const eq = pair.indexOf('=');
        if (eq < 1) continue;
        let k = pair.slice(0, eq).trim().toLowerCase();
        let v = pair.slice(eq + 1).replace(/"/g, '').trim().toLowerCase();
        if (k === 'direction' || k === 'dir') k = 'facing';
        if (v === 'top') v = 'up';
        else if (v === 'bottom') v = 'down';
        else if (v === 'on') v = 'true';
        else if (v === 'off') v = 'false';
        if (/^[a-z0-9_]+$/.test(k) && /^[a-z0-9_]+$/.test(v)) kvMap[k] = v;
      }
      const horizDirs = new Set(['north', 'south', 'east', 'west']);
      const allDirs = new Set(['north', 'south', 'east', 'west', 'up', 'down']);
      if (id === 'observer') {
        kvMap.facing = allDirs.has(kvMap.facing) ? kvMap.facing : 'up';
        for (const k of Object.keys(kvMap)) { if (k !== 'facing' && k !== 'powered') delete kvMap[k]; }
      } else if (id === 'piston' || id === 'sticky_piston') {
        kvMap.facing = allDirs.has(kvMap.facing) ? kvMap.facing : 'up';
        delete kvMap.extended;
        for (const k of Object.keys(kvMap)) { if (k !== 'facing') delete kvMap[k]; }
      } else if (id === 'repeater') {
        kvMap.facing = horizDirs.has(kvMap.facing) ? kvMap.facing : 'north';
        if ('delay' in kvMap) {
          const d = parseInt(kvMap.delay, 10) || 1;
          kvMap.delay = String(Math.max(1, Math.min(4, d)));
        }
        if ('locked' in kvMap && kvMap.locked !== 'true' && kvMap.locked !== 'false') delete kvMap.locked;
        for (const k of Object.keys(kvMap)) { if (!['facing', 'delay', 'locked', 'powered'].includes(k)) delete kvMap[k]; }
      } else if (id === 'comparator') {
        kvMap.facing = horizDirs.has(kvMap.facing) ? kvMap.facing : 'north';
        if ('mode' in kvMap && kvMap.mode !== 'compare' && kvMap.mode !== 'subtract') kvMap.mode = 'compare';
        for (const k of Object.keys(kvMap)) { if (!['facing', 'mode', 'powered'].includes(k)) delete kvMap[k]; }
      } else if (id === 'hopper') {
        if (kvMap.facing === 'up' || !['down', 'north', 'south', 'east', 'west'].includes(kvMap.facing)) kvMap.facing = 'down';
        for (const k of Object.keys(kvMap)) { if (k !== 'facing' && k !== 'enabled') delete kvMap[k]; }
      } else if (id === 'dispenser' || id === 'dropper' || id === 'crafter') {
        kvMap.facing = allDirs.has(kvMap.facing) ? kvMap.facing : 'north';
        for (const k of Object.keys(kvMap)) { if (k !== 'facing' && k !== 'triggered' && k !== 'orientation') delete kvMap[k]; }
      } else if (id.endsWith('_button') || id === 'lever') {
        if ('face' in kvMap && !['floor', 'wall', 'ceiling'].includes(kvMap.face)) kvMap.face = 'wall';
        if ('facing' in kvMap && !horizDirs.has(kvMap.facing)) kvMap.facing = 'north';
      } else if (id === 'redstone_wall_torch' || id === 'wall_torch') {
        kvMap.facing = horizDirs.has(kvMap.facing) ? kvMap.facing : 'north';
      } else if (id === 'note_block') {
        if ('note' in kvMap) {
          const n = parseInt(kvMap.note, 10) || 0;
          kvMap.note = String(Math.max(0, Math.min(24, n)));
        }
      }
      const pairsOut = Object.entries(kvMap).map(([k, v]) => `${k}=${v}`);
      statePart = pairsOut.length ? `[${pairsOut.join(',')}]` : '';
    } else {
      statePart = '';
    }
  } else {
    statePart = '';
  }

  return `minecraft:${id}${statePart}${nbt}`;
}

function splitJavaBlockAndTail(rest) {
  const s = String(rest || '').trim();
  let brace = 0;
  let bracket = 0;
  let inQuote = '';
  let i = 0;
  for (; i < s.length; i++) {
    const ch = s[i];
    if (inQuote) {
      if (ch === '\\') { i++; continue; }
      if (ch === inQuote) inQuote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { inQuote = ch; continue; }
    if (ch === '{') { brace++; continue; }
    if (ch === '}') { if (brace > 0) brace--; continue; }
    if (ch === '[') { bracket++; continue; }
    if (ch === ']') { if (bracket > 0) bracket--; continue; }
    if (/\s/.test(ch) && brace === 0 && bracket === 0) break;
  }
  return { blockSpec: s.slice(0, i), tail: s.slice(i).trim() };
}

function sanitizeCommandForEdition(line, edition = 'java', verInfo) {
  const txt = String(line || '').trim();
  if (!txt) return txt;
  const ed = String(edition || 'java').toLowerCase();
  if (ed !== 'java') return txt;
  const mFill = txt.match(/^(fill\s+~?-?\d+\s+~?-?\d+\s+~?-?\d+\s+~?-?\d+\s+~?-?\d+\s+~?-?\d+\s+)([\s\S]+)$/i);
  if (mFill) {
    const { blockSpec, tail } = splitJavaBlockAndTail(mFill[2]);
    const cleanBlk = sanitizeJavaBlockSpec(blockSpec, verInfo);
    let okTail = '';
    const repM = tail.match(/^replace\s+([\s\S]+)$/i);
    if (repM) {
      const repSplit = splitJavaBlockAndTail(repM[1]);
      okTail = ' replace ' + sanitizeJavaBlockSpec(repSplit.blockSpec, verInfo);
    } else if (/^(?:replace|hollow|outline|destroy|keep)$/i.test(tail)) {
      okTail = ' ' + tail.toLowerCase();
    }
    return `${mFill[1]}${cleanBlk}${okTail}`;
  }
  const mSet = txt.match(/^(setblock\s+~?-?\d+\s+~?-?\d+\s+~?-?\d+\s+)([\s\S]+)$/i);
  if (mSet) {
    const { blockSpec, tail } = splitJavaBlockAndTail(mSet[2]);
    const cleanBlk = sanitizeJavaBlockSpec(blockSpec, verInfo);
    const okTail = /^(?:replace|destroy|keep)$/i.test(tail) ? (' ' + tail.toLowerCase()) : '';
    return `${mSet[1]}${cleanBlk}${okTail}`;
  }
  return txt;
}

function normalizeBlockForVersion(blockSpec, edition, verInfo) {
  let b = String(blockSpec || 'stone').trim();
  const ed = String(edition || 'java').toLowerCase();
  if (ed === 'java') {
    return sanitizeJavaBlockSpec(b, verInfo);
  }
  const fam = (verInfo && verInfo.family) || '1.21plus';
  if (ed !== 'java') {
    let stripped = b.replace(/^minecraft:/i, '').trim();
    // Translate directional Java Redstone blockstates into valid Bedrock / Pocket blockstates before stripping
    if (!/\["[^"]+"\s*=/.test(stripped)) {
      const mState = stripped.match(/^(?:minecraft:)?([a-z0-9_]+)\[([^\]]+)\]$/i);
      if (mState) {
        const baseName = JAVA_BLOCK_ALIASES[mState[1].toLowerCase()] || mState[1].toLowerCase();
        const stPairs = {};
        for (const p of mState[2].split(',')) {
          const eq = p.indexOf('=');
          if (eq > 0) stPairs[p.slice(0, eq).trim().toLowerCase()] = p.slice(eq + 1).replace(/"/g, '').trim().toLowerCase();
        }
        const fDir = stPairs.facing || stPairs.direction || 'north';
        const dirNumMap = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 };
        const cardDir = ['north', 'south', 'east', 'west'].includes(fDir) ? fDir : 'north';
        const fullDir = ['down', 'up', 'north', 'south', 'east', 'west'].includes(fDir) ? fDir : 'up';
        if (baseName === 'observer') {
          return `observer ["minecraft:facing_direction"="${fullDir}"]`;
        }
        if (baseName === 'sticky_piston' || baseName === 'piston') {
          return `${baseName} ["facing_direction"=${dirNumMap[fullDir] ?? 1}]`;
        }
        if (baseName === 'repeater') {
          const d = Math.max(0, Math.min(3, (parseInt(stPairs.delay, 10) || 1) - 1));
          return `unpowered_repeater ["minecraft:cardinal_direction"="${cardDir}","repeater_delay"=${d}]`;
        }
        if (baseName === 'comparator') {
          return `unpowered_comparator ["minecraft:cardinal_direction"="${cardDir}"]`;
        }
        if (baseName === 'dispenser' || baseName === 'dropper' || baseName === 'hopper' || baseName.endsWith('_button') || baseName === 'lever') {
          const effDir = baseName === 'hopper' && fullDir === 'up' ? 'down' : fullDir;
          return `${baseName} ["facing_direction"=${dirNumMap[effDir] ?? 2}]`;
        }
        if (baseName.endsWith('_stairs')) {
          const bStairMap = { east: 0, west: 1, south: 2, north: 3 };
          const upBit = stPairs.half === 'top' ? 'true' : 'false';
          return `${baseName} ["weirdo_direction"=${bStairMap[cardDir] ?? 0},"upside_down_bit"=${upBit}]`;
        }
        if (baseName.endsWith('fence_gate') && stPairs.open === 'true') {
          return 'fence_gate ["open_bit"=true]';
        }
      }
      stripped = stripped.replace(/\[[^\]]*\]/g, '').trim();
    }
    const bedMap = {
      bricks: 'brick_block',
      redstone_wall_torch: 'redstone_torch',
      smooth_quartz: 'quartz_block',
      terracotta: 'hardened_clay',
      snow_block: 'snow',
      magma_block: 'magma',
      note_block: 'noteblock',
      nether_bricks: 'nether_brick',
      end_stone_bricks: 'end_bricks',
      powered_rail: 'golden_rail',
      oak_sign: 'standing_sign',
      spruce_sign: 'standing_sign',
      birch_sign: 'standing_sign',
      dark_oak_sign: 'standing_sign',
      tinted_glass: 'glass',
      oak_fence_gate: 'fence_gate',
      light_gray_concrete: 'concrete',
      white_concrete: 'concrete',
      gray_concrete: 'concrete',
      black_concrete: 'concrete',
      blue_concrete: 'concrete',
      light_blue_stained_glass: 'stained_glass',
      cyan_stained_glass: 'stained_glass',
      blue_stained_glass: 'stained_glass',
      glass_pane: 'glass_pane',
      stone_brick_stairs: 'stone_brick_stairs',
      smooth_stone_slab: 'stone_slab',
      lantern: 'lantern',
      red_carpet: 'carpet',
      blue_carpet: 'carpet',
      yellow_carpet: 'carpet',
      light_gray_carpet: 'carpet',
      white_wool: 'wool',
      red_wool: 'wool',
      red_bed: 'bed',
      blue_bed: 'bed',
      white_bed: 'bed'
    };
    const low = stripped.toLowerCase();
    return bedMap[low] || stripped;
  }
  if (ed === 'java' && fam === '1.13_1.16') {
    const clean = b.replace(/^minecraft:/i, '').replace(/\[[^\]]*\]/, '');
    const map116 = {
      deepslate_bricks: 'stone_bricks',
      polished_deepslate: 'polished_andesite',
      deepslate_tiles: 'stone_bricks',
      cobbled_deepslate: 'cobblestone',
      tinted_glass: 'black_stained_glass',
      amethyst_block: 'purpur_block',
      copper_block: 'terracotta',
      mud_bricks: 'bricks',
      cherry_planks: 'birch_planks',
      mangrove_planks: 'dark_oak_planks',
      bamboo_planks: 'oak_planks'
    };
    if (map116[clean]) return 'minecraft:' + map116[clean];
  }
  if (ed === 'java' && (fam === '1.12' || fam === 'legacy')) {
    b = b.replace(/^minecraft:/i, '').replace(/\[[^\]]*\]/, '');
    if (/^[a-z_]+_planks$/i.test(b)) return 'planks';
    if (/^[a-z_]+_(?:log|wood)$/i.test(b)) return 'log';
    if (/^[a-z_]+_stained_glass$/i.test(b)) return 'glass';
    if (/^oak_slab$|^wooden_slab$/i.test(b)) return 'wooden_slab';
    if (/_slab$/i.test(b)) return 'stone_slab';
    const mapLegacy = {
      smooth_stone: 'stone',
      polished_andesite: 'stone',
      polished_deepslate: 'stone',
      stone_bricks: 'stonebrick',
      deepslate_bricks: 'stonebrick',
      deepslate_tiles: 'stonebrick',
      cobbled_deepslate: 'cobblestone',
      mud_bricks: 'brick_block',
      bricks: 'brick_block',
      oak_planks: 'planks',
      oak_log: 'log',
      oak_slab: 'wooden_slab',
      oak_stairs: 'oak_stairs',
      oak_fence: 'fence',
      oak_door: 'wooden_door',
      powered_rail: 'golden_rail',
      sea_lantern: 'glowstone',
      lantern: 'glowstone',
      shroomlight: 'glowstone',
      tinted_glass: 'glass',
      light_blue_stained_glass: 'glass',
      cyan_stained_glass: 'glass',
      light_gray_concrete: 'quartz_block',
      white_concrete: 'quartz_block',
      gray_concrete: 'stone',
      cyan_terracotta: 'hardened_clay',
      stone_brick_stairs: 'stone_brick_stairs',
      smooth_stone_slab: 'stone_slab',
      amethyst_block: 'purpur_block',
      copper_block: 'hardened_clay',
      iron_bars: 'iron_bars',
      glowstone: 'glowstone'
    };
    b = mapLegacy[b] || b;
  }
  return sanitizeJavaBlockSpec(b, verInfo);
}

function makeFillChunks(x1, y1, z1, x2, y2, z2, block) {
  const lx = Math.min(x1, x2), hx = Math.max(x1, x2);
  const ly = Math.min(y1, y2), hy = Math.max(y1, y2);
  const lz = Math.min(z1, z2), hz = Math.max(z1, z2);
  const stepX = 16;
  const stepY = 16;
  const stepZ = 16;
  const cmds = [];
  for (let x = lx; x <= hx; x += stepX) {
    const ex = Math.min(hx, x + stepX - 1);
    for (let y = ly; y <= hy; y += stepY) {
      const ey = Math.min(hy, y + stepY - 1);
      for (let z = lz; z <= hz; z += stepZ) {
        const ez = Math.min(hz, z + stepZ - 1);
        cmds.push(`fill ~${x} ~${y} ~${z} ~${ex} ~${ey} ~${ez} ${block}`);
      }
    }
  }
  return cmds;
}

/**
 * Converts relative `~dx ~dy ~dz` coordinates into fixed absolute world integer coordinates
 * around `origin = { x, y, z }` so player movement never tears a build apart or spawns blocks mid-air.
 */
function anchorCommandsToOrigin(commands, origin) {
  if (!Array.isArray(commands)) return [];
  if (!origin || !Number.isFinite(origin.x) || !Number.isFinite(origin.y) || !Number.isFinite(origin.z)) {
    return commands.slice();
  }
  const ox = Math.round(origin.x);
  const oy = Math.round(origin.y);
  const oz = Math.round(origin.z);
  const toAbs = (tok, base) => {
    const t = String(tok || '').trim();
    if (!t.startsWith('~')) return t;
    const off = t.length === 1 ? 0 : (parseFloat(t.slice(1)) || 0);
    return String(Math.round(base + off));
  };
  return commands.map((raw) => {
    const line = String(raw || '').trim();
    if (!line) return line;
    const parts = line.split(/\s+/);
    const cmd = parts[0].replace(/^\//, '').toLowerCase();
    if ((cmd === 'fill' || cmd === 'clone') && parts.length >= 8) {
      parts[1] = toAbs(parts[1], ox);
      parts[2] = toAbs(parts[2], oy);
      parts[3] = toAbs(parts[3], oz);
      parts[4] = toAbs(parts[4], ox);
      parts[5] = toAbs(parts[5], oy);
      parts[6] = toAbs(parts[6], oz);
      if (cmd === 'clone' && parts.length >= 10) {
        parts[7] = toAbs(parts[7], ox);
        parts[8] = toAbs(parts[8], oy);
        parts[9] = toAbs(parts[9], oz);
      }
      return parts.join(' ');
    }
    if ((cmd === 'setblock' || cmd === 'summon') && parts.length >= 5) {
      const idx = cmd === 'summon' ? 2 : 1;
      if (parts.length > idx + 2) {
        parts[idx] = toAbs(parts[idx], ox);
        parts[idx + 1] = toAbs(parts[idx + 1], oy);
        parts[idx + 2] = toAbs(parts[idx + 2], oz);
        return parts.join(' ');
      }
    }
    if (cmd === 'particle' && parts.length >= 5) {
      parts[2] = toAbs(parts[2], ox);
      parts[3] = toAbs(parts[3], oy);
      parts[4] = toAbs(parts[4], oz);
      return parts.join(' ');
    }
    return line;
  });
}

const LIQUID_BLOCK_RE = /\b(?:water|flowing_water|lava|flowing_lava|water_cauldron|lava_cauldron)\b/i;
const UNREQUESTED_STORAGE_RE = /\b(?:chest|trapped_chest|ender_chest|barrel|shulker_box|furnace|blast_furnace|smoker|crafting_table|brewing_stand|anvil)\b/i;
const UNREQUESTED_FURNITURE_RE = /\b(?:white_wool|red_wool|flower_pot|bookshelf|lectern|carpet|red_carpet|blue_carpet|yellow_carpet|light_gray_carpet)\b/i;

function sanitizeGeneratedBuildCommands(commands, opts = {}) {
  const allowWater = !!(opts && opts.allowWater);
  const allowChest = !!(opts && opts.allowChest);
  const allowFurniture = !opts || opts.allowFurniture !== false;
  const filtered = (Array.isArray(commands) ? commands : []).filter((raw) => {
    const c = String(raw || '').trim();
    if (!c) return false;
    if (/^\/?gamerule\b/i.test(c)) return false;
    if (!allowWater && LIQUID_BLOCK_RE.test(c)) return false;
    if (!allowChest && UNREQUESTED_STORAGE_RE.test(c)) return false;
    if (!allowFurniture && UNREQUESTED_FURNITURE_RE.test(c)) return false;
    return true;
  });

  // Drop isolated floating stair/slab setblock debris (unsupported by any neighboring block within 1 block) unless > 15% would be removed
  if (filtered.length >= 12) {
    const numTok = (t) => Math.round(Number(String(t || '0').replace(/^~/, '')) || 0);
    const packKey = (x, y, z) => (x + 2048) + ((z + 2048) * 4096) + ((y + 128) * 16777216);
    const occupied = new Set();
    for (const c of filtered) {
      const mS = c.match(/^setblock\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+([^\s\[]+)/i);
      if (mS && !/air/i.test(mS[4])) {
        occupied.add(packKey(numTok(mS[1]), numTok(mS[2]), numTok(mS[3])));
        continue;
      }
      const mF = c.match(/^fill\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+([^\s\[]+)/i);
      if (mF && !/air/i.test(mF[7])) {
        const lx = Math.min(numTok(mF[1]), numTok(mF[4])), hx = Math.max(numTok(mF[1]), numTok(mF[4]));
        const ly = Math.min(numTok(mF[2]), numTok(mF[5])), hy = Math.max(numTok(mF[2]), numTok(mF[5]));
        const lz = Math.min(numTok(mF[3]), numTok(mF[6])), hz = Math.max(numTok(mF[3]), numTok(mF[6]));
        if ((hx - lx + 1) * (hy - ly + 1) * (hz - lz + 1) <= 4096) {
          for (let y = ly; y <= hy && occupied.size < 180000; y++) {
            for (let z = lz; z <= hz; z++) {
              for (let x = lx; x <= hx; x++) occupied.add(packKey(x, y, z));
            }
          }
        }
      }
    }
    if (occupied.size > 0) {
      let dropped = 0;
      const supported = filtered.filter((c) => {
        const mS = c.match(/^setblock\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+([^\s\[]+)/i);
        if (!mS || !/(?:_stairs|_slab)\b/i.test(mS[4])) return true;
        const x = numTok(mS[1]), y = numTok(mS[2]), z = numTok(mS[3]);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (!dx && !dy && !dz) continue;
              if (occupied.has(packKey(x + dx, y + dy, z + dz))) return true;
            }
          }
        }
        dropped++;
        return false;
      });
      if (dropped > 0 && dropped <= Math.floor(filtered.length * 0.15)) {
        return supported;
      }
    }
  }
  return filtered;
}

function commandsToVoxels(commands, maxVoxels = 140000) {
  const list = Array.isArray(commands) ? commands : [];
  const grid = new Map();
  const maxRawGrid = 400000;
  const parseCoord = (tok) => Math.round(Number(String(tok || '0').trim().replace(/^~/, '')) || 0);
  const cleanBlock = (raw) => String(raw || 'stone').trim().replace(/^minecraft:/i, '').replace(/\[[^\]]*\]/g, '').replace(/\{[^}]*\}/g, '').split(/\s+/)[0].toLowerCase() || 'stone';
  const isAir = (b) => b === 'air' || b === 'cave_air' || b === 'void_air';
  const isTransparent = (b) => /(?:glass|water|ice|leaves|slime|honey|bars|fence|slab|stairs|rail|torch|lantern|button|lever|repeater|comparator|redstone_wire|carpet|sign|banner|sapling|flower|grass|fern|vine|cobweb|scaffolding|grate|chain|end_rod|bell|beacon|candle|door|trapdoor|plate)/.test(b);

  for (const rawLine of list) {
    const line = String(rawLine || '').trim().replace(/^\//, '');
    if (!line) continue;
    const parts = line.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    if (cmd === 'setblock' && parts.length >= 5) {
      const x = parseCoord(parts[1]), y = parseCoord(parts[2]), z = parseCoord(parts[3]);
      const blk = cleanBlock(parts.slice(4).join(' '));
      const key = `${x},${y},${z}`;
      if (isAir(blk)) grid.delete(key);
      else if (grid.size < maxRawGrid) grid.set(key, blk);
    } else if (cmd === 'fill' && parts.length >= 8) {
      const x1 = parseCoord(parts[1]), y1 = parseCoord(parts[2]), z1 = parseCoord(parts[3]);
      const x2 = parseCoord(parts[4]), y2 = parseCoord(parts[5]), z2 = parseCoord(parts[6]);
      const lx = Math.min(x1, x2), hx = Math.max(x1, x2);
      const ly = Math.min(y1, y2), hy = Math.max(y1, y2);
      const lz = Math.min(z1, z2), hz = Math.max(z1, z2);
      const vol = (hx - lx + 1) * (hy - ly + 1) * (hz - lz + 1);
      if (vol > 65536) continue;
      const tailTokens = parts.slice(7);
      const mod = String(tailTokens[1] || '').toLowerCase();
      const blk = cleanBlock(tailTokens[0]);
      const airFlag = isAir(blk);
      for (let y = ly; y <= hy; y++) {
        for (let z = lz; z <= hz; z++) {
          for (let x = lx; x <= hx; x++) {
            const onShell = (x === lx || x === hx || y === ly || y === hy || z === lz || z === hz);
            if ((mod === 'hollow' || mod === 'outline') && !onShell) {
              if (mod === 'hollow') grid.delete(`${x},${y},${z}`);
              continue;
            }
            const key = `${x},${y},${z}`;
            if (airFlag) grid.delete(key);
            else if (grid.size < maxRawGrid) grid.set(key, blk);
          }
        }
      }
    }
  }

  // Fast 6-neighbor interior solid-block culling so huge skyscrapers preserve 100% full silhouette height
  const surface = [];
  for (const [k, blk] of grid.entries()) {
    if (!isTransparent(blk)) {
      const sp = k.split(',');
      const x = Number(sp[0]), y = Number(sp[1]), z = Number(sp[2]);
      const n1 = grid.get(`${x + 1},${y},${z}`);
      const n2 = grid.get(`${x - 1},${y},${z}`);
      const n3 = grid.get(`${x},${y + 1},${z}`);
      const n4 = grid.get(`${x},${y - 1},${z}`);
      const n5 = grid.get(`${x},${y},${z + 1}`);
      const n6 = grid.get(`${x},${y},${z - 1}`);
      if (n1 && n2 && n3 && n4 && n5 && n6 &&
          !isTransparent(n1) && !isTransparent(n2) && !isTransparent(n3) &&
          !isTransparent(n4) && !isTransparent(n5) && !isTransparent(n6)) {
        continue;
      }
    }
    surface.push([k, blk]);
  }

  const palette = [];
  const palMap = new Map();
  const data = [];
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const totalSurface = surface.length;
  const stride = totalSurface > maxVoxels ? Math.ceil(totalSurface / maxVoxels) : 1;

  for (let i = 0; i < totalSurface; i++) {
    if (stride > 1 && (i % stride) !== 0) continue;
    if (data.length >= maxVoxels) break;
    const [k, blk] = surface[i];
    const sp = k.split(',');
    const x = Number(sp[0]), y = Number(sp[1]), z = Number(sp[2]);
    let pIdx = palMap.get(blk);
    if (pIdx === undefined) {
      pIdx = palette.length;
      palette.push(blk);
      palMap.set(blk, pIdx);
    }
    data.push([x, y, z, pIdx]);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  if (!data.length) return { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0, totalBlocks: 0, surfaceBlocks: 0, palette: [], data: [] };
  const midX = (minX + maxX) * 0.5;
  const midZ = (minZ + maxZ) * 0.5;
  data.sort((a, b) => {
    if (a[1] !== b[1]) return a[1] - b[1];
    const da = (a[0] - midX) * (a[0] - midX) + (a[2] - midZ) * (a[2] - midZ);
    const db = (b[0] - midX) * (b[0] - midX) + (b[2] - midZ) * (b[2] - midZ);
    return da - db;
  });
  return { minX, minY, minZ, maxX, maxY, maxZ, totalBlocks: grid.size, surfaceBlocks: data.length, palette, data };
}

/**
 * Emits span-optimized `/fill` runs for arbitrary 3D voxel masks so curved shapes
 * (domes, spheres, cylinders, cones, ellipsoids, arches, tori) build ~10x faster.
 */
function emitVoxelMask(emitted, lx, ly, lz, hx, hy, hz, block, testFn) {
  for (let y = ly; y <= hy; y++) {
    for (let z = lz; z <= hz; z++) {
      let runStart = null;
      for (let x = lx; x <= hx + 1; x++) {
        const inside = x <= hx && testFn(x, y, z);
        if (inside && runStart === null) {
          runStart = x;
        } else if (!inside && runStart !== null) {
          const runEnd = x - 1;
          if (runStart === runEnd) {
            emitted.push(`setblock ~${runStart} ~${y} ~${z} ${block}`);
          } else {
            emitted.push(...makeFillChunks(runStart, y, z, runEnd, y, z, block));
          }
          runStart = null;
        }
      }
    }
  }
}

const BLUEPRINT_HELPER_CALL_RE = /\b(?:clear|clearArea|box|cube|rect|hollowBox|hollow_box|wall|floor|platform|fill|setblock|setBlock|set|block|line|pillars|pillar|column|dome|sphere|cylinder|cone|ellipsoid|torus|circle|ring|pyramid|roofGable|roof_gable|roofHip|roof_hip|arch|stairs|tower|turret|medievalCastle|medieval_castle|castle|windows|window|door|fountain|pool|tree|bridge|suspensionBridge|suspension_bridge|archBridge|arch_bridge|heartSculpture|heart_sculpture|anatomicalHeart|anatomical_heart|voxelSculpt|voxel_sculpt|sculpt|road|fence|lantern|light|torch|sign|say|railTransit|rail_transit|redstoneElevator|redstone_elevator|flyingMachineElevator|flying_machine_elevator|pistonElevator|piston_elevator|redstoneEscalator|redstone_escalator|escalator|tntLauncher|tnt_launcher|tntCannon|tnt_cannon|placeObserver|place_observer|placePiston|place_piston|placeRepeater|place_repeater|placeComparator|place_comparator|placeButton|place_button|placeLever|place_lever|elevator|furnishRoom|furnish_room|spiralStairs|spiral_stairs|parabolicLatticeTower|parabolic_lattice_tower|taperedSkyscraper|tapered_skyscraper|skybridgeTower|skybridge_tower|facadeWindows|facade_windows|balcony|chandelier|gabledHouse|gabled_house|cmd)\s*\(/;

function extractBlueprintCode(txt) {
  const s = String(txt || '').trim();
  if (!s) return '';
  // 1. Scan ALL closed fenced blocks: prefer largest `briefmc` block, else largest block with helper calls
  const fenceRe = /```([\w-]*)[ \t]*\r?\n?([\s\S]*?)```/g;
  let bestBrief = '';
  let bestAny = '';
  let m;
  while ((m = fenceRe.exec(s)) !== null) {
    const lang = String(m[1] || '').toLowerCase();
    const body = String(m[2] || '').trim();
    if (!body) continue;
    if (lang === 'briefmc' && body.length > bestBrief.length) {
      bestBrief = body;
    } else if (/^(?:javascript|js|ts|mc|)$/.test(lang) && BLUEPRINT_HELPER_CALL_RE.test(body) && body.length > bestAny.length) {
      bestAny = body;
    }
  }
  if (bestBrief) return bestBrief;
  if (bestAny) return bestAny;

  // 2. Unclosed opening fence (truncated output): slice cleanly AFTER the opening fence line
  const openFence = s.match(/```(?:briefmc|javascript|js|ts|mc)\b[^\n]*\r?\n([\s\S]+)$/i);
  if (openFence && openFence[1]) {
    return openFence[1].replace(/```[\s\S]*$/, '').trim();
  }

  // 3. Unfenced blueprint: strip prose before the first code-like line
  if (BLUEPRINT_HELPER_CALL_RE.test(s)) {
    const lines = s.replace(/\r\n/g, '\n').split('\n');
    const codeStartRe = /^\s*(?:\/\/|\/\*|const\b|let\b|var\b|function\b|for\b|while\b|if\b|do\b|\{|\})/;
    const firstIdx = lines.findIndex((ln) => codeStartRe.test(ln) || BLUEPRINT_HELPER_CALL_RE.test(ln));
    if (firstIdx >= 0) {
      return lines.slice(firstIdx).join('\n').replace(/```[\s\S]*$/, '').trim();
    }
  }
  return '';
}

function autoBalanceJsBrackets(src) {
  const stack = [];
  let quote = '';
  let inLineComment = false;
  let inBlockComment = false;
  let esc = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') { inBlockComment = false; i++; }
      continue;
    }
    if (quote) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && next === '/') { inLineComment = true; i++; continue; }
    if (ch === '/' && next === '*') { inBlockComment = true; i++; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') stack.push(ch);
    else if (ch === ')' && stack[stack.length - 1] === '(') stack.pop();
    else if (ch === ']' && stack[stack.length - 1] === '[') stack.pop();
    else if (ch === '}' && stack[stack.length - 1] === '{') stack.pop();
  }
  const closers = { '(': ')', '[': ']', '{': '}' };
  let suffix = '';
  if (quote) suffix += quote;
  for (let i = stack.length - 1; i >= 0; i--) suffix += closers[stack[i]];
  return src + suffix;
}

/**
 * Sandboxed Brief 3D Voxel Blueprint Compiler (`briefmc`).
 * Supports BOTH rich parametric `briefmc`/`js` JS blueprints AND raw Minecraft command lines!
 */
function compileBlueprintOrCommands(rawText, edition = 'java', mcVersion = '1.21.4', opts = {}) {
  const txt = String(rawText || '').trim();
  const verInfo = parseMcVersion(mcVersion);
  const isJava = String(edition || 'java').toLowerCase() === 'java';
  const allowElevator = !opts || opts.allowElevator !== false;
  const allowRail = !opts || opts.allowRail !== false;
  const isAdditivePass = !!(opts && opts.isAdditivePass);
  const allowWater = !opts || opts.allowWater !== false;
  const allowChest = !opts || opts.allowChest !== false;
  const allowFurniture = !opts || opts.allowFurniture !== false;

  const code = extractBlueprintCode(txt);

  if (!code) {
    return validateCommands(txt, edition);
  }

  const emitted = [];
  const nb = (b) => normalizeBlockForVersion(b, edition, verInfo);
  const ri = (n) => Math.round(Number(String(n ?? 0).trim().replace(/^~/, '')) || 0);
  const air = isJava ? 'minecraft:air' : 'air';

  const allowBlock = (blockName) => {
    const s = String(blockName || '');
    if (!allowWater && LIQUID_BLOCK_RE.test(s)) return false;
    if (!allowChest && UNREQUESTED_STORAGE_RE.test(s)) return false;
    return true;
  };
  const helpers = {
    cmd(line) {
      const s = String(line || '');
      if (!allowBlock(s)) return;
      emitted.push(s);
    },
    clear(x1, y1, z1, x2, y2, z2) {
      if (isAdditivePass) return;
      emitted.push(...makeFillChunks(ri(x1), ri(y1), ri(z1), ri(x2), ri(y2), ri(z2), air));
    },
    box(x1, y1, z1, x2, y2, z2, block = 'stone') {
      if (!allowBlock(block)) return;
      emitted.push(...makeFillChunks(ri(x1), ri(y1), ri(z1), ri(x2), ri(y2), ri(z2), nb(block)));
    },
    wall(x1, y1, z1, x2, y2, z2, block = 'stone_bricks') {
      helpers.box(x1, y1, z1, x2, y2, z2, block);
    },
    floor(x1, y, z1, x2, z2, block = 'oak_planks') {
      helpers.box(x1, y, z1, x2, y, z2, block);
    },
    hollowBox(x1, y1, z1, x2, y2, z2, block = 'stone_bricks') {
      if (!allowBlock(block)) return;
      const lx = Math.min(ri(x1), ri(x2)), hx = Math.max(ri(x1), ri(x2));
      const ly = Math.min(ri(y1), ri(y2)), hy = Math.max(ri(y1), ri(y2));
      const lz = Math.min(ri(z1), ri(z2)), hz = Math.max(ri(z1), ri(z2));
      const b = nb(block);
      emitted.push(...makeFillChunks(lx, ly, lz, hx, hy, hz, b));
      if (hx - lx >= 2 && hy - ly >= 2 && hz - lz >= 2) {
        emitted.push(...makeFillChunks(lx + 1, ly + 1, lz + 1, hx - 1, hy - 1, hz - 1, air));
      }
    },
    set(x, y, z, block = 'stone') {
      if (!allowBlock(block)) return;
      emitted.push(`setblock ~${ri(x)} ~${ri(y)} ~${ri(z)} ${nb(block)}`);
    },
    line(x1, y1, z1, x2, y2, z2, block = 'stone') {
      if (!allowBlock(block)) return;
      const ax = ri(x1), ay = ri(y1), az = ri(z1);
      const bx = ri(x2), by = ri(y2), bz = ri(z2);
      const steps = Math.max(1, Math.min(200, Math.max(Math.abs(bx - ax), Math.abs(by - ay), Math.abs(bz - az))));
      const b = nb(block);
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        emitted.push(`setblock ~${Math.round(ax + (bx - ax) * t)} ~${Math.round(ay + (by - ay) * t)} ~${Math.round(az + (bz - az) * t)} ${b}`);
      }
    },
    pillars(x1, z1, x2, z2, yb, yt, step = 4, block = 'stone_bricks') {
      const s = Math.max(2, ri(step));
      for (let x = Math.min(ri(x1), ri(x2)); x <= Math.max(ri(x1), ri(x2)); x += s) {
        for (let z = Math.min(ri(z1), ri(z2)); z <= Math.max(ri(z1), ri(z2)); z += s) {
          emitted.push(...makeFillChunks(x, ri(yb), z, x, ri(yt), z, nb(block)));
        }
      }
    },
    dome(cx, cy, cz, r, block = 'glass', hollow = true) {
      if (!allowBlock(block)) return;
      const rad = Math.max(2, Math.min(28, ri(r)));
      const ox = ri(cx), oy = ri(cy), oz = ri(cz);
      const b = nb(block);
      emitVoxelMask(emitted, ox - rad, oy, oz - rad, ox + rad, oy + rad, oz + rad, b, (x, y, z) => {
        const dx = x - ox, dy = y - oy, dz = z - oz;
        const d2 = dx * dx + dy * dy + dz * dz;
        return d2 <= rad * rad && (!hollow || d2 >= (rad - 1) * (rad - 1));
      });
    },
    sphere(cx, cy, cz, r, block = 'stone', hollow = true) {
      if (!allowBlock(block)) return;
      const rad = Math.max(2, Math.min(24, ri(r)));
      const ox = ri(cx), oy = ri(cy), oz = ri(cz);
      const b = nb(block);
      emitVoxelMask(emitted, ox - rad, oy - rad, oz - rad, ox + rad, oy + rad, oz + rad, b, (x, y, z) => {
        const dx = x - ox, dy = y - oy, dz = z - oz;
        const d2 = dx * dx + dy * dy + dz * dz;
        return d2 <= rad * rad && (!hollow || d2 >= (rad - 1) * (rad - 1));
      });
    },
    cylinder(cx, yb, cz, r, h, block = 'stone_bricks', hollow = false) {
      if (!allowBlock(block)) return;
      const rad = Math.max(1, Math.min(28, ri(r)));
      const ht = Math.max(1, Math.min(64, ri(h)));
      const ox = ri(cx), oy = ri(yb), oz = ri(cz);
      const b = nb(block);
      emitVoxelMask(emitted, ox - rad, oy, oz - rad, ox + rad, oy + ht - 1, oz + rad, b, (x, _y, z) => {
        const dx = x - ox, dz = z - oz;
        const d2 = dx * dx + dz * dz;
        return d2 <= rad * rad && (!hollow || d2 >= (rad - 1) * (rad - 1));
      });
    },
    cone(cx, yb, cz, r, h, block = 'dark_oak_planks', hollow = false) {
      const rad = Math.max(2, Math.min(28, ri(r)));
      const ht = Math.max(2, Math.min(48, ri(h)));
      const ox = ri(cx), oy = ri(yb), oz = ri(cz);
      const b = nb(block);
      emitVoxelMask(emitted, ox - rad, oy, oz - rad, ox + rad, oy + ht - 1, oz + rad, b, (x, y, z) => {
        const frac = 1 - (y - oy) / ht;
        const curR = Math.max(0.5, rad * frac);
        const dx = x - ox, dz = z - oz;
        const d2 = dx * dx + dz * dz;
        return d2 <= curR * curR && (!hollow || d2 >= Math.max(0, curR - 1.2) * Math.max(0, curR - 1.2));
      });
    },
    ellipsoid(cx, cy, cz, rx, ry, rz, block = 'stone', hollow = true) {
      const ax = Math.max(2, Math.min(24, ri(rx)));
      const ay = Math.max(2, Math.min(24, ri(ry)));
      const az = Math.max(2, Math.min(24, ri(rz)));
      const ox = ri(cx), oy = ri(cy), oz = ri(cz);
      const b = nb(block);
      emitVoxelMask(emitted, ox - ax, oy - ay, oz - az, ox + ax, oy + ay, oz + az, b, (x, y, z) => {
        const nx = (x - ox) / ax, ny = (y - oy) / ay, nz = (z - oz) / az;
        const d = nx * nx + ny * ny + nz * nz;
        if (d > 1) return false;
        if (!hollow) return true;
        const ix = (x - ox) / Math.max(1, ax - 1), iy = (y - oy) / Math.max(1, ay - 1), iz = (z - oz) / Math.max(1, az - 1);
        return (ix * ix + iy * iy + iz * iz) >= 1;
      });
    },
    torus(cx, cy, cz, majorR, minorR, block = 'quartz_block') {
      const R = Math.max(3, Math.min(24, ri(majorR)));
      const r = Math.max(1, Math.min(8, ri(minorR)));
      const ox = ri(cx), oy = ri(cy), oz = ri(cz);
      const b = nb(block);
      const span = R + r;
      emitVoxelMask(emitted, ox - span, oy - r, oz - span, ox + span, oy + r, oz + span, b, (x, y, z) => {
        const dx = x - ox, dy = y - oy, dz = z - oz;
        const q = Math.sqrt(dx * dx + dz * dz) - R;
        return (q * q + dy * dy) <= r * r;
      });
    },
    circle(cx, y, cz, r, block = 'stone', filled = true) {
      helpers.cylinder(cx, y, cz, r, 1, block, !filled);
    },
    ring(cx, y, cz, r, block = 'stone') {
      helpers.cylinder(cx, y, cz, r, 1, block, true);
    },
    pyramid(cx, yb, cz, halfBase, block = 'sandstone') {
      const hb = Math.max(2, Math.min(40, ri(halfBase)));
      const b = nb(block);
      for (let h = 0; h <= hb; h++) {
        const w = hb - h;
        emitted.push(...makeFillChunks(ri(cx) - w, ri(yb) + h, ri(cz) - w, ri(cx) + w, ri(yb) + h, ri(cz) + w, b));
      }
    },
    roofGable(x1, y, z1, x2, z2, block = 'dark_oak_planks') {
      const lx = Math.min(ri(x1), ri(x2)), hx = Math.max(ri(x1), ri(x2));
      const lz = Math.min(ri(z1), ri(z2)), hz = Math.max(ri(z1), ri(z2));
      const halfZ = Math.floor((hz - lz) / 2);
      const b = nb(block);
      for (let step = 0; step <= halfZ; step++) {
        emitted.push(...makeFillChunks(lx, ri(y) + step, lz + step, hx, ri(y) + step, hz - step, b));
      }
    },
    roofHip(x1, y, z1, x2, z2, block = 'dark_oak_planks') {
      let lx = Math.min(ri(x1), ri(x2)), hx = Math.max(ri(x1), ri(x2));
      let lz = Math.min(ri(z1), ri(z2)), hz = Math.max(ri(z1), ri(z2));
      const b = nb(block);
      let cy = ri(y);
      while (lx <= hx && lz <= hz) {
        emitted.push(...makeFillChunks(lx, cy, lz, hx, cy, hz, b));
        lx++; hx--; lz++; hz--; cy++;
      }
    },
    arch(cx, yb, cz, width = 7, height = 6, axis = 'x', block = 'stone_bricks') {
      const hw = Math.max(2, Math.floor(ri(width) / 2));
      const h = Math.max(3, ri(height));
      const ox = ri(cx), oy = ri(yb), oz = ri(cz);
      const b = nb(block);
      const alongX = String(axis || 'x').toLowerCase() !== 'z';
      for (let s = -hw; s <= hw; s++) {
        for (let dy = 0; dy <= h; dy++) {
          const topFrac = dy >= (h - hw) ? ((dy - (h - hw)) / Math.max(1, hw)) : 0;
          const dist = Math.sqrt((s / hw) * (s / hw) + topFrac * topFrac);
          if (Math.abs(s) === hw || (dy >= h - hw && dist >= 0.72 && dist <= 1.18)) {
            const px = alongX ? ox + s : ox;
            const pz = alongX ? oz : oz + s;
            emitted.push(`setblock ~${px} ~${oy + dy} ~${pz} ${b}`);
          }
        }
      }
    },
    stairs(x1, y1, z1, count = 6, dir = '+x', block = 'oak_stairs') {
      const sx = ri(x1), sy = ri(y1), sz = ri(z1);
      const n = Math.max(1, Math.min(48, ri(count)));
      const d = String(dir || '+x').toLowerCase().trim();
      const dx = (d === '+x' || d === 'east' || d === 'e') ? 1 : ((d === '-x' || d === 'west' || d === 'w') ? -1 : 0);
      const dz = (d === '+z' || d === 'south' || d === 's') ? 1 : ((d === '-z' || d === 'north' || d === 'n') ? -1 : 0);
      const facing = dx > 0 ? 'east' : (dx < 0 ? 'west' : (dz > 0 ? 'south' : 'north'));
      const rawBase = String(block || 'oak_stairs').replace(/\[[^\]]*\]/g, '').trim() || 'oak_stairs';
      const b = nb(`${rawBase}[facing=${facing},half=bottom]`);
      for (let i = 0; i < n; i++) {
        const px = sx + dx * i;
        const py = sy + i;
        const pz = sz + dz * i;
        // Clean compact 3-block headroom tunnel so upper floors have a walkable hole (never blocked or oversized)
        emitted.push(...makeFillChunks(px, py + 1, pz, px, py + 3, pz, air));
        emitted.push(`setblock ~${px} ~${py} ~${pz} ${b}`);
      }
      // Clean landing step clearance past the top tread
      const tx = sx + dx * n;
      const ty = sy + n;
      const tz = sz + dz * n;
      emitted.push(...makeFillChunks(tx, ty, tz, tx, ty + 2, tz, air));
    },
    tower(cx, yb, cz, r = 4, h = 14, wallBlock = 'stone_bricks', roofBlock = 'dark_oak_planks') {
      const rad = Math.max(2, Math.min(16, ri(r)));
      const ht = Math.max(4, Math.min(48, ri(h)));
      const ox = ri(cx), oy = ri(yb), oz = ri(cz);
      helpers.cylinder(ox, oy, oz, rad, ht, wallBlock, true);
      helpers.circle(ox, oy, oz, rad, wallBlock, true);
      helpers.circle(ox, oy + ht - 1, oz, rad, wallBlock, true);
      helpers.cone(ox, oy + ht, oz, rad + 1, Math.max(4, rad + 2), roofBlock, false);
    },
    turret(cx, yb, cz, r = 4, h = 14, wallBlock = 'stone_bricks', roofBlock = 'dark_oak_planks') {
      helpers.tower(cx, yb, cz, r, h, wallBlock, roofBlock);
    },
    windows(x1, y1, z1, x2, y2, z2, step = 3, block = 'glass') {
      const lx = Math.min(ri(x1), ri(x2)), hx = Math.max(ri(x1), ri(x2));
      const ly = Math.min(ri(y1), ri(y2)), hy = Math.max(ri(y1), ri(y2));
      const lz = Math.min(ri(z1), ri(z2)), hz = Math.max(ri(z1), ri(z2));
      const sp = Math.max(2, ri(step));
      const b = nb(block);
      for (let x = lx; x <= hx; x += sp) {
        for (let z = lz; z <= hz; z += sp) {
          emitted.push(...makeFillChunks(x, ly, z, x, hy, z, b));
        }
      }
    },
    door(x, y, z, h = 2, w = 1) {
      emitted.push(...makeFillChunks(ri(x), ri(y), ri(z), ri(x) + Math.max(0, ri(w) - 1), ri(y) + Math.max(1, ri(h) - 1), ri(z), air));
    },
    fountain(cx, yb, cz, r = 4) {
      const rad = Math.max(3, Math.min(14, ri(r)));
      const ox = ri(cx), oy = ri(yb), oz = ri(cz);
      helpers.circle(ox, oy, oz, rad, 'stone_bricks', true);
      helpers.cylinder(ox, oy + 1, oz, rad, 1, 'stone_bricks', true);
      helpers.circle(ox, oy + 1, oz, rad - 1, 'water', true);
      emitted.push(...makeFillChunks(ox, oy + 1, oz, ox, oy + 4, oz, nb('quartz_block')));
      emitted.push(`setblock ~${ox} ~${oy + 5} ~${oz} ${nb('water')}`);
      emitted.push(`setblock ~${ox} ~${oy + 4} ~${oz + 1} ${nb('sea_lantern')}`);
    },
    tree(x, yb, z, h = 5) {
      const ox = ri(x), oy = ri(yb), oz = ri(z);
      const ht = Math.max(3, Math.min(12, ri(h)));
      emitted.push(...makeFillChunks(ox, oy, oz, ox, oy + ht - 1, oz, nb('oak_log')));
      helpers.dome(ox, oy + ht - 1, oz, 2, 'oak_leaves', false);
    },
    bridge(x1, y, z1, x2, z2, deckBlock = 'oak_planks', railBlock = 'oak_fence') {
      const lx = Math.min(ri(x1), ri(x2)), hx = Math.max(ri(x1), ri(x2));
      const lz = Math.min(ri(z1), ri(z2)), hz = Math.max(ri(z1), ri(z2));
      const cy = ri(y);
      helpers.box(lx, cy, lz, hx, cy, hz, deckBlock);
      helpers.box(lx, cy + 1, lz, hx, cy + 1, lz, railBlock);
      helpers.box(lx, cy + 1, hz, hx, cy + 1, hz, railBlock);
    },
    road(x1, y, z1, x2, z2, block = 'stone_bricks') {
      helpers.box(x1, y, z1, x2, y, z2, block);
    },
    sign(x, y, z, l1 = '', l2 = '', l3 = '', l4 = '') {
      const clean = (s) => String(s || '').replace(/['"\\]/g, '').slice(0, 28);
      if (isJava) {
        if (verInfo.family === '26plus' || verInfo.family === '1.21plus' || verInfo.family === '1.20') {
          emitted.push(`setblock ~${ri(x)} ~${ri(y)} ~${ri(z)} minecraft:oak_sign[rotation=4]{front_text:{messages:["${clean(l1)}","${clean(l2)}","${clean(l3)}","${clean(l4)}"]}}`);
        } else if (verInfo.family === '1.17_1.19' || verInfo.family === '1.13_1.16') {
          emitted.push(`setblock ~${ri(x)} ~${ri(y)} ~${ri(z)} minecraft:oak_sign[rotation=4]{Text1:'{"text":"${clean(l1)}"}',Text2:'{"text":"${clean(l2)}"}',Text3:'{"text":"${clean(l3)}"}',Text4:'{"text":"${clean(l4)}"}'}`);
        } else {
          emitted.push(`setblock ~${ri(x)} ~${ri(y)} ~${ri(z)} standing_sign`);
          if (clean(l1)) emitted.push(`say Added: ${clean(l1)}${clean(l2) ? ' ' + clean(l2) : ''}`);
        }
      } else {
        emitted.push(`setblock ~${ri(x)} ~${ri(y)} ~${ri(z)} minecraft:standing_sign ["ground_sign_direction"=4]`);
        if (clean(l1)) emitted.push(`tellraw @a {"rawtext":[{"text":"§aAdded: ${clean(l1)}"}]}`);
      }
    },
    say(msg) {
      emitted.push(`say ${String(msg || '').replace(/\r?\n/g, ' ').slice(0, 120)}`);
    },
    railTransit(cfg = {}) {
      const sx = ri(cfg.startX ?? 3);
      const y = ri(cfg.y ?? 0);
      const z = ri(cfg.z ?? 0);
      const len = Math.max(24, Math.min(2000, ri(cfg.length ?? 200)));
      const ex = sx + len;
      const glassCanopy = cfg.tunnelGlass !== false;
      const bedBlock = nb(cfg.bedBlock || 'smooth_stone');
      const wallBlock = nb(cfg.wallBlock || 'stone_bricks');
      const glassBlock = nb(cfg.glassBlock || 'glass');
      const lampBlock = nb(cfg.lampBlock || 'sea_lantern');
      const pRail = isJava
        ? (verInfo.family === '1.12' || verInfo.family === 'legacy' ? 'golden_rail' : 'minecraft:powered_rail[powered=true,shape=east_west]')
        : 'minecraft:golden_rail ["rail_direction"=1,"rail_data_bit"=true]';
      const nRail = isJava
        ? (verInfo.family === '1.12' || verInfo.family === 'legacy' ? 'rail' : 'minecraft:rail[shape=east_west]')
        : 'minecraft:rail ["rail_direction"=1]';
      const redBlk = nb('redstone_block');

      emitted.push(...makeFillChunks(sx - 2, y, z - 3, ex + 4, y + 4, z + 3, air));
      emitted.push(...makeFillChunks(sx, y - 1, z - 2, ex, y - 1, z + 2, bedBlock));
      emitted.push(...makeFillChunks(sx, y - 1, z, ex, y - 1, z, redBlk));
      if (glassCanopy) {
        emitted.push(...makeFillChunks(sx, y, z - 2, ex, y + 3, z - 2, glassBlock));
        emitted.push(...makeFillChunks(sx, y, z + 2, ex, y + 3, z + 2, glassBlock));
        emitted.push(...makeFillChunks(sx, y + 4, z - 2, ex, y + 4, z + 2, wallBlock));
        emitted.push(...makeFillChunks(sx, y + 4, z - 1, ex, y + 4, z + 1, glassBlock));
      }
      emitted.push(...makeFillChunks(sx + 1, y, z, ex - 1, y, z, pRail));
      emitted.push(`setblock ~${sx} ~${y} ~${z} ${wallBlock}`);
      emitted.push(`setblock ~${ex} ~${y} ~${z} ${wallBlock}`);

      emitted.push(...makeFillChunks(sx, y, z - 1, ex, y, z - 1, nRail));
      const span = Math.max(16, Math.floor(len / Math.min(24, Math.max(4, Math.floor(len / 40)))));
      for (let lx = sx; lx <= ex; lx += span) {
        emitted.push(`setblock ~${lx} ~${y + 3} ~${z} ${lampBlock}`);
        if (y > 2) emitted.push(...makeFillChunks(lx, 0, z - 2, lx, y - 2, z - 2, wallBlock));
        if (y > 2) emitted.push(...makeFillChunks(lx, 0, z + 2, lx, y - 2, z + 2, wallBlock));
      }

      const defaultNames = Array.isArray(cfg.stations) && cfg.stations.length
        ? cfg.stations
        : ['Start Station', 'Central Junction', 'Terminus'];
      const count = defaultNames.length;
      defaultNames.forEach((stItem, idx) => {
        const stName = typeof stItem === 'string' ? stItem : (stItem.name || `Station ${idx + 1}`);
        const stX = idx === 0 ? sx + 4 : (idx === count - 1 ? ex - 6 : sx + Math.round((len * idx) / (count - 1)));
        emitted.push(...makeFillChunks(stX - 5, y, z - 5, stX + 5, y + 5, z + 5, air));
        emitted.push(...makeFillChunks(stX - 5, y - 1, z - 5, stX + 5, y - 1, z + 5, bedBlock));
        emitted.push(...makeFillChunks(stX - 5, y - 1, z, stX + 5, y - 1, z, redBlk));
        emitted.push(...makeFillChunks(stX - 5, y, z, stX + 5, y, z, pRail));
        emitted.push(...makeFillChunks(stX - 5, y, z - 5, stX + 5, y + 4, z - 5, wallBlock));
        emitted.push(...makeFillChunks(stX - 5, y, z + 5, stX + 5, y + 4, z + 5, wallBlock));
        emitted.push(...makeFillChunks(stX - 5, y + 5, z - 5, stX + 5, y + 5, z + 5, glassBlock));
        emitted.push(`setblock ~${stX} ~${y + 4} ~${z - 3} ${lampBlock}`);
        emitted.push(`setblock ~${stX} ~${y + 4} ~${z + 3} ${lampBlock}`);
        helpers.sign(stX, y + 1, z - 3, stName, `Stop ${idx + 1}/${count}`, '', '');
      });

      const cartId = isJava ? 'minecraft:minecart' : 'minecart';
      emitted.push(`summon ${cartId} ~${sx + 2} ~${y + 1} ~${z}`);
    },
    redstoneElevator(x = 6, yb = 0, z = 0, floors = 4, floorH = 5, wallBlock = 'quartz_block', glassBlock = 'glass') {
      const ox = ri(x), oy = Math.max(0, ri(yb)), oz = ri(z);
      const nFloors = Math.max(2, Math.min(10, ri(floors)));
      const fh = Math.max(4, Math.min(8, ri(floorH)));
      const totalH = nFloors * fh + 2;
      const topY = oy + totalH;
      const wb = nb(wallBlock);
      const gb = nb(glassBlock);
      const waterBlk = nb('water');
      const soulBlk = nb('soul_sand');
      const magmaBlk = nb('magma_block');
      const gateBlk = isJava ? 'minecraft:oak_fence_gate[open=true]' : 'minecraft:fence_gate ["open_bit"=true]';
      const btnBlk = isJava ? 'minecraft:stone_button[face=wall,facing=north]' : 'minecraft:stone_button ["facing_direction"=2]';
      const lampBlk = nb('redstone_lamp');
      const noteBlk = nb('note_block');
      const lightBlk = nb('sea_lantern');
      const slabBlk = nb('smooth_stone_slab');
      const railBlk = nb('iron_bars');

      // Clear shaft & front landing zone cleanly, build solid foundation anchor
      emitted.push(...makeFillChunks(ox - 1, oy, oz - 4, ox + 5, topY + 2, oz + 4, air));
      emitted.push(...makeFillChunks(ox, oy - 1, oz - 3, ox + 4, oy - 1, oz + 3, wb));

      // Outer structural shaft + solid central call-panel column at x+2 so buttons attach & power adjacent lamps!
      emitted.push(...makeFillChunks(ox, oy, oz, ox, topY, oz + 2, wb));
      emitted.push(...makeFillChunks(ox + 4, oy, oz, ox + 4, topY, oz + 2, wb));
      emitted.push(...makeFillChunks(ox, oy, oz + 2, ox + 4, topY, oz + 2, wb));
      emitted.push(...makeFillChunks(ox + 2, oy, oz, ox + 2, topY, oz + 1, wb));
      emitted.push(...makeFillChunks(ox + 1, oy, oz, ox + 1, topY - 1, oz, gb));
      emitted.push(...makeFillChunks(ox + 3, oy, oz, ox + 3, topY - 1, oz, gb));

      // Dual bubble-column mechanics: Soul Sand UP (x+1) & Magma DOWN (x+3)
      emitted.push(`setblock ~${ox + 1} ~${oy - 1} ~${oz + 1} ${soulBlk}`);
      emitted.push(`setblock ~${ox + 3} ~${oy - 1} ~${oz + 1} ${magmaBlk}`);
      emitted.push(...makeFillChunks(ox + 1, oy, oz + 1, ox + 1, topY - 2, oz + 1, waterBlk));
      emitted.push(...makeFillChunks(ox + 3, oy, oz + 1, ox + 3, topY - 2, oz + 1, waterBlk));

      // Per-floor landings, open fence-gate waterlocks, properly attached north-facing buttons, powered lamps & chimes
      for (let f = 0; f < nFloors; f++) {
        const fy = oy + f * fh;
        emitted.push(...makeFillChunks(ox, fy - 1, oz - 3, ox + 4, fy - 1, oz, wb));
        emitted.push(...makeFillChunks(ox, fy, oz - 3, ox, fy + 1, oz - 3, railBlk));
        emitted.push(...makeFillChunks(ox + 4, fy, oz - 3, ox + 4, fy + 1, oz - 3, railBlk));
        emitted.push(`setblock ~${ox + 1} ~${fy} ~${oz} ${gateBlk}`);
        emitted.push(`setblock ~${ox + 1} ~${fy + 1} ~${oz} ${gateBlk}`);
        emitted.push(`setblock ~${ox + 3} ~${fy} ~${oz} ${gateBlk}`);
        emitted.push(`setblock ~${ox + 3} ~${fy + 1} ~${oz} ${gateBlk}`);

        emitted.push(`setblock ~${ox + 2} ~${fy + 1} ~${oz} ${wb}`);
        emitted.push(`setblock ~${ox + 2} ~${fy + 1} ~${oz - 1} ${btnBlk}`);
        emitted.push(`setblock ~${ox + 2} ~${fy + 2} ~${oz} ${lampBlk}`);
        emitted.push(`setblock ~${ox + 2} ~${fy + 1} ~${oz + 1} ${noteBlk}`);
        emitted.push(`setblock ~${ox + 3} ~${fy + 2} ~${oz - 3} ${lightBlk}`);
        helpers.sign(ox, fy, oz - 2, `Floor ${f + 1}`, 'Left: UP', 'Right: DOWN', 'Call ->');
      }

      // Penthouse shaft crown
      emitted.push(...makeFillChunks(ox - 1, topY, oz - 1, ox + 5, topY, oz + 3, slabBlk));
      emitted.push(`setblock ~${ox + 1} ~${topY + 1} ~${oz + 1} ${lightBlk}`);
      emitted.push(`setblock ~${ox + 3} ~${topY + 1} ~${oz + 1} ${lightBlk}`);
    },
    placeObserver(x = 0, y = 0, z = 0, facing = 'up') {
      const f = /^(?:north|south|east|west|up|down)$/i.test(String(facing || '')) ? String(facing).toLowerCase() : 'up';
      helpers.set(ri(x), ri(y), ri(z), `observer[facing=${f}]`);
    },
    placePiston(x = 0, y = 0, z = 0, facing = 'up', sticky = true) {
      const f = /^(?:north|south|east|west|up|down)$/i.test(String(facing || '')) ? String(facing).toLowerCase() : 'up';
      helpers.set(ri(x), ri(y), ri(z), `${sticky !== false ? 'sticky_piston' : 'piston'}[facing=${f}]`);
    },
    placeRepeater(x = 0, y = 0, z = 0, facing = 'north', delay = 1) {
      const f = /^(?:north|south|east|west)$/i.test(String(facing || '')) ? String(facing).toLowerCase() : 'north';
      const d = Math.max(1, Math.min(4, ri(delay) || 1));
      helpers.set(ri(x), ri(y), ri(z), `repeater[facing=${f},delay=${d}]`);
    },
    placeComparator(x = 0, y = 0, z = 0, facing = 'north', mode = 'compare') {
      const f = /^(?:north|south|east|west)$/i.test(String(facing || '')) ? String(facing).toLowerCase() : 'north';
      const m = String(mode || '').toLowerCase() === 'subtract' ? 'subtract' : 'compare';
      helpers.set(ri(x), ri(y), ri(z), `comparator[facing=${f},mode=${m}]`);
    },
    placeButton(x = 0, y = 0, z = 0, facing = 'north', face = 'wall') {
      const f = /^(?:north|south|east|west)$/i.test(String(facing || '')) ? String(facing).toLowerCase() : 'north';
      const fc = /^(?:floor|wall|ceiling)$/i.test(String(face || '')) ? String(face).toLowerCase() : 'wall';
      helpers.set(ri(x), ri(y), ri(z), `stone_button[face=${fc},facing=${f}]`);
    },
    placeLever(x = 0, y = 0, z = 0, facing = 'north', face = 'wall') {
      const f = /^(?:north|south|east|west)$/i.test(String(facing || '')) ? String(facing).toLowerCase() : 'north';
      const fc = /^(?:floor|wall|ceiling)$/i.test(String(face || '')) ? String(face).toLowerCase() : 'wall';
      helpers.set(ri(x), ri(y), ri(z), `lever[face=${fc},facing=${f}]`);
    },
    flyingMachineElevator(x = 6, yb = 0, z = 0, height = 16, cabinBlock = 'smooth_quartz') {
      const ox = ri(x), oy = Math.max(0, ri(yb)), oz = ri(z);
      const H = Math.max(8, Math.min(48, ri(height)));
      const topY = oy + H;
      const obsBlk = nb('obsidian');
      const padBlk = nb('polished_deepslate');
      const cabBlk = nb(cabinBlock);
      const slimeBlk = nb('slime_block');
      const honeyBlk = nb('honey_block');
      const wireBlk = nb('redstone_wire');
      const lampBlk = nb('redstone_lamp');
      const noteBlk = nb('note_block');
      const glassBlk = nb('tinted_glass');
      const railBlk = nb('iron_bars');

      // Compact landing pad & open guide pillars ONLY (zero unrequested building wrapper!)
      emitted.push(...makeFillChunks(ox - 1, oy, oz - 3, ox + 5, topY + 5, oz + 4, air));
      emitted.push(...makeFillChunks(ox, oy - 1, oz - 2, ox + 4, oy - 1, oz + 3, padBlk));
      emitted.push(...makeFillChunks(ox + 1, oy, oz + 1, ox + 3, oy, oz + 2, obsBlk));
      emitted.push(...makeFillChunks(ox, oy, oz + 3, ox, topY + 4, oz + 3, padBlk));
      emitted.push(...makeFillChunks(ox + 4, oy, oz + 3, ox + 4, topY + 4, oz + 3, padBlk));
      emitted.push(...makeFillChunks(ox + 1, oy, oz + 3, ox + 3, topY + 3, oz + 3, glassBlk));

      // Bottom trigger circuit (button -> redstone -> repeater -> note_block) firing upward observer
      emitted.push(`setblock ~${ox} ~${oy} ~${oz} ${padBlk}`);
      helpers.placeButton(ox, oy + 1, oz, 'north', 'wall');
      emitted.push(`setblock ~${ox} ~${oy} ~${oz + 1} ${wireBlk}`);
      helpers.placeRepeater(ox + 1, oy, oz + 1, 'east', 1);
      emitted.push(`setblock ~${ox + 2} ~${oy} ~${oz + 1} ${noteBlk}`);
      emitted.push(`setblock ~${ox + 2} ~${oy + 1} ~${oz} ${lampBlk}`);

      // True 2-way Observer + Sticky Piston + Honey/Slime Flying Machine Carriage
      helpers.placeObserver(ox + 2, oy + 1, oz + 1, 'up');
      helpers.placePiston(ox + 2, oy + 2, oz + 1, 'up', true);
      emitted.push(`setblock ~${ox + 2} ~${oy + 3} ~${oz + 1} ${slimeBlk}`);
      emitted.push(`setblock ~${ox + 3} ~${oy + 3} ~${oz + 1} ${honeyBlk}`);
      emitted.push(`setblock ~${ox + 3} ~${oy + 3} ~${oz + 2} ${honeyBlk}`);
      helpers.placeObserver(ox + 2, oy + 5, oz + 2, 'down');
      helpers.placePiston(ox + 2, oy + 4, oz + 2, 'down', true);
      emitted.push(`setblock ~${ox + 2} ~${oy + 3} ~${oz + 2} ${slimeBlk}`);
      emitted.push(`setblock ~${ox + 1} ~${oy + 4} ~${oz + 1} ${cabBlk}`);
      emitted.push(`setblock ~${ox + 3} ~${oy + 4} ~${oz + 1} ${cabBlk}`);
      emitted.push(`setblock ~${ox + 1} ~${oy + 5} ~${oz + 1} ${railBlk}`);
      emitted.push(`setblock ~${ox + 3} ~${oy + 5} ~${oz + 1} ${railBlk}`);

      // Top docking stop + return call station
      emitted.push(...makeFillChunks(ox, topY, oz - 2, ox + 4, topY, oz, padBlk));
      emitted.push(...makeFillChunks(ox + 1, topY + 4, oz + 1, ox + 3, topY + 4, oz + 2, obsBlk));
      emitted.push(`setblock ~${ox} ~${topY + 1} ~${oz} ${padBlk}`);
      helpers.placeButton(ox, topY + 2, oz, 'north', 'wall');
      emitted.push(`setblock ~${ox} ~${topY + 1} ~${oz + 1} ${wireBlk}`);
      helpers.placeRepeater(ox + 1, topY + 1, oz + 1, 'east', 1);
      emitted.push(`setblock ~${ox + 2} ~${topY + 3} ~${oz + 1} ${noteBlk}`);
      emitted.push(`setblock ~${ox + 2} ~${topY + 2} ~${oz} ${lampBlk}`);
      helpers.sign(ox + 4, oy, oz - 1, 'Piston Elevator', 'Flying Machine', 'Press Button', 'UP / DOWN');
      helpers.sign(ox + 4, topY + 1, oz - 1, 'Top Landing', 'Call Return', 'Press Button', 'DOWN');
    },
    furnishRoom(x1, y, z1, x2, z2, style = 'living') {
      if (!allowFurniture) return;
      const lx = Math.min(ri(x1), ri(x2));
      const hx = Math.max(ri(x1), ri(x2));
      const lz = Math.min(ri(z1), ri(z2));
      const hz = Math.max(ri(z1), ri(z2));
      const fy = ri(y);
      const iw = hx - lx;
      const id = hz - lz;
      if (iw < 3 || id < 3) return;
      const st = String(style || 'living').toLowerCase();
      const rugColor = st === 'throne' ? 'yellow_carpet' : (st === 'library' ? 'blue_carpet' : (st === 'lobby' ? 'light_gray_carpet' : 'red_carpet'));
      const rug = nb(rugColor);
      const lantern = nb('lantern');
      const lamp = nb('sea_lantern');
      const shelf = nb('bookshelf');
      const chest = allowChest ? nb('chest') : '';
      const craft = nb('crafting_table');
      const furn = nb('furnace');
      const fence = nb('oak_fence');
      const slab = nb('oak_slab');
      const sofaEast = nb('oak_stairs[facing=west,half=bottom]');
      const sofaWest = nb('oak_stairs[facing=east,half=bottom]');

      // Corner ambient lighting on floor
      emitted.push(`setblock ~${lx} ~${fy} ~${lz} ${lantern}`);
      emitted.push(`setblock ~${hx} ~${fy} ~${lz} ${lantern}`);
      emitted.push(`setblock ~${lx} ~${fy} ~${hz} ${lantern}`);
      emitted.push(`setblock ~${hx} ~${fy} ~${hz} ${lantern}`);

      // Center carpet & furniture with properly oriented inward-facing sofa stairs
      const cx = Math.floor((lx + hx) / 2);
      const cz = Math.floor((lz + hz) / 2);
      if (iw >= 5 && id >= 5) {
        emitted.push(...makeFillChunks(cx - 1, fy, cz - 1, cx + 1, fy, cz + 1, rug));
        emitted.push(`setblock ~${cx} ~${fy} ~${cz} ${fence}`);
        emitted.push(`setblock ~${cx} ~${fy + 1} ~${cz} ${slab}`);
        if (iw >= 6) {
          emitted.push(`setblock ~${cx - 1} ~${fy} ~${cz} ${sofaEast}`);
          emitted.push(`setblock ~${cx + 1} ~${fy} ~${cz} ${sofaWest}`);
        }
      }

      if (st === 'bedroom') {
        emitted.push(`setblock ~${lx + 1} ~${fy} ~${hz} ${nb('white_wool')}`);
        emitted.push(`setblock ~${lx + 1} ~${fy} ~${hz - 1} ${nb('red_wool')}`);
        if (iw >= 5) {
          emitted.push(`setblock ~${lx + 2} ~${fy} ~${hz} ${nb('white_wool')}`);
          emitted.push(`setblock ~${lx + 2} ~${fy} ~${hz - 1} ${nb('red_wool')}`);
        }
        emitted.push(`setblock ~${lx} ~${fy + 1} ~${hz} ${nb('flower_pot')}`);
        if (allowChest && chest) emitted.push(`setblock ~${hx} ~${fy} ~${hz} ${chest}`);
        emitted.push(`setblock ~${hx - 1} ~${fy} ~${hz} ${shelf}`);
      } else if (st === 'library') {
        emitted.push(...makeFillChunks(lx, fy, hz, hx, fy + 2, hz, shelf));
        emitted.push(`setblock ~${cx} ~${fy + 1} ~${cz} ${lamp}`);
      } else if (st === 'throne') {
        emitted.push(...makeFillChunks(cx - 1, fy, cz - 1, cx + 1, fy, hz, nb('gold_block')));
        emitted.push(...makeFillChunks(cx, fy, lz, cx, fy, hz - 1, rug));
        emitted.push(`setblock ~${cx} ~${fy + 1} ~${hz - 1} ${nb('quartz_stairs[facing=south,half=bottom]')}`);
        emitted.push(`setblock ~${cx - 1} ~${fy + 1} ~${hz - 1} ${nb('quartz_block')}`);
        emitted.push(`setblock ~${cx + 1} ~${fy + 1} ~${hz - 1} ${nb('quartz_block')}`);
      } else {
        emitted.push(`setblock ~${lx + 1} ~${fy} ~${hz} ${shelf}`);
        emitted.push(`setblock ~${lx + 2} ~${fy} ~${hz} ${shelf}`);
        if (allowChest) {
          emitted.push(`setblock ~${hx - 1} ~${fy} ~${hz} ${craft}`);
          emitted.push(`setblock ~${hx - 2} ~${fy} ~${hz} ${furn}`);
          if (chest && hx - lx >= 6) emitted.push(`setblock ~${cx} ~${fy} ~${hz} ${chest}`);
        }
      }
    },
    spiralStairs(cx = 0, yb = 0, cz = 0, h = 12, r = 2, block = 'stone_brick_stairs', coreBlock = 'stone_bricks') {
      const ox = ri(cx), oy = ri(yb), oz = ri(cz);
      const ht = Math.max(4, Math.min(64, ri(h)));
      const rad = Math.max(1, Math.min(4, ri(r)));
      const rawStair = String(block || 'stone_brick_stairs').replace(/\[[^\]]*\]/g, '').trim() || 'stone_brick_stairs';
      const cb = nb(coreBlock);
      const offsets = [];
      for (let a = 0; a < 8; a++) {
        const ang = (a / 8) * Math.PI * 2;
        offsets.push([Math.round(Math.cos(ang) * rad), Math.round(Math.sin(ang) * rad)]);
      }
      emitted.push(...makeFillChunks(ox, oy, oz, ox, oy + ht, oz, cb));
      for (let dy = 0; dy < ht; dy++) {
        const [dx, dz] = offsets[dy % offsets.length];
        const [ndx, ndz] = offsets[(dy + 1) % offsets.length];
        const vx = ndx - dx, vz = ndz - dz;
        const stepDir = Math.abs(vx) >= Math.abs(vz) ? (vx >= 0 ? 'east' : 'west') : (vz >= 0 ? 'south' : 'north');
        const sb = nb(`${rawStair}[facing=${stepDir},half=bottom]`);
        emitted.push(...makeFillChunks(ox + dx, oy + dy + 1, oz + dz, ox + dx, oy + dy + 3, oz + dz, air));
        emitted.push(`setblock ~${ox + dx} ~${oy + dy} ~${oz + dz} ${sb}`);
      }
    },
    parabolicLatticeTower(cx = 16, yb = 0, cz = 0, baseHalf = 14, height = 56, block = 'gray_concrete', accentBlock = 'deepslate_tiles', lightBlock = 'glowstone') {
      const ox = ri(cx), oy = Math.max(0, ri(yb)), oz = ri(cz);
      const bh = Math.max(8, Math.min(26, ri(baseHalf)));
      const ht = Math.max(24, Math.min(92, ri(height)));
      const b = nb(block);
      const ab = nb(accentBlock);
      const lb = nb(lightBlock);
      const fence = nb('iron_bars');

      // Solid paved Champ-de-Mars foundation plinth flush at y=0
      emitted.push(...makeFillChunks(ox - bh - 4, oy, oz - bh - 4, ox + bh + 4, oy, oz + bh + 4, nb('smooth_stone')));
      emitted.push(...makeFillChunks(ox - bh - 2, oy, oz - bh - 2, ox + bh + 2, oy, oz + bh + 2, nb('stone_bricks')));

      const d1 = Math.round(ht * 0.27);
      const d2 = Math.round(ht * 0.54);
      const d3 = Math.round(ht * 0.84);
      const splayAt = (dy) => {
        const t = Math.min(1, Math.max(0, dy / (ht * 0.90)));
        return Math.max(1.2, bh * Math.pow(1 - t, 1.48));
      };

      // Four tapered parabolic lattice legs with thick piers at the base
      for (let dy = 0; dy <= Math.round(ht * 0.88); dy++) {
        const sp = Math.round(splayAt(dy));
        const thick = dy < d1 ? 2 : (dy < d2 ? 1 : 0);
        const legBlk = (dy % 4 === 0) ? ab : b;
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const lx = ox + sx * sp;
            const lz = oz + sz * sp;
            if (thick > 0) {
              emitted.push(...makeFillChunks(lx - thick, oy + dy, lz - thick, lx + thick, oy + dy, lz + thick, legBlk));
            } else {
              emitted.push(`setblock ~${lx} ~${oy + dy} ~${lz} ${legBlk}`);
            }
          }
        }
        // Horizontal truss cross-braces between legs at intervals
        if (dy > 3 && dy < d2 && dy % 5 === 0) {
          emitted.push(...makeFillChunks(ox - sp, oy + dy, oz - sp, ox + sp, oy + dy, oz - sp, ab));
          emitted.push(...makeFillChunks(ox - sp, oy + dy, oz + sp, ox + sp, oy + dy, oz + sp, ab));
          emitted.push(...makeFillChunks(ox - sp, oy + dy, oz - sp, ox - sp, oy + dy, oz + sp, ab));
          emitted.push(...makeFillChunks(ox + sp, oy + dy, oz - sp, ox + sp, oy + dy, oz + sp, ab));
        }
      }

      // Grand lower parabolic arches on all 4 facades under 1st observation deck
      const archHalf = Math.max(4, Math.round(splayAt(Math.round(d1 * 0.2))) - 2);
      const archH = Math.max(5, Math.round(d1 * 0.72));
      for (let ax = -archHalf; ax <= archHalf; ax++) {
        const ay = Math.round(archH * (1 - (ax / archHalf) * (ax / archHalf)));
        if (ay > 2) {
          emitted.push(`setblock ~${ox + ax} ~${oy + ay} ~${oz - bh + 2} ${ab}`);
          emitted.push(`setblock ~${ox + ax} ~${oy + ay} ~${oz + bh - 2} ${ab}`);
          emitted.push(`setblock ~${ox - bh + 2} ~${oy + ay} ~${oz + ax} ${ab}`);
          emitted.push(`setblock ~${ox + bh - 2} ~${oy + ay} ~${oz + ax} ${ab}`);
        }
      }

      // Central elevator core connecting plaza -> Deck 1 -> Deck 2
      emitted.push(...makeFillChunks(ox - 1, oy, oz - 1, ox + 1, oy + d2, oz + 1, nb('glass')));
      emitted.push(...makeFillChunks(ox, oy + 1, oz, ox, oy + d2, oz, nb('sea_lantern')));

      // Observation Decks 1 & 2 with hollow walkable promenade, railings & warm lights
      for (const [dy, pad] of [[d1, 2], [d2, 2]]) {
        const sp = Math.round(splayAt(dy)) + pad;
        emitted.push(...makeFillChunks(ox - sp, oy + dy, oz - sp, ox + sp, oy + dy + 1, oz + sp, ab));
        if (sp >= 3) {
          emitted.push(...makeFillChunks(ox - sp + 2, oy + dy + 1, oz - sp + 2, ox + sp - 2, oy + dy + 1, oz + sp - 2, air));
        }
        emitted.push(...makeFillChunks(ox - sp, oy + dy + 2, oz - sp, ox + sp, oy + dy + 2, oz - sp, fence));
        emitted.push(...makeFillChunks(ox - sp, oy + dy + 2, oz + sp, ox + sp, oy + dy + 2, oz + sp, fence));
        emitted.push(...makeFillChunks(ox - sp, oy + dy + 2, oz - sp, ox - sp, oy + dy + 2, oz + sp, fence));
        emitted.push(...makeFillChunks(ox + sp, oy + dy + 2, oz - sp, ox + sp, oy + dy + 2, oz + sp, fence));
        emitted.push(`setblock ~${ox - sp} ~${oy + dy + 1} ~${oz - sp} ${lb}`);
        emitted.push(`setblock ~${ox + sp} ~${oy + dy + 1} ~${oz - sp} ${lb}`);
        emitted.push(`setblock ~${ox - sp} ~${oy + dy + 1} ~${oz + sp} ${lb}`);
        emitted.push(`setblock ~${ox + sp} ~${oy + dy + 1} ~${oz + sp} ${lb}`);
      }

      // Summit cabin, warm beacon ring & tall spire antenna
      emitted.push(...makeFillChunks(ox - 3, oy + d3, oz - 3, ox + 3, oy + d3 + 4, oz + 3, ab));
      emitted.push(...makeFillChunks(ox - 2, oy + d3 + 1, oz - 2, ox + 2, oy + d3 + 3, oz + 2, nb('glass')));
      emitted.push(...makeFillChunks(ox - 1, oy + d3 + 1, oz - 1, ox + 1, oy + d3 + 3, oz + 1, lb));
      emitted.push(...makeFillChunks(ox - 1, oy + d3 + 5, oz - 1, ox + 1, oy + d3 + 7, oz + 1, b));
      emitted.push(...makeFillChunks(ox, oy + d3 + 5, oz, ox, oy + ht, oz, fence));
      emitted.push(`setblock ~${ox} ~${oy + ht + 1} ~${oz} ${lb}`);
    },
    taperedSkyscraper(cx = 16, yb = 0, cz = 0, baseR = 14, height = 84, wallBlock = 'light_gray_concrete', glassBlock = 'light_blue_stained_glass', floors = 12) {
      const ox = ri(cx), oy = Math.max(0, ri(yb)), oz = ri(cz);
      const rad = Math.max(8, Math.min(20, ri(baseR)));
      const ht = Math.max(36, Math.min(126, ri(height)));
      const wb = nb(wallBlock);
      const gb = nb(glassBlock);
      const trim = nb('quartz_block');
      const mullion = nb('quartz_pillar');
      const spireBlk = nb('iron_block');
      const padBlk = nb('polished_andesite');
      const light = nb('sea_lantern');

      // Clean architectural stone plaza podium (dry, zero unrequested chests/furnaces/water!)
      emitted.push(...makeFillChunks(ox - rad - 3, oy, oz - rad - 3, ox + rad + 3, oy, oz + rad + 3, padBlk));
      emitted.push(...makeFillChunks(ox - rad - 1, oy, oz - rad - 1, ox + rad + 1, oy, oz + rad + 1, nb('smooth_quartz')));

      // True spiraling 27-tier Y-wing setback geometry of the Burj Khalifa (zero flying circular saucers!)
      const shaftTop = oy + Math.round(ht * 0.78);
      const wingAngles = [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3];
      emitVoxelMask(emitted, ox - rad, oy + 1, oz - rad, ox + rad, shaftTop, oz + rad, gb, (x, y, z) => {
        const dy = y - oy;
        if (dy % 5 === 0) return false;
        const frac = dy / Math.max(1, shaftTop - oy);
        const dx = x - ox, dz = z - oz;
        const coreR = Math.max(1.8, 3.6 - 1.5 * frac);
        if (dx * dx + dz * dz <= coreR * coreR) return false;
        for (let a = 0; a < 3; a++) {
          const ux = Math.cos(wingAngles[a]), uz = Math.sin(wingAngles[a]);
          const px = -uz, pz = ux;
          const proj = dx * ux + dz * uz;
          const perp = Math.abs(dx * px + dz * pz);
          // Spiraling Y setbacks: each wing steps back on a distinct vertical phase!
          const tier = Math.floor((frac * 24 + a * 0.85) / 3) / 8;
          const wingReach = Math.max(coreR + 0.5, rad * Math.max(0.14, 1.0 - tier * 0.88));
          const wingHalfW = Math.max(1.4, (rad * 0.25) * (1 - 0.55 * frac));
          if (proj >= 0 && proj <= wingReach && perp <= wingHalfW) {
            const onEndCap = (wingReach - proj) <= 1.2 || perp >= wingHalfW - 1.1;
            return onEndCap;
          }
        }
        return false;
      });

      // Aluminum vertical mullion ribs, central hexagonal elevator core, and horizontal spandrel rings
      emitVoxelMask(emitted, ox - rad, oy + 1, oz - rad, ox + rad, shaftTop, oz + rad, wb, (x, y, z) => {
        const dy = y - oy;
        const frac = dy / Math.max(1, shaftTop - oy);
        const dx = x - ox, dz = z - oz;
        const coreR = Math.max(1.8, 3.6 - 1.5 * frac);
        const dCore2 = dx * dx + dz * dz;
        if (dCore2 <= coreR * coreR && dCore2 >= Math.max(0, (coreR - 1.4) * (coreR - 1.4))) return true;
        if (dy % 5 !== 0) return false;
        for (let a = 0; a < 3; a++) {
          const ux = Math.cos(wingAngles[a]), uz = Math.sin(wingAngles[a]);
          const px = -uz, pz = ux;
          const proj = dx * ux + dz * uz;
          const perp = Math.abs(dx * px + dz * pz);
          const tier = Math.floor((frac * 24 + a * 0.85) / 3) / 8;
          const wingReach = Math.max(coreR + 0.5, rad * Math.max(0.14, 1.0 - tier * 0.88));
          const wingHalfW = Math.max(1.4, (rad * 0.25) * (1 - 0.55 * frac));
          if (proj >= 0 && proj <= wingReach + 0.4 && perp <= wingHalfW + 0.4) return true;
        }
        return false;
      });

      // Exterior quartz entrance portico canopy at ground level (no chests/furnaces)
      emitted.push(...makeFillChunks(ox - 3, oy + 1, oz - rad + 1, ox + 3, oy + 4, oz - 2, air));
      emitted.push(...makeFillChunks(ox - 3, oy + 4, oz - rad - 1, ox + 3, oy + 4, oz - rad + 2, trim));
      emitted.push(`setblock ~${ox} ~${oy + 4} ~${oz - rad} ${light}`);

      // Telescopic silver-steel upper pinnacle spire tapering into beacon needle
      const spireEnd = oy + Math.round(ht * 0.91);
      emitted.push(...makeFillChunks(ox - 2, shaftTop + 1, oz - 2, ox + 2, shaftTop + 4, oz + 2, mullion));
      emitted.push(...makeFillChunks(ox - 1, shaftTop + 5, oz - 1, ox + 1, spireEnd, oz + 1, spireBlk));
      emitted.push(...makeFillChunks(ox, spireEnd + 1, oz, ox, oy + ht - 1, oz, nb('iron_bars')));
      emitted.push(`setblock ~${ox} ~${oy + ht} ~${oz} ${light}`);
    },
    skybridgeTower(cx = 16, yb = 0, cz = 0, halfW = 14, halfD = 7, height = 74, wallBlock = 'white_concrete', glassBlock = 'light_blue_stained_glass') {
      const ox = ri(cx), oy = Math.max(0, ri(yb)), oz = ri(cz);
      const hw = Math.max(10, Math.min(20, ri(halfW)));
      const hd = Math.max(5, Math.min(10, ri(halfD)));
      const ht = Math.max(44, Math.min(96, ri(height)));
      const wb = nb(wallBlock);
      const gb = nb(glassBlock);
      const silver = nb('quartz_block');
      const spandrel = nb('light_gray_concrete');
      const light = nb('sea_lantern');
      const stonePad = nb('smooth_stone');
      const archStart = Math.round(ht * 0.56);
      const archTop = Math.round(ht * 0.89);

      // Flush dry stone & quartz architectural plaza podium at y=0
      emitted.push(...makeFillChunks(ox - hw - 4, oy, oz - hd - 4, ox + hw + 4, oy, oz + hd + 4, stonePad));
      emitted.push(...makeFillChunks(ox - hw - 2, oy, oz - hd - 2, ox + hw + 2, oy, oz + hd + 2, silver));

      // Sleek curved outer silver-white ribs + inner U-arch quartz framing (zero red blocks inside arch!)
      emitVoxelMask(emitted, ox - hw, oy + 1, oz - hd, ox + hw, oy + archTop - 1, oz + hd, wb, (x, y, z) => {
        const dy = y - oy;
        const frac = dy / ht;
        const curRx = Math.max(5.4, hw * (1 - 0.34 * Math.pow(frac, 1.08)));
        const curRz = Math.max(3.2, hd * (1 - 0.22 * frac));
        const dx = Math.abs(x - ox);
        const dz = Math.abs(z - oz);
        const ell = (dx / curRx) * (dx / curRx) + (dz / curRz) * (dz / curRz);
        if (ell > 1.0) return false;
        if (dy >= archStart) {
          const u = (dy - archStart) / Math.max(1, archTop - archStart);
          const archHalf = Math.max(2.0, curRx * 0.58 * Math.sqrt(u));
          if (dx <= archHalf) return false;
          // Frame the parabolic inner wall facing the cutout + outer silver shell cleanly
          return ell >= 0.52 || Math.abs(dx - archHalf) <= 1.3;
        }
        return (dx >= curRx - 2.3 && ell >= 0.56) || dy <= 1;
      });

      // Subtle metallic horizontal floor spandrels every 6 blocks below the arch
      emitVoxelMask(emitted, ox - hw, oy + 6, oz - hd, ox + hw, oy + archStart - 1, oz + hd, spandrel, (x, y, z) => {
        const dy = y - oy;
        if (dy % 6 !== 0) return false;
        const frac = dy / ht;
        const curRx = Math.max(5.4, hw * (1 - 0.34 * Math.pow(frac, 1.08)));
        const curRz = Math.max(3.2, hd * (1 - 0.22 * frac));
        const dx = Math.abs(x - ox);
        const dz = Math.abs(z - oz);
        const ell = (dx / curRx) * (dx / curRx) + (dz / curRz) * (dz / curRz);
        return ell <= 0.99 && ell >= 0.68 && dx < curRx - 2.1;
      });

      // Smooth reflective sky-blue curtain glass facade
      emitVoxelMask(emitted, ox - hw, oy + 2, oz - hd, ox + hw, oy + archStart - 1, oz + hd, gb, (x, y, z) => {
        const dy = y - oy;
        if (dy % 6 === 0) return false;
        const frac = dy / ht;
        const curRx = Math.max(5.4, hw * (1 - 0.34 * Math.pow(frac, 1.08)));
        const curRz = Math.max(3.2, hd * (1 - 0.22 * frac));
        const dx = Math.abs(x - ox);
        const dz = Math.abs(z - oz);
        const ell = (dx / curRx) * (dx / curRx) + (dz / curRz) * (dz / curRz);
        return ell <= 0.97 && ell >= 0.70 && dx < curRx - 2.1;
      });

      // Carve 100% open sky-view inverted parabolic U-arch with quartz arch trim lights at base
      for (let dy = archStart; dy < archTop; dy++) {
        const frac = dy / ht;
        const curRx = Math.max(5.4, hw * (1 - 0.34 * Math.pow(frac, 1.08)));
        const u = (dy - archStart) / Math.max(1, archTop - archStart);
        const archHalf = Math.max(1, Math.floor(curRx * 0.56 * Math.sqrt(u)));
        emitted.push(...makeFillChunks(ox - archHalf, oy + dy, oz - hd - 1, ox + archHalf, oy + dy, oz + hd + 1, air));
      }

      // Iconic sleek glazed skybridge deck & roof spanning the top twin tips
      const bridgeY = oy + archTop;
      const crownFrac = archTop / ht;
      const bRx = Math.max(6, Math.round(hw * (1 - 0.34 * Math.pow(crownFrac, 1.08))));
      const bRz = Math.max(2, Math.round(hd * 0.44));
      emitted.push(...makeFillChunks(ox - bRx, bridgeY, oz - bRz, ox + bRx, bridgeY, oz + bRz, silver));
      emitted.push(...makeFillChunks(ox - bRx, bridgeY + 1, oz - bRz, ox + bRx, bridgeY + 3, oz - bRz, gb));
      emitted.push(...makeFillChunks(ox - bRx, bridgeY + 1, oz + bRz, ox + bRx, bridgeY + 3, oz + bRz, gb));
      emitted.push(...makeFillChunks(ox - bRx, bridgeY + 4, oz - bRz, ox + bRx, Math.min(oy + ht, bridgeY + 4), oz + bRz, wb));
      for (let lx = ox - bRx + 2; lx <= ox + bRx - 2; lx += 3) {
        emitted.push(`setblock ~${lx} ~${bridgeY + 1} ~${oz} ${light}`);
      }

      // Clean dry interior slabs + spiral stair access (ZERO chests, ZERO furnaces, ZERO water!)
      const maxIntY = Math.max(oy + 8, oy + archStart - 5);
      for (let fy = oy + 6; fy < maxIntY; fy += 6) {
        const frac = (fy - oy) / ht;
        const iRx = Math.max(3, Math.round(hw * (1 - 0.34 * Math.pow(frac, 1.08))) - 3);
        const iRz = Math.max(2, Math.round(hd * (1 - 0.22 * frac)) - 2);
        emitted.push(...makeFillChunks(ox - iRx, fy, oz - iRz, ox + iRx, fy, oz + iRz, silver));
        emitted.push(`setblock ~${ox} ~${fy + 3} ~${oz} ${light}`);
      }
      helpers.spiralStairs(ox, oy + 1, oz, Math.max(6, maxIntY - (oy + 1)), 2, 'quartz_stairs', 'quartz_block');
      emitted.push(...makeFillChunks(ox - 2, oy + 1, oz - hd - 1, ox + 2, oy + 4, oz - hd + 3, air));
    },
    facadeWindows(x1, y1, z1, x2, y2, z2, step = 3, glassBlock = 'glass', frameBlock = 'stone_bricks') {
      const lx = Math.min(ri(x1), ri(x2)), hx = Math.max(ri(x1), ri(x2));
      const ly = Math.min(ri(y1), ri(y2)), hy = Math.max(ri(y1), ri(y2));
      const lz = Math.min(ri(z1), ri(z2)), hz = Math.max(ri(z1), ri(z2));
      const sp = Math.max(3, ri(step));
      const gb = nb(glassBlock);
      const fb = nb(frameBlock);
      for (let x = lx; x <= hx; x += sp) {
        for (let z = lz; z <= hz; z += sp) {
          emitted.push(`setblock ~${x} ~${ly} ~${z} ${fb}`);
          if (hy > ly) emitted.push(...makeFillChunks(x, ly + 1, z, x, hy, z, gb));
        }
      }
    },
    balcony(x1, y, z1, x2, z2, deckBlock = 'stone_brick_slab', railBlock = 'iron_bars') {
      const lx = Math.min(ri(x1), ri(x2)), hx = Math.max(ri(x1), ri(x2));
      const lz = Math.min(ri(z1), ri(z2)), hz = Math.max(ri(z1), ri(z2));
      const cy = ri(y);
      helpers.box(lx, cy, lz, hx, cy, hz, deckBlock);
      helpers.box(lx, cy + 1, lz, hx, cy + 1, lz, railBlock);
      helpers.box(lx, cy + 1, hz, hx, cy + 1, hz, railBlock);
      helpers.box(lx, cy + 1, lz, lx, cy + 1, hz, railBlock);
      helpers.box(hx, cy + 1, lz, hx, cy + 1, hz, railBlock);
    },
    chandelier(cx, ceilingY, cz, drop = 3, lightBlock = 'lantern') {
      const ox = ri(cx), oy = ri(ceilingY), oz = ri(cz);
      const d = Math.max(2, Math.min(8, ri(drop)));
      const rod = nb('iron_bars');
      const lb = nb(lightBlock);
      emitted.push(...makeFillChunks(ox, oy - d + 1, oz, ox, oy, oz, rod));
      emitted.push(`setblock ~${ox} ~${oy - d} ~${oz} ${lb}`);
      emitted.push(`setblock ~${ox + 1} ~${oy - d + 1} ~${oz} ${lb}`);
      emitted.push(`setblock ~${ox - 1} ~${oy - d + 1} ~${oz} ${lb}`);
      emitted.push(`setblock ~${ox} ~${oy - d + 1} ~${oz + 1} ${lb}`);
      emitted.push(`setblock ~${ox} ~${oy - d + 1} ~${oz - 1} ${lb}`);
    },
    gabledHouse(x1 = 4, yb = 0, z1 = -5, x2 = 16, z2 = 5, wallH = 6, wallBlock = 'oak_planks', roofBlock = 'dark_oak_planks', trimBlock = 'oak_log') {
      const lx = Math.min(ri(x1), ri(x2)), hx = Math.max(ri(x1), ri(x2));
      const lz = Math.min(ri(z1), ri(z2)), hz = Math.max(ri(z1), ri(z2));
      const oy = ri(yb);
      const wh = Math.max(4, Math.min(12, ri(wallH)));
      const lb = nb(trimBlock);
      helpers.box(lx - 1, oy - 1, lz - 1, hx + 1, oy - 1, hz + 1, 'cobblestone');
      helpers.hollowBox(lx, oy, lz, hx, oy + wh, hz, wallBlock);
      helpers.floor(lx + 1, oy, lz + 1, hx - 1, hz - 1, 'oak_planks');
      helpers.box(lx, oy, lz, lx, oy + wh, lz, lb);
      helpers.box(hx, oy, lz, hx, oy + wh, lz, lb);
      helpers.box(lx, oy, hz, lx, oy + wh, hz, lb);
      helpers.box(hx, oy, hz, hx, oy + wh, hz, lb);
      helpers.roofGable(lx - 1, oy + wh + 1, lz - 1, hx + 1, hz + 1, roofBlock);
      const midZ = Math.floor((lz + hz) / 2);
      helpers.door(lx, oy + 1, midZ, 2, 1);
      helpers.windows(lx + 2, oy + 2, lz, hx - 2, oy + 3, lz, 3, 'glass_pane');
      helpers.windows(lx + 2, oy + 2, hz, hx - 2, oy + 3, hz, 3, 'glass_pane');
      helpers.chandelier(Math.floor((lx + hx) / 2), oy + wh, midZ, 2, 'lantern');
      helpers.furnishRoom(lx + 1, oy + 1, lz + 1, hx - 1, hz - 1, 'bedroom');
    },
    voxelSculpt(lx, ly, lz, hx, hy, hz, block = 'stone', fn) {
      if (typeof fn !== 'function' || !allowBlock(block)) return;
      const x0 = Math.min(ri(lx), ri(hx)), x1 = Math.min(x0 + 63, Math.max(ri(lx), ri(hx)));
      const y0 = Math.min(ri(ly), ri(hy)), y1 = Math.min(y0 + 63, Math.max(ri(ly), ri(hy)));
      const z0 = Math.min(ri(lz), ri(hz)), z1 = Math.min(z0 + 63, Math.max(ri(lz), ri(hz)));
      emitVoxelMask(emitted, x0, y0, z0, x1, y1, z1, nb(block), (x, y, z) => !!fn(x, y, z));
    },
    suspensionBridge(x1 = 4, y = 0, z1 = -4, length = 56, width = 9, towerH = 26, deckBlock = 'stone_bricks', towerBlock = 'iron_block', cableBlock = 'gray_concrete') {
      const ox = ri(x1), oy = Math.max(0, ri(y)), oz = ri(z1);
      const len = Math.max(28, Math.min(110, ri(length)));
      const wid = Math.max(7, Math.min(15, ri(width)));
      const th = Math.max(14, Math.min(38, ri(towerH)));
      const lz = oz, hz = oz + wid - 1;
      const mz = Math.round((lz + hz) * 0.5);
      const ramp = 6;
      const deckY = oy + ramp;
      const p1x = ox + Math.round(len * 0.28);
      const p2x = ox + Math.round(len * 0.72);
      const roadBlk = nb('gray_concrete');
      const stripeBlk = nb('white_concrete');
      const walkBlk = nb('smooth_stone_slab');
      const girderBlk = nb('deepslate_bricks');
      const dk = nb(deckBlock), tb = nb(towerBlock), pierBlk = nb('polished_andesite'), cb = nb(cableBlock), rb = nb('iron_bars'), lt = nb('sea_lantern');

      // Monumental masonry end abutments & smooth multi-lane roadway approach ramps (paved asphalt + sidewalks + guardrails)
      emitted.push(...makeFillChunks(ox - 2, oy, lz - 1, ox + 1, deckY, hz + 1, dk));
      emitted.push(...makeFillChunks(ox + len - 1, oy, lz - 1, ox + len + 2, deckY, hz + 1, dk));
      for (let i = 0; i <= ramp; i++) {
        const ry = oy + i;
        emitted.push(...makeFillChunks(ox + i, ry - 1, lz, ox + i, ry - 1, hz, girderBlk));
        emitted.push(...makeFillChunks(ox + i, ry, lz, ox + i, ry, hz, roadBlk));
        emitted.push(`setblock ~${ox + i} ~${ry} ~${lz} ${walkBlk}`);
        emitted.push(`setblock ~${ox + i} ~${ry} ~${hz} ${walkBlk}`);
        emitted.push(`setblock ~${ox + i} ~${ry + 1} ~${lz} ${rb}`);
        emitted.push(`setblock ~${ox + i} ~${ry + 1} ~${hz} ${rb}`);
        emitted.push(...makeFillChunks(ox + len - i, ry - 1, lz, ox + len - i, ry - 1, hz, girderBlk));
        emitted.push(...makeFillChunks(ox + len - i, ry, lz, ox + len - i, ry, hz, roadBlk));
        emitted.push(`setblock ~${ox + len - i} ~${ry} ~${lz} ${walkBlk}`);
        emitted.push(`setblock ~${ox + len - i} ~${ry} ~${hz} ${walkBlk}`);
        emitted.push(`setblock ~${ox + len - i} ~${ry + 1} ~${lz} ${rb}`);
        emitted.push(`setblock ~${ox + len - i} ~${ry + 1} ~${hz} ${rb}`);
      }

      // Main suspended multi-lane deck, under-deck steel box truss girder, raised sidewalks & dashed lane markings
      emitted.push(...makeFillChunks(ox + ramp, deckY - 1, lz, ox + len - ramp, deckY - 1, hz, girderBlk));
      emitted.push(...makeFillChunks(ox + ramp, deckY, lz + 1, ox + len - ramp, deckY, hz - 1, roadBlk));
      emitted.push(...makeFillChunks(ox + ramp, deckY, lz, ox + len - ramp, deckY, lz + 1, walkBlk));
      emitted.push(...makeFillChunks(ox + ramp, deckY, hz - 1, ox + len - ramp, deckY, hz, walkBlk));
      for (let x = ox + ramp + 1; x <= ox + len - ramp - 1; x += 3) {
        emitted.push(`setblock ~${x} ~${deckY} ~${mz} ${stripeBlk}`);
      }
      emitted.push(...makeFillChunks(ox + ramp, deckY + 1, lz, ox + len - ramp, deckY + 1, lz, rb));
      emitted.push(...makeFillChunks(ox + ramp, deckY + 1, hz, ox + len - ramp, deckY + 1, hz, rb));

      // Twin monumental H-towers with stepped concrete caisson piers, 3 portal crossbeams & beacon spires
      for (const tx of [p1x, p2x]) {
        emitted.push(...makeFillChunks(tx - 2, oy, lz - 1, tx + 2, oy + 2, hz + 1, pierBlk));
        emitted.push(...makeFillChunks(tx - 1, oy + 3, lz, tx + 1, deckY + th, lz + 1, tb));
        emitted.push(...makeFillChunks(tx - 1, oy + 3, hz - 1, tx + 1, deckY + th, hz, tb));
        for (const frac of [0.34, 0.66, 0.94]) {
          const by = deckY + Math.round(th * frac);
          emitted.push(...makeFillChunks(tx, by, lz, tx, by + 1, hz, tb));
        }
        emitted.push(...makeFillChunks(tx, deckY + th + 1, lz, tx, deckY + th + 3, lz, rb));
        emitted.push(...makeFillChunks(tx, deckY + th + 1, hz, tx, deckY + th + 3, hz, rb));
        emitted.push(`setblock ~${tx} ~${deckY + th + 4} ~${lz} ${lt}`);
        emitted.push(`setblock ~${tx} ~${deckY + th + 4} ~${hz} ${lt}`);
      }

      // Smooth parabolic twin main cables, vertical steel hanger suspenders & tall highway streetlamps
      const midSpan = Math.max(4, p2x - p1x);
      const topY = deckY + th;
      for (let x = ox + ramp; x <= ox + len - ramp; x++) {
        let cy;
        if (x < p1x) {
          const u = (p1x - x) / Math.max(1, p1x - (ox + ramp));
          cy = Math.round(topY - (th - 1) * (u * u));
        } else if (x > p2x) {
          const u = (x - p2x) / Math.max(1, (ox + len - ramp) - p2x);
          cy = Math.round(topY - (th - 1) * (u * u));
        } else {
          const u = ((x - p1x) / midSpan) * 2 - 1;
          cy = Math.round((deckY + 3) + (th - 3) * (u * u));
        }
        emitted.push(`setblock ~${x} ~${cy} ~${lz} ${cb}`);
        emitted.push(`setblock ~${x} ~${cy} ~${hz} ${cb}`);
        if (cy + 1 <= topY) {
          emitted.push(`setblock ~${x} ~${Math.min(topY, cy)} ~${lz} ${cb}`);
        }
        if (x % 3 === 0 && cy > deckY + 2) {
          emitted.push(...makeFillChunks(x, deckY + 2, lz, x, cy - 1, lz, rb));
          emitted.push(...makeFillChunks(x, deckY + 2, hz, x, cy - 1, hz, rb));
        }
        if (x % 6 === 0) {
          emitted.push(...makeFillChunks(x, deckY + 2, lz, x, deckY + 3, lz, rb));
          emitted.push(...makeFillChunks(x, deckY + 2, hz, x, deckY + 3, hz, rb));
          emitted.push(`setblock ~${x} ~${deckY + 4} ~${lz} ${lt}`);
          emitted.push(`setblock ~${x} ~${deckY + 4} ~${hz} ${lt}`);
        }
      }
    },
    archBridge(x1 = 4, y = 0, z1 = -4, length = 44, width = 9, archH = 12, deckBlock = 'stone_bricks', archBlock = 'deepslate_bricks', railBlock = 'stone_brick_wall') {
      const ox = ri(x1), oy = Math.max(0, ri(y)), oz = ri(z1);
      const len = Math.max(22, Math.min(92, ri(length)));
      const wid = Math.max(7, Math.min(15, ri(width)));
      const ah = Math.max(6, Math.min(22, ri(archH)));
      const deckY = oy + ah + 2;
      const lz = oz, hz = oz + wid - 1;
      const mz = Math.round((lz + hz) * 0.5);
      const dk = nb(deckBlock), roadBlk = nb('gray_concrete'), stripeBlk = nb('white_concrete'), walkBlk = nb('smooth_stone_slab'), ab = nb(archBlock), rb = nb(railBlock), lt = nb('lantern');

      // Solid masonry stone abutments + paved roadway + sidewalks + stone parapets
      emitted.push(...makeFillChunks(ox, oy, lz - 1, ox + 3, deckY, hz + 1, ab));
      emitted.push(...makeFillChunks(ox + len - 3, oy, lz - 1, ox + len, deckY, hz + 1, ab));
      emitted.push(...makeFillChunks(ox, deckY - 1, lz, ox + len, deckY - 1, hz, dk));
      emitted.push(...makeFillChunks(ox, deckY, lz + 1, ox + len, deckY, hz - 1, roadBlk));
      emitted.push(...makeFillChunks(ox, deckY, lz, ox + len, deckY, lz + 1, walkBlk));
      emitted.push(...makeFillChunks(ox, deckY, hz - 1, ox + len, deckY, hz, walkBlk));
      for (let x = ox + 2; x <= ox + len - 2; x += 3) {
        emitted.push(`setblock ~${x} ~${deckY} ~${mz} ${stripeBlk}`);
      }
      emitted.push(...makeFillChunks(ox, deckY + 1, lz, ox + len, deckY + 1, lz, rb));
      emitted.push(...makeFillChunks(ox, deckY + 1, hz, ox + len, deckY + 1, hz, rb));

      // Double-ribbed parabolic masonry arch + rhythmic vertical spandrel columns + warm streetlamps
      const sx = ox + 3, ex = ox + len - 3;
      const half = Math.max(4, (ex - sx) * 0.5);
      const mx = (sx + ex) * 0.5;
      for (let x = sx; x <= ex; x++) {
        const u = (x - mx) / half;
        const ay = Math.max(oy, Math.round(oy + ah * (1 - u * u)));
        emitted.push(...makeFillChunks(x, ay, lz, x, Math.min(deckY - 1, ay + 1), lz + 1, ab));
        emitted.push(...makeFillChunks(x, ay, hz - 1, x, Math.min(deckY - 1, ay + 1), hz, ab));
        emitted.push(...makeFillChunks(x, ay, lz + 2, x, ay, hz - 2, dk));
        if (x % 3 === 0 && ay < deckY - 1) {
          emitted.push(...makeFillChunks(x, ay + 1, lz, x, deckY - 2, lz, ab));
          emitted.push(...makeFillChunks(x, ay + 1, hz, x, deckY - 2, hz, ab));
        }
        if (x % 6 === 0) {
          emitted.push(...makeFillChunks(x, deckY + 2, lz, x, deckY + 3, lz, rb));
          emitted.push(...makeFillChunks(x, deckY + 2, hz, x, deckY + 3, hz, rb));
          emitted.push(`setblock ~${x} ~${deckY + 4} ~${lz} ${lt}`);
          emitted.push(`setblock ~${x} ~${deckY + 4} ~${hz} ${lt}`);
        }
      }
    },
    heartSculpture(cx = 16, yb = 0, cz = 0, scale = 12, outerBlock = 'red_concrete', chamberBlock = 'pink_concrete', vesselBlock = 'blue_concrete') {
      const ox = ri(cx), oy = ri(yb), oz = ri(cz);
      const rad = Math.max(6, Math.min(18, ri(scale)));
      const ob = nb(outerBlock), ch = nb(chamberBlock), vb = nb(vesselBlock), base = nb('quartz_block'), lt = nb('sea_lantern');
      emitted.push(...makeFillChunks(ox - Math.ceil(rad * 0.9), oy - 1, oz - Math.ceil(rad * 0.7), ox + Math.ceil(rad * 0.9), oy, oz + Math.ceil(rad * 0.7), nb('polished_andesite')));
      emitted.push(...makeFillChunks(ox - Math.ceil(rad * 0.75), oy + 1, oz - Math.ceil(rad * 0.55), ox + Math.ceil(rad * 0.75), oy + 1, oz + Math.ceil(rad * 0.55), base));
      emitted.push(`setblock ~${ox - Math.ceil(rad * 0.75)} ~${oy + 2} ~${oz - Math.ceil(rad * 0.55)} ${lt}`);
      emitted.push(`setblock ~${ox + Math.ceil(rad * 0.75)} ~${oy + 2} ~${oz - Math.ceil(rad * 0.55)} ${lt}`);
      emitted.push(`setblock ~${ox - Math.ceil(rad * 0.75)} ~${oy + 2} ~${oz + Math.ceil(rad * 0.55)} ${lt}`);
      emitted.push(`setblock ~${ox + Math.ceil(rad * 0.75)} ~${oy + 2} ~${oz + Math.ceil(rad * 0.55)} ${lt}`);
      const yBase = oy + 2;
      const cy = yBase + Math.round(rad * 0.95);
      const yTop = cy + Math.round(rad * 1.25);
      const rx = Math.ceil(rad * 1.25), rz = Math.ceil(rad * 0.8);
      emitVoxelMask(emitted, ox - rx, yBase, oz - rz, ox + rx, yTop, oz + rz, ob, (x, y, z) => {
        const nx = (x - ox) / rad, ny = (y - cy) / rad, nz = (z - oz) / rad;
        const a = nx * nx + 2.25 * nz * nz + ny * ny - 1;
        return (a * a * a - nx * nx * ny * ny * ny - 0.1125 * nz * nz * ny * ny * ny) <= 0;
      });
      helpers.cylinder(ox - Math.max(2, Math.round(rad * 0.18)), yTop - 2, oz, 2, Math.max(4, Math.round(rad * 0.4)), ch, false);
      helpers.cylinder(ox + Math.max(2, Math.round(rad * 0.25)), yTop - 3, oz, 2, Math.max(4, Math.round(rad * 0.35)), vb, false);
    },
    medievalCastle(cx = 22, yb = 0, cz = 0, halfW = 16, wallH = 12, keepH = 26, wallBlock = 'stone_bricks', accentBlock = 'deepslate_bricks', roofBlock = 'dark_oak_planks') {
      const ox = ri(cx), oy = Math.max(0, ri(yb)), oz = ri(cz);
      const hw = Math.max(10, Math.min(24, ri(halfW)));
      const wh = Math.max(8, Math.min(18, ri(wallH)));
      const kh = Math.max(wh + 8, Math.min(38, ri(keepH)));
      const wb = nb(wallBlock), ab = nb(accentBlock), rb = nb(roofBlock);
      const cob = nb('cobblestone'), sm = nb('smooth_stone'), gl = nb('cyan_stained_glass'), lt = nb('lantern'), ib = nb('iron_bars'), logB = nb('dark_oak_log');
      // Grounded stone courtyard plinth at y = 0 (ZERO water/moat unless requested)
      emitted.push(...makeFillChunks(ox - hw - 3, oy - 1, oz - hw - 3, ox + hw + 3, oy, oz + hw + 3, cob));
      emitted.push(...makeFillChunks(ox - hw + 2, oy, oz - hw + 2, ox + hw - 2, oy, oz + hw - 2, sm));
      // Thick 2-block curtain walls + hollow walkway + battlements + merlons
      emitted.push(...makeFillChunks(ox - hw, oy + 1, oz - hw, ox + hw, oy + wh, oz - hw + 1, wb));
      emitted.push(...makeFillChunks(ox - hw, oy + 1, oz + hw - 1, ox + hw, oy + wh, oz + hw, wb));
      emitted.push(...makeFillChunks(ox - hw, oy + 1, oz - hw, ox - hw + 1, oy + wh, oz + hw, wb));
      emitted.push(...makeFillChunks(ox + hw - 1, oy + 1, oz - hw, ox + hw, oy + wh, oz + hw, wb));
      for (let i = -hw; i <= hw; i += 2) {
        emitted.push(`setblock ~${ox + i} ~${oy + wh + 1} ~${oz - hw} ${ab}`);
        emitted.push(`setblock ~${ox + i} ~${oy + wh + 1} ~${oz + hw} ${ab}`);
        emitted.push(`setblock ~${ox - hw} ~${oy + wh + 1} ~${oz + i} ${ab}`);
        emitted.push(`setblock ~${ox + hw} ~${oy + wh + 1} ~${oz + i} ${ab}`);
      }
      // Front arched gatehouse + portcullis (facing -X toward player)
      const gx = ox - hw;
      emitted.push(...makeFillChunks(gx - 2, oy + 1, oz - 5, gx + 2, oy + wh + 5, oz - 3, ab));
      emitted.push(...makeFillChunks(gx - 2, oy + 1, oz + 3, gx + 2, oy + wh + 5, oz + 5, ab));
      emitted.push(...makeFillChunks(gx - 2, oy + 6, oz - 5, gx + 2, oy + wh + 5, oz + 5, wb));
      emitted.push(...makeFillChunks(gx - 2, oy + 1, oz - 2, gx + 2, oy + 5, oz + 2, air));
      emitted.push(...makeFillChunks(gx, oy + 4, oz - 2, gx, oy + 5, oz + 2, ib));
      emitted.push(`setblock ~${gx - 2} ~${oy + 5} ~${oz - 3} ${lt}`);
      emitted.push(`setblock ~${gx - 2} ~${oy + 5} ~${oz + 3} ${lt}`);
      // 4 majestic corner turrets with conical roofs + lanterns
      const turH = wh + 7;
      for (const [tx, tz] of [[ox - hw, oz - hw], [ox + hw, oz - hw], [ox - hw, oz + hw], [ox + hw, oz + hw]]) {
        helpers.tower(tx, oy, tz, 4, turH, wb, rb);
        emitted.push(`setblock ~${tx} ~${oy + turH + 7} ~${tz} ${lt}`);
      }
      // Central grand Keep with arched windows, multiple floors & clean spiralStairs headroom
      const kw = Math.max(6, Math.round(hw * 0.42));
      emitted.push(...makeFillChunks(ox - kw, oy + 1, oz - kw, ox + kw, oy + kh, oz + kw, wb));
      emitted.push(...makeFillChunks(ox - kw + 1, oy + 1, oz - kw + 1, ox + kw - 1, oy + kh - 1, oz + kw - 1, air));
      emitted.push(...makeFillChunks(ox - kw, oy + 1, oz - kw, ox - kw, oy + kh, oz - kw, ab));
      emitted.push(...makeFillChunks(ox + kw, oy + 1, oz - kw, ox + kw, oy + kh, oz - kw, ab));
      emitted.push(...makeFillChunks(ox - kw, oy + 1, oz + kw, ox - kw, oy + kh, oz + kw, ab));
      emitted.push(...makeFillChunks(ox + kw, oy + 1, oz + kw, ox + kw, oy + kh, oz + kw, ab));
      // Keep entrance archway facing front courtyard
      emitted.push(...makeFillChunks(ox - kw, oy + 1, oz - 1, ox - kw, oy + 4, oz + 1, air));
      for (let fy = oy + 6; fy < oy + kh - 3; fy += 6) {
        emitted.push(...makeFillChunks(ox - kw + 1, fy, oz - kw + 1, ox + kw - 1, fy, oz + kw - 1, logB));
        emitted.push(...makeFillChunks(ox - kw, fy + 2, oz - 1, ox - kw, fy + 4, oz + 1, gl));
        emitted.push(...makeFillChunks(ox + kw, fy + 2, oz - 1, ox + kw, fy + 4, oz + 1, gl));
        emitted.push(...makeFillChunks(ox - 1, fy + 2, oz - kw, ox + 1, fy + 4, oz - kw, gl));
        emitted.push(...makeFillChunks(ox - 1, fy + 2, oz + kw, ox + 1, fy + 4, oz + kw, gl));
      }
      helpers.spiralStairs(ox, oy + 1, oz, kh - 2, 2, 'stone_brick_stairs', 'stone_bricks');
      for (let b = -kw; b <= kw; b += 2) {
        emitted.push(`setblock ~${ox + b} ~${oy + kh + 1} ~${oz - kw} ${ab}`);
        emitted.push(`setblock ~${ox + b} ~${oy + kh + 1} ~${oz + kw} ${ab}`);
        emitted.push(`setblock ~${ox - kw} ~${oy + kh + 1} ~${oz + b} ${ab}`);
        emitted.push(`setblock ~${ox + kw} ~${oy + kh + 1} ~${oz + b} ${ab}`);
      }
      helpers.cone(ox, oy + kh + 1, oz, Math.max(4, kw - 1), Math.max(5, Math.round(kw * 0.85)), rb, false);
      if (allowFurniture) helpers.furnishRoom(ox - kw + 2, oy + 1, oz - kw + 2, ox + kw - 2, oz + kw - 2, 'throne');
    },
    redstoneEscalator(x = 6, yb = 0, z = 0, height = 8, dir = '+x', stairBlock = 'quartz_stairs') {
      const ox = ri(x), oy = Math.max(0, ri(yb)), oz = ri(z);
      const steps = Math.max(4, Math.min(20, ri(height)));
      const d = String(dir || '+x').toLowerCase().trim();
      const dx = d === '-x' || d === 'west' ? -1 : 1;
      const facingUp = dx > 0 ? 'east' : 'west';
      const facingDown = dx > 0 ? 'west' : 'east';
      const sbRaw = String(stairBlock || 'quartz_stairs').replace(/\[[^\]]*\]/g, '').trim() || 'quartz_stairs';
      const upSt = nb(`${sbRaw}[facing=${facingUp},half=bottom]`);
      const dnSt = nb(`${sbRaw}[facing=${facingDown},half=bottom]`);
      const qz = nb('smooth_quartz'), gr = nb('gray_concrete'), lamp = nb('sea_lantern'), gl = nb('light_blue_stained_glass');
      emitted.push(...makeFillChunks(ox - 2, oy - 1, oz - 3, ox + dx * (steps + 3), oy - 1, oz + 3, gr));
      for (let i = 0; i < steps; i++) {
        const px = ox + dx * i, py = oy + i;
        emitted.push(...makeFillChunks(px, oy, oz - 2, px, py - 1, oz + 2, gr));
        // Balustrades + glass handrails
        emitted.push(`setblock ~${px} ~${py + 1} ~${oz - 2} ${qz}`);
        emitted.push(`setblock ~${px} ~${py + 2} ~${oz - 2} ${gl}`);
        emitted.push(`setblock ~${px} ~${py + 1} ~${oz} ${qz}`);
        emitted.push(`setblock ~${px} ~${py + 1} ~${oz + 2} ${qz}`);
        emitted.push(`setblock ~${px} ~${py + 2} ~${oz + 2} ${gl}`);
        // Dual tracks (Up + Down) + Redstone drive bus underneath
        emitted.push(...makeFillChunks(px, py + 1, oz - 1, px, py + 4, oz - 1, air));
        emitted.push(...makeFillChunks(px, py + 1, oz + 1, px, py + 4, oz + 1, air));
        emitted.push(`setblock ~${px} ~${py} ~${oz - 1} ${upSt}`);
        emitted.push(`setblock ~${px} ~${py} ~${oz + 1} ${dnSt}`);
        if (i > 0 && i % 2 === 0) helpers.placeRepeater(px, Math.max(oy, py - 1), oz, facingUp, 2);
        else emitted.push(`setblock ~${px} ~${Math.max(oy, py - 1)} ~${oz} ${nb('redstone_wire')}`);
        if (i % 3 === 0) {
          emitted.push(`setblock ~${px} ~${py + 1} ~${oz - 2} ${lamp}`);
          emitted.push(`setblock ~${px} ~${py + 1} ~${oz + 2} ${lamp}`);
        }
      }
      helpers.placeObserver(ox, oy, oz, facingUp);
      helpers.placeButton(ox - dx, oy + 1, oz - 2, 'up', 'floor');
      helpers.placePiston(ox + dx * steps, oy + steps - 1, oz, facingUp, true);
    },
    tntLauncher(x = 6, yb = 0, z = 0, dir = '+x', block = 'obsidian') {
      const ox = ri(x), oy = Math.max(0, ri(yb)), oz = ri(z);
      const len = 9;
      const obs = nb(block), slab = nb('smooth_stone_slab'), wire = nb('redstone_wire'), blkR = nb('redstone_block');
      emitted.push(...makeFillChunks(ox - 1, oy - 1, oz - 3, ox + len + 1, oy - 1, oz + 3, nb('polished_andesite')));
      // Obsidian launch channel walls & floor
      emitted.push(...makeFillChunks(ox, oy, oz - 1, ox + len - 1, oy + 1, oz + 1, obs));
      emitted.push(...makeFillChunks(ox + 1, oy + 1, oz, ox + len - 1, oy + 1, oz, air));
      emitted.push(`setblock ~${ox + len} ~${oy + 1} ~${oz} ${slab}`);
      // Flanking repeater delay timer track + redstone dust + propellant dispensers + trigger button
      for (let i = 1; i <= len - 2; i++) {
        if (i <= 5) helpers.placeRepeater(ox + i, oy + 1, oz + 2, 'east', 4);
        else emitted.push(`setblock ~${ox + i} ~${oy + 1} ~${oz + 2} ${wire}`);
        emitted.push(`setblock ~${ox + i} ~${oy + 2} ~${oz - 1} ${wire}`);
      }
      helpers.cmd(`setblock ~${ox + len - 1} ~${oy + 2} ~${oz + 1} ${nb('dispenser[facing=west]')}`);
      helpers.cmd(`setblock ~${ox + 2} ~${oy + 2} ~${oz} ${nb('tnt')}`);
      helpers.cmd(`setblock ~${ox + 4} ~${oy + 2} ~${oz} ${nb('tnt')}`);
      emitted.push(`setblock ~${ox} ~${oy + 2} ~${oz} ${blkR}`);
      helpers.placeButton(ox - 1, oy + 1, oz, 'west', 'wall');
      helpers.sign(ox + 1, oy + 1, oz - 2, 'TNT Launcher', '4-Tick Delay', 'Press Button', 'FIRE');
    }
  };
  helpers.voxel_sculpt = helpers.voxelSculpt;
  helpers.sculpt = helpers.voxelSculpt;
  helpers.medieval_castle = helpers.medievalCastle;
  helpers.castle = helpers.medievalCastle;
  helpers.redstone_escalator = helpers.redstoneEscalator;
  helpers.escalator = helpers.redstoneEscalator;
  helpers.tnt_launcher = helpers.tntLauncher;
  helpers.tntCannon = helpers.tntLauncher;
  helpers.tnt_cannon = helpers.tntLauncher;
  helpers.suspension_bridge = helpers.suspensionBridge;
  helpers.arch_bridge = helpers.archBridge;
  helpers.heart_sculpture = helpers.heartSculpture;
  helpers.anatomicalHeart = helpers.heartSculpture;
  helpers.anatomical_heart = helpers.heartSculpture;
  helpers.redstone_elevator = helpers.redstoneElevator;
  helpers.flying_machine_elevator = helpers.flyingMachineElevator;
  helpers.pistonElevator = helpers.flyingMachineElevator;
  helpers.piston_elevator = helpers.flyingMachineElevator;
  helpers.elevator = helpers.flyingMachineElevator;
  helpers.place_observer = helpers.placeObserver;
  helpers.place_piston = helpers.placePiston;
  helpers.place_repeater = helpers.placeRepeater;
  helpers.place_comparator = helpers.placeComparator;
  helpers.place_button = helpers.placeButton;
  helpers.place_lever = helpers.placeLever;
  helpers.furnish_room = allowFurniture ? helpers.furnishRoom : () => {};
  if (!allowFurniture) helpers.furnishRoom = () => {};
  helpers.spiral_stairs = helpers.spiralStairs;
  helpers.parabolic_lattice_tower = helpers.parabolicLatticeTower;
  helpers.tapered_skyscraper = helpers.taperedSkyscraper;
  helpers.skybridge_tower = helpers.skybridgeTower;
  helpers.facade_windows = helpers.facadeWindows;
  helpers.gabled_house = helpers.gabledHouse;
  helpers.fill = helpers.box;
  helpers.setblock = helpers.set;
  helpers.setBlock = helpers.set;
  helpers.block = helpers.set;
  helpers.clearArea = helpers.clear;
  helpers.cube = helpers.box;
  helpers.rect = helpers.box;
  helpers.platform = helpers.floor;
  helpers.hollow_box = helpers.hollowBox;
  helpers.roof_gable = helpers.roofGable;
  helpers.roof_hip = helpers.roofHip;
  helpers.rail_transit = helpers.railTransit;
  helpers.column = (x, yb, z, h = 6, block = 'stone_bricks') => {
    helpers.box(x, yb, z, x, ri(yb) + Math.max(1, ri(h)) - 1, z, block);
  };
  helpers.pillar = helpers.column;
  helpers.window = helpers.windows;
  helpers.lantern = (x, y, z, block = 'sea_lantern') => {
    helpers.set(x, y, z, block);
  };
  helpers.light = helpers.lantern;
  helpers.torch = (x, y, z) => helpers.set(x, y, z, 'torch');
  helpers.fence = (x1, y, z1, x2, z2, block = 'oak_fence') => {
    helpers.box(x1, y, z1, x2, y, z2, block);
  };
  helpers.pool = (x1, y, z1, x2, z2, depth = 2) => {
    const lx = Math.min(ri(x1), ri(x2)), hx = Math.max(ri(x1), ri(x2));
    const lz = Math.min(ri(z1), ri(z2)), hz = Math.max(ri(z1), ri(z2));
    const ly = ri(y) - Math.max(1, ri(depth)) + 1;
    const hy = ri(y);
    helpers.box(lx, ly - 1, lz, hx, hy, hz, 'stone_bricks');
    if (hx - lx >= 2 && hz - lz >= 2) {
      helpers.box(lx + 1, ly, lz + 1, hx - 1, hy, hz - 1, 'water');
    }
  };
  if (!allowElevator) {
    helpers.redstoneElevator = () => {};
    helpers.redstone_elevator = () => {};
    helpers.flyingMachineElevator = () => {};
    helpers.flying_machine_elevator = () => {};
    helpers.pistonElevator = () => {};
    helpers.piston_elevator = () => {};
    helpers.elevator = () => {};
  }
  if (!allowRail) {
    helpers.railTransit = () => {};
    helpers.rail_transit = () => {};
  }
  if (!allowWater) {
    helpers.pool = () => {};
    helpers.fountain = () => {};
  }
  if (isAdditivePass) {
    helpers.clear = () => {};
    helpers.clearArea = () => {};
  }

  let vmErrMsg = '';
  const makeSandbox = () => Object.assign(Object.create(null), helpers, {
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    console: { log() {}, warn() {}, error() {}, info() {} }
  });
  try {
    vm.runInNewContext(code, makeSandbox(), { timeout: 2200 });
  } catch (err) {
    vmErrMsg = (err && err.message) || 'Blueprint runtime error';
    // Truncated JS SyntaxError auto-recovery: iteratively trim incomplete trailing lines & balance open brackets
    if (emitted.length === 0 && (err instanceof SyntaxError || /unexpected end|unterminated|unexpected token/i.test(vmErrMsg))) {
      const codeLines = code.replace(/\r\n/g, '\n').split('\n');
      const maxTrim = Math.min(18, Math.max(0, codeLines.length - 1));
      for (let trim = 0; trim <= maxTrim; trim++) {
        const sliced = codeLines.slice(0, codeLines.length - trim).join('\n').trim();
        if (!sliced) break;
        const balanced = autoBalanceJsBrackets(sliced);
        if (trim === 0 && balanced === code) continue;
        emitted.length = 0;
        try {
          vm.runInNewContext(balanced, makeSandbox(), { timeout: 2200 });
          if (emitted.length > 0) {
            const recovered = validateCommands(emitted.join('\n'), edition, mcVersion);
            if (recovered.valid.length) {
              recovered.rejected.push({ command: 'briefmc_partial', reason: `Recovered from truncated blueprint (${vmErrMsg})` });
              return recovered;
            }
          }
        } catch (recErr) {
          if (emitted.length > 0) {
            const recovered = validateCommands(emitted.join('\n'), edition, mcVersion);
            if (recovered.valid.length) {
              recovered.rejected.push({ command: 'briefmc_partial', reason: `Recovered from truncated blueprint (${(recErr && recErr.message) || vmErrMsg})` });
              return recovered;
            }
          }
        }
      }
    }
    if (emitted.length > 0) {
      const partial = validateCommands(emitted.join('\n'), edition, mcVersion);
      if (partial.valid.length) {
        partial.rejected.push({ command: 'briefmc_partial', reason: vmErrMsg });
        return partial;
      }
    }
    const fallbackAll = validateCommands(txt, edition, mcVersion);
    if (fallbackAll.valid.length) return fallbackAll;
    return { valid: [], rejected: [{ command: 'briefmc', reason: vmErrMsg }] };
  }

  const res = validateCommands(emitted.join('\n'), edition, mcVersion);
  if (!res.valid.length) {
    const rawFallback = validateCommands(txt, edition, mcVersion);
    if (rawFallback.valid.length) return rawFallback;
  }
  return res;
}

function validateCommands(rawText, edition = 'java', mcVersion = '26.4') {
  const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
  const verInfo = parseMcVersion(mcVersion);
  const valid = [];
  const rejected = [];

  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line || line.startsWith('```') || line.startsWith('#') || line.startsWith('//')) continue;
    line = line.replace(/^\s*(?:\d+[.)]|[-*•])\s+/, '').trim();
    if (line.startsWith('/')) line = line.slice(1).trim();
    if (!line) continue;

    const spaceIdx = line.search(/\s/);
    const first = (spaceIdx === -1 ? line : line.slice(0, spaceIdx)).toLowerCase();

    if (first === 'kill') {
      const targetOk = /^kill\s+@e\[[^\]]*type=(?:minecraft:)?(?:minecart|item)\b[^\]]*\]/i.test(line);
      if (!targetOk) {
        rejected.push({ command: line, reason: 'kill only allowed for @e[type=minecart] or @e[type=item]' });
        continue;
      }
    } else if (!ALLOWED_CMDS.has(first)) {
      rejected.push({ command: line, reason: 'Disallowed command: ' + first });
      continue;
    }

    line = sanitizeCommandForEdition(line, edition, verInfo);

    if (first === 'fill') {
      const m = line.match(/^fill\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(.+)$/i);
      if (m) {
        const a = [m[1], m[2], m[3]];
        const b = [m[4], m[5], m[6]];
        const sameRel = [0, 1, 2].every((i) => a[i].startsWith('~') === b[i].startsWith('~'));
        if (sameRel) {
          const n = (s) => (s === '~' ? 0 : parseInt(s.replace(/^~/, ''), 10));
          const x1 = n(a[0]), y1 = n(a[1]), z1 = n(a[2]);
          const x2 = n(b[0]), y2 = n(b[1]), z2 = n(b[2]);
          const vol = (Math.abs(x1 - x2) + 1) * (Math.abs(y1 - y2) + 1) * (Math.abs(z1 - z2) + 1);
          if (vol > 32768 && a[0].startsWith('~')) {
            for (const sub of makeFillChunks(x1, y1, z1, x2, y2, z2, m[7].trim())) {
              valid.push(sub);
              if (valid.length >= MAX_COMMANDS) break;
            }
            if (valid.length >= MAX_COMMANDS) break;
            continue;
          }
        }
      }
    }

    valid.push(line);
    if (valid.length >= MAX_COMMANDS) break;
  }

  return { valid, rejected, edition };
}

function normalizeBuildTypos(txt) {
  return String(txt || '')
    .replace(/\b(?:buidl|bilud|buil|biuld|buld)\b/gi, 'build')
    .replace(/\b(?:creeate|craete|creat)\b/gi, 'create')
    .replace(/\b(?:replcate|repliacte|repicate)\b/gi, 'replicate')
    .replace(/\b(?:effile|eiffle|effiel|efiel|eifel)\b/gi, 'Eiffel')
    .replace(/\b(?:brj|burj)\b/gi, 'Burj')
    .replace(/\b(?:kalifa|khalefa|khaliffa|klifa)\b/gi, 'Khalifa')
    .replace(/\b(?:kingdum|kindom|kingdome)\b/gi, 'Kingdom')
    .replace(/\b(?:faisaliya|faisalia|faisaliyah)\b/gi, 'Faisaliah')
    .replace(/\b(?:piramid|pyramyd|pyrmid)\b/gi, 'Pyramid')
    .replace(/\b(?:medival|medevial|mideval)\b/gi, 'medieval')
    .replace(/\b(?:castel|cassle|catsle)\b/gi, 'Castle')
    .replace(/\b(?:brige|bridg|birdge)\b/gi, 'Bridge')
    .replace(/\b(?:redston|redstne|redtsone)\b/gi, 'redstone')
    .replace(/\b(?:elvator|elavator|elevtor|elevater)\b/gi, 'elevator')
    .replace(/\b(?:esclator|escelator|escilator)\b/gi, 'escalator')
    .replace(/\b(?:lanucher|launcer|lancher|luancher)\b/gi, 'launcher')
    .replace(/\b(?:frnitre|furnitre|furneture|furnitur)\b/gi, 'furniture')
    .replace(/\b(?:airplaine|airoplane|aeroplane)\b/gi, 'Airplane')
    .replace(/\beiffel\s+tower\b/gi, 'Eiffel Tower')
    .replace(/\bkingdom\s+tower\b/gi, 'Kingdom Tower');
}

function extractBuildSubject(prompt) {
  let s = String(prompt || '')
    .replace(/https?:\/\/[^\s<>)"'`]+/gi, ' ')
    .replace(/\bwww\.[^\s<>)"'`]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || /^\/?(?:connect|wsserver|fill|setblock|summon|clone|execute|function)\b/i.test(s)) return '';
  // First remove launcher, new-world, photo-meta & conversational filler clauses anywhere in the prompt
  s = s
    .replace(/\b(?:open|launch|start|use|pair|with|via|on)\s+(?:the\s+)?(?:official|vanilla|curs(?:e|er|or)\s*forge|lunar(?:\s+client)?|modrinth(?:\s+app)?|prism(?:\s*launcher)?|dawn|feather(?:\s+launcher)?|badlion(?:\s+client)?|multi\s*mc|at\s*launcher|tlauncher|minecraft(?:\s+(?:java|bedrock|pocket))?)\s*(?:launcher|client|edition|profile|library|called|named)?(?:\s+["']?[A-Za-z0-9 _-]{2,20}["']?)?\b/gi, ' ')
    .replace(/\b(?:i\s+)?(?:opened|created|made|started)\s+(?:a\s+)?new\s+(?:flat\s+|creative\s+|survival\s+)?world\b[^.!;?\n]*/gi, ' ')
    .replace(/\b(?:in|into|inside)\s+(?:a\s+|my\s+)?new\s+(?:flat\s+|creative\s+|survival\s+)?world(?:\s+(?:called|named)\s+["']?[A-Za-z0-9 _-]{2,28}["']?)?\b/gi, ' ')
    .replace(/\bworld\s+(?:called|named)\s+["']?[A-Za-z0-9 _-]{2,28}["']?/gi, ' ')
    .replace(/\bhere(?:'s|\s+is|\s+are)\s+(?:what\s+)?(?:a\s+|an\s+|the\s+|my\s+|some\s+)?(?:attached\s+|reference\s+)?(?:photo|photos|picture|pictures|image|images|pic|pics|screenshot|screenshots)(?:\s+of)?\b/gi, ' ')
    .replace(/\b(?:from|of|in|like|based\s+on|matching)\s+(?:this|that|the|my|these|those)?\s*(?:attached\s+|reference\s+)?(?:photo|photos|picture|pictures|image|images|pic|pics|screenshot|screenshots)\b/gi, ' ')
    .replace(/\b(?:attached|uploaded|reference)\s+(?:reference\s+)?(?:photo|photos|picture|pictures|image|images|pic|pics|screenshot|screenshots)\b/gi, ' ')
    .replace(/\b(?:faithfully|accurately|exactly)(?:\s+in\s+minecraft)?\b/gi, ' ')
    .replace(/\b(?:if\s+you\s+want(?:\s+to\s+put)?|make\s+sure(?:\s+that)?|you\s+know\s+what|i\s+told\s+you|please|can\s+you|could\s+you|right\s+now|asap)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Locate the primary build-verb clause (avoiding false matches like "make sure" / "make it")
  const buildClause = s.match(/\b(?:build|create|construct|design|replicate|recreate|generate|spawn|erect|make(?!\s+(?:sure|it|them|this|that\s+it)))\s+(?:me\s+)?(?:(?:an?\s+)?(?:exact\s+)?(?:replica|model|version|copy)\s+of\s+)?(?:this\s+|that\s+|these\s+|those\s+|a\s+|an\s+|the\s+)?(.+)/i);
  if (buildClause && buildClause[1]) {
    s = buildClause[1].trim();
  } else {
    s = s.replace(/^(?:(?:or\s+)?you\s+know\s+what|hey\s+brief|ok(?:ay)?|alright|great|awesome|cool|nice|well|so|and|then|now|it'?s?\s+better(?:\s+as\s+well)?)[,.;:!\s]*/gi, '');
  }

  // Stop before trailing purpose/for/photo-meta clauses so we get ONLY the crisp build subject
  const splitIdx = s.search(/\b(?:with|featuring|including|only|using|that\s+has|which\s+has|here\s+(?:is|are|'s)|to\s+(?:see|test|check|show|try|learn|teach|help|compare|preview|make)|so\s+(?:that|i|we|kids|they)|because|just\s+to|in\s+order\s+to|and\s+(?:then|put|add|make|place|see|check|test|show)|for\s+(?!ever\b)[a-z0-9]+|right\s+(?:here|now)|in\s+minecraft|on\s+(?:curs(?:e|er|or)\s*forge|lunar|modrinth|prism|dawn))\b|[,.;!?]/i);
  if (splitIdx > 2) {
    s = s.slice(0, splitIdx).trim();
  }

  s = s
    .replace(/\b(?:game|model|shape|shaped|photo|photos|picture|pictures|image|images|pic|pics|screenshot|screenshots|attachment|attached|here\s+is|here|great|recreate|now|please|pleas|plz|uhm+|umm+|uh|hmm|try|again|ruined|ruin|broken|wrong|bad|ugly|fix|redo|retry|its|it's|same|one\s+more)\b/gi, '')
    .replace(/\bfor\s+me\b/gi, '')
    .replace(/^(?:this|that|these|those|the|an|a|me|it|in|minecraft)(?:\s+|$)/gi, '')
    .replace(/^[\s,.;:!?]*(?:(?:and|then|a|an|the|for\s+me|to|put|this|that|in|minecraft)\s+)+/gi, '')
    .replace(/[\s,.;:!?]+(?:now|please|pleas|plz|for\s+me|right\s+now|in\s+minecraft|again)$/gi, '')
    .replace(/^[\s,.;:!?]+|[\s,.;:!?]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  s = normalizeBuildTypos(s);
  if (!s || s.length < 2 || /^(?:photo|photos|picture|pictures|image|images|pic|pics|screenshot|screenshots|file|attachment|this|that|it|one|something|anything|stuff|thing|model|replica|build|structure|object|shape|design|minecraft|try|again|ruined|broken|wrong|bad|ugly|uhm+|umm+)$/i.test(s)) return '';
  return s.split(' ').slice(0, 6).join(' ');
}

const MC_SEARCH_STOP = new Set(['with', 'from', 'that', 'this', 'build', 'minecraft', 'game', 'city', 'world', 'structure', 'model', 'create', 'make', 'for', 'now', 'the', 'and', 'replica']);
const GENERIC_ARCH_WORDS = new Set(['tower', 'building', 'house', 'home', 'castle', 'bridge', 'station', 'center', 'centre', 'palace', 'hotel', 'mall', 'city', 'street', 'park', 'museum', 'stadium', 'school', 'mosque', 'church', 'temple', 'modern', 'large', 'giant', 'tall', 'mini', 'real', 'replica', 'metro', 'train', 'rail']);
const DOC_SCAN_IMG_RE = /\b(?:archive|document|historic|pdf|page|scan|letter|report|memorandum|diagram|chart|coat_of_arms|flag|seal|signature|icon|stub|placeholder|sprite)\b|\.(?:svg|tiff?|gif)(?:$|\?)/i;
const BAD_WEB_RESULT_RE = /\b(?:coffee\s*machine|espresso|cappuccino|latte|x-?ray|radiograph|mri\s*scan|ct\s*scan|skeleton|skull|anatomy|dentist|film|movie|novel|trailer|lyrics|recipe|redstone_building|san\s*francisco|thyssenkrupp|mansionglobal|bdcnetwork|haute.?residence|amazon\.com|ebay\.com|walmart\.com|aliexpress|etsy\.com|pinterest\.com)\b/i;

function fuzzyTokenMatch(haystackStr, kw) {
  const low = String(haystackStr || '').toLowerCase();
  const k = String(kw || '').toLowerCase();
  if (!low || !k) return false;
  if (low.includes(k)) return true;
  if (k.length < 5) return false;
  const maxD = k.length >= 6 ? 2 : 1;
  const tokens = low.split(/[^a-z0-9]+/).filter((t) => Math.abs(t.length - k.length) <= maxD);
  for (const t of tokens) {
    const dp = Array.from({ length: t.length + 1 }, (_, i) => i);
    for (let j = 1; j <= k.length; j++) {
      let prev = dp[0];
      dp[0] = j;
      for (let i = 1; i <= t.length; i++) {
        const cur = dp[i];
        dp[i] = t[i - 1] === k[j - 1] ? prev : 1 + Math.min(prev, dp[i], dp[i - 1]);
        prev = cur;
      }
    }
    if (dp[t.length] <= maxD) return true;
  }
  return false;
}

function summarizeMinecraftBuild(prompt, voxels, commands, research) {
  const subj = extractBuildSubject(prompt) || (research && research.query) || 'Custom Structure';
  const list = Array.isArray(commands) ? commands : [];
  const data = (voxels && Array.isArray(voxels.data)) ? voxels.data : [];
  const totalBlkCount = (voxels && Number(voxels.totalBlocks)) || data.length;
  const palette = (voxels && Array.isArray(voxels.palette)) ? voxels.palette : [];
  const spanX = data.length ? Math.max(1, (voxels.maxX - voxels.minX + 1)) : 0;
  const spanY = data.length ? Math.max(1, (voxels.maxY - voxels.minY + 1)) : 0;
  const spanZ = data.length ? Math.max(1, (voxels.maxZ - voxels.minZ + 1)) : 0;
  const topBlocks = palette.slice(0, 5).map((b) => String(b).replace(/^minecraft:/, '').replace(/_/g, ' '));
  const srcCount = (research && Array.isArray(research.sources)) ? research.sources.length : 0;
  const imgCount = (research && Array.isArray(research.images)) ? research.images.length : 0;
  const parts = [`Built ${subj} (${totalBlkCount.toLocaleString()} blocks across ${list.length} commands${spanX ? `, ${spanX}×${spanY}×${spanZ} size` : ''})`];
  if (topBlocks.length) parts[0] += ` using ${topBlocks.join(', ')}`;
  parts[0] += '.';
  if (srcCount || imgCount) parts.push(`Studied ${srcCount} web source(s) and ${imgCount} reference photo(s).`);
  return parts.join(' ');
}

async function researchBuildSubject(prompt, signal, effort = 'medium', opts = {}) {
  const subject = (opts && opts.directQuery) ? String(opts.directQuery).trim() : extractBuildSubject(prompt);
  if (!subject) return null;

  const ef = String(effort || 'medium').toLowerCase();
  const hasUserPhotos = Number(opts && opts.userImageCount) > 0;
  const maxPhotos = hasUserPhotos ? (ef === 'low' ? 1 : 2) : (ef === 'low' ? 2 : (ef === 'medium' ? 2 : (ef === 'high' ? 3 : 4)));
  const runDeepInteriorQuery = (ef === 'high' || ef === 'extra' || ef === 'ultra');
  const keywords = subject.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !MC_SEARCH_STOP.has(w));
  const distinctiveKeywords = keywords.filter((w) => !GENERIC_ARCH_WORDS.has(w));
  const promptLower = String(prompt || '').toLowerCase();

  const isBioEducational = /\b(heart|organ|organs|anatomy|anatomical|medical|biology|body|brain|lungs?|liver|kidney|stomach|skeleton|skull|spine|ribcage|cell|dna|human\s+body|science\s+game)\b/i.test(promptLower);
  const isMinecraftContraption = /\b(redstone|piston|sticky\s*piston|slime\s*block|honey\s*block|observer|comparator|repeater|hopper|dispenser|dropper|flying\s*machine|elevator|escalator|lift|bubble\s*column|mob\s*farm|iron\s*farm|xp\s*farm|item\s*sorter|auto\s*smelter|piston\s*door|jeb\s*door|tnt\s*(?:cannon|launcher)|cannon|launcher|secret\s*door|vending\s*machine)\b/i.test(promptLower);
  const isNonArchSubject = isBioEducational || isMinecraftContraption || /\b(bridge|airplane|plane|jet|helicopter|ship|boat|car|truck|train|tank|rocket|spaceship|dragon|statue|robot|guitar|piano|tree|animal|dinosaur)\b/i.test(promptLower);

  const isRelevantText = (txt) => {
    const low = String(txt || '').toLowerCase();
    if (!low) return false;
    if (isMinecraftContraption && !/\b(?:minecraft|redstone|piston|observer|repeater|comparator|hopper|slime|honey|mcpe|java|bedrock|contraption|tutorial|schematic)\b/.test(low)) {
      return false;
    }
    // Block medical scans, appliances, movies, shops unless the user's own prompt asked for them
    const badHit = low.match(BAD_WEB_RESULT_RE);
    if (badHit) {
      const term = badHit[0].toLowerCase();
      if (!(isBioEducational && /^(?:anatomy|skeleton|skull)$/.test(term)) && !promptLower.includes(term)) {
        return false;
      }
    }
    if (distinctiveKeywords.length > 0) {
      const need = distinctiveKeywords.length >= 3 ? Math.ceil(distinctiveKeywords.length * 0.75) : distinctiveKeywords.length;
      const hits = distinctiveKeywords.filter((k) => fuzzyTokenMatch(low, k)).length;
      return hits >= need;
    }
    if (!keywords.length) return true;
    return keywords.some((k) => fuzzyTokenMatch(low, k));
  };

  const sources = [];
  const seenUrls = new Set();
  const domainCounts = new Map();
  const pushSource = (src, relevanceCheckText = '') => {
    if (!src || !src.url || seenUrls.has(src.url)) return;
    let dom = String(src.domain || '').toLowerCase().replace(/^www\./, '');
    if (!dom) {
      try { dom = new URL(src.url).hostname.replace(/^www\./, '').toLowerCase(); } catch (_) {}
    }
    if (!dom) return;
    const cap = dom.includes('wikipedia.org') ? 1 : 2;
    const cnt = domainCounts.get(dom) || 0;
    if (cnt >= cap) return;
    if (!isRelevantText(relevanceCheckText || `${src.title || ''} ${src.url}`)) return;
    seenUrls.add(src.url);
    domainCounts.set(dom, cnt + 1);
    sources.push({
      title: String(src.title || subject).replace(/\s+/g, ' ').trim().slice(0, 72),
      url: src.url,
      domain: dom
    });
  };
  const summarySnippets = [];
  const howToSnippets = [];
  const imgUrls = [];
  const seenImgs = new Set();
  const pushImg = (u, metaText = '') => {
    const s = String(u || '').trim();
    if (!/^https?:\/\//i.test(s) || seenImgs.has(s) || DOC_SCAN_IMG_RE.test(s)) return;
    const combinedMeta = `${metaText} ${s}`;
    if (!isRelevantText(combinedMeta)) return;
    seenImgs.add(s);
    imgUrls.push(s);
  };

  const fetchJsonQuick = async (url) => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 5000);
    const onAbort = () => ac.abort();
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await fetch(url, {
        signal: ac.signal,
        headers: { 'User-Agent': 'BriefBuilder/2.4.2 (https://github.com/albrhe1466-dotcom/Brief)' }
      });
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      return null;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  };

  try {
    // Task A: Non-Wikipedia multi-site web search FIRST (strictly title+snippet relevant, NO unfiltered extraImages!)
    const archWebTask = (async () => {
      const qA = isBioEducational
        ? `"${subject}" 3d model anatomy diagram`
        : (isMinecraftContraption
          ? `"${subject}" minecraft redstone tutorial schematic blocks`
          : (isNonArchSubject ? `"${subject}" 3d model design exterior` : `"${subject}" architecture building design`));
      const results = await runLiveWebSearch(qA, 6, { includeImages: false }).catch(() => []);
      for (const item of (Array.isArray(results) ? results : [])) {
        if (!item) continue;
        const txt = `${item.title || ''} ${item.snippet || ''} ${item.url || ''}`;
        if (!isRelevantText(txt)) continue;
        if (item.title || item.snippet) {
          summarySnippets.push(`${item.title || subject}: ${String(item.snippet || '').slice(0, 300)}`);
        }
        if (item.url) pushSource({ title: item.title || subject, url: item.url, domain: item.domain || '' }, txt);
        if (item.image) pushImg(item.image, txt);
      }
    })();

    // Task B: Minecraft how-to-build tutorial & block palette live search (strictly relevant, NO unfiltered extraImages!)
    const tutorialTask = (async () => {
      const results = await runLiveWebSearch(`"${subject}" minecraft build tutorial`, 5, { includeImages: false }).catch(() => []);
      for (const item of (Array.isArray(results) ? results : [])) {
        if (!item) continue;
        const txt = `${item.title || ''} ${item.snippet || ''} ${item.url || ''}`;
        if (!isRelevantText(txt)) continue;
        if (item.title || item.snippet) {
          const line = `${item.title || subject}: ${String(item.snippet || '').slice(0, 280)}`;
          if (/minecraft|tutorial|build|block|palette|guide/i.test(line)) howToSnippets.push(line);
          else summarySnippets.push(line);
        }
        if (item.url) pushSource({ title: item.title || subject, url: item.url, domain: item.domain || '' }, txt);
        if (item.image) pushImg(item.image, txt);
      }
    })();

    // Task C: Bing Images strict metadata verification (`t` title + `purl` + `murl`) for exterior + side facade angles
    const fetchBingImgAngle = async (qStr) => {
      try {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 4500);
        const onAbort = () => ac.abort();
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        try {
          const bRes = await fetch('https://www.bing.com/images/search?q=' + encodeURIComponent(qStr) + '&first=1', {
            signal: ac.signal,
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36' }
          });
          if (!bRes || !bRes.ok) return;
          const html = await bRes.text();
          const mAttrRe = /\bm="(\{[^"]*?murl[^"]*?\})"/gi;
          let mm;
          while ((mm = mAttrRe.exec(html)) !== null && imgUrls.length < 8) {
            try {
              const rawJson = mm[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'");
              const meta = JSON.parse(rawJson);
              if (meta && meta.murl) {
                pushImg(meta.murl, `${meta.t || ''} ${meta.purl || ''}`);
              }
            } catch (_) {}
          }
        } finally {
          clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
        }
      } catch (_) {}
    };
    const bingImgTask = (async () => {
      const qImg1 = isBioEducational
        ? `"${subject}" 3d anatomical structure`
        : (isMinecraftContraption
          ? `"${subject}" minecraft redstone build`
          : (isNonArchSubject ? `"${subject}" 3d exterior photo` : `"${subject}" architecture building exterior photo`));
      const qImg2 = isBioEducational
        ? `"${subject}" anatomy diagram 3d`
        : (isMinecraftContraption
          ? `"${subject}" minecraft tutorial blocks`
          : (isNonArchSubject ? `"${subject}" side view 3d` : `"${subject}" side view facade building`));
      await fetchBingImgAngle(qImg1);
      if (ef !== 'low' && imgUrls.length < maxPhotos + 2) {
        await fetchBingImgAngle(qImg2);
      }
    })();

    // Task D (High/Extra/Ultra): Deeper interior / transit / redstone web query
    const deepTask = runDeepInteriorQuery
      ? (async () => {
          const isRed = /\b(elevator|redstone|piston|rail|metro|train|farm|door|gate)\b/i.test(prompt);
          const q2 = isRed ? `"${subject}" stations map minecraft redstone` : `"${subject}" interior design floorplan`;
          const res2 = await runLiveWebSearch(q2, 4, { includeImages: false }).catch(() => []);
          for (const item of (Array.isArray(res2) ? res2 : [])) {
            if (!item) continue;
            const txt = `${item.title || ''} ${item.snippet || ''} ${item.url || ''}`;
            if (!isRelevantText(txt)) continue;
            if (item.title || item.snippet) {
              howToSnippets.push(`${item.title || subject}: ${String(item.snippet || '').slice(0, 260)}`);
            }
            if (item.url) pushSource({ title: item.title || subject, url: item.url, domain: item.domain || '' }, txt);
            if (item.image) pushImg(item.image, txt);
          }
        })()
      : Promise.resolve();

    // Task E: At most 1 strictly relevant Wikipedia entry as supplemental factual background (SKIPPED on Minecraft contraptions!)
    const wikiTask = isMinecraftContraption ? Promise.resolve() : (async () => {
      const wUrl = 'https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=' +
        encodeURIComponent(subject) +
        '&gsrlimit=3&prop=extracts|pageimages|info&exintro=1&explaintext=1&exchars=460&piprop=thumbnail&pithumbsize=640&inprop=url&format=json';
      const wJson = await fetchJsonQuick(wUrl);
      const pages = Object.values((wJson && wJson.query && wJson.query.pages) || {});
      pages.sort((a, b) => (a.index || 99) - (b.index || 99));
      for (const p of pages) {
        const txt = `${p.title || ''} ${p.extract || ''}`;
        if (!isRelevantText(txt)) continue;
        if (p.extract) {
          summarySnippets.push(`${p.title || subject}: ${String(p.extract).replace(/\s+/g, ' ').trim().slice(0, 420)}`);
        }
        if (p.fullurl) {
          pushSource({ title: p.title || subject, url: p.fullurl, domain: 'en.wikipedia.org' }, txt);
        }
        if (p.thumbnail && p.thumbnail.source) pushImg(p.thumbnail.source, txt);
        break;
      }
    })();

    await Promise.all([archWebTask, tutorialTask, bingImgTask, deepTask, wikiTask]);

    // Task F: Strictly title-verified Wikimedia Commons fallback ONLY for real-world non-Redstone architecture/subjects!
    if (!isMinecraftContraption && imgUrls.length < maxPhotos && !(signal && signal.aborted)) {
      const cUrl = 'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=' +
        encodeURIComponent(subject) + '&gsrlimit=6&prop=imageinfo&iiprop=url&iiurlwidth=640&format=json';
      const cJson = await fetchJsonQuick(cUrl);
      const pages = Object.values((cJson && cJson.query && cJson.query.pages) || {});
      for (const p of pages) {
        const title = String(p.title || '');
        if (DOC_SCAN_IMG_RE.test(title)) continue;
        const info = Array.isArray(p.imageinfo) ? p.imageinfo[0] : null;
        const thumb = info && (info.thumburl || info.url);
        if (thumb && /\.(?:jpe?g|png|webp)/i.test(thumb)) pushImg(thumb, title);
      }
    }

    const images = [];
    for (const imgUrl of imgUrls.slice(0, 10)) {
      if (images.length >= maxPhotos || (signal && signal.aborted)) break;
      try {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 4500);
        const onAbort = () => ac.abort();
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        let resp;
        try {
          resp = await fetch(imgUrl, {
            signal: ac.signal,
            headers: { 'User-Agent': 'BriefBuilder/2.4.2 (https://github.com/albrhe1466-dotcom/Brief)' }
          });
        } finally {
          clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
        }
        if (!resp || !resp.ok) continue;
        const ct = String(resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (!/^image\/(?:jpeg|jpg|png|webp)$/.test(ct)) continue;
        const ab = await resp.arrayBuffer();
        if (!ab || ab.byteLength < 6000 || ab.byteLength > 1500000) continue;
        const mimeType = ct === 'image/jpg' ? 'image/jpeg' : ct;
        images.push({
          mimeType,
          data: Buffer.from(ab).toString('base64'),
          url: imgUrl
        });
      } catch (_) {}
    }

    // Prefer non-Wikipedia sources at the front of the list
    sources.sort((a, b) => (a.domain.includes('wikipedia') ? 1 : 0) - (b.domain.includes('wikipedia') ? 1 : 0));

    return {
      query: subject,
      fromPhotoSample: !!(opts && opts.fromPhotoSample),
      summary: summarySnippets.join('\n').slice(0, 1600),
      howToBuild: howToSnippets.join('\n').slice(0, 1400),
      sources: sources.slice(0, 6),
      images,
      photoPreviews: images.map((im) => ({
        url: im.url,
        dataUrl: `data:${im.mimeType};base64,${im.data}`
      }))
    };
  } catch (_) {
    return null;
  }
}

async function readBuilderSharedLinks(rawText, signal) {
  const txt = String(rawText || '');
  const urls = [];
  const seen = new Set();
  const re = /(?:^|[\s([{"'])((?:https?:\/\/|www\.)[^\s<>)"'`]+[^\s<>)"'`.,;!?]|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|org|net|io|ai|dev|app|gg|tv|me|co|edu|gov|be|uk|sa)(?:\/[^\s<>)"'`]*[^\s<>)"'`.,;!?])?)/gi;
  let m;
  while ((m = re.exec(txt)) !== null && urls.length < 4) {
    const startIdx = m.index + (m[0].length - m[1].length);
    if (startIdx > 0 && txt[startIdx - 1] === '@') continue;
    let u = m[1];
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    if (/^https?:\/\/(?:127\.0\.0\.1|localhost|0\.0\.0\.0)\b/i.test(u)) continue;
    if (!seen.has(u)) { seen.add(u); urls.push(u); }
  }
  if (!urls.length) return { urls: [], sources: [], notesText: '', images: [], photoPreviews: [] };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const readOne = async (u) => {
    let dom = '';
    try { dom = new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch (_) { dom = u; }
    const direct = await fetchWebPageText(u, 12000).catch(() => null);
    if (direct && direct.visited && direct.content && direct.content.length >= 30) {
      return {
        url: u,
        domain: direct.domain || dom,
        title: direct.title || dom,
        content: direct.content,
        images: Array.isArray(direct.images) ? direct.images : [],
        visited: true
      };
    }
    const hits = await runLiveWebSearch(u, 3, { includeImages: false }).catch(() => []);
    if (Array.isArray(hits) && hits.length) {
      return {
        url: u,
        domain: dom,
        title: (hits[0] && hits[0].title) || dom,
        content: hits.map((h) => `${h.title || ''}: ${h.snippet || ''}`).join(' ').trim(),
        images: [],
        visited: true
      };
    }
    return direct && direct.title ? { url: u, domain: dom, title: direct.title, content: `Shared URL: ${u} (${direct.title})`, images: Array.isArray(direct.images) ? direct.images : [], visited: true } : null;
  };

  if (signal && signal.aborted) return { urls, sources: [], notesText: '', images: [], photoPreviews: [] };
  const pages = await Promise.race([
    Promise.all(urls.map(readOne)),
    sleep(14000).then(() => [])
  ]).catch(() => []);
  const valid = (Array.isArray(pages) ? pages : []).filter((p) => p && p.visited && p.content);
  const sources = valid.map((p) => ({ title: p.title || p.domain || p.url, url: p.url, domain: p.domain, visited: true }));

  const imgCandidates = [];
  for (const p of valid) {
    for (const imU of (Array.isArray(p.images) ? p.images : [])) {
      if (imU && !imgCandidates.includes(imU)) imgCandidates.push(imU);
      if (imgCandidates.length >= 6) break;
    }
  }
  const images = [];
  for (const imgUrl of imgCandidates) {
    if (images.length >= 4 || (signal && signal.aborted)) break;
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 4000);
      let resp;
      try {
        resp = await fetch(imgUrl, { signal: ac.signal, headers: { 'User-Agent': 'BriefBuilder/2.4.8 (https://github.com/albrhe1466-dotcom/Brief)' } });
      } finally { clearTimeout(timer); }
      if (!resp || !resp.ok) continue;
      const ct = String(resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!/^image\/(?:jpeg|jpg|png|webp)$/.test(ct)) continue;
      const ab = await resp.arrayBuffer();
      if (!ab || ab.byteLength < 4000 || ab.byteLength > 1500000) continue;
      images.push({ mimeType: ct === 'image/jpg' ? 'image/jpeg' : ct, data: Buffer.from(ab).toString('base64'), url: imgUrl });
    } catch (_) {}
  }

  const notesText = valid.length
    ? '[USER SHARED LINK(S) — STUDY EVERY STEP, BLOCK, DIMENSION & MECHANISM BELOW LIKE A HUMAN READING A TUTORIAL]:\n' +
      valid.map((p, i) => `${i + 1}. ${p.title || p.url} (${p.url})\n${p.content.slice(0, 9000)}`).join('\n\n')
    : '';
  return {
    urls,
    sources,
    notesText,
    images,
    photoPreviews: images.map((im) => ({ url: im.url, dataUrl: `data:${im.mimeType};base64,${im.data}` }))
  };
}

function buildMinecraftSystemPrompt(edition, mcVersion = '1.21.4') {
  const ed = String(edition || 'java').toLowerCase();
  const isJava = ed === 'java';
  const verInfo = parseMcVersion(mcVersion);
  const syntaxRules = isJava
    ? [
      `Target Version: Minecraft Java Edition ${verInfo.raw || '26.4 / 1.21.x'} (${verInfo.family}).`,
      'Use clean block names compatible with this version.'
    ].join('\n')
    : [
      'Target Edition: Minecraft Bedrock / Pocket Edition (1.21+).',
      'Use Bedrock 1.21+ block names: stone, smooth_stone, minecraft:stone_bricks, minecraft:oak_planks, redstone_block, glass, sea_lantern, glowstone, soul_sand, magma, redstone_lamp, stone_button, oak_fence_gate, bookshelf, chest, crafting_table, furnace, red_carpet, minecraft:standing_sign ["ground_sign_direction"=4], minecraft:golden_rail ["rail_direction"=1,"rail_data_bit"=true].'
    ].join('\n');

  return [
    'You are Brief Builder (Master 3D Voxel & Redstone Architect) for Minecraft.',
    syntaxRules,
    'REQUIRED OUTPUT FORMAT: Output ONE fenced ```briefmc JavaScript blueprint block (no prose outside!) using these exact built-in 3D helpers (all coordinates relative to player ~0 ~0 ~0; start nearby around X=+5..+14, Y=0 ground level):',
    '- clear(x1,y1,z1, x2,y2,z2) | box(x1,y1,z1, x2,y2,z2, block) | wall(...) | floor(x1,y,z1, x2,z2, block)',
    '- hollowBox(x1,y1,z1, x2,y2,z2, block)   // hollowed walls + floor + ceiling',
    '- set(x,y,z, block) | line(x1,y1,z1, x2,y2,z2, block) | pillars(x1,z1, x2,z2, yBot,yTop, step, block) | column(x,yBot,z, h, block)',
    '- dome(cx,cy,cz, r, block, hollow) | sphere(cx,cy,cz, r, block, hollow) | cylinder(cx,yBot,cz, r, h, block, hollow)',
    '- cone(cx,yBot,cz, r, h, block, hollow) | ellipsoid(cx,cy,cz, rx,ry,rz, block, hollow) | torus(cx,cy,cz, majorR, minorR, block)',
    '- circle(cx,y,cz, r, block, filled) | ring(cx,y,cz, r, block) | pyramid(cx,yBot,cz, halfBase, block)',
    '- roofGable(x1,y,z1, x2,z2, block) | roofHip(x1,y,z1, x2,z2, block) | arch(cx,yBot,cz, w, h, axis, block)',
    '- stairs(x1,y1,z1, count, dir, block) | spiralStairs(cx,yBot,cz, h, r, block, coreBlock) | tower(cx,yBot,cz, r, h, wallBlock, roofBlock)',
    '- windows(x1,y1,z1, x2,y2,z2, step, block) | facadeWindows(x1,y1,z1, x2,y2,z2, step, glassBlock, frameBlock) | balcony(x1,y,z1, x2,z2, deckBlock, railBlock)',
    '- door(x,y,z, h, w) | chandelier(cx,ceilingY,cz, drop, lightBlock) | furnishRoom(x1,y,z1, x2,z2, "living"|"bedroom"|"library"|"throne"|"lobby")',
    '- redstoneElevator(x,yBot,z, floors, floorH, wallBlock, glassBlock) // Soul Sand UP + Magma DOWN bubble-column water elevator',
    '- flyingMachineElevator(x,yBot,z, height, cabinBlock) // REAL working 2-way Observer + Sticky Piston + Honey/Slime flying-machine elevator (zero unrequested building wrapper)',
    '- redstoneEscalator(x,yBot,z, height, dir, stairBlock) // Dual ascending/descending escalator with glass balustrades, sea_lantern trim & under-step repeater/observer bus',
    '- tntLauncher(x,yBot,z, dir, block) // Working Minecraft TNT cannon with obsidian barrel, slab muzzle, 4-tick repeater delay line, dispenser & launch button',
    '- placeObserver(x,y,z, "up"|"down"|"north"|"south"|"east"|"west") | placePiston(x,y,z, facing, sticky) | placeRepeater(x,y,z, facing, delay) | placeComparator(x,y,z, facing, mode) | placeButton(x,y,z, facing, face) | placeLever(x,y,z, facing, face)',
    '- parabolicLatticeTower(cx,yBot,cz, baseHalf, height, block, accentBlock, lightBlock) // Authentic Eiffel Tower curved 4-leg arches, observation decks & spire',
    '- taperedSkyscraper(cx,yBot,cz, baseR, height, wallBlock, glassBlock, floors) // Authentic Burj Khalifa Y-wing spiraling setback tower + lobby + spire',
    '- skybridgeTower(cx,yBot,cz, halfW, halfD, height, wallBlock, glassBlock) // Authentic Kingdom Centre / parabolic skybridge arch tower + reflective blue/silver facade + skybridge + lobby',
    '- medievalCastle(cx,yBot,cz, halfW, wallH, keepH, wallBlock, accentBlock, roofBlock) // Grand authentic stone-brick fortress with 4 corner turrets, conical roofs, gatehouse portcullis, battlement walls & keep',
    '- gabledHouse(x1,yBot,z1, x2,z2, wallH, wallBlock, roofBlock, trimBlock) // Complete house — ONLY use when user asks for a house/cabin/cottage!',
    '- suspensionBridge(x1,yBot,z1, length, width, towerH, deckBlock, towerBlock, cableBlock) // Anchored piers, approach ramps, twin H-towers, parabolic cables & suspenders',
    '- archBridge(x1,yBot,z1, length, width, archH, deckBlock, archBlock, railBlock) // Anchored stone abutments, smooth parabolic arch, spandrels, roadway & lanterns',
    '- heartSculpture(cx,yBot,cz, scale, outerBlock, chamberBlock, vesselBlock) // High-craft 3D sculptural/anatomical heart on museum pedestal with vessels (great for anatomy/medical learning!)',
    '- voxelSculpt(lx,ly,lz, hx,hy,hz, block, (x,y,z) => bool) // General 3D implicit voxel sculptor for ANY custom curved shape, vehicle, statue, or organ!',
    '- fountain(cx,yBot,cz, r) | tree(x,yBot,z, h) | bridge(x1,y,z1, x2,z2, deck, rail) | road(x1,y,z1, x2,z2, block) | sign(x,y,z, l1,l2,l3,l4)',
    '- railTransit({ startX, y, z, length, stations, tunnelGlass, bedBlock, wallBlock, glassBlock, lampBlock }) // ONLY use when user explicitly asks for a railway/train/metro/minecart track!',
    '',
    'MASTER ARCHITECTURAL RULES (CRITICAL — NEVER VIOLATE):',
    '1. NEVER call `railTransit` or spawn minecarts/rails unless the user explicitly asked for a railway, train, metro, transit, or track!',
    '2. ALWAYS anchor foundations solidly on the ground (`y = -1` foundation pad, `y = 0` ground floor). NEVER leave disconnected parts floating in the air or giant unintended gaps!',
    '3. ONLY add `redstoneElevator(...)` when the user EXPLICITLY asks for an elevator or lift! For normal enclosed multi-floor buildings, use `spiralStairs` / `stairs` inside rooms — NEVER add boxes, slabs, or walls around open lattice monuments (like the Eiffel Tower)!',
    '4. For piston/observer/slime/honey/realistic Redstone elevators, use `flyingMachineElevator(...)` plus `placeObserver`/`placePiston`/`placeRepeater`; use `redstoneElevator(...)` ONLY when a water bubble-column elevator fits.',
    '5. When real-world reference photos or web notes are attached, study the true silhouette, proportions, arches, setbacks, and color palette and replicate them faithfully at high craft. NEVER use require, process, or fetch.',
    '6. NEVER flip or invert towers/buildings upside-down (`y = 0` is always the ground base; towers taper upward toward the sky!).',
    '7. When `skybridgeTower`, `parabolicLatticeTower`, or `taperedSkyscraper` is used, NEVER build a central shaft, solid wall, slab, or box intersecting or sticking out of the tower!',
    '8. ZERO GENERIC HOUSE FALLBACK: NEVER call `gabledHouse(...)` or build a basic wooden box/house unless the user explicitly asked for a house/cabin/cottage! Always match the exact requested subject (bridges -> `suspensionBridge`/`archBridge`, airplanes/ships/vehicles -> curved fuselage/wings/hull via `ellipsoid`/`cylinder`/`voxelSculpt`, monuments/towers -> dedicated helpers or custom geometry, sculptures/organs -> `heartSculpture`/`voxelSculpt`).',
    '9. EDUCATIONAL ANATOMY & SCIENCE MODELS WELCOME: Educational, medical, biological, and anatomy 3D Minecraft models (human heart, brain, lungs, skeleton, organs, cells, DNA for kids learning games) are 100% welcome and safe. Build them faithfully with vivid color-coded concrete/terracotta detail on a museum pedestal — NEVER refuse or substitute a house!',
    '10. STRICT PHOTO & SUBJECT FIDELITY: When the user attaches photo(s), replicate the EXACT silhouette, bridge/arch geometry, vehicles, facade materials, and colors shown in the photo(s). ZERO unrequested water, pools, rivers, or fountains unless the user explicitly asks for water!',
    '11. ZERO UNREQUESTED CHESTS, FURNACES, WORKBENCHES OR WATER + FULL PALETTE: NEVER spawn `chest`, `trapped_chest`, `ender_chest`, `barrel`, `shulker_box`, `furnace`, `blast_furnace`, `smoker`, `crafting_table`, `water`, or `lava` unless explicitly requested by the user (NEVER put chests/furnaces/water in houses, castles, towers, monuments, bridges, or skylines unless explicitly asked!). Orient all stairs cleanly with `[facing=...]` and leave proper 3-block headroom openings (`stairs`/`spiralStairs`). If the user says "no furniture" or "do not add furniture", skip ALL furniture/carpets/bookshelves completely!',
    '12. COMPLETE BUILDS + BAD-SPELLING TOLERANCE + STRICT SCOPE: Interpret messy spelling, typos, or fragments gracefully and build the COMPLETE full-height structure from ground (`Y=0`) to roof/spire (never stop halfway!). If the user asks for a standalone elevator, escalator, TNT launcher, or Redstone circuit ONLY, build ONLY that exact mechanism cleanly without an unrequested brick building wrapper!',
    '13. CLEAN HOUSES, CONTINUOUS ROOFS & GROUNDED SUPPORT: Roofs MUST be continuous stair rows where each layer steps inward by 1 and rests directly on the layer below or the wall tops (zero gaps, zero floating stair segments). Gable ends MUST be completely filled with wall blocks. Trees, bushes, and exterior decorations MUST stand at least 3 blocks away from exterior walls and never intersect the building. Windows sit cleanly inside walls. Every placed block MUST be connected to the ground through other solid blocks (except lanterns hanging directly from ceilings/blocks). When replicating a photo, match its exact color palette and roof shape faithfully.'
  ].join('\n');
}

function extractTextFromRouterResponse(res) {
  const parts = res && res.candidates && res.candidates[0] && res.candidates[0].content && res.candidates[0].content.parts;
  if (Array.isArray(parts)) {
    const main = parts
      .filter((p) => p && !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('\n')
      .trim();
    if (main) return main;
    const anyTxt = parts
      .filter((p) => p && typeof p.text === 'string')
      .map((p) => p.text)
      .join('\n')
      .trim();
    if (anyTxt) return anyTxt;
  }
  if (res && typeof res.text === 'string' && res.text.trim()) {
    return res.text.trim();
  }
  return '';
}

function mapEffortToThinking(chosenModel, effort) {
  const e = String(effort || 'low').toLowerCase();
  const isHaiku = chosenModel.includes('haiku');
  if (isHaiku && (e === 'low' || e === 'medium')) return null;
  if (chosenModel.includes('gemini-3.5-flash-lite') && e === 'low') {
    return { thinkingLevel: 'MINIMAL', includeThoughts: false };
  }
  if (/2\.5/.test(chosenModel)) {
    const bMap = { low: 1024, medium: 8192, high: 16384, extra: 24576, ultra: 24576 };
    return { thinkingBudget: bMap[e] || 1024, includeThoughts: e !== 'low', extra: e === 'extra', ultra: e === 'ultra' };
  }
  const levelMap = { low: 'LOW', medium: 'MEDIUM', high: 'HIGH', extra: 'HIGH', ultra: 'HIGH' };
  return { thinkingLevel: levelMap[e] || 'LOW', includeThoughts: e !== 'low', extra: e === 'extra', ultra: e === 'ultra' };
}

function extractUsageCounts(rawRes) {
  const u = rawRes && (rawRes.usageMetadata || rawRes.usage);
  if (!u || typeof u !== 'object') return { prompt: 0, output: 0, total: 0 };
  const prompt = Number(u.promptTokenCount || u.input_tokens || u.prompt_tokens || 0) || 0;
  const output = Number(u.candidatesTokenCount || u.output_tokens || u.completion_tokens || 0) || 0;
  const total = Number(u.totalTokenCount || u.total_tokens || (prompt + output)) || 0;
  return { prompt, output, total };
}

function normalizeUserAttachments(userAttachments) {
  const images = [];
  const notes = [];
  for (const att of (Array.isArray(userAttachments) ? userAttachments : [])) {
    if (!att || typeof att !== 'object') continue;
    const rawDataUrl = String(att.dataUrl || att.previewUrl || att.url || '').trim();
    const rawB64 = String(att.base64 || att.data || '').trim();
    let mimeType = String(att.mimeType || att.mime || att.type || '').trim().toLowerCase();
    let b64 = '';
    if (rawDataUrl.startsWith('data:image/')) {
      const m = rawDataUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
      if (m) {
        mimeType = m[1].toLowerCase();
        b64 = m[2];
      }
    } else if (rawB64 && (att.kind === 'image' || /^image\//i.test(mimeType || ''))) {
      mimeType = mimeType || 'image/png';
      b64 = rawB64;
    }
    if (b64 && /^image\/(?:jpeg|jpg|png|webp|gif)$/i.test(mimeType)) {
      let normMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;
      let normB64 = b64;
      if (normB64.length > 1100000) {
        try {
          const { nativeImage } = require('electron');
          let img = nativeImage.createFromBuffer(Buffer.from(normB64, 'base64'));
          if (img && !img.isEmpty()) {
            const sz = img.getSize();
            if (sz && sz.width > 1024) img = img.resize({ width: 1024 });
            normB64 = img.toJPEG(82).toString('base64');
            normMime = 'image/jpeg';
          }
        } catch (_) {}
      }
      images.push({ mimeType: normMime, data: normB64, name: att.name || 'photo' });
    } else if (att.textContent) {
      notes.push(`[User Attached File "${att.name || 'file'}" (${att.size || 0} bytes)]\n${String(att.textContent).slice(0, 1600)}`);
    } else if (att.path || att.name) {
      notes.push(`[User Attached File: ${att.name || att.path} (${att.size ? att.size + ' bytes' : 'file'})]`);
    }
  }
  return { images: images.slice(0, 3), notesText: notes.join('\n\n') };
}

async function identifySubjectFromPhotos({ router, provider, model, userAttachments, prompt, signal } = {}) {
  try {
    if (!router || typeof router.generate !== 'function') return '';
    const parsed = normalizeUserAttachments(userAttachments);
    if (!parsed.images.length) return '';
    const chosenModel = resolveBuilderModel(provider, model);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 6500);
    const onAbort = () => ac.abort();
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    try {
      const parts = [{
        text: `Look at the attached image(s) carefully. Identify the exact real-world building, landmark, bridge, vehicle, structure, or educational model shown in 2 to 5 clean search words (e.g., "Golden Gate Bridge", "Eiffel Tower", "Boeing 747 Airplane", "Anatomical Human Heart"). User note: "${String(prompt || '').slice(0, 120)}". Output ONLY the short subject name (NO sentences, NO punctuation, NO words like photo/picture/image/screenshot/minecraft). If it is a private custom sketch or unrecognizable object, reply ONLY: DIRECT_PHOTO`
      }];
      for (const img of parsed.images.slice(0, 2)) {
        if (img && img.data && img.mimeType) parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
      }
      const res = await router.generate(chosenModel, {
        systemInstruction: { parts: [{ text: 'Return ONLY a concise 2-5 word subject name for web search, or DIRECT_PHOTO.' }] },
        contents: [{ role: 'user', parts }],
        generationConfig: { temperature: 0.1, maxOutputTokens: 48 }
      }, { signal: ac.signal });
      const raw = extractTextFromRouterResponse(res)
        .replace(/[`"'\r\n*#]+/g, ' ')
        .replace(/\b(?:photo|photos|picture|pictures|image|images|screenshot|minecraft|search)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!raw || /DIRECT_PHOTO/i.test(raw) || raw.length < 2 || raw.length > 72) return '';
      return normalizeBuildTypos(raw).split(' ').slice(0, 6).join(' ');
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  } catch (_) {
    return '';
  }
}

function getBuilderDepthProfile(chosenModel, effort) {
  const m = String(chosenModel || '').toLowerCase();
  const e = String(effort || 'low').toLowerCase();
  const isFlagship = /neon|helium|opus|4\.?5|6\.?2|sol|hydrogen|ultra/i.test(m);
  const isLight = /flash-?lite|haiku|3\.5|luna/i.test(m);
  const tier = isFlagship ? 'flagship' : (isLight ? 'light' : 'standard');
  const table = {
    light: {
      low: { passes: 1, maxOut: 16384, usageWeight: 1.0, timeoutMs: 360000, patienceLabel: 'Fast · 5-6 min' },
      medium: { passes: 2, maxOut: 18432, usageWeight: 1.2, timeoutMs: 480000, patienceLabel: '2-Stage · 6-8 min' },
      high: { passes: 4, maxOut: 22528, usageWeight: 1.5, timeoutMs: 780000, patienceLabel: '4-Stage · 10-14 min' },
      extra: { passes: 5, maxOut: 24576, usageWeight: 1.9, timeoutMs: 1020000, patienceLabel: '5-Stage · 14-18 min' },
      ultra: { passes: 6, maxOut: 24576, usageWeight: 2.3, timeoutMs: 1320000, patienceLabel: '6-Stage · 18-24 min' }
    },
    standard: {
      low: { passes: 1, maxOut: 16384, usageWeight: 1.0, timeoutMs: 420000, patienceLabel: 'Fast · 5-7 min' },
      medium: { passes: 3, maxOut: 20480, usageWeight: 1.4, timeoutMs: 660000, patienceLabel: '3-Stage · 8-12 min' },
      high: { passes: 5, maxOut: 24576, usageWeight: 1.8, timeoutMs: 1080000, patienceLabel: '5-Stage Audit · 14-19 min' },
      extra: { passes: 6, maxOut: 28672, usageWeight: 2.2, timeoutMs: 1380000, patienceLabel: '6-Stage · 18-24 min' },
      ultra: { passes: 8, maxOut: 30720, usageWeight: 2.6, timeoutMs: 1800000, patienceLabel: '8-Stage Engineer · 22-30 min' }
    },
    flagship: {
      low: { passes: 2, maxOut: 20480, usageWeight: 1.2, timeoutMs: 600000, patienceLabel: '2-Stage · 6-10 min' },
      medium: { passes: 4, maxOut: 24576, usageWeight: 1.6, timeoutMs: 960000, patienceLabel: '4-Stage · 12-16 min' },
      high: { passes: 6, maxOut: 28672, usageWeight: 2.0, timeoutMs: 1380000, patienceLabel: '6-Stage Audit · 16-23 min' },
      extra: { passes: 8, maxOut: 30720, usageWeight: 2.4, timeoutMs: 1740000, patienceLabel: '8-Stage Deep · 22-30 min' },
      ultra: { passes: 10, maxOut: 32768, usageWeight: 2.8, timeoutMs: 2100000, patienceLabel: '10-Stage Deep Engineer · 25-35 min' }
    }
  };
  return Object.assign({ modelTier: tier, effort: e }, (table[tier] && table[tier][e]) || table[tier].low);
}

function auditMinecraftBuild(commands, voxelsInput, opts = {}) {
  const list = Array.isArray(commands) ? commands : [];
  const vox = voxelsInput || commandsToVoxels(list, 140000);
  const data = (vox && Array.isArray(vox.data)) ? vox.data : [];
  const pal = (vox && Array.isArray(vox.palette)) ? vox.palette : [];
  const counts = {};
  for (const [, , , pIdx] of data) {
    const nm = String(pal[pIdx] || 'stone').toLowerCase();
    counts[nm] = (counts[nm] || 0) + 1;
  }
  const total = data.length;
  const spanX = total ? Math.max(1, (vox.maxX - vox.minX + 1)) : 0;
  const spanY = total ? Math.max(1, (vox.maxY - vox.minY + 1)) : 0;
  const spanZ = total ? Math.max(1, (vox.maxZ - vox.minZ + 1)) : 0;
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const topBlocks = sorted.slice(0, 10).map(([b, c]) => `${b}:${c}`);

  const redKeys = ['piston', 'sticky_piston', 'observer', 'slime_block', 'honey_block', 'redstone_wire', 'repeater', 'comparator', 'redstone_torch', 'redstone_wall_torch', 'redstone_lamp', 'stone_button', 'oak_button', 'soul_sand', 'magma_block', 'water', 'hopper', 'dispenser', 'dropper', 'note_block', 'powered_rail', 'rail'];
  let redstoneTotal = 0;
  const redBreakdown = [];
  for (const k of redKeys) {
    if (counts[k]) { redstoneTotal += counts[k]; redBreakdown.push(`${k}:${counts[k]}`); }
  }
  let wallBlocks = 0;
  for (const [b, c] of sorted) {
    if (/^(?:bricks|.*_planks|stone_bricks|cobblestone|terracotta|log)$/.test(b)) wallBlocks += c;
  }
  const isStandalone = !!(opts && opts.isStandaloneContraption);
  const scopeViolation = isStandalone && total > 80 && ((wallBlocks / total) > 0.50 || (spanX > 20 && spanZ > 20 && redstoneTotal < wallBlocks * 0.25));
  const asksMech = /\b(?:observer|sticky\s*piston|piston\s*elevator|flying\s*machine|redstone\s*door|pistons?)\b/i.test(String(opts.prompt || ''));
  const missingRedstone = asksMech && ((counts.observer || 0) + (counts.sticky_piston || 0) + (counts.piston || 0)) === 0;
  const hasUnrequestedWater = !opts.allowWater && ((counts.water || 0) + (counts.flowing_water || 0) + (counts.lava || 0)) > 0;
  const hasUnrequestedStorage = !opts.allowChest && ((counts.chest || 0) + (counts.furnace || 0) + (counts.blast_furnace || 0) + (counts.smoker || 0) + (counts.barrel || 0) + (counts.crafting_table || 0)) > 0;

  const asciiRows = [];
  if (total) {
    const W = 16, H = 16;
    const occ = Array.from({ length: H }, () => new Array(W).fill('.'));
    for (const [x, y, , pIdx] of data) {
      const gx = Math.min(W - 1, Math.max(0, Math.floor(((x - vox.minX) / Math.max(1, spanX)) * W)));
      const gy = Math.min(H - 1, Math.max(0, Math.floor(((y - vox.minY) / Math.max(1, spanY)) * H)));
      const b = String(pal[pIdx] || '');
      const ch = /piston|observer|redstone|repeater|comparator|slime|honey/.test(b) ? 'R'
        : (/glass|bars/.test(b) ? 'G'
          : (/water|soul_sand|magma/.test(b) ? 'W' : '#'));
      if (occ[H - 1 - gy][gx] === '.' || ch === 'R') occ[H - 1 - gy][gx] = ch;
    }
    for (const r of occ) asciiRows.push(r.join(''));
  }

  return {
    totalVoxels: total,
    commandCount: list.length,
    dimensions: { spanX, spanY, spanZ },
    topBlocks,
    redstoneTotal,
    redBreakdown,
    scopeViolation,
    missingRedstone,
    hasUnrequestedWater,
    hasUnrequestedStorage,
    asciiElevation: asciiRows.join('\n'),
    summaryText: `Audit: ${(vox.totalBlocks || total)} blocks / ${total} surface voxels (${spanX}x${spanY}x${spanZ}), Top blocks=[${topBlocks.join(', ')}], Redstone/Mech=${redstoneTotal} [${redBreakdown.join(', ') || 'none'}]${scopeViolation ? ', WARNING: SCOPE_VIOLATION (unrequested surrounding building walls detected!)' : ''}${missingRedstone ? ', CRITICAL: MISSING_OBSERVERS_AND_PISTONS (0 observers/pistons placed for Redstone mechanism!)' : ''}${hasUnrequestedWater ? ', WARNING: UNREQUESTED_WATER' : ''}${hasUnrequestedStorage ? ', WARNING: UNREQUESTED_CHEST_OR_FURNACE' : ''}`
  };
}

async function generateMinecraftCommands({
  router,
  provider,
  model,
  edition,
  mcVersion,
  effort,
  prompt,
  failedCommands,
  research,
  userAttachments,
  onProgress,
  signal
}) {
  const chosenModel = resolveBuilderModel(provider, model);
  const sysPrompt = buildMinecraftSystemPrompt(edition, mcVersion);
  const ef = String(effort || 'low').toLowerCase();
  const emit = (p) => { if (onProgress) try { onProgress(p); } catch (_) {} };

  const usageTotals = { promptTokens: 0, outputTokens: 0, totalTokens: 0, passes: 0 };
  const recordRawUsage = (rawRes) => {
    const c = extractUsageCounts(rawRes);
    usageTotals.promptTokens += c.prompt;
    usageTotals.outputTokens += c.output;
    usageTotals.totalTokens += c.total;
    usageTotals.passes += 1;
  };

  const callTimeoutMap = { low: 120000, medium: 180000, high: 240000, extra: 270000, ultra: 300000 };
  const callTimeoutMs = callTimeoutMap[ef] || 180000;
  const chunkTimeoutMs = 120000;
  const isFatalAccountError = (err) => !!(err && ['invalid', 'nokey', 'disabled', 'quota'].includes(err.kind));
  let lastApiError = null;

  const callRouterOnce = async (payload, reqTimeoutMs) => {
    if (typeof router.stream === 'function') {
      try {
        return await router.stream(chosenModel, payload, { signal, timeoutMs: reqTimeoutMs, chunkTimeoutMs });
      } catch (streamErr) {
        if ((signal && signal.aborted) || (streamErr && (streamErr.kind === 'aborted' || streamErr.name === 'AbortError')) || isFatalAccountError(streamErr)) {
          throw streamErr;
        }
        lastApiError = streamErr;
        if (typeof router.generate !== 'function') throw streamErr;
      }
    }
    return await router.generate(chosenModel, payload, { signal, timeoutMs: reqTimeoutMs });
  };

  const invokeModel = async (sysTxt, textPrompt, imageList, temperature, maxOut, thinkingCfg, overrideTimeoutMs) => {
    const genCfg = { temperature, maxOutputTokens: maxOut };
    if (thinkingCfg) genCfg.thinkingConfig = thinkingCfg;
    const parts = [{ text: textPrompt }];
    for (const img of (Array.isArray(imageList) ? imageList.slice(0, 4) : [])) {
      if (img && img.data && img.mimeType) {
        parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
      }
    }
    const reqTimeoutMs = overrideTimeoutMs || callTimeoutMs;
    let res;
    try {
      res = await callRouterOnce({
        systemInstruction: { parts: [{ text: sysTxt }] },
        contents: [{ role: 'user', parts }],
        generationConfig: genCfg
      }, reqTimeoutMs);
    } catch (err) {
      if (parts.length > 1 && !(signal && signal.aborted) && !isFatalAccountError(err)) {
        res = await callRouterOnce({
          systemInstruction: { parts: [{ text: sysTxt }] },
          contents: [{ role: 'user', parts: [{ text: textPrompt }] }],
          generationConfig: genCfg
        }, reqTimeoutMs);
      } else {
        lastApiError = err;
        throw err;
      }
    }
    recordRawUsage(res);
    return extractTextFromRouterResponse(res);
  };

  const safeInvoke = async (sys, promptTxt, imgs, temp, max, cfg, label, overrideTimeoutMs) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal && signal.aborted) throw new Error('Stopped by user.');
      try {
        const out = await invokeModel(sys, promptTxt, attempt ? [] : imgs, temp, max, attempt ? null : cfg, overrideTimeoutMs);
        if (String(out || '').trim().length > 20) return out;
      } catch (e) {
        if ((signal && signal.aborted) || (e && (e.kind === 'aborted' || e.name === 'AbortError')) || isFatalAccountError(e)) throw e;
        lastApiError = e;
        console.warn('[mc] pass failed', label, e && e.message);
      }
    }
    return '';
  };

  const trimmedPrompt = String(prompt || '').trim();
  if (!(Array.isArray(failedCommands) && failedCommands.length) && /^\s*\/?(?:fill|setblock|clone|summon|tellraw|say)\b/i.test(trimmedPrompt)) {
    const direct = validateCommands(trimmedPrompt, edition);
    if (direct.valid.length) {
      return { model: chosenModel, rawText: trimmedPrompt, commands: direct.valid, rejected: direct.rejected, usage: usageTotals, passes: 1 };
    }
  }

  const depth = getBuilderDepthProfile(chosenModel, ef);
  const tCfg = mapEffortToThinking(chosenModel, ef);
  const maxOut = depth.maxOut || ((ef === 'high' || ef === 'extra' || ef === 'ultra') ? 24576 : 16384);
  const userAskedElevator = /\b(elevator|lift|bubble\s*column)\b/i.test(trimmedPrompt);
  const userAskedRail = /\b(rail|train|transit|track|metro|station|minecart|subway)\b/i.test(trimmedPrompt);
  const userAskedWater = /\b(water|pool|fountain|river|lake|ocean|canal|pond|moat|waterfall|aquarium|dam|swimming|bubble\s*column)\b/i.test(trimmedPrompt);
  const userAskedChest = /\b(chest|chests|storage|vault|warehouse|loot|furnace|furnaces|smelter|barrel|barrels|crafting\s*table|workbench|blacksmith|forge)\b/i.test(trimmedPrompt);
  const userForbadeFurniture = /\b(?:no|without|zero|skip|remove|don'?t\s+(?:add|put|include)|do\s+not\s+(?:add|put|include)|empty\s+interior)\s+(?:any\s+)?(?:interior\s+)?(?:furniture|furnishings|decor|chests?|furnaces?)\b/i.test(trimmedPrompt);
  const allowFurniture = !userForbadeFurniture;
  const userAskedBuilding = /\b(building|tower|skyscraper|house|home|mansion|castle|hotel|apartment|mall|museum|stadium|city|palace|office|interior|facade|warehouse)\b/i.test(trimmedPrompt);
  const isStandaloneContraption = !userAskedBuilding && /\b(elevator|escalator|lift|redstone|piston|door|farm|sorter|smelter|cannon|launcher|tnt|machine|trap|clock|bridge|fountain)\b/i.test(trimmedPrompt);
  const scopeDirective = (isStandaloneContraption
    ? '\nSTRICT COMPONENT SCOPE: User asked for ONLY this standalone mechanism/contraption. Build ONLY the exact requested mechanism neatly on a compact base pad — DO NOT wrap it inside an unrequested brick building, walls, or house!'
    : '') + (userForbadeFurniture ? '\nNO FURNITURE: User explicitly said DO NOT add any furniture — omit all interiors/furniture/carpets/bookshelves/chests!' : '');
  const bpOpts = { allowElevator: userAskedElevator, allowRail: userAskedRail, allowWater: userAskedWater, allowChest: userAskedChest, allowFurniture };
  const parsedAtt = normalizeUserAttachments(userAttachments);
  const combinedImages = [...parsedAtt.images, ...((research && Array.isArray(research.images)) ? research.images : [])].slice(0, 4);

  let refContext = '';
  if (parsedAtt.images.length) {
    refContext += `\n\nGROUND TRUTH USER PHOTO(S) ATTACHED (${parsedAtt.images.length}): Examine the user's attached image(s) FIRST and faithfully replicate the EXACT landmark/structure silhouette, parabolic arches/cutouts, skybridges, glass curtain colors, heights, trains/vehicles, and signage shown! Ignore any unrelated text.`;
  }
  if (parsedAtt.notesText) {
    refContext += `\n\nUser Attached File Context:\n${parsedAtt.notesText}`;
  }
  if (research && research.linkNotes) {
    refContext += `\n\n${research.linkNotes}`;
  }
  if (research && (research.summary || research.howToBuild || combinedImages.length)) {
    const partsTxt = [];
    if (research.summary) partsTxt.push(`Reference facts:\n${research.summary}`);
    if (research.howToBuild) partsTxt.push(`Minecraft building tutorial & palette guide:\n${research.howToBuild}`);
    refContext += `\n\nWeb & Photo Reference for "${research.query || extractBuildSubject(trimmedPrompt)}":\n${partsTxt.join('\n\n') || 'Reference photos attached.'}`;
  }

  if (combinedImages.length && !(Array.isArray(failedCommands) && failedCommands.length)) {
    try {
      emit({ phase: 'rendering', sent: 18, total: 100, failed: 0, message: `Inspecting attached visual frame(s) & photo(s) (${depth.patienceLabel})…` });
      const photoSpec = await invokeModel(
        'You are a 3D Minecraft Photogrammetry & Redstone Mechanism Analyzer. Inspect the attached frame(s)/photo(s) directly and output a compact, exact structural & Redstone palette breakdown (exact component scope, layer dimensions, blocks/pistons/observers/slime/glass/concrete colors, ZERO invented surrounding buildings or unrequested chests). Keep under 420 words.',
        `Deconstruct the attached photo(s)/frame(s) into a buildable 3D Minecraft specification for: "${trimmedPrompt || 'attached subject'}".${scopeDirective}`,
        combinedImages,
        0.15,
        2048,
        null
      );
      if (photoSpec) {
        refContext = `\n\n[PHOTO / VIDEO FRAME 3D RENDER SPECIFICATION — REPLICATE THIS EXACT SCOPE & PALETTE]:\n${photoSpec}` + refContext;
      }
    } catch (_) {}
  }

  if (Array.isArray(failedCommands) && failedCommands.length) {
    const sample = failedCommands.slice(0, 40).map((f) => `${f.command}  # ERROR: ${f.statusMessage || f.error || 'failed'}`).join('\n');
    const fixText = `Fix ONLY the failed Minecraft commands below for ${edition} ${mcVersion || ''} (original goal: "${trimmedPrompt}").\nReturn ONLY corrected raw fill/setblock command lines (ZERO briefmc wrappers, ZERO prose, MAX 60 lines):\n${sample}`;
    const rawText = await invokeModel('Output ONLY raw valid Minecraft fill/setblock commands, one per line. Never output explanations or loops.', fixText, [], 0.15, 4096, tCfg);
    const compiled = validateCommands(rawText, edition, mcVersion);
    return { model: chosenModel, rawText, commands: compiled.valid.slice(0, Math.min(80, failedCommands.length * 2)), rejected: compiled.rejected, usage: usageTotals, usageWeight: depth.usageWeight, patienceLabel: depth.patienceLabel, passes: 1 };
  }

  const isModel25 = /2\.5/.test(chosenModel);
  const isModelHaiku = chosenModel.includes('haiku');
  const planThinkCfg = isModelHaiku
    ? null
    : (isModel25 ? { thinkingBudget: 1024, includeThoughts: false } : { thinkingLevel: 'LOW', includeThoughts: false });
  const archPlanThinkCfg = isModelHaiku
    ? null
    : ((ef === 'high' || ef === 'extra' || ef === 'ultra')
      ? (isModel25 ? { thinkingBudget: 2048, includeThoughts: false } : { thinkingLevel: 'MEDIUM', includeThoughts: false })
      : planThinkCfg);

  if (depth.passes <= 2 && (ef === 'low' || ef === 'medium')) {
    let draftPlanNote = '';
    if (depth.passes === 2) {
      emit({ phase: 'generating', sent: 30, total: 100, failed: 0, message: `Stage 1/2: Studying tutorial & drafting 3D spec (${depth.patienceLabel})…` });
      try {
        const draftPlan = await invokeModel(
          'Draft a crisp 200-word 3D Minecraft schematic plan (exact scope, layer heights Y=0..max, exact Redstone/structural blocks matching any tutorial link or photo, NO unrequested buildings or chests). Do NOT write code.',
          `Request: ${trimmedPrompt}${scopeDirective}${refContext}`,
          combinedImages,
          0.2,
          6144,
          planThinkCfg
        );
        if (draftPlan) draftPlanNote = `\n\nARCHITECTURAL SILHOUETTE PLAN:\n${draftPlan}`;
      } catch (e) {
        if ((signal && signal.aborted) || isFatalAccountError(e)) throw e;
        lastApiError = e;
      }
    }
    emit({ phase: 'generating', sent: 56, total: 100, failed: 0, message: depth.passes === 2 ? `Stage 2/2: Building 3D blueprint (${depth.patienceLabel})…` : `Building 3D blueprint (${depth.patienceLabel})…` });
    const singleText = `${trimmedPrompt}${scopeDirective}${refContext}${draftPlanNote}\nStudy any shared links or photos carefully and output ONE complete \`\`\`briefmc blueprint implementing the exact requested build cleanly.`;
    let rawText = await safeInvoke(sysPrompt, singleText, combinedImages, 0.24, maxOut, tCfg, 'single_shell');
    let compiled = rawText ? compileBlueprintOrCommands(rawText, edition, mcVersion, bpOpts) : { valid: [], rejected: [] };

    const hasPartialErr = (compiled.rejected || []).some((r) => r && r.command === 'briefmc_partial');
    const expectsTall = /\b(tower|skyscraper|burj|khalifa|kingdom|eiffel|castle|cathedral|building|mansion)\b/i.test(trimmedPrompt);
    const maxYSeen = (() => {
      let my = 0;
      for (const c of compiled.valid) {
        const mF = String(c).match(/~(-?\d+)/g);
        if (mF && mF[1]) my = Math.max(my, parseInt(mF[1].slice(1), 10) || 0);
        if (mF && mF[4]) my = Math.max(my, parseInt(mF[4].slice(1), 10) || 0);
      }
      return my;
    })();
    if (!compiled.valid.length || hasPartialErr || (expectsTall && maxYSeen < 8)) {
      const errReason = (compiled.rejected && compiled.rejected[0] && compiled.rejected[0].reason) || (expectsTall && maxYSeen < 8 ? 'Structure height was truncated/incomplete' : 'No valid helper calls emitted');
      rawText = await safeInvoke(
        sysPrompt,
        `Previous output was incomplete (${errReason}). Output ONE COMPLETE, UNTRUNCATED \`\`\`briefmc JavaScript block using built-in 3D helpers building the entire structure cleanly from Y=0 all the way to the top roof/spire for: ${trimmedPrompt}${scopeDirective}${refContext}`,
        [],
        0.2,
        Math.min(maxOut, 16384),
        null,
        'single_retry'
      );
      const retryCompiled = rawText ? compileBlueprintOrCommands(rawText, edition, mcVersion, bpOpts) : { valid: [], rejected: [] };
      if (retryCompiled.valid.length > compiled.valid.length) compiled = retryCompiled;
    }
    if (!compiled.valid.length) {
      rawText = await invokeModel(
        `You generate ONLY raw Minecraft ${edition} commands (/fill and /setblock with ~ relative coordinates). Zero JavaScript, zero prose, zero markdown.`,
        `Generate 25 to 120 raw Minecraft fill and setblock commands (relative ~ ~ ~ starting at ~5 ~0 ~0) to build: ${trimmedPrompt}. Every line must start with fill or setblock.`,
        [],
        0.2,
        8192,
        null,
        120000
      );
      compiled = compileBlueprintOrCommands(rawText, edition, mcVersion, bpOpts);
    }
    const verInf = parseMcVersion(mcVersion);
    const certCmds = sanitizeGeneratedBuildCommands(
      compiled.valid.map((c) => sanitizeCommandForEdition(c, edition, verInf)),
      bpOpts
    );
    return { model: chosenModel, rawText, commands: certCmds, rejected: compiled.rejected, usage: usageTotals, usageWeight: depth.usageWeight, patienceLabel: depth.patienceLabel, passes: usageTotals.passes };
  }

  const totalPasses = Math.max(3, depth.passes || 3);
  let allCommands = [];
  const allRejected = [];
  const rawChunks = [];
  const verInf = parseMcVersion(mcVersion);
  let curStage = 0;
  const stepPct = () => Math.min(92, Math.max(22, Math.round(22 + (curStage / totalPasses) * 70)));
  const deepPause = async (ms = 1800) => {
    if (ef !== 'high' && ef !== 'extra' && ef !== 'ultra') return;
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (signal && signal.aborted) throw new Error('Stopped by user.');
      await new Promise((r) => setTimeout(r, 250));
    }
  };

  let tutorialStudy = '';
  if ((research && research.linkNotes) || combinedImages.length || totalPasses >= 5) {
    curStage += 1;
    emit({ phase: 'generating', sent: stepPct(), total: 100, failed: 0, message: `Stage ${curStage}/${totalPasses}: Studying tutorial links, Redstone mechanics & block list (${depth.patienceLabel})…` });
    tutorialStudy = await safeInvoke(
      'You are a Senior Minecraft Redstone & Architecture Researcher. Read every shared link transcript/description and inspect every attached frame carefully. Extract the EXACT mechanism/design type (e.g., flying-machine honeycomb/slime piston elevator vs bubble column vs skyscraper), exact block palette, exact dimensions, and step-by-step wiring/layer build order. NEVER invent extra surrounding buildings or rooms that were not asked for! Zero code yet.',
      `User Request (${edition} ${mcVersion || ''}): ${trimmedPrompt}${scopeDirective}${refContext}\nSummarize the exact block list, exact mechanism/layers, and strict component scope in <= 600 words.`,
      combinedImages,
      0.18,
      8192,
      planThinkCfg,
      'tutorial_study'
    );
    if (tutorialStudy) rawChunks.push(tutorialStudy);
    if (signal && signal.aborted) throw new Error('Stopped by user.');
  }

  curStage += 1;
  emit({ phase: 'generating', sent: stepPct(), total: 100, failed: 0, message: `Stage ${curStage}/${totalPasses}: Designing layer-by-layer 3D engineering schematic…` });
  const planSys = 'You are a Chief Minecraft Engineer & Architect. Produce a precise coordinate-mapped 3D schematic from Y=0 upward (origin ~0 ~0 ~0). Include exact block IDs valid for Minecraft ' + (mcVersion || 'Java') + ', exact X/Y/Z placement of every structural or Redstone part, and strictly obey component scope. Do NOT write code yet.';
  const archPlan = await safeInvoke(
    planSys,
    `Request (${edition} ${mcVersion || ''}): ${trimmedPrompt}${scopeDirective}${tutorialStudy ? '\n\nTUTORIAL STUDY:\n' + tutorialStudy : ''}${refContext}\nWrite a coordinate-exact engineering specification (< 900 words).`,
    combinedImages,
    0.2,
    10240,
    archPlanThinkCfg,
    'arch_plan'
  );
  if (archPlan) rawChunks.push(archPlan);
  if (signal && signal.aborted) throw new Error('Stopped by user.');

  curStage += 1;
  emit({ phase: 'generating', sent: stepPct(), total: 100, failed: 0, message: `Stage ${curStage}/${totalPasses}: Compiling core 3D voxel & Redstone blueprint…` });
  const shellText = `${trimmedPrompt}${scopeDirective}${tutorialStudy ? '\n\nTUTORIAL STUDY:\n' + tutorialStudy : ''}${archPlan ? '\n\nMASTER ENGINEERING SCHEMATIC:\n' + archPlan : ''}${(!tutorialStudy && !archPlan) ? refContext : ''}\n\nOutput ONE complete, high-craft \`\`\`briefmc blueprint grounded at Y=0 implementing every detail faithfully. Every block ID must be real Minecraft syntax (never invent fake IDs like iron_fence — use iron_bars).${isStandaloneContraption ? ' Build ONLY the standalone mechanism — ZERO surrounding brick/wooden building!' : ''}`;
  let shellRaw = await safeInvoke(sysPrompt, shellText, combinedImages, 0.22, maxOut, tCfg, 'multi_shell');
  let shellCompiled = shellRaw ? compileBlueprintOrCommands(shellRaw, edition, mcVersion, bpOpts) : { valid: [], rejected: [] };
  const multiPartialErr = (shellCompiled.rejected || []).some((r) => r && r.command === 'briefmc_partial');
  const multiExpectsTall = /\b(tower|skyscraper|burj|khalifa|kingdom|eiffel|castle|cathedral|building|mansion)\b/i.test(trimmedPrompt);
  const multiMaxY = (() => {
    let my = 0;
    for (const c of shellCompiled.valid) {
      const mF = String(c).match(/~(-?\d+)/g);
      if (mF && mF[1]) my = Math.max(my, parseInt(mF[1].slice(1), 10) || 0);
      if (mF && mF[4]) my = Math.max(my, parseInt(mF[4].slice(1), 10) || 0);
    }
    return my;
  })();
  if (!shellCompiled.valid.length || multiPartialErr || (multiExpectsTall && multiMaxY < 8)) {
    const why = !shellCompiled.valid.length ? 'had zero valid commands' : 'was incomplete or truncated';
    const retryRaw = await safeInvoke(
      sysPrompt,
      `Previous output ${why}. Output ONE COMPLETE, UNTRUNCATED \`\`\`briefmc blueprint using built-in 3D helpers (such as suspensionBridge, archBridge, taperedSkyscraper, parabolicLatticeTower, skybridgeTower, medievalCastle, box, hollowBox, arch, tower, cylinder, etc.) building the entire structure from Y=0 all the way to the top roof/spire: ${trimmedPrompt}${scopeDirective}${refContext}`,
      [],
      0.2,
      Math.min(maxOut, 16384),
      null,
      'multi_shell_retry'
    );
    const retryMulti = retryRaw ? compileBlueprintOrCommands(retryRaw, edition, mcVersion, bpOpts) : { valid: [], rejected: [] };
    if (retryMulti.valid.length > shellCompiled.valid.length) {
      shellCompiled = retryMulti;
      shellRaw = retryRaw;
    }
  }
  if (shellCompiled.valid.length) {
    allCommands.push(...shellCompiled.valid);
    allRejected.push(...shellCompiled.rejected);
    if (shellRaw) rawChunks.push(shellRaw);
  }
  if (!allCommands.length) {
    const rawFallbackTxt = await invokeModel(
      `You generate ONLY raw Minecraft ${edition} commands (/fill and /setblock with ~ relative coordinates). Zero JavaScript, zero prose, zero markdown.`,
      `Generate 25 to 120 raw Minecraft fill and setblock commands (relative ~ ~ ~ starting at ~5 ~0 ~0) to build: ${trimmedPrompt}. Every line must start with fill or setblock.`,
      [],
      0.2,
      8192,
      null,
      120000
    ).catch((e) => {
      if ((signal && signal.aborted) || isFatalAccountError(e)) throw e;
      lastApiError = e;
      return '';
    });
    const fbCompiled = rawFallbackTxt ? compileBlueprintOrCommands(rawFallbackTxt, edition, mcVersion, bpOpts) : { valid: [], rejected: [] };
    if (fbCompiled.valid.length) {
      allCommands.push(...fbCompiled.valid);
      allRejected.push(...fbCompiled.rejected);
      if (rawFallbackTxt) rawChunks.push(rawFallbackTxt);
    } else {
      const reasonSuffix = lastApiError && lastApiError.message ? ` (${lastApiError.message})` : '';
      throw new Error(`Could not compile a complete ${edition} structure for "${trimmedPrompt}"${reasonSuffix}. Please try again.`);
    }
  }
  if (signal && signal.aborted) throw new Error('Stopped by user.');

  const getCommandBounds = (cmds) => {
    let minX = Infinity, maxX = -Infinity, minY = 0, maxY = 12, minZ = Infinity, maxZ = -Infinity;
    const num = (t) => Math.round(Number(String(t || '0').replace(/^~/, '')) || 0);
    for (const c of cmds) {
      const mF = String(c).match(/^fill\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)/i);
      if (mF) {
        const xs = [num(mF[1]), num(mF[4])], ys = [num(mF[2]), num(mF[5])], zs = [num(mF[3]), num(mF[6])];
        minX = Math.min(minX, ...xs); maxX = Math.max(maxX, ...xs);
        minY = Math.min(minY, ...ys); maxY = Math.max(maxY, ...ys);
        minZ = Math.min(minZ, ...zs); maxZ = Math.max(maxZ, ...zs);
        continue;
      }
      const mS = String(c).match(/^setblock\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)/i);
      if (mS) {
        const x = num(mS[1]), y = num(mS[2]), z = num(mS[3]);
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      }
    }
    if (!Number.isFinite(minX)) return { minX: -12, maxX: 24, minY: 0, maxY: 24, minZ: -12, maxZ: 12 };
    return { minX, maxX, minY, maxY, minZ, maxZ };
  };
  const filterSafeAdditiveCommands = (cmds, bounds, isProtectedStructure, allowWaterFlag, allowChestFlag) => {
    const num = (t) => Math.round(Number(String(t || '0').replace(/^~/, '')) || 0);
    return (Array.isArray(cmds) ? cmds : []).filter((c) => {
      const str = String(c || '');
      if (!allowWaterFlag && LIQUID_BLOCK_RE.test(str)) return false;
      if (!allowChestFlag && UNREQUESTED_STORAGE_RE.test(str)) return false;
      const mF = str.match(/^fill\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(.+)$/i);
      if (mF) {
        const lx = Math.min(num(mF[1]), num(mF[4])), hx = Math.max(num(mF[1]), num(mF[4]));
        const hy = Math.max(num(mF[2]), num(mF[5]));
        const lz = Math.min(num(mF[3]), num(mF[6])), hz = Math.max(num(mF[3]), num(mF[6]));
        const ly = Math.min(num(mF[2]), num(mF[5]));
        const blk = String(mF[7] || '').toLowerCase();
        const isAirBlk = /\b(?:air|cave_air|void_air)\b/.test(blk);
        const wSpan = hx - lx + 1;
        const hSpan = hy - ly + 1;
        const dSpan = hz - lz + 1;
        const vol = wSpan * hSpan * dSpan;
        if (isAirBlk && vol > 12) return false;
        if (hy > bounds.maxY + 4) return false;
        const overlaps = hx >= bounds.minX - 3 && lx <= bounds.maxX + 3 && hz >= bounds.minZ - 3 && lz <= bounds.maxZ + 3;
        // Block floating disc plates, giant upper slabs & red/clashing ribs added onto protected towers/landmarks
        if (isProtectedStructure && hy > 4 && overlaps) {
          if (wSpan >= 6 && dSpan >= 6) return false;
          if (vol >= 16 || /red_concrete|red_wool|crimson|netherrack|redstone_block/i.test(blk)) return false;
        }
        if (vol >= 48 || (hSpan >= 6 && vol >= 24)) return false;
        return true;
      }
      const mS = str.match(/^setblock\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(.+)$/i);
      if (mS) {
        if (num(mS[2]) > bounds.maxY + 4) return false;
      }
      return true;
    });
  };
  let shellBounds = getCommandBounds(allCommands);
  const isProtectedStructure = /\b(?:parabolicLatticeTower|parabolic_lattice_tower|skybridgeTower|skybridge_tower|taperedSkyscraper|tapered_skyscraper|medievalCastle|medieval_castle|castle|suspensionBridge|suspension_bridge|archBridge|arch_bridge|heartSculpture|heart_sculpture|voxelSculpt|voxel_sculpt|sculpt)\s*\(/.test(shellRaw)
    || /\b(eiff[el]+|effil[el]*|kingdom|khalifa|kalifa|faisalia|castle|castel|tower|bridge|airplane|plane|ship|car|heart|organ|anatomy|brain|lung|skeleton|statue|monument|pyramid|dragon|robot)\b/i.test(trimmedPrompt)
    || allCommands.length >= 140;

  if (totalPasses >= 4 && !(signal && signal.aborted)) {
    curStage += 1;
    emit({ phase: 'rendering', sent: stepPct(), total: 100, failed: 0, message: `Stage ${curStage}/${totalPasses}: Auditing 3D voxels, Redstone observers/pistons & component scope…` });
    try {
      const audit1 = auditMinecraftBuild(allCommands, null, { prompt: trimmedPrompt, isStandaloneContraption, allowWater: userAskedWater, allowChest: userAskedChest });
      const qaPrompt = `PROGRAMMATIC 3D AUDIT REPORT:\n${audit1.summaryText}\n\nASCII FRONT ELEVATION (.=air R=redstone G=glass W=water #=solid):\n${audit1.asciiElevation}\n\nORIGINAL REQUEST: ${trimmedPrompt}${scopeDirective}\nBOUNDS: X=${shellBounds.minX}..${shellBounds.maxX}, Y=${shellBounds.minY}..${shellBounds.maxY}, Z=${shellBounds.minZ}..${shellBounds.maxZ}\n\n` +
        (audit1.scopeViolation
          ? 'CRITICAL DEFECT: A giant unrequested brick/wood building was detected around a standalone contraption! Start with REBUILD_FULL cleanly on line 1, then output ONE clean ```briefmc blueprint building ONLY the standalone requested contraption (NO building walls/roof)!'
          : (audit1.missingRedstone
            ? 'CRITICAL DEFECT: Zero observers or pistons were placed! Start with REBUILD_FULL cleanly on line 1, then output ONE clean ```briefmc blueprint using `flyingMachineElevator(...)` and/or `placeObserver(...)`, `placePiston(...)`, `placeRepeater(...)` with exact facing directions!'
            : 'Review the audit & elevation above. If main structure is missing key mechanism/facade parts or is wrong, start with REBUILD_FULL and output a clean fixed ```briefmc blueprint. Otherwise output ONLY ONE small additive ```briefmc blueprint (DO NOT clear(), NO extra discs/walls/chests/furnaces/water) adding missing subtle plaza landscaping (y <= 3) or precision details!'));
      const qaRaw = await safeInvoke(sysPrompt, qaPrompt, combinedImages, 0.2, maxOut, tCfg, 'qa1');
      if (qaRaw) {
        const wantsRebuild = /^\s*REBUILD_FULL\b/im.test(qaRaw);
        const qaCompiled = compileBlueprintOrCommands(qaRaw, edition, mcVersion, wantsRebuild ? bpOpts : Object.assign({}, bpOpts, { isAdditivePass: true }));
        if (wantsRebuild) {
          const hasPartialQa = (qaCompiled.rejected || []).some((r) => r && r.command === 'briefmc_partial');
          const qaBounds = getCommandBounds(qaCompiled.valid);
          const tallOk = !multiExpectsTall || qaBounds.maxY >= Math.round((shellBounds.maxY || 0) * 0.85);
          const allowRebuild = audit1.scopeViolation || audit1.missingRedstone || (
            qaCompiled.valid.length >= Math.round(allCommands.length * 0.9) && !hasPartialQa && tallOk
          );
          if (allowRebuild && qaCompiled.valid.length) {
            allCommands = qaCompiled.valid.slice();
            shellBounds = getCommandBounds(allCommands);
            allRejected.push(...qaCompiled.rejected);
          }
        } else if (qaCompiled.valid.length) {
          allCommands.push(...filterSafeAdditiveCommands(qaCompiled.valid, shellBounds, isProtectedStructure, userAskedWater, userAskedChest));
          allRejected.push(...qaCompiled.rejected);
        }
        rawChunks.push(qaRaw);
      }
      await deepPause(1800);
    } catch (e) {
      if (signal && signal.aborted) throw e;
      console.warn('[mc] qa1 pass skipped:', e && e.message);
    }
    if (signal && signal.aborted) throw new Error('Stopped by user.');
  }

  const remainingAddStages = Math.max(0, totalPasses - curStage - (totalPasses >= 8 ? 1 : 0));
  for (let sIdx = 0; sIdx < remainingAddStages; sIdx++) {
    if (signal && signal.aborted) break;
    curStage += 1;
    try {
      const isWiring = sIdx === 0 && (userAskedElevator || userAskedRail || isStandaloneContraption);
      const liveAudit = auditMinecraftBuild(allCommands, null, { prompt: trimmedPrompt, isStandaloneContraption, allowWater: userAskedWater, allowChest: userAskedChest });
      emit({
        phase: 'generating',
        sent: stepPct(),
        total: 100,
        failed: 0,
        message: isWiring
          ? `Stage ${curStage}/${totalPasses}: Engineering Redstone observers, sticky pistons & call circuits…`
          : `Stage ${curStage}/${totalPasses}: Polishing proportions, plaza lighting & trim details (${sIdx + 1}/${remainingAddStages})…`
      });
      const refinePrompt = `ORIGINAL REQUEST: ${trimmedPrompt}${scopeDirective}\nCURRENT AUDIT: ${liveAudit.summaryText}\nCURRENT BOUNDS: X=${shellBounds.minX}..${shellBounds.maxX}, Y=${shellBounds.minY}..${shellBounds.maxY}, Z=${shellBounds.minZ}..${shellBounds.maxZ}\n\n` +
        (isWiring
          ? 'Output ONE focused ```briefmc blueprint (DO NOT clear(), NO walls/boxes/chests/furnaces/water) adding/verifying precision Redstone observers (`placeObserver`), sticky pistons (`placePiston`), repeaters (`placeRepeater`), call buttons, status lamps, and signal lines.'
          : 'Output ONE subtle additive ```briefmc blueprint (DO NOT clear(), NEVER add floating discs/platforms above y=3, ZERO chests/furnaces/water) adding ground-level plaza lamps, greenery, or delicate architectural accent lights ONLY.');
      const addRaw = await safeInvoke(sysPrompt, refinePrompt, combinedImages, 0.2, maxOut, tCfg, `refine_${sIdx + 1}`);
      if (addRaw) {
        const addCompiled = compileBlueprintOrCommands(addRaw, edition, mcVersion, Object.assign({}, bpOpts, { isAdditivePass: true }));
        if (addCompiled.valid.length) {
          allCommands.push(...filterSafeAdditiveCommands(addCompiled.valid, shellBounds, isProtectedStructure, userAskedWater, userAskedChest));
          allRejected.push(...addCompiled.rejected);
        }
        rawChunks.push(addRaw);
      }
      await deepPause(1800);
    } catch (e) {
      if (signal && signal.aborted) throw e;
      console.warn('[mc] refine pass skipped:', sIdx + 1, e && e.message);
      continue;
    }
  }

  if (totalPasses >= 8 && !(signal && signal.aborted)) {
    curStage += 1;
    emit({ phase: 'rendering', sent: 94, total: 100, failed: 0, message: `Stage ${curStage}/${totalPasses}: Final Chief Engineer voxel QA verification…` });
    try {
      const audit2 = auditMinecraftBuild(allCommands, null, { prompt: trimmedPrompt, isStandaloneContraption, allowWater: userAskedWater, allowChest: userAskedChest });
      const qa2Raw = await safeInvoke(
        sysPrompt,
        `FINAL QA AUDIT:\n${audit2.summaryText}\n\nASCII ELEVATION:\n${audit2.asciiElevation}\n\nRequest: ${trimmedPrompt}${scopeDirective}\nOutput ONE clean \`\`\`briefmc blueprint (DO NOT clear(), ZERO chests/furnaces/water, ZERO floating discs above y=3) fixing any minor accent light or signage polish.`,
        combinedImages,
        0.16,
        maxOut,
        tCfg,
        'qa2'
      );
      if (qa2Raw) {
        const qa2Comp = compileBlueprintOrCommands(qa2Raw, edition, mcVersion, Object.assign({}, bpOpts, { isAdditivePass: true }));
        if (qa2Comp.valid.length) {
          allCommands.push(...filterSafeAdditiveCommands(qa2Comp.valid, shellBounds, isProtectedStructure, userAskedWater, userAskedChest));
          allRejected.push(...qa2Comp.rejected);
        }
        rawChunks.push(qa2Raw);
      }
    } catch (e) {
      if (signal && signal.aborted) throw e;
      console.warn('[mc] qa2 pass skipped:', e && e.message);
    }
  }

  const certifiedCommands = sanitizeGeneratedBuildCommands(
    allCommands.slice(0, MAX_COMMANDS).map((c) => sanitizeCommandForEdition(c, edition, verInf)),
    bpOpts
  );
  return {
    model: chosenModel,
    rawText: rawChunks.join('\n\n'),
    commands: certifiedCommands,
    rejected: allRejected,
    usage: usageTotals,
    usageWeight: depth.usageWeight,
    patienceLabel: depth.patienceLabel,
    passes: usageTotals.passes || totalPasses
  };
}

/**
 * Builds the exact Mojang-compatible `pack.mcmeta` object for any Java version (`1.13` to `26.4+`).
 * Crucial: 1.21.9+ / 26.x reject `supported_formats` and require `[major, minor]` `min_format` / `max_format`.
 */
function buildPackMcmeta(mcVersion = '1.21.4', dataVersion = 0) {
  const ver = parseMcVersion(mcVersion);
  const dv = Number(dataVersion) || 0;
  const is219Plus = ver.family === '26plus'
    || (ver.major === 1 && ver.minor === 21 && ver.patch >= 9)
    || dv >= 4530;

  if (is219Plus) {
    return {
      pack: {
        description: 'Brief Builder Real Datapack',
        min_format: [88, 0],
        max_format: [999, 0]
      }
    };
  }

  const is202To218 = (ver.major === 1 && ver.minor === 21 && ver.patch < 9)
    || (ver.major === 1 && ver.minor === 20 && ver.patch >= 2)
    || (dv >= 3578 && dv > 0 && dv < 4530);

  if (is202To218) {
    return {
      pack: {
        description: 'Brief Builder Real Datapack',
        pack_format: 48,
        supported_formats: [18, 87]
      }
    };
  }

  let legacyFormat = 15;
  if (ver.major === 1) {
    if (ver.minor <= 14) legacyFormat = 4;
    else if (ver.minor === 15) legacyFormat = 5;
    else if (ver.minor === 16) legacyFormat = 6;
    else if (ver.minor === 17) legacyFormat = 7;
    else if (ver.minor === 18) legacyFormat = 8;
    else if (ver.minor === 19 && ver.patch < 4) legacyFormat = 10;
    else if (ver.minor === 19 && ver.patch >= 4) legacyFormat = 12;
    else if (ver.minor === 20) legacyFormat = 15;
  }

  return {
    pack: {
      pack_format: legacyFormat,
      description: 'Brief Builder Real Datapack'
    }
  };
}

async function writeJavaDatapack(worldPath, commands, mcVersion = '1.21.4', dataVersion = 0) {
  if (!worldPath || !fs.existsSync(worldPath)) {
    throw new Error('Minecraft Java world folder not found.');
  }
  const rawVerStr = String(mcVersion || '').trim();
  const isAutoVer = !rawVerStr || /^(?:auto|automatic|latest)$/i.test(rawVerStr);
  const dv = Number(dataVersion) || 0;
  let verInfo = parseMcVersion(mcVersion);
  if (isAutoVer && dv > 0) {
    if (dv >= 4530) verInfo = { raw: `dv:${dv}`, major: 26, minor: 4, patch: 0, family: '26plus' };
    else if (dv >= 3953) verInfo = { raw: `dv:${dv}`, major: 1, minor: 21, patch: 4, family: '1.21plus' };
    else if (dv >= 3463) verInfo = { raw: `dv:${dv}`, major: 1, minor: 20, patch: 4, family: '1.20' };
    else if (dv >= 2724) verInfo = { raw: `dv:${dv}`, major: 1, minor: 18, patch: 2, family: '1.17_1.19' };
    else if (dv >= 1519) verInfo = { raw: `dv:${dv}`, major: 1, minor: 16, patch: 5, family: '1.13_1.16' };
    else if (dv >= 1139) verInfo = { raw: `dv:${dv}`, major: 1, minor: 12, patch: 2, family: '1.12' };
  }
  const hasExplicitVersion = !isAutoVer || dv > 0;
  const cleanCmds = (Array.isArray(commands) ? commands.filter(Boolean) : [])
    .map((c) => sanitizeCommandForEdition(c, 'java', verInfo))
    .filter((c) => c && !/^\/?gamerule\b/i.test(c));
  const dpRoot = path.join(worldPath, 'datapacks', 'brief_builder');
  const fnDirNew = path.join(dpRoot, 'data', 'brief', 'function');
  const fnDirOld = path.join(dpRoot, 'data', 'brief', 'functions');

  // Wipe entire datapack folder cleanly so Java never executes stale functions from prior builds/conversations
  await fsp.rm(dpRoot, { recursive: true, force: true });
  const buildId = crypto.randomBytes(4).toString('hex');

  const useSingularFn = verInfo.family === '26plus' || verInfo.family === '1.21plus' || dv >= 3953;
  const targetDirs = [];
  if (verInfo.family === '1.12') {
    const legacy112Dir = path.join(worldPath, 'data', 'functions', 'brief');
    await fsp.mkdir(legacy112Dir, { recursive: true });
    targetDirs.push(legacy112Dir);
    await fsp.mkdir(fnDirOld, { recursive: true });
    targetDirs.push(fnDirOld);
  } else if (!hasExplicitVersion) {
    // Unknown version: emit BOTH 1.21+ `function/` and legacy `functions/` so reload always finds `brief:build`
    await fsp.mkdir(fnDirNew, { recursive: true });
    await fsp.mkdir(fnDirOld, { recursive: true });
    targetDirs.push(fnDirNew, fnDirOld);
  } else if (useSingularFn) {
    await fsp.mkdir(fnDirNew, { recursive: true });
    targetDirs.push(fnDirNew);
  } else {
    await fsp.mkdir(fnDirOld, { recursive: true });
    targetDirs.push(fnDirOld);
  }

  const mcmeta = JSON.stringify(buildPackMcmeta(isAutoVer && verInfo.raw !== 'auto' ? verInfo.raw : mcVersion, dv), null, 2);
  await fsp.writeFile(path.join(dpRoot, 'pack.mcmeta'), mcmeta, 'utf8');

  const chunkSize = 5000;
  const chunkNames = [];
  const filesWritten = [];

  if (cleanCmds.length === 0) {
    const zName = `chunk_${buildId}_0`;
    chunkNames.push(zName);
    for (const dir of targetDirs) {
      const p = path.join(dir, `${zName}.mcfunction`);
      await fsp.writeFile(p, 'say Brief Builder paired!\n', 'utf8');
      filesWritten.push(p);
    }
  } else {
    for (let i = 0; i < cleanCmds.length; i += chunkSize) {
      const idx = chunkNames.length;
      const name = `chunk_${buildId}_${idx}`;
      chunkNames.push(name);
      const chunkBody = cleanCmds.slice(i, i + chunkSize).join('\n') + '\n';
      for (const dir of targetDirs) {
        const p = path.join(dir, `${name}.mcfunction`);
        await fsp.writeFile(p, chunkBody, 'utf8');
        filesWritten.push(p);
      }
    }
  }

  // Anchor coordinates to a stationary world entity at @p so player movement never shifts chunk placement!
  const supportsMarker = verInfo.family === '26plus' || verInfo.family === '1.21plus' || verInfo.family === '1.20' || verInfo.family === '1.17_1.19';
  const masterLines = [];
  if (verInfo.family !== '1.12' && verInfo.family !== 'legacy') {
    const anchorSummon = supportsMarker
      ? 'execute at @p run summon minecraft:marker ~ ~ ~ {Tags:["brief_anchor"]}'
      : 'execute at @p run summon minecraft:armor_stand ~ ~ ~ {Invisible:1b,Marker:1b,NoGravity:1b,Tags:["brief_anchor"]}';
    masterLines.push('kill @e[tag=brief_anchor]');
    masterLines.push(anchorSummon);
    chunkNames.forEach((n) => masterLines.push(`execute at @e[tag=brief_anchor,limit=1] run function brief:${n}`));
    masterLines.push('kill @e[tag=brief_anchor]');
  } else {
    chunkNames.forEach((n) => masterLines.push(`function brief:${n}`));
  }
  masterLines.push(`tellraw @a {"text":"Brief Builder: done ${buildId}","color":"green"}`);

  const masterBody = masterLines.join('\n') + '\n';
  for (const dir of targetDirs) {
    const pUnique = path.join(dir, `build_${buildId}.mcfunction`);
    await fsp.writeFile(pUnique, masterBody, 'utf8');
    filesWritten.push(pUnique);
    const p = path.join(dir, 'build.mcfunction');
    await fsp.writeFile(p, masterBody, 'utf8');
    filesWritten.push(p);
  }

  return {
    buildId,
    datapackPath: dpRoot,
    filesWritten,
    commandCount: cleanCmds.length,
    chunks: chunkNames.length
  };
}

function readLogDelta(logPath, fromOffset) {
  try {
    if (!logPath || !fs.existsSync(logPath)) return '';
    const st = fs.statSync(logPath);
    const start = st.size < fromOffset ? 0 : fromOffset;
    if (st.size <= start) return '';
    const fd = fs.openSync(logPath, 'r');
    try {
      const len = st.size - start;
      const buf = Buffer.allocUnsafe(len);
      fs.readSync(fd, buf, 0, len, start);
      return buf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch (_) {
    return '';
  }
}

const LAUNCHER_DEFS = Object.freeze([
  { id: 'official', name: 'Minecraft Launcher (Official)' },
  { id: 'curseforge', name: 'CurseForge' },
  { id: 'lunar', name: 'Lunar Client' },
  { id: 'modrinth', name: 'Modrinth App' },
  { id: 'prism', name: 'PrismLauncher' },
  { id: 'dawn', name: 'Dawn' },
  { id: 'feather', name: 'Feather Launcher' },
  { id: 'badlion', name: 'Badlion Client' },
  { id: 'multimc', name: 'MultiMC' },
  { id: 'atlauncher', name: 'ATLauncher' },
  { id: 'tlauncher', name: 'TLauncher' }
]);

function inferLauncherId(str) {
  const s = String(str || '').toLowerCase();
  if (!s) return 'official';
  if (s.includes('curseforge')) return 'curseforge';
  if (s.includes('lunar')) return 'lunar';
  if (s.includes('modrinth') || s.includes('theseus')) return 'modrinth';
  if (s.includes('prism')) return 'prism';
  if (s.includes('polymc')) return 'prism';
  if (s.includes('multimc')) return 'multimc';
  if (s.includes('feather')) return 'feather';
  if (s.includes('badlion')) return 'badlion';
  if (s.includes('atlauncher')) return 'atlauncher';
  if (s.includes('gdlauncher')) return 'gdlauncher';
  if (s.includes('dawn')) return 'dawn';
  if (s.includes('tlauncher')) return 'tlauncher';
  return 'official';
}

function extractRequestedLauncher(prompt) {
  const p = String(prompt || '').toLowerCase();
  if (!p) return '';
  if (/\bcurs(?:e|er|or)\s*forge\b/.test(p)) return 'curseforge';
  if (/\blunar(\s+client)?\b/.test(p)) return 'lunar';
  if (/\bmodrinth\b/.test(p)) return 'modrinth';
  if (/\bprism(\s*launcher)?\b/.test(p)) return 'prism';
  if (/\bdawn\b/.test(p)) return 'dawn';
  if (/\bfeather\b/.test(p)) return 'feather';
  if (/\bbadlion\b/.test(p)) return 'badlion';
  if (/\bmulti\s*mc\b/.test(p)) return 'multimc';
  if (/\bat\s*launcher\b/.test(p)) return 'atlauncher';
  if (/\btlauncher\b/.test(p)) return 'tlauncher';
  if (/\b(official|vanilla)\s*(minecraft\s*)?(launcher|client)?\b/.test(p)) return 'official';
  return '';
}

function detectInstalledLaunchers() {
  const home = os.homedir();
  const localApp = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const progData = process.env.ProgramData || 'C:\\ProgramData';
  const publicDir = process.env.PUBLIC || 'C:\\Users\\Public';

  const specs = process.platform === 'win32'
    ? [
      { id: 'official', name: 'Minecraft Launcher (Official)', kind: 'exe', paths: ['C:\\XboxGames\\Minecraft Launcher\\Content\\Minecraft.exe', path.join(localApp, 'Programs', 'Minecraft Launcher', 'MinecraftLauncher.exe'), 'C:\\Program Files (x86)\\Minecraft Launcher\\MinecraftLauncher.exe'] },
      { id: 'official', name: 'Minecraft Launcher (Official)', kind: 'uwp', paths: [path.join(localApp, 'Packages', 'Microsoft.4297127D64EC6_8wekyb3d8bbwe')], uwpApp: 'shell:AppsFolder\\Microsoft.4297127D64EC6_8wekyb3d8bbwe!Minecraft' },
      { id: 'curseforge', name: 'CurseForge', kind: 'exe', paths: [path.join(localApp, 'Programs', 'CurseForge Windows', 'CurseForge.exe'), path.join(localApp, 'CurseForge', 'CurseForge.exe'), 'C:\\Program Files (x86)\\CurseForge Windows\\CurseForge.exe'] },
      { id: 'curseforge', name: 'CurseForge', kind: 'lnk', paths: [path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'CurseForge.lnk'), path.join(progData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'CurseForge.lnk'), path.join(home, 'Desktop', 'CurseForge.lnk'), path.join(publicDir, 'Desktop', 'CurseForge.lnk')] },
      { id: 'curseforge', name: 'CurseForge (Overwolf)', kind: 'exe', paths: ['C:\\Program Files (x86)\\Overwolf\\OverwolfLauncher.exe', 'C:\\Program Files\\Overwolf\\OverwolfLauncher.exe'], args: ['-launchapp', 'cchhcnglcobcogncadinidleoofbdqdjmcnlbedf'] },
      { id: 'lunar', name: 'Lunar Client', kind: 'exe', paths: [path.join(localApp, 'Programs', 'Lunar Client', 'Lunar Client.exe'), path.join(localApp, 'lunarclient', 'Lunar Client.exe')] },
      { id: 'modrinth', name: 'Modrinth App', kind: 'exe', paths: [path.join(localApp, 'Programs', 'Modrinth App', 'Modrinth App.exe'), path.join(localApp, 'Modrinth App', 'Modrinth App.exe')] },
      { id: 'prism', name: 'PrismLauncher', kind: 'exe', paths: [path.join(localApp, 'Programs', 'PrismLauncher', 'prismlauncher.exe'), 'C:\\Program Files\\PrismLauncher\\prismlauncher.exe'] },
      { id: 'dawn', name: 'Dawn', kind: 'exe', paths: [path.join(localApp, 'Programs', 'Dawn', 'Dawn.exe'), path.join(appData, 'Dawn', 'Dawn.exe')] },
      { id: 'feather', name: 'Feather Launcher', kind: 'exe', paths: [path.join(localApp, 'Programs', 'Feather Launcher', 'Feather Launcher.exe')] },
      { id: 'badlion', name: 'Badlion Client', kind: 'exe', paths: ['C:\\Program Files\\Badlion Client\\Badlion Client.exe', path.join(localApp, 'Programs', 'Badlion Client', 'Badlion Client.exe')] },
      { id: 'multimc', name: 'MultiMC', kind: 'exe', paths: [path.join(localApp, 'Programs', 'MultiMC', 'MultiMC.exe'), path.join(appData, 'MultiMC', 'MultiMC.exe')] },
      { id: 'atlauncher', name: 'ATLauncher', kind: 'exe', paths: [path.join(appData, 'ATLauncher', 'ATLauncher.exe')] },
      { id: 'tlauncher', name: 'TLauncher', kind: 'exe', paths: [path.join(appData, '.minecraft', 'TLauncher.exe'), path.join(appData, '.tlauncher', 'TLauncher.exe')] }
    ]
    : [
      { id: 'official', name: 'Minecraft Launcher (Official)', kind: 'exe', paths: ['/usr/bin/minecraft-launcher', '/usr/local/bin/minecraft-launcher'] },
      { id: 'prism', name: 'PrismLauncher', kind: 'exe', paths: ['/usr/bin/prismlauncher', '/usr/local/bin/prismlauncher'] },
      { id: 'modrinth', name: 'Modrinth App', kind: 'exe', paths: ['/usr/bin/modrinth-app', '/usr/local/bin/modrinth-app'] },
      { id: 'curseforge', name: 'CurseForge', kind: 'exe', paths: ['/usr/bin/curseforge', '/opt/CurseForge/curseforge'] },
      { id: 'lunar', name: 'Lunar Client', kind: 'exe', paths: ['/usr/bin/lunarclient', path.join(home, 'Applications', 'Lunar Client.AppImage')] }
    ];

  const found = [];
  const seenIds = new Set();
  for (const sp of specs) {
    if (seenIds.has(sp.id)) continue;
    for (const p of sp.paths) {
      try {
        if (p && fs.existsSync(p)) {
          if (sp.id === 'curseforge' && p.includes('Overwolf') && !fs.existsSync(path.join(home, 'curseforge'))) {
            continue;
          }
          seenIds.add(sp.id);
          found.push({
            id: sp.id,
            name: sp.name,
            kind: sp.kind,
            exe: sp.kind === 'uwp' ? sp.uwpApp : p,
            args: sp.args || []
          });
          break;
        }
      } catch (_) {}
    }
  }
  return found;
}

async function findGameWindow(automation, edition = 'java') {
  const wins = await automation.listWindows().catch(() => []);
  const ed = String(edition || 'java').toLowerCase();
  const excludeRe = /curseforge|overwolf|lunar\s*client|modrinth|prismlauncher|launcher|installer|\bbrief\b|\blocally\b|chrome|edge|firefox|explorer|visual studio|code/i;
  if (ed === 'bedrock' || ed === 'pocket') {
    for (const w of wins) {
      const t = String((w && w.title) || '');
      const proc = String((w && w.process) || '').toLowerCase();
      if (!t || /launcher/i.test(t)) continue;
      if (proc === 'minecraft.windows' || (proc === 'applicationframehost' && /^minecraft\b/i.test(t))) {
        return w;
      }
    }
    return null;
  }
  const gameTitleRe = /minecraft|lunar client|feather|badlion|fabric|forge|neoforge|quilt|optifine|singleplayer|multiplayer|\b(?:2[5-9]|3\d)\.\d|\b1\.\d{1,2}/i;
  const javawMatches = [];
  for (const w of wins) {
    const t = String((w && w.title) || '');
    const proc = String((w && w.process) || '').toLowerCase();
    if (!t || excludeRe.test(t)) continue;
    if ((proc === 'javaw' || proc === 'java') && gameTitleRe.test(t)) return w;
    if (proc === 'javaw' || proc === 'java') javawMatches.push(w);
  }
  if (javawMatches.length) return javawMatches[0];
  for (const w of wins) {
    const t = String((w && w.title) || '');
    const proc = String((w && w.process) || '').toLowerCase();
    if (!t || excludeRe.test(t)) continue;
    if (!proc && gameTitleRe.test(t)) return w;
  }
  return null;
}

async function findLauncherWindow(automation, launcherId = '') {
  const wins = await automation.listWindows().catch(() => []);
  const id = String(launcherId || '').toLowerCase();
  const patterns = {
    curseforge: /curseforge/i,
    official: /minecraft launcher/i,
    lunar: /lunar client/i,
    modrinth: /modrinth/i,
    prism: /prism/i,
    dawn: /dawn/i,
    feather: /feather/i,
    badlion: /badlion/i,
    multimc: /multimc/i,
    atlauncher: /atlauncher/i,
    tlauncher: /tlauncher/i
  };
  const re = patterns[id] || /curseforge|minecraft launcher|lunar client|modrinth|prism|dawn|feather|badlion/i;
  for (const w of wins) {
    const t = String((w && w.title) || '');
    const proc = String((w && w.process) || '').toLowerCase();
    if (!t || proc === 'javaw' || proc === 'java') continue;
    if (/brief|locally/i.test(proc) || /^brief$/i.test(t)) continue;
    if (re.test(t) || re.test(proc)) return w;
  }
  return null;
}

async function ocrClickText(automation, screenSvc, targetRegex) {
  try {
    const d = screenSvc.currentDisplay();
    const b = (d && d.bounds) || { x: 0, y: 0, width: 1920, height: 1080 };
    const ocr = await automation.ocrScreen(b.x, b.y, b.width, b.height);
    if (!ocr) return false;
    const items = Array.isArray(ocr.lines) && ocr.lines.length ? ocr.lines : (ocr.words || []);
    for (const it of items) {
      const txt = String((it && it.text) || '').trim();
      if (txt && targetRegex.test(txt) && typeof it.x === 'number' && typeof it.y === 'number') {
        // winput.ps1 Run-RegionOcr already returns absolute physical screen centers (with no width property)
        const cx = typeof it.width === 'number' ? Math.round(b.x + it.x + it.width / 2) : Math.round(it.x);
        const cy = typeof it.height === 'number' ? Math.round(b.y + it.y + it.height / 2) : Math.round(it.y);
        await automation.move(cx, cy, 120);
        await automation.click('left', 1);
        return true;
      }
    }
  } catch (_) {}
  return false;
}

async function ensureCheatsViaLanMenu(automation, screenSvc) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const alreadyOpenToLan = await ocrClickText(automation, screenSvc, /open to lan/i);
  if (!alreadyOpenToLan) {
    await automation.keys('esc');
    await sleep(340);
    const clickedLan = await ocrClickText(automation, screenSvc, /open to lan/i);
    if (!clickedLan) return false;
  }
  await sleep(320);
  await ocrClickText(automation, screenSvc, /allow\s+(?:commands|cheats)\s*:\s*off/i);
  await sleep(180);
  const started = await ocrClickText(automation, screenSvc, /start lan world/i);
  await sleep(500);
  return started;
}

async function runChatCommand(automation, cmdLine, clipboard, opts = {}) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const cleanCmd = String(cmdLine || '').trim();
  if (!cleanCmd) return;
  const isBedrock = !!(opts && opts.isBedrock);
  const useUnicodeType = !!(opts && opts.useUnicodeType);
  let prevClip = '';
  const canClip = !useUnicodeType && !!(clipboard && typeof clipboard.writeText === 'function' && typeof clipboard.readText === 'function');
  if (canClip) {
    try { prevClip = clipboard.readText(); } catch (_) {}
    clipboard.writeText(cleanCmd);
  }
  try {
    await automation.keys('t');
    await sleep(isBedrock ? 720 : 260);
    if (isBedrock && opts && opts.screenSvc) {
      const hitField = await ocrClickText(automation, opts.screenSvc, /press\s+enter\s+to\s+send|type\s+here|chat/i).catch(() => false);
      if (!hitField) {
        try {
          const pt = opts.screenSvc.mapPoint(340, 940, { scale: 1000 });
          await automation.move(pt.native.x, pt.native.y, 80);
          await automation.click('left', 1);
        } catch (_) {}
      }
      await sleep(220);
    }
    if (!useUnicodeType && canClip) {
      // Clipboard paste bypasses Arabic / non-US IME key mapping so /, ~, : always enter cleanly!
      await automation.keys('ctrl+a');
      await sleep(60);
      await automation.keys('backspace');
      await sleep(60);
      await automation.keys('ctrl+v');
      await sleep(isBedrock ? 320 : 140);
    } else {
      await automation.type(cleanCmd);
      await sleep(isBedrock ? 320 : 140);
    }
    await automation.keys('enter');
    await sleep(isBedrock ? 360 : 120);
  } finally {
    if (canClip) {
      setTimeout(() => { try { clipboard.writeText(prevClip); } catch (_) {} }, 1500);
    }
  }
}

function extractWorldIntent(prompt, worlds = [], selectedWorldPath = '') {
  const txt = String(prompt || '').trim();
  const list = Array.isArray(worlds) ? worlds : [];
  const createNew = selectedWorldPath === '__create_new__'
    || /\b(?:create|make|start|open|build\s+in)\s+(?:a\s+)?new\s+(?:flat\s+|creative\s+|survival\s+)?world\b|\bin\s+(?:a\s+)?new\s+world\b/i.test(txt);
  const nameMatch = txt.match(/(?:new\s+world\s+(?:called|named)|call\s+(?:the\s+|it\s+)?world|world\s+(?:called|named))\s+["']?([A-Za-z0-9 _-]{2,28})["']?/i);
  const newWorldName = nameMatch ? nameMatch[1].trim() : 'Brief Builder World';

  let matchedWorld = null;
  if (!createNew && list.length) {
    const low = txt.toLowerCase();
    matchedWorld = list.find((w) => {
      const n = String((w && w.name) || '').trim().toLowerCase();
      const f = String((w && w.folderName) || '').trim().toLowerCase();
      return (n.length >= 2 && low.includes(n)) || (f.length >= 2 && low.includes(f));
    }) || null;
    if (!matchedWorld && selectedWorldPath && selectedWorldPath !== '__create_new__') {
      matchedWorld = list.find((w) => w.path === selectedWorldPath) || null;
    }
    if (!matchedWorld) {
      matchedWorld = list.find((w) => w.isOpen) || list[0] || null;
    }
  }
  return { createNew, newWorldName, matchedWorld };
}

async function ensureGameRunningAndFocused({ edition = 'java', launcher = '', world = null, createNew = false, newWorldName = 'Brief Builder World', prompt = '', extraDirs = [], automation, screenSvc, clipboard, shell, onProgress, shouldStop }) {
  const emit = (p) => { if (onProgress) try { onProgress(p); } catch (_) {} };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ed = String(edition || 'java').toLowerCase();
  let activeWorld = world;

  let gameWin = await findGameWindow(automation, ed);
  if (!gameWin) {
    const reqLauncher = extractRequestedLauncher(prompt) || launcher || (world ? inferLauncherId(world.mcRoot || world.launcher) : 'official');
    emit({ phase: 'launching', sent: 15, total: 100, failed: 0, message: `Opening ${reqLauncher} to start Minecraft…` });
    const lRes = await launchMinecraftApp({ edition: ed, launcher: reqLauncher, worldPath: world && world.path, shell });
    if (!lRes || !lRes.ok) {
      throw new Error((lRes && lRes.message) || `Could not launch ${reqLauncher}. Open Minecraft first and try again.`);
    }

    const instanceName = world && world.mcRoot ? path.basename(world.mcRoot) : '';
    let clickedPlay = false;
    const deadline = Date.now() + 65000;
    while (Date.now() < deadline) {
      if (shouldStop && shouldStop()) throw new Error('Stopped by user.');
      gameWin = await findGameWindow(automation, ed);
      if (gameWin) break;

      if (!clickedPlay && screenSvc) {
        const lWin = await findLauncherWindow(automation, reqLauncher);
        if (lWin && lWin.title) {
          await automation.focusWindow(lWin.title).catch(() => {});
          await sleep(420);
          if (instanceName && !/^\.minecraft$/i.test(instanceName)) {
            const safeRe = new RegExp(instanceName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            await ocrClickText(automation, screenSvc, safeRe);
            await sleep(450);
          }
          if (await ocrClickText(automation, screenSvc, /^\s*play\s*$/i) || await ocrClickText(automation, screenSvc, /\bplay\b|\blaunch\b/i)) {
            clickedPlay = true;
            emit({ phase: 'launching', sent: 45, total: 100, failed: 0, message: `Clicked Play in ${lRes.launcherName || reqLauncher} — waiting for Minecraft window…` });
          }
        }
      }
      await sleep(1200);
    }
    if (!gameWin) {
      throw new Error(`Opened ${lRes.launcherName || reqLauncher}, but Minecraft game window has not opened yet. Click Play or wait for the game to load.`);
    }
  }

  await automation.focusWindow(gameWin.title);
  await sleep(420);
  if (shouldStop && shouldStop()) throw new Error('Stopped by user.');

  if (screenSvc) {
    const resumeRe = ed === 'java' ? /back to game/i : /resume game/i;
    if (await ocrClickText(automation, screenSvc, resumeRe)) {
      await sleep(260);
      return { gameWin, activeWorld };
    }

    if (ed === 'java' && await ocrClickText(automation, screenSvc, /^singleplayer$/i)) {
      await sleep(750);
      const wantNew = !!createNew || !activeWorld;
      if (wantNew) {
        emit({ phase: 'world', sent: 65, total: 100, failed: 0, message: `Creating new Creative world "${newWorldName}" with Cheats ON…` });
        const beforePaths = new Set((await findJavaWorlds(extraDirs).catch(() => [])).map((w) => w.path));
        await ocrClickText(automation, screenSvc, /create new world/i);
        await sleep(750);
        if (newWorldName && newWorldName !== 'Brief Builder World' && clipboard) {
          try {
            const prevClip = clipboard.readText();
            clipboard.writeText(newWorldName);
            await automation.keys('ctrl+a');
            await sleep(40);
            await automation.keys('ctrl+v');
            await sleep(80);
            clipboard.writeText(prevClip || '');
          } catch (_) {}
        }
        if (await ocrClickText(automation, screenSvc, /game mode:\s*survival/i)) {
          await sleep(200);
        }
        await ocrClickText(automation, screenSvc, /allow\s+(?:commands|cheats)\s*:\s*off/i);
        await sleep(200);
        await ocrClickText(automation, screenSvc, /create new world/i);

        const worldDeadline = Date.now() + 35000;
        while (Date.now() < worldDeadline) {
          if (shouldStop && shouldStop()) throw new Error('Stopped by user.');
          await sleep(1400);
          const nowWorlds = await findJavaWorlds(extraDirs).catch(() => []);
          const fresh = nowWorlds.find((w) => !beforePaths.has(w.path)) || nowWorlds.find((w) => w.isOpen);
          if (fresh) {
            activeWorld = fresh;
            break;
          }
        }
        await sleep(2500);
      } else {
        emit({ phase: 'world', sent: 70, total: 100, failed: 0, message: `Opening Java world "${activeWorld.name}"…` });
        if (activeWorld && activeWorld.name) {
          const wRe = new RegExp(activeWorld.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
          await ocrClickText(automation, screenSvc, wRe);
          await sleep(320);
        }
        await ocrClickText(automation, screenSvc, /play selected world/i);
        await sleep(4000);
      }
    } else if ((ed === 'bedrock' || ed === 'pocket') && await ocrClickText(automation, screenSvc, /^\s*play\s*$/i)) {
      await sleep(900);
      const wantNew = !!createNew || !activeWorld;
      if (wantNew) {
        emit({ phase: 'world', sent: 65, total: 100, failed: 0, message: `Creating new Bedrock Creative world…` });
        await ocrClickText(automation, screenSvc, /create new/i);
        await sleep(600);
        await ocrClickText(automation, screenSvc, /create new world/i);
        await sleep(800);
        await ocrClickText(automation, screenSvc, /\bcreative\b/i);
        await sleep(250);
        await ocrClickText(automation, screenSvc, /^\s*create\s*$/i);
        await sleep(6000);
      } else if (activeWorld && activeWorld.name) {
        emit({ phase: 'world', sent: 70, total: 100, failed: 0, message: `Opening Bedrock world "${activeWorld.name}"…` });
        const wRe = new RegExp(activeWorld.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        await ocrClickText(automation, screenSvc, wRe);
        await sleep(5000);
      }
    }
  }
  return { gameWin, activeWorld };
}

function getBedrockComMojangDirs() {
  if (process.platform !== 'win32') return [];
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const dirs = [];
  try {
    const pkgsDir = path.join(localApp, 'Packages');
    if (fs.existsSync(pkgsDir)) {
      for (const e of fs.readdirSync(pkgsDir, { withFileTypes: true })) {
        if (e.isDirectory() && /^Microsoft\.Minecraft/i.test(e.name)) {
          dirs.push(path.join(pkgsDir, e.name, 'LocalState', 'games', 'com.mojang'));
        }
      }
    }
  } catch (_) {}
  for (const base of [path.join(appData, 'Minecraft Bedrock'), path.join(appData, 'Minecraft Bedrock Preview')]) {
    dirs.push(path.join(base, 'games', 'com.mojang'));
    try {
      const usersDir = path.join(base, 'Users');
      if (fs.existsSync(usersDir)) {
        for (const e of fs.readdirSync(usersDir, { withFileTypes: true })) {
          if (e.isDirectory()) dirs.push(path.join(usersDir, e.name, 'games', 'com.mojang'));
        }
      }
    } catch (_) {}
  }
  return [...new Set(dirs)];
}

function patchBedrockOptionsText(rawText) {
  let text = String(rawText || '');
  let changed = false;
  if (/^websockets_enabled:/m.test(text)) {
    if (!/^websockets_enabled:1\b/m.test(text)) {
      text = text.replace(/^websockets_enabled:\d+/m, 'websockets_enabled:1');
      changed = true;
    }
  } else {
    text = text.trimEnd() + '\nwebsockets_enabled:1\n';
    changed = true;
  }
  if (/^websocket_encryption:/m.test(text)) {
    if (!/^websocket_encryption:0\b/m.test(text)) {
      text = text.replace(/^websocket_encryption:\d+/m, 'websocket_encryption:0');
      changed = true;
    }
  } else {
    text = text.trimEnd() + '\nwebsocket_encryption:0\n';
    changed = true;
  }
  return { text, changed };
}

function findBedrockWorlds() {
  const worlds = [];
  for (const mojangDir of getBedrockComMojangDirs()) {
    const mwDir = path.join(mojangDir, 'minecraftWorlds');
    try {
      if (!fs.existsSync(mwDir)) continue;
      for (const entry of fs.readdirSync(mwDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const wPath = path.join(mwDir, entry.name);
        const levelDat = path.join(wPath, 'level.dat');
        const levelNameTxt = path.join(wPath, 'levelname.txt');
        if (!fs.existsSync(levelDat) && !fs.existsSync(levelNameTxt)) continue;
        let name = entry.name;
        try {
          if (fs.existsSync(levelNameTxt)) {
            const raw = fs.readFileSync(levelNameTxt, 'utf8').trim();
            if (raw) name = raw;
          }
        } catch (_) {}
        let mtimeMs = 0;
        try {
          mtimeMs = fs.statSync(fs.existsSync(levelDat) ? levelDat : levelNameTxt).mtimeMs;
        } catch (_) {}
        worlds.push({
          name,
          folderName: entry.name,
          path: wPath,
          edition: 'bedrock',
          launcher: 'Minecraft Bedrock',
          mcVersion: 'Bedrock',
          allowCommands: true,
          isOpen: false,
          mtimeMs
        });
      }
    } catch (_) {}
  }
  worlds.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return worlds;
}

async function prepareWindowsBedrockSetup({ runUacLoopbackFix = false } = {}) {
  const out = {
    websocketsEnabledFixed: false,
    encryptionFixed: false,
    loopbackExempt: process.platform !== 'win32',
    loopbackJustUnlocked: false
  };
  if (process.platform !== 'win32') return out;

  for (const mojangDir of getBedrockComMojangDirs()) {
    const optPath = path.join(mojangDir, 'minecraftpe', 'options.txt');
    try {
      if (!fs.existsSync(optPath)) continue;
      const raw = fs.readFileSync(optPath, 'utf8');
      const patched = patchBedrockOptionsText(raw);
      if (patched.changed) {
        fs.writeFileSync(optPath, patched.text, 'utf8');
        out.websocketsEnabledFixed = true;
        out.encryptionFixed = true;
      }
    } catch (_) {}
  }

  const checkLoopback = () => new Promise((resolve) => {
    execFile('CheckNetIsolation.exe', ['LoopbackExempt', '-s'], { windowsHide: true, timeout: 4000 }, (err, stdout) => {
      if (err || !stdout) return resolve(false);
      resolve(/microsoft\.minecraft/i.test(String(stdout)));
    });
  });

  out.loopbackExempt = await checkLoopback();
  if (!out.loopbackExempt && runUacLoopbackFix) {
    await new Promise((resolve) => {
      const psInner = 'CheckNetIsolation LoopbackExempt -a -n="Microsoft.MinecraftUWP_8wekyb3d8bbwe"; CheckNetIsolation LoopbackExempt -a -n="Microsoft.MinecraftWindowsBeta_8wekyb3d8bbwe"';
      const enc = Buffer.from(psInner, 'utf16le').toString('base64');
      const cmd = `Start-Process powershell.exe -Verb RunAs -Wait -ArgumentList '-NoProfile','-EncodedCommand','${enc}'`;
      execFile('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true, timeout: 25000 }, () => resolve());
    });
    out.loopbackExempt = await checkLoopback();
    out.loopbackJustUnlocked = out.loopbackExempt;
  }
  return out;
}

async function autoEnableBedrockWebsocketsInGame(automation, screenSvc) {
  if (!screenSvc) return false;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    await automation.keys('esc');
    await sleep(420);
    if (!(await ocrClickText(automation, screenSvc, /^\s*settings\s*$/i))) {
      return false;
    }
    await sleep(650);
    const hitCreator = await ocrClickText(automation, screenSvc, /\bcreator\b/i)
      || await ocrClickText(automation, screenSvc, /\bgeneral\b|\bprofile\b/i);
    if (hitCreator) await sleep(450);

    const d = screenSvc.currentDisplay();
    const b = (d && d.bounds) || { x: 0, y: 0, width: 1920, height: 1080 };
    const ocr = await automation.ocrScreen(b.x, b.y, b.width, b.height).catch(() => null);
    const items = ocr ? (Array.isArray(ocr.lines) && ocr.lines.length ? ocr.lines : (ocr.words || [])) : [];
    let toggled = false;
    for (const it of items) {
      const txt = String((it && it.text) || '').trim();
      if (/enable\s*websockets|websockets\s*enabled|allow\s*websocket/i.test(txt) && typeof it.x === 'number' && typeof it.y === 'number') {
        const cx = typeof it.width === 'number' ? Math.round(b.x + it.x + it.width / 2) : Math.round(it.x);
        const cy = typeof it.height === 'number' ? Math.round(b.y + it.y + it.height / 2) : Math.round(it.y);
        await automation.move(cx + 160, cy, 120);
        await automation.click('left', 1);
        toggled = true;
        await sleep(250);
        break;
      }
    }
    await automation.keys('esc');
    await sleep(380);
    await ocrClickText(automation, screenSvc, /resume game/i);
    await sleep(320);
    return toggled;
  } catch (_) {
    return false;
  }
}

function findLauncherShortcutByName(requestedName) {
  if (process.platform !== 'win32') return null;
  const clean = String(requestedName || '').trim().toLowerCase();
  if (!clean) return null;
  const home = os.homedir();
  const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const progData = process.env.ProgramData || 'C:\\ProgramData';
  const publicDir = process.env.PUBLIC || 'C:\\Users\\Public';
  const roots = [
    path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(progData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(home, 'Desktop'),
    path.join(publicDir, 'Desktop')
  ];
  const queue = roots.map((r) => ({ dir: r, depth: 0 }));
  while (queue.length) {
    const cur = queue.shift();
    try {
      if (!fs.existsSync(cur.dir)) continue;
      for (const entry of fs.readdirSync(cur.dir, { withFileTypes: true })) {
        const full = path.join(cur.dir, entry.name);
        if (entry.isDirectory()) {
          if (cur.depth < 2) queue.push({ dir: full, depth: cur.depth + 1 });
          continue;
        }
        const low = entry.name.toLowerCase();
        if ((low.endsWith('.lnk') || low.endsWith('.exe')) && low.includes(clean)) {
          return {
            id: clean.replace(/[^a-z0-9]/g, '') || 'custom',
            name: entry.name.replace(/\.(lnk|exe)$/i, ''),
            kind: low.endsWith('.lnk') ? 'lnk' : 'exe',
            exe: full,
            args: []
          };
        }
      }
    } catch (_) {}
  }
  return null;
}

async function visionClickNormalized(automation, screenSvc, nx, ny, doubleClick = false) {
  if (!automation || !screenSvc) return false;
  const x = Math.max(0, Math.min(999, Math.round(Number(nx) || 500)));
  const y = Math.max(0, Math.min(999, Math.round(Number(ny) || 500)));
  const mapped = screenSvc.mapPoint(x, y, { scale: 1000 });
  await automation.move(mapped.native.x, mapped.native.y, 120);
  await automation.click('left', doubleClick ? 2 : 1);
  return true;
}

function getFastVisionModel(provider) {
  const p = String(provider || 'gemini').toLowerCase();
  if (p === 'openai') return 'gpt-6-luna';
  if (p === 'anthropic') return 'claude-haiku-5-5';
  if (p === 'openrouter') return 'google/gemini-3.5-flash-lite';
  return 'gemini-3.5-flash-lite';
}

async function visionInspectMinecraftScreen({
  router,
  provider,
  model,
  edition = 'java',
  goal = 'enter_world',
  targetWorldName = '',
  createNew = false,
  newWorldName = 'Brief Builder World',
  launcherName = '',
  userPrompt = '',
  screenSvc,
  automation,
  history = [],
  signal
}) {
  if (!router || typeof router.generate !== 'function' || !screenSvc) return null;
  const shot = await screenSvc.capture({ format: 'jpeg', maxWidth: 1280 }).catch(() => null);
  if (!shot || !shot.base64) return null;

  let ocrSummary = '';
  try {
    const d = screenSvc.currentDisplay();
    const b = (d && d.bounds) || { x: 0, y: 0, width: 1920, height: 1080 };
    const ocr = await automation.ocrScreen(b.x, b.y, b.width, b.height).catch(() => null);
    const lines = ((ocr && ocr.lines) || []).map((l) => String((l && l.text) || '').trim()).filter(Boolean);
    if (lines.length) ocrSummary = lines.slice(0, 32).join(' | ');
  } catch (_) {}

  const chosenVisionModel = model || getFastVisionModel(provider);
  const promptHint = userPrompt ? `\nUser request context: "${String(userPrompt).slice(0, 260)}"` : '';
  const sysText = [
    'You are Brief Vision Eyes navigating Minecraft & its launchers autonomously.',
    'You see a 1000x1000 normalized screenshot (0,0 top-left, 1000,1000 bottom-right).',
    'Output STRICT JSON ONLY (no markdown, no explanation) matching:',
    '{"state":"in_world"|"paused"|"main_menu"|"world_list"|"create_world"|"launcher"|"settings"|"loading"|"dialog"|"other","action":"ready"|"click"|"double_click"|"keys"|"type_text"|"scroll"|"wait","x":500,"y":500,"keys":"","text":"","scrollDelta":-3,"reason":""}',
    '',
    'CRITICAL ANTI-LOOP & CHEATS RULES:',
    '1. If goal is "enter_world":',
    '   - If the screen shows the live 3D Minecraft world (hotbar/crosshair/hand/sky/terrain visible WITHOUT Pause menu buttons over it), IMMEDIATELY return {"state":"in_world","action":"ready","reason":"Already inside world"}. NEVER press esc or click Back!',
    '   - If paused ("Back to Game" or "Resume Game" visible), click "Back to Game" / "Resume Game". NEVER click "Save & Quit"!',
    '   - If on launcher screen (Official, CurseForge, Lunar, Dawn, Modrinth, Prism, Feather, Badlion): if user named a specific instance/modpack/library (like "brief"), select that instance card/row or click its orange/green Play button!',
    '   - If on Main Menu ("Singleplayer"/"Play" button visible), click "Play" (Bedrock) or "Singleplayer" (Java).',
    `   - If on World List / Select World (${createNew ? `USER WANTS A NEW WORLD "${newWorldName}": click "Create New" / "Create New World"` : `select & enter "${targetWorldName || 'top world'}" — click world card on Bedrock, or double-click / select+"Play Selected World" on Java`}), NEVER click Back/Cancel!`,
    `   - If on Create New World screen (JAVA 1.20–26.4): BEFORE clicking "Create New World", make sure "Allow Commands" says "ON" (or click "Game Mode: Survival" twice until it says "Game Mode: Creative", which enables Allow Commands!), optionally click "More" if cheats toggle isn't visible, set World Name to "${newWorldName}" if empty/default, then click "Create New World".`,
    `   - If on Create New World screen (BEDROCK OreUI): make sure Game Mode is "Creative", then click "Cheats" in the LEFT sidebar, toggle "Cheats" ON (click Continue/Turn On Cheats if prompted), then click "Create".`,
    '   - If loading ("Loading terrain", "Generating world", "Preparing spawn", progress bar), return {"state":"loading","action":"wait"}.',
    '   - If a popup/modal blocks ("Proceed", "I understand", "Continue", "Close", "Dismiss", "Got it"), click the positive dismiss/proceed button.',
    '2. If goal is "enable_bedrock_websockets":',
    '   - If inside world (not paused), press keys "esc" to open Pause menu.',
    '   - On Pause menu, click "Settings".',
    '   - In Settings, click "General" or "Creator" tab if Enable WebSockets is not visible yet.',
    '   - Scroll down if needed, toggle "Enable WebSockets" ON (and "Require Encrypted WebSockets" OFF if visible & ON).',
    '   - Once WebSockets is ON, click Back / press "esc" then click "Resume Game", then return action "ready".'
  ].join('\n');

  const histTxt = history.length ? `\nRecent steps: ${history.slice(-4).join(' -> ')}` : '';
  const userText = `Goal: ${goal}\nEdition: ${edition}\nLauncher: ${launcherName || 'auto'}${promptHint}\nOCR text visible: ${ocrSummary || 'none'}${histTxt}\nRespond with JSON only.`;

  try {
    const res = await router.generate(chosenVisionModel, {
      systemInstruction: { parts: [{ text: sysText }] },
      contents: [{
        role: 'user',
        parts: [
          { text: userText },
          { inlineData: { mimeType: shot.mime || 'image/jpeg', data: shot.base64 } }
        ]
      }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 400 }
    }, { signal });
    const raw = extractTextFromRouterResponse(res);
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    return JSON.parse(jsonMatch[0]);
  } catch (_) {
    return null;
  }
}

async function visionEnableBedrockWebsockets({
  router,
  provider,
  model,
  automation,
  screenSvc,
  onProgress,
  shouldStop,
  signal
}) {
  const emit = (p) => { if (onProgress) try { onProgress(p); } catch (_) {} };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const history = [];

  if (router && screenSvc) {
    let toggledSettings = false;
    for (let step = 0; step < 9; step++) {
      if (shouldStop && shouldStop()) return false;
      const dec = await visionInspectMinecraftScreen({
        router,
        provider,
        model: getFastVisionModel(provider),
        edition: 'bedrock',
        goal: 'enable_bedrock_websockets',
        screenSvc,
        automation,
        history,
        signal
      });
      if (!dec) break;
      history.push(`${dec.state}:${dec.action}(${dec.reason || ''})`);
      emit({ phase: 'pairing', sent: 70, total: 100, failed: 0, message: dec.reason || 'Configuring Bedrock WebSockets in Settings…' });

      if (dec.action === 'ready' || (toggledSettings && dec.state === 'in_world')) {
        return true;
      }
      if (dec.state === 'settings' && /websocket/i.test(dec.reason || '')) {
        toggledSettings = true;
      }
      if (dec.action === 'click') {
        await visionClickNormalized(automation, screenSvc, dec.x, dec.y, false);
        await sleep(550);
      } else if (dec.action === 'keys' && dec.keys) {
        await automation.keys(String(dec.keys));
        await sleep(450);
      } else if (dec.action === 'scroll') {
        await automation.scroll(0, Number(dec.scrollDelta) || -4);
        await sleep(400);
      } else {
        await sleep(600);
      }
    }
  }
  return await autoEnableBedrockWebsocketsInGame(automation, screenSvc);
}

async function visionNavigateMinecraft({
  router,
  provider,
  model,
  edition = 'java',
  launcher = '',
  world = null,
  createNew = false,
  newWorldName = 'Brief Builder World',
  prompt = '',
  extraDirs = [],
  automation,
  screenSvc,
  clipboard,
  shell,
  onProgress,
  shouldStop,
  signal
}) {
  const emit = (p) => { if (onProgress) try { onProgress(p); } catch (_) {} };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ed = String(edition || 'java').toLowerCase();
  const reqLauncher = extractRequestedLauncher(prompt) || String(launcher || '').toLowerCase() || (world ? inferLauncherId(world.mcRoot || world.launcher) : 'official');
  let activeWorld = world;

  let gameWin = await findGameWindow(automation, ed);
  if (!gameWin) {
    emit({ phase: 'launching', sent: 15, total: 100, failed: 0, message: `Opening ${reqLauncher} to launch Minecraft…` });
    const lRes = await launchMinecraftApp({ edition: ed, launcher: reqLauncher, worldPath: world && world.path, shell, prompt });
    if (!lRes || !lRes.ok) {
      throw new Error((lRes && lRes.message) || `Could not launch ${reqLauncher}. Open Minecraft first and try again.`);
    }

    const instanceName = world && world.mcRoot ? path.basename(world.mcRoot) : '';
    const history = [];
    let clickedPlayCount = 0;
    const deadline = Date.now() + 70000;
    while (Date.now() < deadline) {
      if (shouldStop && shouldStop()) throw new Error('Stopped by user.');
      gameWin = await findGameWindow(automation, ed);
      if (gameWin) break;

      const lWin = await findLauncherWindow(automation, reqLauncher);
      if (lWin && lWin.title) {
        await automation.focusWindow(lWin.title).catch(() => {});
        await sleep(450);

        if (clickedPlayCount < 3 && router && screenSvc) {
          const dec = await visionInspectMinecraftScreen({
            router,
            provider,
            model: getFastVisionModel(provider),
            edition: ed,
            goal: 'enter_world',
            launcherName: lRes.launcherName || reqLauncher,
            targetWorldName: (world && world.name) || '',
            createNew,
            newWorldName,
            userPrompt: prompt,
            screenSvc,
            automation,
            history,
            signal
          });
          if (dec && (dec.action === 'click' || dec.action === 'double_click')) {
            clickedPlayCount++;
            history.push(`launcher:${dec.reason || 'click'}`);
            emit({ phase: 'launching', sent: 35, total: 100, failed: 0, message: dec.reason || `Starting game in ${lRes.launcherName || reqLauncher}…` });
            await visionClickNormalized(automation, screenSvc, dec.x, dec.y, dec.action === 'double_click');
            await sleep(1600);
            continue;
          }
        }

        if (clickedPlayCount === 0 && screenSvc) {
          if (instanceName && !/^\.minecraft$/i.test(instanceName)) {
            const safeRe = new RegExp(instanceName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            await ocrClickText(automation, screenSvc, safeRe);
            await sleep(400);
          }
          if (await ocrClickText(automation, screenSvc, /^\s*play\s*$/i) || await ocrClickText(automation, screenSvc, /\bplay\b|\blaunch\b/i)) {
            clickedPlayCount++;
            emit({ phase: 'launching', sent: 40, total: 100, failed: 0, message: `Clicked Play in ${lRes.launcherName || reqLauncher}…` });
          }
        }
      }
      await sleep(1200);
    }

    if (!gameWin) {
      throw new Error(`Opened ${lRes.launcherName || reqLauncher}, wait for Minecraft to finish loading or sign in if prompted.`);
    }
  }

  await automation.focusWindow(gameWin.title);
  await sleep(450);

  if (router && screenSvc) {
    const history = [];
    let lastActionKey = '';
    let repeatCount = 0;
    const beforePaths = new Set((ed === 'java' ? await findJavaWorlds(extraDirs).catch(() => []) : []).map((w) => w.path));

    const resolveLiveJavaWorld = async (beforeSet) => {
      if (ed !== 'java') return activeWorld;
      const liveGame = pickPrimaryRunningJava(await detectRunningJavaMinecraft().catch(() => []));
      const scanExtras = [...(Array.isArray(extraDirs) ? extraDirs : [])];
      if (liveGame && liveGame.gameDir) scanExtras.unshift(liveGame.gameDir);
      const nowWorlds = await findJavaWorlds(scanExtras).catch(() => []);
      const inLiveDir = (liveGame && liveGame.gameDir)
        ? nowWorlds.filter((w) => path.resolve(w.mcRoot || '') === path.resolve(liveGame.gameDir))
        : nowWorlds;
      const pool = inLiveDir.length ? inLiveDir : nowWorlds;
      if (!pool.length) return activeWorld;
      const fresh = createNew ? pool.find((w) => !beforeSet.has(w.path)) : null;
      return fresh || pool.find((w) => w.isOpen) || pool[0] || activeWorld;
    };

    for (let step = 0; step < 18; step++) {
      if (shouldStop && shouldStop()) throw new Error('Stopped by user.');
      const fgWin = await findGameWindow(automation, ed);
      if (fgWin && fgWin.title) {
        await automation.focusWindow(fgWin.title).catch(() => {});
      }

      const dec = await visionInspectMinecraftScreen({
        router,
        provider,
        model: getFastVisionModel(provider),
        edition: ed,
        goal: 'enter_world',
        targetWorldName: (activeWorld && activeWorld.name) || '',
        createNew,
        newWorldName,
        launcherName: reqLauncher,
        userPrompt: prompt,
        screenSvc,
        automation,
        history,
        signal
      });
      if (!dec) break;

      history.push(`${dec.state}:${dec.action}(${dec.reason || ''})`);
      if (dec.state === 'in_world' || dec.action === 'ready') {
        activeWorld = await resolveLiveJavaWorld(beforePaths);
        return { gameWin: fgWin || gameWin, activeWorld, visionReady: true };
      }

      const aKey = `${dec.state}:${dec.action}:${Math.round((dec.x || 0) / 35)}:${Math.round((dec.y || 0) / 35)}`;
      if (aKey === lastActionKey) repeatCount++;
      else repeatCount = 0;
      lastActionKey = aKey;

      if (repeatCount >= 2 && (dec.action === 'click' || dec.action === 'double_click')) {
        if (dec.state === 'world_list' || dec.state === 'create_world') {
          await automation.scroll(0, -4);
          await sleep(600);
          continue;
        }
      }

      emit({
        phase: dec.state === 'world_list' || dec.state === 'create_world' ? 'world' : 'launching',
        sent: Math.min(82, 48 + step * 4),
        total: 100,
        failed: 0,
        message: dec.reason || `Navigating Minecraft (${dec.state})…`
      });

      if (dec.action === 'wait' || dec.state === 'loading') {
        await sleep(1800);
        continue;
      }
      if (dec.action === 'type_text' && dec.text) {
        if (typeof dec.x === 'number' && typeof dec.y === 'number') {
          await visionClickNormalized(automation, screenSvc, dec.x, dec.y, false);
          await sleep(160);
        }
        if (clipboard && typeof clipboard.writeText === 'function') {
          clipboard.writeText(String(dec.text));
          await automation.keys('ctrl+a');
          await sleep(40);
          await automation.keys('ctrl+v');
        } else {
          await automation.type(String(dec.text));
        }
        await sleep(300);
        continue;
      }
      if (dec.action === 'click' || dec.action === 'double_click') {
        await visionClickNormalized(automation, screenSvc, dec.x, dec.y, dec.action === 'double_click');
        await sleep(dec.state === 'world_list' || dec.state === 'create_world' ? 1400 : 750);
        continue;
      }
      if (dec.action === 'keys' && dec.keys && !/esc/i.test(String(dec.keys))) {
        await automation.keys(String(dec.keys));
        await sleep(500);
        continue;
      }
      if (dec.action === 'scroll') {
        await automation.scroll(0, Number(dec.scrollDelta) || -4);
        await sleep(450);
        continue;
      }
      await sleep(900);
    }

    activeWorld = await resolveLiveJavaWorld(beforePaths);
    return { gameWin, activeWorld, visionReady: false };
  }

  return await ensureGameRunningAndFocused({
    edition: ed,
    launcher: reqLauncher,
    world: activeWorld,
    createNew,
    newWorldName,
    prompt,
    extraDirs,
    automation,
    screenSvc,
    clipboard,
    shell,
    onProgress,
    shouldStop
  });
}

async function autoConnectBedrockChat({ automation, screenSvc, clipboard, connectCmd, altCmds = [], router, provider, model, onProgress, isPaired, shouldStop, signal }) {
  if (isPaired && isPaired()) return { tried: false, paired: true };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const gameWin = await findGameWindow(automation, 'bedrock');
  if (!gameWin || !gameWin.title) return { tried: false, paired: false };

  await automation.focusWindow(gameWin.title);
  await sleep(420);
  if (screenSvc) {
    if (await ocrClickText(automation, screenSvc, /resume game/i)) {
      await sleep(450);
    }
  }

  const cmds = [connectCmd, ...altCmds].filter(Boolean);
  for (const c of cmds) {
    if (shouldStop && shouldStop()) break;
    if (isPaired && isPaired()) return { tried: true, paired: true };
    // Pass 1: Clipboard paste with Bedrock OreUI chat timing + box click
    await runChatCommand(automation, c, clipboard, { isBedrock: true, screenSvc, useUnicodeType: false });
    for (let i = 0; i < 16; i++) {
      await sleep(200);
      if (isPaired && isPaired()) return { tried: true, paired: true };
    }
    if (shouldStop && shouldStop()) break;
    // Pass 2: KEYEVENTF_UNICODE direct typing fallback if Bedrock UWP dropped Ctrl+V
    await runChatCommand(automation, c, clipboard, { isBedrock: true, screenSvc, useUnicodeType: true });
    for (let i = 0; i < 16; i++) {
      await sleep(200);
      if (isPaired && isPaired()) return { tried: true, paired: true };
    }
  }

  // If Minecraft rejected WebSocket ("Websocket server request rejected, go to Settings to enable."),
  // auto-open Settings -> General/Creator -> Enable WebSockets using Vision/OCR and immediately reconnect!
  if (screenSvc && !(isPaired && isPaired()) && !(shouldStop && shouldStop())) {
    let rejectedOnScreen = false;
    try {
      const d = screenSvc.currentDisplay();
      const b = (d && d.bounds) || { x: 0, y: 0, width: 1920, height: 1080 };
      const ocr = await automation.ocrScreen(b.x, b.y, b.width, b.height);
      const allText = ((ocr && ocr.lines) || []).map((l) => l.text || '').join(' ');
      rejectedOnScreen = /websocket\s+server\s+request\s+rejected|go\s+to\s+settings\s+to\s+enable|encrypted\s+session/i.test(allText);
    } catch (_) {}
    if (rejectedOnScreen) {
      const toggled = await visionEnableBedrockWebsockets({
        router,
        provider,
        model,
        automation,
        screenSvc,
        onProgress,
        shouldStop,
        signal
      });
      if (toggled) {
        for (const c of cmds) {
          if (shouldStop && shouldStop()) break;
          if (isPaired && isPaired()) return { tried: true, paired: true };
          await runChatCommand(automation, c, clipboard, { isBedrock: true, screenSvc, useUnicodeType: false });
          for (let i = 0; i < 16; i++) {
            await sleep(200);
            if (isPaired && isPaired()) return { tried: true, paired: true };
          }
          if (isPaired && isPaired()) return { tried: true, paired: true };
          await runChatCommand(automation, c, clipboard, { isBedrock: true, screenSvc, useUnicodeType: true });
          for (let i = 0; i < 16; i++) {
            await sleep(200);
            if (isPaired && isPaired()) return { tried: true, paired: true };
          }
        }
      }
    }
  }
  return { tried: true, paired: !!(isPaired && isPaired()) };
}

async function runJavaBuild({ world, commands, automation, screenSvc, clipboard, onProgress, shouldStop }) {
  if (!world || !world.path) {
    throw new Error('No Minecraft Java world found. Launch Minecraft and open or select a world first.');
  }
  const emit = (p) => { if (onProgress) try { onProgress(p); } catch (_) {} };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const verInfo = parseMcVersion(world.mcVersion);

  let buildId = '';
  if (verInfo.family !== 'legacy') {
    emit({ phase: 'pairing', sent: 0, total: commands.length, failed: 0, message: `Writing datapack to "${world.name}" (${world.mcVersion || 'Java'})…` });
    const dpInfo = await writeJavaDatapack(world.path, commands, world.mcVersion, world.dataVersion);
    buildId = (dpInfo && dpInfo.buildId) || '';
  }

  const liveGame = pickPrimaryRunningJava(await detectRunningJavaMinecraft().catch(() => []));
  const candidateLogs = [
    liveGame && liveGame.gameDir ? path.join(liveGame.gameDir, 'logs', 'latest.log') : '',
    path.join(world.mcRoot || path.dirname(path.dirname(world.path)), 'logs', 'latest.log')
  ].filter(Boolean);
  const logPath = candidateLogs.find((p) => fs.existsSync(p)) || candidateLogs[0];
  let logOffset = 0;
  try {
    if (fs.existsSync(logPath)) logOffset = fs.statSync(logPath).size;
  } catch (_) {}

  emit({ phase: 'building', sent: 0, total: commands.length, failed: 0, message: `Focusing Minecraft (${world.launcher || 'Java'})…` });

  const gameWin = await findGameWindow(automation, 'java');
  if (!gameWin || !gameWin.title) {
    throw new Error('Minecraft Java window is not running (found launcher or closed game). Click Launch or open your world first.');
  }
  await automation.focusWindow(gameWin.title);
  await sleep(340);
  if (shouldStop && shouldStop()) throw new Error('Stopped by user.');

  const fg = await automation.foreground().catch(() => ({}));
  const fgProc = String((fg && fg.process) || '').toLowerCase();
  if (fgProc && fgProc !== 'javaw' && fgProc !== 'java') {
    await automation.focusWindow(gameWin.title).catch(() => {});
    await sleep(300);
  }

  if (screenSvc) {
    const clickedBack = await ocrClickText(automation, screenSvc, /back to game/i);
    if (clickedBack) await sleep(240);
    if (world.allowCommands === false) {
      emit({ phase: 'building', sent: 0, total: commands.length, failed: 0, message: 'Auto-enabling Cheats via Open to LAN…' });
      await ensureCheatsViaLanMenu(automation, screenSvc);
    }
  }

  if (verInfo.family === 'legacy') {
    emit({ phase: 'building', sent: 0, total: commands.length, failed: 0, message: `Streaming ${commands.length} chat commands into Minecraft ${world.mcVersion}…` });
    for (let i = 0; i < commands.length; i++) {
      if (shouldStop && shouldStop()) throw new Error('Stopped by user.');
      await runChatCommand(automation, '/' + commands[i], clipboard);
      await sleep(110);
      if (i % 5 === 0 || i === commands.length - 1) {
        emit({ phase: 'building', sent: i + 1, total: commands.length, failed: 0, message: `Typed ${i + 1} / ${commands.length} commands` });
      }
    }
    return { ok: true, seenDone: true, errors: [], logTail: '', logAvailable: fs.existsSync(logPath), executed: commands.length };
  }

  const getFnTarget = () => (buildId ? `brief:build_${buildId}` : 'brief:build');
  const getDoneMarker = () => (buildId ? `Brief Builder: done ${buildId}` : 'Brief Builder: done');
  const runDatapackSequence = async () => {
    await runChatCommand(automation, '/reload', clipboard);
    await sleep(2200);
    if (shouldStop && shouldStop()) throw new Error('Stopped by user.');
    await runChatCommand(automation, '/datapack enable "file/brief_builder"', clipboard);
    await sleep(500);
    const fnTarget = getFnTarget();
    const execCmd = verInfo.family === '1.12'
      ? `/function ${fnTarget}`
      : `/execute as @p at @s run function ${fnTarget}`;
    await runChatCommand(automation, execCmd, clipboard);
  };

  await runDatapackSequence();

  const startWait = Date.now();
  let lastDelta = '';
  let seenDone = false;
  let retriedCheats = false;
  let retriedLiveWorld = false;
  let retriedBlockSanitize = false;
  let fellBackToChat = false;
  const errors = [];

  while (Date.now() - startWait < 35000) {
    if (shouldStop && shouldStop()) break;
    await sleep(350);
    lastDelta = readLogDelta(logPath, logOffset);
    if (lastDelta.includes(getDoneMarker())) {
      seenDone = true;
      break;
    }
    if (/Unknown or incomplete command|You do not have permission/i.test(lastDelta) && !retriedCheats && screenSvc) {
      retriedCheats = true;
      emit({ phase: 'building', sent: 0, total: commands.length, failed: 0, message: 'Cheats were OFF — auto-enabling via Open to LAN & retrying…' });
      try { if (fs.existsSync(logPath)) logOffset = fs.statSync(logPath).size; } catch (_) {}
      await ensureCheatsViaLanMenu(automation, screenSvc);
      await runDatapackSequence();
      continue;
    }
    if (/Unknown block type|IllegalArgumentException.*parsing command/i.test(lastDelta) && !retriedBlockSanitize) {
      retriedBlockSanitize = true;
      emit({ phase: 'building', sent: 0, total: commands.length, failed: 0, message: 'Sanitizing Java block IDs and retrying datapack cleanly…' });
      const cleanedRetry = commands.map((c) => sanitizeCommandForEdition(c, 'java', verInfo));
      const dpClean = await writeJavaDatapack(world.path, cleanedRetry, world.mcVersion, world.dataVersion);
      buildId = (dpClean && dpClean.buildId) || buildId;
      try { if (fs.existsSync(logPath)) logOffset = fs.statSync(logPath).size; } catch (_) {}
      await runDatapackSequence();
      continue;
    }
    if (/Unknown data\s*pack 'file\/brief_builder'|Unknown function brief:build/i.test(lastDelta) && !retriedLiveWorld) {
      retriedLiveWorld = true;
      const latestLive = pickPrimaryRunningJava(await detectRunningJavaMinecraft().catch(() => []));
      const liveExtras = latestLive && latestLive.gameDir ? [latestLive.gameDir] : [];
      const liveWorlds = await findJavaWorlds(liveExtras).catch(() => []);
      const activeLiveWorld = (latestLive && latestLive.gameDir
        ? liveWorlds.filter((w) => path.resolve(w.mcRoot || '') === path.resolve(latestLive.gameDir))
        : liveWorlds).find((w) => w.isOpen) || liveWorlds[0];
      if (activeLiveWorld && activeLiveWorld.path && path.resolve(activeLiveWorld.path) !== path.resolve(world.path)) {
        world = activeLiveWorld;
        emit({ phase: 'pairing', sent: 0, total: commands.length, failed: 0, message: `Syncing datapack to active world "${world.name}"…` });
        const dpRetry = await writeJavaDatapack(world.path, commands, world.mcVersion, world.dataVersion);
        buildId = (dpRetry && dpRetry.buildId) || buildId;
        try { if (fs.existsSync(logPath)) logOffset = fs.statSync(logPath).size; } catch (_) {}
        await runDatapackSequence();
        continue;
      }
      // Same world but reload needed an extra beat to register the unique build_${buildId} function
      try { if (fs.existsSync(logPath)) logOffset = fs.statSync(logPath).size; } catch (_) {}
      await runDatapackSequence();
      continue;
    }
    const elapsedMs = Date.now() - startWait;
    const datapackFailed = /Failed to load datapack|Couldn't load pack|Unknown function brief:build/i.test(lastDelta);
    if ((datapackFailed || elapsedMs > 14000) && !fellBackToChat && commands.length <= 220) {
      fellBackToChat = true;
      emit({ phase: 'building', sent: 0, total: commands.length, failed: 0, message: `Running ${commands.length} commands directly in Minecraft chat…` });
      for (let i = 0; i < commands.length; i++) {
        if (shouldStop && shouldStop()) throw new Error('Stopped by user.');
        await runChatCommand(automation, '/' + commands[i], clipboard);
        await sleep(95);
        if (i % 5 === 0 || i === commands.length - 1) {
          emit({ phase: 'building', sent: i + 1, total: commands.length, failed: 0, message: `Built ${i + 1} / ${commands.length} commands live in "${world.name}"…` });
        }
      }
      await runChatCommand(automation, '/tellraw @a {"text":"Brief Builder: done","color":"green"}', clipboard);
      await sleep(500);
      lastDelta = readLogDelta(logPath, logOffset);
      if (lastDelta.includes('Brief Builder: done')) {
        seenDone = true;
        break;
      }
      if (fs.existsSync(logPath)) {
        return {
          ok: false,
          seenDone: false,
          errors: [{ command: 'chat_fallback', statusMessage: 'Commands did not register in Minecraft chat — make sure you are inside an unpaused world with Cheats ON.' }],
          logTail: lastDelta.slice(-400),
          logAvailable: true,
          executed: 0
        };
      }
      return { ok: true, seenDone: true, errors: [], logTail: '', logAvailable: false, executed: commands.length };
    }
    if (datapackFailed) {
      errors.push({ command: 'function brief:build', statusMessage: 'Datapack could not load in world — check cheats & world loaded state.' });
      break;
    }
    const elapsedPct = Math.min(0.9, elapsedMs / 9000);
    emit({
      phase: 'building',
      sent: Math.round(commands.length * elapsedPct),
      total: commands.length,
      failed: 0,
      message: `Executing ${commands.length} commands in "${world.name}"…`
    });
  }

  if (lastDelta) {
    for (const ln of lastDelta.split(/\r?\n/)) {
      if (/(?:Unknown block|Incorrect argument|Cannot execute)/i.test(ln)) {
        errors.push({ command: ln.trim(), statusMessage: ln.trim() });
      }
    }
  }

  return {
    ok: seenDone && errors.length === 0,
    seenDone,
    errors,
    logTail: lastDelta.slice(-400),
    logAvailable: fs.existsSync(logPath),
    executed: seenDone ? commands.length : 0
  };
}

function launchMinecraftApp(optsOrEdition, shellArg) {
  const opts = (optsOrEdition && typeof optsOrEdition === 'object')
    ? optsOrEdition
    : { edition: optsOrEdition, shell: shellArg };
  const ed = String(opts.edition || 'java').toLowerCase();
  const shell = opts.shell || shellArg;

  if (ed === 'bedrock' || ed === 'pocket') {
    if (process.platform === 'win32' && shell && shell.openExternal) {
      return shell.openExternal('minecraft:')
        .then(() => ({ ok: true, launcherId: 'bedrock', launcherName: 'Minecraft Bedrock', message: 'Launched Minecraft Bedrock! Brief will auto-pair once you enter your world.' }))
        .catch(() => ({ ok: false, message: 'Open Minecraft manually, turn Cheats ON, and run /connect in chat.' }));
    }
    return Promise.resolve({ ok: false, message: 'Open Minecraft Pocket Edition on your phone/tablet on the same Wi-Fi and run /connect <LAN_IP>:19131.' });
  }

  const installed = detectInstalledLaunchers();
  const requested = String(opts.launcher || '').toLowerCase() || (opts.worldPath ? inferLauncherId(opts.worldPath) : '');
  let chosen = (requested && installed.find((l) => l.id === requested))
    || (!requested && (installed.find((l) => l.id === 'official') || installed[0]));

  if (!chosen && requested) {
    chosen = findLauncherShortcutByName(requested);
  }
  if (!chosen && opts.prompt) {
    const anyWordMatch = String(opts.prompt).match(/(?:open|launch|use)\s+(?:the\s+)?([A-Za-z0-9 _-]{2,24}?)\s+(?:launcher|client)/i);
    if (anyWordMatch) {
      chosen = findLauncherShortcutByName(anyWordMatch[1].trim());
    }
  }

  if (!chosen) {
    if (requested) {
      const def = LAUNCHER_DEFS.find((d) => d.id === requested);
      return Promise.resolve({ ok: false, message: `${def ? def.name : requested} was not found installed on this PC.` });
    }
    return Promise.resolve({ ok: false, message: 'No Minecraft Java launcher found on this PC. Open your Minecraft client first and try again.' });
  }

  try {
    if (chosen.kind === 'lnk' && shell && shell.openPath) {
      return shell.openPath(chosen.exe).then((errStr) => {
        if (errStr) return { ok: false, message: `Could not open ${chosen.name}: ${errStr}` };
        return { ok: true, launcherId: chosen.id, launcherName: chosen.name, message: `Launched ${chosen.name}!` };
      });
    }
    if (chosen.kind === 'uwp') {
      const child = spawn('explorer.exe', [chosen.exe], { detached: true, stdio: 'ignore' });
      child.unref();
      return Promise.resolve({ ok: true, launcherId: chosen.id, launcherName: chosen.name, message: `Launched ${chosen.name}!` });
    }
    const child = spawn(chosen.exe, chosen.args || [], { detached: true, stdio: 'ignore' });
    child.unref();
    return Promise.resolve({ ok: true, launcherId: chosen.id, launcherName: chosen.name, message: `Launched ${chosen.name}!` });
  } catch (err) {
    return Promise.resolve({ ok: false, message: `Failed to launch ${chosen.name}: ${err.message || 'error'}` });
  }
}

class MinecraftController {
  constructor() {
    this.wsServer = null;
    this.wsPort = 0;
    this.clientSocket = null;
    this.pending = new Map();
    this.abortController = null;
    this.running = false;
    this.phase = 'idle';
    this.listeners = new Set();
    this.chatListeners = new Set();
  }

  onProgress(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onChatPrompt(fn) {
    this.chatListeners.add(fn);
    return () => this.chatListeners.delete(fn);
  }

  emitProgress(payload) {
    this.phase = (payload && payload.phase) || this.phase;
    for (const fn of this.listeners) {
      try { fn(payload); } catch (_) {}
    }
  }

  isBedrockPaired() {
    return !!(this.clientSocket && !this.clientSocket.destroyed);
  }

  async startBedrockServer(preferredPort = 19131, bindHost = '0.0.0.0') {
    if (this.wsServer && this.wsPort) {
      return { port: this.wsPort, lanIp: getLocalLanIp(), paired: this.isBedrockPaired() };
    }
    for (let port = preferredPort; port <= preferredPort + 9; port++) {
      const started = await new Promise((resolve) => {
        const srv = http.createServer((_req, res) => {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('Brief Builder WebSocket Bridge');
        });
        srv.on('upgrade', (req, socket) => {
          const key = req.headers['sec-websocket-key'];
          if (!key) { socket.destroy(); return; }
          const accept = computeWebSocketAccept(key);
          socket.write(
            'HTTP/1.1 101 Switching Protocols\r\n' +
            'Upgrade: websocket\r\n' +
            'Connection: Upgrade\r\n' +
            `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
          );
          if (this.clientSocket && this.clientSocket !== socket && !this.clientSocket.destroyed) {
            try { this.clientSocket.destroy(); } catch (_) {}
          }
          this.clientSocket = socket;
          const wsState = createWsDecoderState();

          socket.on('data', (chunk) => {
            let frames = [];
            try { frames = decodeWsFrames(chunk, wsState); } catch (_) { socket.destroy(); return; }
            for (const f of frames) {
              if (f.opcode === 0x9) {
                try { socket.write(encodeWsFrame(f.payload, 0xA)); } catch (_) {}
              } else if (f.opcode === 0x8) {
                try { socket.write(encodeWsFrame(Buffer.alloc(0), 0x8)); } catch (_) {}
                socket.destroy();
              } else if (f.opcode === 0x1 && f.text) {
                this._handleBedrockMessage(f.text);
              }
            }
          });

          const cleanup = () => {
            const wasActive = this.clientSocket === socket;
            if (wasActive) this.clientSocket = null;
            for (const [id, entry] of this.pending.entries()) {
              clearTimeout(entry.timer);
              entry.resolve({ ok: false, statusCode: -1, statusMessage: 'Minecraft disconnected' });
              this.pending.delete(id);
            }
            if (wasActive) {
              this.emitProgress({
                phase: 'disconnected',
                paired: false,
                sent: 0,
                total: 0,
                failed: 0,
                port: this.wsPort,
                lanIp: getLocalLanIp(),
                message: `Minecraft disconnected — run /connect 127.0.0.1:${this.wsPort} to reconnect.`
              });
            }
          };
          socket.on('close', cleanup);
          socket.on('error', cleanup);

          try {
            const subMsg = JSON.stringify({
              header: {
                version: 1,
                requestId: crypto.randomUUID(),
                messageType: 'commandRequest',
                messagePurpose: 'subscribe'
              },
              body: { eventName: 'PlayerMessage' }
            });
            socket.write(encodeWsFrame(subMsg, 0x1));
          } catch (_) {}

          this.emitProgress({
            phase: 'paired',
            paired: true,
            sent: 1,
            total: 1,
            failed: 0,
            port: this.wsPort || port,
            lanIp: getLocalLanIp(),
            message: 'Paired live with Minecraft! Ready to build.'
          });
        });

        srv.once('error', () => resolve(null));
        srv.listen(port, bindHost, () => resolve(srv));
      });
      if (started) {
        this.wsServer = started;
        this.wsPort = port;
        return { port, lanIp: getLocalLanIp(), paired: this.isBedrockPaired() };
      }
    }
    throw new Error('Could not bind WebSocket port 19131-19140.');
  }

  _handleBedrockMessage(text) {
    let msg;
    try { msg = JSON.parse(text); } catch (_) { return; }
    const hdr = msg && msg.header;
    const body = msg && msg.body;
    if (!hdr) return;

    if (hdr.messagePurpose === 'commandResponse' && hdr.requestId && this.pending.has(hdr.requestId)) {
      const entry = this.pending.get(hdr.requestId);
      this.pending.delete(hdr.requestId);
      clearTimeout(entry.timer);
      const code = body && typeof body.statusCode === 'number' ? body.statusCode : 0;
      entry.resolve({
        ok: code === 0,
        statusCode: code,
        statusMessage: (body && body.statusMessage) || '',
        details: (body && body.details) || '',
        position: (body && body.position) || null
      });
    } else if (hdr.messagePurpose === 'event' && body && body.eventName === 'PlayerMessage') {
      const chatText = String((body.properties && body.properties.Message) || '').trim();
      if (/^brief\s+/i.test(chatText)) {
        const prompt = chatText.replace(/^brief\s+/i, '').trim();
        for (const fn of this.chatListeners) {
          try { fn(prompt); } catch (_) {}
        }
      }
    }
  }

  sendBedrockCommand(commandLine, timeoutMs = 10000) {
    if (!this.isBedrockPaired()) {
      return Promise.resolve({ ok: false, statusCode: -1, statusMessage: 'Not connected to Minecraft' });
    }
    const requestId = crypto.randomUUID();
    const frameObj = {
      header: {
        version: 1,
        requestId,
        messageType: 'commandRequest',
        messagePurpose: 'commandRequest'
      },
      body: {
        version: 1,
        commandLine: String(commandLine || '').replace(/^\//, ''),
        origin: { type: 'player' }
      }
    };
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        resolve({ ok: false, statusCode: -2, statusMessage: 'Command timeout' });
      }, timeoutMs);
      this.pending.set(requestId, { resolve, timer });
      try {
        this.clientSocket.write(encodeWsFrame(JSON.stringify(frameObj), 0x1));
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        resolve({ ok: false, statusCode: -1, statusMessage: e.message || 'Write failed' });
      }
    });
  }

  async queryBedrockPlayerPosition() {
    if (!this.isBedrockPaired()) return null;
    try {
      const qt = await this.sendBedrockCommand('querytarget @s', 3500);
      if (qt && qt.ok && qt.details) {
        const arr = typeof qt.details === 'string' ? JSON.parse(qt.details) : qt.details;
        const pos = Array.isArray(arr) ? (arr[0] && arr[0].position) : (arr && arr.position);
        if (pos && Number.isFinite(Number(pos.x)) && Number.isFinite(Number(pos.y)) && Number.isFinite(Number(pos.z))) {
          return { x: Math.floor(Number(pos.x)), y: Math.floor(Number(pos.y)), z: Math.floor(Number(pos.z)) };
        }
      }
    } catch (_) {}
    try {
      const tpRes = await this.sendBedrockCommand('tp @s ~ ~ ~', 3500);
      const m = tpRes && tpRes.statusMessage
        ? String(tpRes.statusMessage).match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/)
        : null;
      if (m) {
        return {
          x: Math.floor(parseFloat(m[1])),
          y: Math.floor(parseFloat(m[2])),
          z: Math.floor(parseFloat(m[3]))
        };
      }
    } catch (_) {}
    return null;
  }

  async runBedrockCommands(commands, { shouldStop, lockOrigin = true } = {}) {
    let list = Array.isArray(commands) ? commands.slice() : [];
    if (lockOrigin && list.length > 0 && this.isBedrockPaired()) {
      const origin = await this.queryBedrockPlayerPosition().catch(() => null);
      if (origin) {
        list = anchorCommandsToOrigin(list, origin);
      }
    }
    const total = list.length;
    const paceMs = total > 800 ? 18 : 28;
    let sent = 0;
    let completed = 0;
    let failedCount = 0;
    const failures = [];
    const inFlight = new Set();

    const execOne = async (cmd) => {
      let res = await this.sendBedrockCommand(cmd, 12000);
      if (!res.ok && res.statusCode === -2 && !(shouldStop && shouldStop()) && this.isBedrockPaired()) {
        await new Promise((r) => setTimeout(r, 300));
        res = await this.sendBedrockCommand(cmd, 12000);
      }
      return res;
    };

    for (let i = 0; i < total; i++) {
      if (shouldStop && shouldStop()) break;
      if (!this.isBedrockPaired()) {
        throw new Error('Minecraft disconnected mid-build. Re-pair with /connect in chat.');
      }
      while (inFlight.size >= BEDROCK_INFLIGHT_LIMIT) {
        await Promise.race(inFlight);
      }
      const cmd = list[i];
      sent++;
      const p = execOne(cmd).then((res) => {
        completed++;
        if (!res.ok) {
          failedCount++;
          failures.push({ command: cmd, statusCode: res.statusCode, statusMessage: res.statusMessage });
        }
        if (completed === 1 || completed % 8 === 0 || completed === total) {
          this.emitProgress({
            phase: 'building',
            sent: completed,
            total,
            failed: failedCount,
            message: `Exported ${completed.toLocaleString()} / ${total.toLocaleString()} blocks into Minecraft (${failedCount} failed)`
          });
        }
      }).finally(() => {
        inFlight.delete(p);
      });
      inFlight.add(p);
      if (i + 1 < total) {
        await new Promise((r) => setTimeout(r, paceMs));
      }
    }

    while (inFlight.size > 0) {
      await Promise.race(inFlight);
    }
    return { sent, completed, failedCount, failures };
  }

  stop() {
    this.running = false;
    this.phase = 'stopped';
    if (this.abortController) {
      try { this.abortController.abort(); } catch (_) {}
      this.abortController = null;
    }
    this.emitProgress({ phase: 'stopped', sent: 0, total: 0, failed: 0, message: 'Stopped by user.' });
  }

  dispose() {
    this.stop();
    if (this.clientSocket && !this.clientSocket.destroyed) {
      try { this.clientSocket.destroy(); } catch (_) {}
    }
    this.clientSocket = null;
    if (this.wsServer) {
      try { this.wsServer.close(); } catch (_) {}
      this.wsServer = null;
    }
    this.wsPort = 0;
  }
}

module.exports = {
  MINECRAFT_MODELS,
  getAllowedModels,
  resolveBuilderModel,
  getLocalLanIp,
  parseMcVersion,
  buildPackMcmeta,
  parseLevelDatBuffer,
  parseLevelDat,
  detectRunningJavaMinecraft,
  pickPrimaryRunningJava,
  fetchLatestMinecraftManifest,
  detectInstalledMinecraftVersion,
  inferLauncherId,
  extractRequestedLauncher,
  detectInstalledLaunchers,
  findGameWindow,
  findLauncherWindow,
  extractWorldIntent,
  patchBedrockOptionsText,
  findBedrockWorlds,
  prepareWindowsBedrockSetup,
  autoEnableBedrockWebsocketsInGame,
  visionEnableBedrockWebsockets,
  visionNavigateMinecraft,
  BAD_WEB_RESULT_RE,
  extractBuildSubject,
  identifySubjectFromPhotos,
  fuzzyTokenMatch,
  summarizeMinecraftBuild,
  researchBuildSubject,
  readBuilderSharedLinks,
  getBuilderDepthProfile,
  autoConnectBedrockChat,
  ensureGameRunningAndFocused,
  computeWebSocketAccept,
  encodeWsFrame,
  decodeWsFrames,
  createWsDecoderState,
  validateCommands,
  sanitizeJavaBlockSpec,
  sanitizeGeneratedBuildCommands,
  auditMinecraftBuild,
  anchorCommandsToOrigin,
  commandsToVoxels,
  compileBlueprintOrCommands,
  buildMinecraftSystemPrompt,
  generateMinecraftCommands,
  findJavaMinecraftDirs,
  findJavaWorlds,
  writeJavaDatapack,
  runJavaBuild,
  launchMinecraftApp,
  MinecraftController
};
