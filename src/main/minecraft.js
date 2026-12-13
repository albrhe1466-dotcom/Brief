'use strict';
/**
 * Brief Builder · Universal Minecraft Engine (Java 1.0–26.4 · Bedrock · Pocket)
 * - Detects Official, CurseForge, Lunar Client, Dawn, Modrinth, Prism, MultiMC, Feather, Badlion & custom folders
 * - Parses gzipped NBT `level.dat` for real LevelName, Version (incl. 26.4), DataVersion & allowCommands
 * - Auto-unpauses ("Back to Game") and auto-enables Cheats via "Open to LAN" OCR clicks
 * - Supports 1.21–26.4 (`data/brief/function/`), 1.13–1.20 (`data/brief/functions/`), 1.12 (`data/functions/`), and <1.12 direct chat
 * - BlockGPT / Block Dream sandboxed 3D Voxel Blueprint compiler (`briefmc`) + strict command validator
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

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_COMMANDS = 25000;
const BEDROCK_INFLIGHT_LIMIT = 64;

const MINECRAFT_MODELS = Object.freeze({
  gemini: Object.freeze([
    Object.freeze({ id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', speed: 'fast' }),
    Object.freeze({ id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', speed: 'balanced' })
  ]),
  anthropic: Object.freeze([
    Object.freeze({ id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', speed: 'fast' }),
    Object.freeze({ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', speed: 'balanced' })
  ]),
  openai: Object.freeze([
    Object.freeze({ id: 'gpt-6-luna', label: 'GPT-6 Luna', speed: 'fast' }),
    Object.freeze({ id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', speed: 'balanced' })
  ]),
  openrouter: Object.freeze([
    Object.freeze({ id: 'google/gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', speed: 'fast' }),
    Object.freeze({ id: 'google/gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', speed: 'balanced' }),
    Object.freeze({ id: 'anthropic/claude-haiku-5-5', label: 'Claude Haiku 5.5', speed: 'fast' }),
    Object.freeze({ id: 'anthropic/claude-sonnet-5-5', label: 'Claude Sonnet 5.5', speed: 'balanced' }),
    Object.freeze({ id: 'openai/gpt-6-luna', label: 'GPT-6 Luna', speed: 'fast' }),
    Object.freeze({ id: 'openai/gpt-6.1-terra', label: 'GPT-6.1 Terra', speed: 'balanced' })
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
  const m = raw.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!m) return { raw, major: 1, minor: 21, patch: 0, family: 'modern' };
  const major = parseInt(m[1], 10);
  const minor = parseInt(m[2], 10);
  const patch = m[3] ? parseInt(m[3], 10) : 0;
  // Year-based drops like 25.x / 26.1 / 26.4 use modern 1.21+ datapack (`function/`) & front_text sign format!
  if (major >= 25) return { raw, major, minor, patch, family: '26plus' };
  if (minor >= 21) return { raw, major, minor, patch, family: '1.21plus' };
  if (minor === 20) return { raw, major, minor, patch, family: '1.20' };
  if (minor >= 13) return { raw, major, minor, patch, family: '1.13_1.19' };
  if (minor === 12) return { raw, major, minor, patch, family: '1.12' };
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

function detectRunningJavaMinecraft() {
  return new Promise((resolve) => {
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
              const cmd = String((p && p.CommandLine) || '');
              if (!/minecraft|mojang|lunar|feather|badlion|fabric|forge|neoforge|quilt/i.test(cmd)) continue;
              const gd = cmd.match(/--gameDir\s+(?:"([^"]+)"|([^\s]+))/i);
              const ver = cmd.match(/--version\s+(?:"([^"]+)"|([^\s]+))/i);
              const dir = gd ? (gd[1] || gd[2] || '').trim() : '';
              if (dir && fs.existsSync(dir)) {
                found.push({ pid: p.ProcessId, gameDir: dir, version: ver ? (ver[1] || ver[2] || '') : '' });
              }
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
          if (!/minecraft|mojang|lunar|fabric|forge/i.test(cmd)) continue;
          const gd = cmd.match(/--gameDir\s+(?:"([^"]+)"|([^\s]+))/i);
          const ver = cmd.match(/--version\s+(?:"([^"]+)"|([^\s]+))/i);
          const dir = gd ? (gd[1] || gd[2] || '').trim() : '';
          if (dir && fs.existsSync(dir)) out.push({ pid: Number(pid), gameDir: dir, version: ver ? (ver[1] || ver[2] || '') : '' });
        } catch (_) {}
      }
    } catch (_) {}
    resolve(out);
  });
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
  'fill', 'setblock', 'clone', 'summon', 'say', 'title', 'tellraw', 'gamerule', 'tp', 'teleport'
]);

function normalizeBlockForVersion(blockSpec, edition, verInfo) {
  let b = String(blockSpec || 'stone').trim();
  const ed = String(edition || 'java').toLowerCase();
  const fam = (verInfo && verInfo.family) || 'modern';
  if (ed === 'java' && (fam === '1.12' || fam === 'legacy')) {
    b = b.replace(/^minecraft:/i, '').replace(/\[[^\]]*\]/, '');
    const mapLegacy = {
      smooth_stone: 'stone',
      stone_bricks: 'stonebrick',
      oak_planks: 'planks',
      oak_log: 'log',
      oak_slab: 'wooden_slab',
      oak_stairs: 'oak_stairs',
      oak_fence: 'fence',
      powered_rail: 'golden_rail',
      sea_lantern: 'sea_lantern',
      glowstone: 'glowstone'
    };
    b = mapLegacy[b] || b;
  }
  return b;
}

function makeFillChunks(x1, y1, z1, x2, y2, z2, block) {
  const lx = Math.min(x1, x2), hx = Math.max(x1, x2);
  const ly = Math.min(y1, y2), hy = Math.max(y1, y2);
  const lz = Math.min(z1, z2), hz = Math.max(z1, z2);
  const stepX = 32;
  const stepY = 16;
  const stepZ = 32;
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
 * Sandboxed BlockGPT / Block Dream 3D Voxel Blueprint Compiler (`briefmc`).
 * Supports BOTH rich parametric `briefmc` JS blueprints AND raw Minecraft command lines!
 */
function compileBlueprintOrCommands(rawText, edition = 'java', mcVersion = '1.21.4') {
  const txt = String(rawText || '').trim();
  const verInfo = parseMcVersion(mcVersion);
  const isJava = String(edition || 'java').toLowerCase() === 'java';
  const blockMatch = txt.match(/```briefmc\s*([\s\S]*?)```/i);

  if (!blockMatch) {
    return validateCommands(txt, edition);
  }

  const code = blockMatch[1];
  const emitted = [];
  const nb = (b) => normalizeBlockForVersion(b, edition, verInfo);
  const ri = (n) => Math.round(Number(n) || 0);

  const helpers = {
    cmd(line) { emitted.push(String(line || '')); },
    clear(x1, y1, z1, x2, y2, z2) {
      emitted.push(...makeFillChunks(ri(x1), ri(y1), ri(z1), ri(x2), ri(y2), ri(z2), isJava ? 'minecraft:air' : 'air'));
    },
    box(x1, y1, z1, x2, y2, z2, block = 'stone') {
      emitted.push(...makeFillChunks(ri(x1), ri(y1), ri(z1), ri(x2), ri(y2), ri(z2), nb(block)));
    },
    hollowBox(x1, y1, z1, x2, y2, z2, block = 'stone_bricks') {
      const lx = Math.min(ri(x1), ri(x2)), hx = Math.max(ri(x1), ri(x2));
      const ly = Math.min(ri(y1), ri(y2)), hy = Math.max(ri(y1), ri(y2));
      const lz = Math.min(ri(z1), ri(z2)), hz = Math.max(ri(z1), ri(z2));
      const b = nb(block);
      const air = isJava ? 'minecraft:air' : 'air';
      emitted.push(...makeFillChunks(lx, ly, lz, hx, hy, hz, b));
      if (hx - lx >= 2 && hy - ly >= 2 && hz - lz >= 2) {
        emitted.push(...makeFillChunks(lx + 1, ly + 1, lz + 1, hx - 1, hy - 1, hz - 1, air));
      }
    },
    set(x, y, z, block = 'stone') {
      emitted.push(`setblock ~${ri(x)} ~${ri(y)} ~${ri(z)} ${nb(block)}`);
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
      const rad = Math.max(2, Math.min(28, ri(r)));
      const b = nb(block);
      for (let dx = -rad; dx <= rad; dx++) {
        for (let dy = 0; dy <= rad; dy++) {
          for (let dz = -rad; dz <= rad; dz++) {
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 <= rad * rad && (!hollow || d2 >= (rad - 1) * (rad - 1))) {
              emitted.push(`setblock ~${ri(cx) + dx} ~${ri(cy) + dy} ~${ri(cz) + dz} ${b}`);
            }
          }
        }
      }
    },
    sphere(cx, cy, cz, r, block = 'stone', hollow = true) {
      const rad = Math.max(2, Math.min(24, ri(r)));
      const b = nb(block);
      for (let dx = -rad; dx <= rad; dx++) {
        for (let dy = -rad; dy <= rad; dy++) {
          for (let dz = -rad; dz <= rad; dz++) {
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 <= rad * rad && (!hollow || d2 >= (rad - 1) * (rad - 1))) {
              emitted.push(`setblock ~${ri(cx) + dx} ~${ri(cy) + dy} ~${ri(cz) + dz} ${b}`);
            }
          }
        }
      }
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
    sign(x, y, z, l1 = '', l2 = '', l3 = '', l4 = '') {
      const clean = (s) => String(s || '').replace(/['"\\]/g, '').slice(0, 28);
      if (isJava) {
        if (verInfo.family === '26plus' || verInfo.family === '1.21plus' || verInfo.family === '1.20') {
          emitted.push(`setblock ~${ri(x)} ~${ri(y)} ~${ri(z)} minecraft:oak_sign[rotation=4]{front_text:{messages:['{"text":"${clean(l1)}"}','{"text":"${clean(l2)}"}','{"text":"${clean(l3)}"}','{"text":"${clean(l4)}"}']}}`);
        } else if (verInfo.family === '1.13_1.19') {
          emitted.push(`setblock ~${ri(x)} ~${ri(y)} ~${ri(z)} minecraft:oak_sign[rotation=4]{Text1:'{"text":"${clean(l1)}"}',Text2:'{"text":"${clean(l2)}"}',Text3:'{"text":"${clean(l3)}"}',Text4:'{"text":"${clean(l4)}"}'}`);
        } else {
          emitted.push(`setblock ~${ri(x)} ~${ri(y)} ~${ri(z)} standing_sign`);
          emitted.push(`say Station: ${clean(l1)} ${clean(l2)}`);
        }
      } else {
        emitted.push(`setblock ~${ri(x)} ~${ri(y)} ~${ri(z)} standing_sign`);
        emitted.push(`tellraw @a {"rawtext":[{"text":"§aStation: ${clean(l1)}"}]}`);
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
        : 'golden_rail ["rail_direction"=1,"rail_data_bit"=true]';
      const nRail = isJava
        ? (verInfo.family === '1.12' || verInfo.family === 'legacy' ? 'rail' : 'minecraft:rail[shape=east_west]')
        : 'rail ["rail_direction"=1]';
      const redBlk = nb('redstone_block');
      const air = isJava ? 'minecraft:air' : 'air';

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
    }
  };

  try {
    const sandbox = Object.assign(Object.create(null), helpers, { Math });
    vm.runInNewContext(code, sandbox, { timeout: 1500 });
  } catch (err) {
    const fallback = validateCommands(txt.replace(blockMatch[0], ''), edition);
    if (fallback.valid.length) return fallback;
    return { valid: [], rejected: [{ command: 'briefmc', reason: err.message }] };
  }

  return validateCommands(emitted.join('\n'), edition);
}

function validateCommands(rawText, edition = 'java') {
  const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
  const valid = [];
  const rejected = [];

  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line || line.startsWith('```') || line.startsWith('#') || line.startsWith('//')) continue;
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

function buildMinecraftSystemPrompt(edition, mcVersion = '1.21.4') {
  const ed = String(edition || 'java').toLowerCase();
  const isJava = ed === 'java';
  const verInfo = parseMcVersion(mcVersion);
  const syntaxRules = isJava
    ? [
      `Target Version: Minecraft Java Edition ${verInfo.raw || '26.4 / 1.21.x'} (${verInfo.family}).`,
      'Use clean block names compatible with this version.',
      'For railway / transit requests, prefer calling `railTransit({ startX: 3, y: 0, z: 0, length: ..., stations: [...], tunnelGlass: true })` inside a ```briefmc block so ALL 1,000+ blocks, redstone cores, powered rails, canopies, station buildings, signs & minecarts generate flawlessly!'
    ].join('\n')
    : [
      'Target Edition: Minecraft Bedrock / Pocket Edition.',
      'Use Bedrock block names (stone, smooth_stone, redstone_block, glass, planks, sea_lantern).',
      'For railway / transit requests, use `railTransit(...)` inside a ```briefmc block so every powered golden_rail & station builds reliably!'
    ].join('\n');

  return [
    'You are Brief Builder (BlockGPT-class 3D Voxel Architect) for Minecraft.',
    syntaxRules,
    'BEST OUTPUT FORMAT (preferred for buildings, castles, stadiums, villas, cities, monuments, spheres, domes, and redstone rail transit):',
    'Output ONE fenced ```briefmc JavaScript blueprint block (no prose outside!) using these exact built-in 3D helpers (all coordinates relative to player ~0 ~0 ~0, build starts around X=+3..+12):',
    '- clear(x1,y1,z1, x2,y2,z2)',
    '- box(x1,y1,z1, x2,y2,z2, block)         // auto-splits any size >32k',
    '- hollowBox(x1,y1,z1, x2,y2,z2, block)   // walls+floor+ceiling hollowed cleanly',
    '- set(x,y,z, block)',
    '- pillars(x1,z1, x2,z2, yBot,yTop, step, block)',
    '- dome(cx,cy,cz, radius, block, hollow)',
    '- sphere(cx,cy,cz, radius, block, hollow)',
    '- pyramid(cx,yBot,cz, halfBase, block)',
    '- roofGable(x1,y,z1, x2,z2, block)',
    '- sign(x,y,z, line1, line2, line3, line4)',
    '- railTransit({ startX, y, z, length, stations, tunnelGlass, bedBlock, wallBlock, glassBlock, lampBlock })',
    '- cmd("exact command")',
    'Design multi-layered, rich architecture: foundation/terrace, corner pillars, recessed windows, roof/dome trim, entrance doors, interior lighting (sea_lantern/glowstone/lantern), landscaping paths, and working redstone/rails. NEVER use require, process, or fetch.'
  ].join('\n');
}

function extractTextFromRouterResponse(res) {
  const parts = res && res.candidates && res.candidates[0] && res.candidates[0].content && res.candidates[0].content.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p) => p && !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('\n')
    .trim();
}

function mapEffortToThinking(chosenModel, effort) {
  const e = String(effort || 'low').toLowerCase();
  const isHaiku = chosenModel.includes('haiku');
  if (isHaiku && (e === 'low' || e === 'medium')) return null;
  if (chosenModel.includes('gemini-3.5-flash-lite') && e === 'low') {
    return { thinkingLevel: 'MINIMAL', includeThoughts: false };
  }
  const levelMap = { low: 'LOW', medium: 'MEDIUM', high: 'HIGH', extra: 'HIGH', ultra: 'HIGH' };
  return { thinkingLevel: levelMap[e] || 'LOW', includeThoughts: false };
}

async function generateMinecraftCommands({ router, provider, model, edition, mcVersion, effort, prompt, failedCommands, signal }) {
  const chosenModel = resolveBuilderModel(provider, model);
  const sysPrompt = buildMinecraftSystemPrompt(edition, mcVersion);

  const genCfg = {
    temperature: 0.28,
    maxOutputTokens: (effort === 'high' || effort === 'extra' || effort === 'ultra') ? 24576 : 16384
  };
  const tCfg = mapEffortToThinking(chosenModel, effort);
  if (tCfg) genCfg.thinkingConfig = tCfg;

  let userText = String(prompt || '').trim();
  if (Array.isArray(failedCommands) && failedCommands.length) {
    const sample = failedCommands.slice(0, 60).map((f) => `${f.command}  # ERROR: ${f.statusMessage || f.error || 'failed'}`).join('\n');
    userText = `Fix ONLY the failed Minecraft commands below for ${edition} ${mcVersion || ''} (original goal: "${userText}").\nReturn ONLY corrected raw command lines (no prose, no slashes):\n${sample}`;
  }

  const body = {
    systemInstruction: { parts: [{ text: sysPrompt }] },
    contents: [{ role: 'user', parts: [{ text: userText }] }],
    generationConfig: genCfg
  };

  const rawRes = await router.generate(chosenModel, body, { signal });
  const rawText = extractTextFromRouterResponse(rawRes);
  const compiled = compileBlueprintOrCommands(rawText, edition, mcVersion);
  return {
    model: chosenModel,
    rawText,
    commands: compiled.valid,
    rejected: compiled.rejected
  };
}

async function writeJavaDatapack(worldPath, commands, mcVersion = '1.21.4') {
  if (!worldPath || !fs.existsSync(worldPath)) {
    throw new Error('Minecraft Java world folder not found.');
  }
  const verInfo = parseMcVersion(mcVersion);
  const cleanCmds = Array.isArray(commands) ? commands.filter(Boolean) : [];
  const dpRoot = path.join(worldPath, 'datapacks', 'brief_builder');
  const fnDirNew = path.join(dpRoot, 'data', 'brief', 'function');
  const fnDirOld = path.join(dpRoot, 'data', 'brief', 'functions');

  await fsp.rm(fnDirNew, { recursive: true, force: true });
  await fsp.rm(fnDirOld, { recursive: true, force: true });
  await fsp.mkdir(fnDirNew, { recursive: true });
  await fsp.mkdir(fnDirOld, { recursive: true });

  const mcmeta = JSON.stringify({
    pack: {
      pack_format: 48,
      min_format: 4,
      max_format: 999,
      supported_formats: { min_inclusive: 4, max_inclusive: 999 },
      description: 'Brief Builder Real Datapack'
    }
  }, null, 2);
  await fsp.writeFile(path.join(dpRoot, 'pack.mcmeta'), mcmeta, 'utf8');

  const legacy112Dir = verInfo.family === '1.12' ? path.join(worldPath, 'data', 'functions', 'brief') : null;
  if (legacy112Dir) await fsp.mkdir(legacy112Dir, { recursive: true });

  const chunkSize = 8000;
  const chunkNames = [];
  const filesWritten = [];
  const targetDirs = legacy112Dir ? [fnDirNew, fnDirOld, legacy112Dir] : [fnDirNew, fnDirOld];

  if (cleanCmds.length === 0) {
    chunkNames.push('build_0');
    for (const dir of targetDirs) {
      const p = path.join(dir, 'build_0.mcfunction');
      await fsp.writeFile(p, 'say Brief Builder paired!\n', 'utf8');
      filesWritten.push(p);
    }
  } else {
    for (let i = 0; i < cleanCmds.length; i += chunkSize) {
      const idx = chunkNames.length;
      const name = `build_${idx}`;
      chunkNames.push(name);
      const chunkBody = cleanCmds.slice(i, i + chunkSize).join('\n') + '\n';
      for (const dir of targetDirs) {
        const p = path.join(dir, `${name}.mcfunction`);
        await fsp.writeFile(p, chunkBody, 'utf8');
        filesWritten.push(p);
      }
    }
  }

  const masterLines = [
    'gamerule maxCommandChainLength 1000000',
    ...chunkNames.map((n) => `function brief:${n}`),
    'tellraw @a {"text":"Brief Builder: done","color":"green"}'
  ];
  const masterBody = masterLines.join('\n') + '\n';
  for (const dir of targetDirs) {
    const p = path.join(dir, 'build.mcfunction');
    await fsp.writeFile(p, masterBody, 'utf8');
    filesWritten.push(p);
  }

  return {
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

async function findGameWindow(automation) {
  const wins = await automation.listWindows().catch(() => []);
  const excludeRe = /launcher|installer|\bbrief\b|\blocally\b|chrome|edge|firefox|explorer|visual studio|code/i;
  const gameRe = /minecraft|lunar client|feather client|badlion|prism|curseforge|forge|fabric|neoforge|quilt|optifine|singleplayer|multiplayer|\b26\.\d|\b1\.\d{1,2}/i;
  for (const w of wins) {
    const t = String((w && w.title) || '');
    if (!t || excludeRe.test(t)) continue;
    if (gameRe.test(t)) return t;
  }
  return '';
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
        const cx = b.x + Math.round(it.x + (it.width || 60) / 2);
        const cy = b.y + Math.round(it.y + (it.height || 20) / 2);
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
    await sleep(320);
    const clickedLan = await ocrClickText(automation, screenSvc, /open to lan/i);
    if (!clickedLan) return false;
  }
  await sleep(280);
  await ocrClickText(automation, screenSvc, /allow\s+(?:commands|cheats)\s*:\s*off/i);
  await sleep(160);
  const started = await ocrClickText(automation, screenSvc, /start lan world/i);
  await sleep(450);
  return started;
}

async function runChatCommand(automation, cmdLine) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await automation.keys('t');
  await sleep(160);
  await automation.type(cmdLine);
  await sleep(100);
  await automation.keys('enter');
}

async function runJavaBuild({ world, commands, automation, screenSvc, onProgress, shouldStop }) {
  if (!world || !world.path) {
    throw new Error('No Minecraft Java world found. Launch Minecraft and open or select a world first.');
  }
  const emit = (p) => { if (onProgress) try { onProgress(p); } catch (_) {} };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const verInfo = parseMcVersion(world.mcVersion);

  if (verInfo.family !== 'legacy') {
    emit({ phase: 'pairing', sent: 0, total: commands.length, failed: 0, message: `Writing datapack to "${world.name}" (${world.mcVersion || 'Java'})…` });
    await writeJavaDatapack(world.path, commands, world.mcVersion);
  }

  const logPath = path.join(world.mcRoot || path.dirname(path.dirname(world.path)), 'logs', 'latest.log');
  let logOffset = 0;
  try {
    if (fs.existsSync(logPath)) logOffset = fs.statSync(logPath).size;
  } catch (_) {}

  emit({ phase: 'building', sent: 0, total: commands.length, failed: 0, message: `Focusing Minecraft (${world.launcher || 'Java'})…` });

  const winTitle = await findGameWindow(automation);
  if (!winTitle) {
    throw new Error('Minecraft game window is not open yet (found Launcher or closed game). Launch your world in Java Edition first, then click Build!');
  }
  await automation.focusWindow(winTitle);
  await sleep(320);
  if (shouldStop && shouldStop()) throw new Error('Stopped by user.');

  if (screenSvc) {
    const clickedBack = await ocrClickText(automation, screenSvc, /back to game/i);
    if (clickedBack) await sleep(220);
    if (world.allowCommands === false) {
      emit({ phase: 'building', sent: 0, total: commands.length, failed: 0, message: 'Auto-enabling Cheats via Open to LAN…' });
      await ensureCheatsViaLanMenu(automation, screenSvc);
    }
  }

  if (verInfo.family === 'legacy') {
    emit({ phase: 'building', sent: 0, total: commands.length, failed: 0, message: `Streaming ${commands.length} legacy chat commands into Minecraft ${world.mcVersion}…` });
    for (let i = 0; i < commands.length; i++) {
      if (shouldStop && shouldStop()) throw new Error('Stopped by user.');
      await runChatCommand(automation, '/' + commands[i]);
      await sleep(110);
      if (i % 5 === 0 || i === commands.length - 1) {
        emit({ phase: 'building', sent: i + 1, total: commands.length, failed: 0, message: `Typed ${i + 1} / ${commands.length} commands` });
      }
    }
    return { ok: true, seenDone: true, errors: [], logAvailable: fs.existsSync(logPath), executed: commands.length };
  }

  const runDatapackSequence = async () => {
    await runChatCommand(automation, '/reload');
    await sleep(1650);
    if (shouldStop && shouldStop()) throw new Error('Stopped by user.');
    await runChatCommand(automation, '/datapack enable "file/brief_builder"');
    await sleep(350);
    const execCmd = verInfo.family === '1.12'
      ? '/function brief:build'
      : '/execute as @p at @s run function brief:build';
    await runChatCommand(automation, execCmd);
  };

  await runDatapackSequence();

  const startWait = Date.now();
  let lastDelta = '';
  let seenDone = false;
  let retriedCheats = false;
  const errors = [];

  while (Date.now() - startWait < 35000) {
    if (shouldStop && shouldStop()) break;
    await sleep(350);
    lastDelta = readLogDelta(logPath, logOffset);
    if (lastDelta.includes('Brief Builder: done')) {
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
    if (/Unknown function brief:build/i.test(lastDelta)) {
      errors.push({ command: 'function brief:build', statusMessage: 'Datapack not loaded inside world — make sure you are inside the selected world.' });
      break;
    }
    const elapsedPct = Math.min(0.9, (Date.now() - startWait) / 7000);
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
    logAvailable: fs.existsSync(logPath),
    executed: seenDone ? commands.length : 0
  };
}

function launchMinecraftApp(edition, shell) {
  const ed = String(edition || 'java').toLowerCase();
  if (ed === 'bedrock' || ed === 'pocket') {
    if (process.platform === 'win32' && shell && shell.openExternal) {
      return shell.openExternal('minecraft:')
        .then(() => ({ ok: true, message: 'Launched Minecraft Bedrock. Run /connect in chat after entering your world!' }))
        .catch(() => ({ ok: false, message: 'Open Minecraft manually, turn Cheats ON, and run /connect in chat.' }));
    }
    return Promise.resolve({ ok: false, message: 'Open Minecraft Pocket Edition on your phone/tablet on the same Wi-Fi and run /connect <LAN_IP>:19131.' });
  }

  const home = os.homedir();
  const candidates = process.platform === 'win32'
    ? [
      path.join(home, 'AppData', 'Local', 'Programs', 'Lunar Client', 'Lunar Client.exe'),
      'C:\\XboxGames\\Minecraft Launcher\\Content\\Minecraft.exe',
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Minecraft Launcher', 'MinecraftLauncher.exe'),
      'C:\\Program Files (x86)\\Minecraft Launcher\\MinecraftLauncher.exe'
    ]
    : ['/usr/bin/minecraft-launcher', '/usr/local/bin/minecraft-launcher', '/usr/bin/prismlauncher'];

  for (const exe of candidates) {
    if (exe && fs.existsSync(exe)) {
      try {
        const child = spawn(exe, [], { detached: true, stdio: 'ignore' });
        child.unref();
        return Promise.resolve({ ok: true, message: 'Launched Minecraft! Load into any world (any launcher/version) and Brief will detect & build.' });
      } catch (_) {}
    }
  }
  return Promise.resolve({ ok: false, message: 'Open your Minecraft client (Official, CurseForge, Lunar, Modrinth, Prism, Dawn) and enter a world — Brief auto-detects it!' });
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
            if (this.clientSocket === socket) this.clientSocket = null;
            for (const [id, entry] of this.pending.entries()) {
              clearTimeout(entry.timer);
              entry.resolve({ ok: false, statusCode: -1, statusMessage: 'Minecraft disconnected' });
              this.pending.delete(id);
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
        statusMessage: (body && body.statusMessage) || ''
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

  async runBedrockCommands(commands, { shouldStop } = {}) {
    const list = Array.isArray(commands) ? commands : [];
    const total = list.length;
    let sent = 0;
    let completed = 0;
    let failedCount = 0;
    const failures = [];
    const inFlight = new Set();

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
      const p = this.sendBedrockCommand(cmd).then((res) => {
        completed++;
        if (!res.ok) {
          failedCount++;
          failures.push({ command: cmd, statusCode: res.statusCode, statusMessage: res.statusMessage });
        }
        if (completed % 12 === 0 || completed === total) {
          this.emitProgress({
            phase: 'building',
            sent: completed,
            total,
            failed: failedCount,
            message: `Built ${completed} / ${total} blocks/commands (${failedCount} failed)`
          });
        }
      }).finally(() => {
        inFlight.delete(p);
      });
      inFlight.add(p);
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
  parseLevelDatBuffer,
  parseLevelDat,
  detectRunningJavaMinecraft,
  findGameWindow,
  computeWebSocketAccept,
  encodeWsFrame,
  decodeWsFrames,
  createWsDecoderState,
  validateCommands,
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
