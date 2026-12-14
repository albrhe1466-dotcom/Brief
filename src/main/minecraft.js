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
const { runLiveWebSearch } = require('./tools');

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
  if (/^(?:alpha|beta|inf-|rd-|c0\.)/i.test(raw)) {
    return { raw, major: 0, minor: 0, patch: 0, family: 'legacy' };
  }
  const m = raw.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!m) return { raw, major: 1, minor: 21, patch: 0, family: '1.21plus' };
  const major = parseInt(m[1], 10);
  const minor = parseInt(m[2], 10);
  const patch = m[3] ? parseInt(m[3], 10) : 0;
  // Year-based drops like 25.x / 26.1 / 26.4 use modern 1.21+ datapack (`function/`) & front_text sign format!
  if (major >= 25) return { raw, major, minor, patch, family: '26plus' };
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
  const fam = (verInfo && verInfo.family) || '1.21plus';
  if (ed !== 'java') {
    let stripped = b.replace(/^minecraft:/i, '').trim();
    // Strip Java unquoted blockstates like [facing=north,half=bottom], keep Bedrock ["rail_direction"=1]
    if (!/\["[^"]+"\s*=/.test(stripped)) {
      stripped = stripped.replace(/\[[^\]]*\]/g, '').trim();
    }
    const bedMap = {
      bricks: 'brick_block',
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
      tinted_glass: 'glass'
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
      amethyst_block: 'purpur_block',
      copper_block: 'hardened_clay',
      iron_bars: 'iron_bars',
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

const BLUEPRINT_HELPER_CALL_RE = /\b(?:clear|clearArea|box|cube|rect|hollowBox|hollow_box|wall|floor|platform|fill|setblock|setBlock|set|block|line|pillars|pillar|column|dome|sphere|cylinder|cone|ellipsoid|torus|circle|ring|pyramid|roofGable|roof_gable|roofHip|roof_hip|arch|stairs|tower|turret|windows|window|door|fountain|pool|tree|bridge|road|fence|lantern|light|torch|sign|say|railTransit|rail_transit|cmd)\s*\(/;

/**
 * Sandboxed Brief 3D Voxel Blueprint Compiler (`briefmc`).
 * Supports BOTH rich parametric `briefmc`/`js` JS blueprints AND raw Minecraft command lines!
 */
function compileBlueprintOrCommands(rawText, edition = 'java', mcVersion = '1.21.4') {
  const txt = String(rawText || '').trim();
  const verInfo = parseMcVersion(mcVersion);
  const isJava = String(edition || 'java').toLowerCase() === 'java';

  let code = '';
  const briefBlock = txt.match(/```briefmc\s*([\s\S]*?)```/i);
  if (briefBlock) {
    code = briefBlock[1];
  } else {
    const anyFence = txt.match(/```(?:javascript|js|ts|mc|json)?\s*([\s\S]*?)```/i);
    if (anyFence && BLUEPRINT_HELPER_CALL_RE.test(anyFence[1])) {
      code = anyFence[1];
    } else if (BLUEPRINT_HELPER_CALL_RE.test(txt)) {
      code = txt.replace(/^```[^\n]*\n?/gm, '').replace(/```$/gm, '');
    }
  }

  if (!code) {
    return validateCommands(txt, edition);
  }

  const emitted = [];
  const nb = (b) => normalizeBlockForVersion(b, edition, verInfo);
  const ri = (n) => Math.round(Number(String(n ?? 0).trim().replace(/^~/, '')) || 0);
  const air = isJava ? 'minecraft:air' : 'air';

  const helpers = {
    cmd(line) { emitted.push(String(line || '')); },
    clear(x1, y1, z1, x2, y2, z2) {
      emitted.push(...makeFillChunks(ri(x1), ri(y1), ri(z1), ri(x2), ri(y2), ri(z2), air));
    },
    box(x1, y1, z1, x2, y2, z2, block = 'stone') {
      emitted.push(...makeFillChunks(ri(x1), ri(y1), ri(z1), ri(x2), ri(y2), ri(z2), nb(block)));
    },
    wall(x1, y1, z1, x2, y2, z2, block = 'stone_bricks') {
      helpers.box(x1, y1, z1, x2, y2, z2, block);
    },
    floor(x1, y, z1, x2, z2, block = 'oak_planks') {
      helpers.box(x1, y, z1, x2, y, z2, block);
    },
    hollowBox(x1, y1, z1, x2, y2, z2, block = 'stone_bricks') {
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
      emitted.push(`setblock ~${ri(x)} ~${ri(y)} ~${ri(z)} ${nb(block)}`);
    },
    line(x1, y1, z1, x2, y2, z2, block = 'stone') {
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
      const d = String(dir || '+x').toLowerCase();
      const dx = d === '+x' ? 1 : (d === '-x' ? -1 : 0);
      const dz = d === '+z' ? 1 : (d === '-z' ? -1 : 0);
      const b = nb(block);
      for (let i = 0; i < n; i++) {
        emitted.push(`setblock ~${sx + dx * i} ~${sy + i} ~${sz + dz * i} ${b}`);
      }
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
          emitted.push(`say Station: ${clean(l1)} ${clean(l2)}`);
        }
      } else {
        emitted.push(`setblock ~${ri(x)} ~${ri(y)} ~${ri(z)} minecraft:standing_sign ["ground_sign_direction"=4]`);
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
    }
  };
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

  let vmErrMsg = '';
  try {
    const safeConsole = { log() {}, warn() {}, error() {}, info() {} };
    const sandbox = Object.assign(Object.create(null), helpers, {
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
      console: safeConsole
    });
    vm.runInNewContext(code, sandbox, { timeout: 2200 });
  } catch (err) {
    vmErrMsg = (err && err.message) || 'Blueprint runtime error';
    if (emitted.length > 0) {
      const partial = validateCommands(emitted.join('\n'), edition);
      if (partial.valid.length) {
        partial.rejected.push({ command: 'briefmc_partial', reason: vmErrMsg });
        return partial;
      }
    }
    const fallbackAll = validateCommands(txt, edition);
    if (fallbackAll.valid.length) return fallbackAll;
    return { valid: [], rejected: [{ command: 'briefmc', reason: vmErrMsg }] };
  }

  const res = validateCommands(emitted.join('\n'), edition);
  if (!res.valid.length) {
    const rawFallback = validateCommands(txt, edition);
    if (rawFallback.valid.length) return rawFallback;
  }
  return res;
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

function extractBuildSubject(prompt) {
  let s = String(prompt || '').replace(/\s+/g, ' ').trim();
  if (!s || /^\/?(?:connect|wsserver|fill|setblock|summon|clone|execute|function)\b/i.test(s)) return '';
  s = s
    .replace(/\b(?:open|launch|start|use|pair|with|via|on)\s+(?:the\s+)?(?:official|vanilla|curse\s*forge|lunar(?:\s+client)?|modrinth(?:\s+app)?|prism(?:\s*launcher)?|dawn|feather(?:\s+launcher)?|badlion(?:\s+client)?|multi\s*mc|at\s*launcher|tlauncher|minecraft(?:\s+(?:java|bedrock|pocket))?)\s*(?:launcher|client|edition)?\b/gi, ' ')
    .replace(/\b(?:in|into|inside)\s+(?:a\s+)?new\s+(?:flat\s+|creative\s+|survival\s+)?world(?:\s+(?:called|named)\s+["']?[A-Za-z0-9 _-]{2,28}["']?)?\b/gi, ' ')
    .replace(/\bworld\s+(?:called|named)\s+["']?[A-Za-z0-9 _-]{2,28}["']?/gi, ' ')
    .replace(/\b(?:please|can you|could you|for me|right here|in minecraft|build me|build|create|make|generate|construct|design|replicate)\b/gi, ' ')
    .replace(/^[\s,.;:!?]*(?:(?:and|then|a|an|the)\s+)+/gi, '')
    .replace(/^[\s,.;:!?]+|[\s,.;:!?]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || s.length < 2) return '';
  return s.split(' ').slice(0, 8).join(' ');
}

async function researchBuildSubject(prompt, signal) {
  const subject = extractBuildSubject(prompt);
  if (!subject) return null;

  const sources = [];
  const summarySnippets = [];
  const howToSnippets = [];
  const imgUrls = [];
  const seenImgs = new Set();
  const pushImg = (u) => {
    const s = String(u || '').trim();
    if (!/^https?:\/\//i.test(s) || seenImgs.has(s)) return;
    seenImgs.add(s);
    imgUrls.push(s);
  };

  const fetchJsonQuick = async (url) => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 4500);
    const onAbort = () => ac.abort();
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await fetch(url, {
        signal: ac.signal,
        headers: { 'User-Agent': 'BriefBuilder/2.3 (https://github.com/albrhe1466-dotcom/Brief)' }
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
    // Task A: Direct Wikipedia lookup for exact landmark/structure architecture + 640px photo
    const wikiTask = (async () => {
      const wUrl = 'https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=' +
        encodeURIComponent(subject) +
        '&gsrlimit=3&prop=extracts|pageimages|info&exintro=1&explaintext=1&exchars=480&piprop=thumbnail&pithumbsize=640&inprop=url&format=json';
      const wJson = await fetchJsonQuick(wUrl);
      const pages = Object.values((wJson && wJson.query && wJson.query.pages) || {});
      pages.sort((a, b) => (a.index || 99) - (b.index || 99));
      for (const p of pages) {
        if (p.extract) {
          summarySnippets.push(`${p.title || subject}: ${String(p.extract).replace(/\s+/g, ' ').trim().slice(0, 420)}`);
        }
        if (p.fullurl) {
          sources.push({ title: p.title || subject, url: p.fullurl, domain: 'en.wikipedia.org' });
        }
        if (p.thumbnail && p.thumbnail.source) pushImg(p.thumbnail.source);
      }
    })();

    // Task B: Minecraft how-to-build tutorial & block palette live search
    const tutorialTask = (async () => {
      const results = await runLiveWebSearch(`${subject} minecraft build tutorial block palette`, 5, { includeImages: true }).catch(() => []);
      for (const item of (Array.isArray(results) ? results : [])) {
        if (!item) continue;
        if (item.title || item.snippet) {
          const line = `${item.title || subject}: ${String(item.snippet || '').slice(0, 260)}`;
          if (/minecraft|tutorial|build|block|palette|guide/i.test(line)) {
            howToSnippets.push(line);
          } else {
            summarySnippets.push(line);
          }
        }
        if (item.url) {
          sources.push({ title: item.title || subject, url: item.url, domain: item.domain || '' });
        }
        if (item.image) pushImg(item.image);
        if (Array.isArray(item.extraImages)) item.extraImages.forEach(pushImg);
      }
    })();

    // Task C: Wikimedia Commons high-res reference images
    const commonsTask = (async () => {
      const cUrl = 'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=' +
        encodeURIComponent(subject) + '&gsrlimit=4&prop=imageinfo&iiprop=url&iiurlwidth=640&format=json';
      const cJson = await fetchJsonQuick(cUrl);
      const pages = Object.values((cJson && cJson.query && cJson.query.pages) || {});
      for (const p of pages) {
        const info = Array.isArray(p.imageinfo) ? p.imageinfo[0] : null;
        const thumb = info && (info.thumburl || info.url);
        if (thumb && /\.(?:jpe?g|png|webp)/i.test(thumb)) pushImg(thumb);
      }
    })();

    await Promise.all([wikiTask, tutorialTask, commonsTask]);

    // Task D: Bing Images fallback if fewer than 2 reference photos were found
    if (imgUrls.length < 2 && !(signal && signal.aborted)) {
      try {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 4500);
        const onAbort = () => ac.abort();
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        try {
          const bRes = await fetch('https://www.bing.com/images/search?q=' + encodeURIComponent(subject + ' architecture building photo') + '&first=1', {
            signal: ac.signal,
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36' }
          });
          if (bRes && bRes.ok) {
            const html = await bRes.text();
            const murlRe = /murl&quot;:&quot;(https:\/\/[^&"]+\.(?:jpg|jpeg|png))(?:\?[^&"]*)?&quot;/gi;
            let mm;
            while ((mm = murlRe.exec(html)) !== null && imgUrls.length < 5) {
              pushImg(mm[1]);
            }
          }
        } finally {
          clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
        }
      } catch (_) {}
    }

    const images = [];
    for (const imgUrl of imgUrls.slice(0, 6)) {
      if (images.length >= 2 || (signal && signal.aborted)) break;
      try {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 4500);
        const onAbort = () => ac.abort();
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        let resp;
        try {
          resp = await fetch(imgUrl, {
            signal: ac.signal,
            headers: { 'User-Agent': 'BriefBuilder/2.3 (https://github.com/albrhe1466-dotcom/Brief)' }
          });
        } finally {
          clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
        }
        if (!resp || !resp.ok) continue;
        const ct = String(resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (!/^image\/(?:jpeg|jpg|png|webp)$/.test(ct)) continue;
        const ab = await resp.arrayBuffer();
        if (!ab || ab.byteLength < 500 || ab.byteLength > 1500000) continue;
        images.push({
          mimeType: ct === 'image/jpg' ? 'image/jpeg' : ct,
          data: Buffer.from(ab).toString('base64'),
          url: imgUrl
        });
      } catch (_) {}
    }

    return {
      query: subject,
      summary: summarySnippets.join('\n').slice(0, 1400),
      howToBuild: howToSnippets.join('\n').slice(0, 1200),
      sources: sources.slice(0, 5),
      images
    };
  } catch (_) {
    return null;
  }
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
      'Target Edition: Minecraft Bedrock / Pocket Edition (1.21+).',
      'Use Bedrock 1.21+ block names: stone, smooth_stone, minecraft:stone_bricks, minecraft:oak_planks, redstone_block, glass, sea_lantern, glowstone, minecraft:standing_sign ["ground_sign_direction"=4], minecraft:golden_rail ["rail_direction"=1,"rail_data_bit"=true].',
      'For railway / transit requests, use `railTransit(...)` inside a ```briefmc block so every powered golden_rail & station builds reliably!'
    ].join('\n');

  return [
    'You are Brief Builder (Brief 3D Voxel Architect) for Minecraft.',
    syntaxRules,
    'REQUIRED OUTPUT FORMAT: Output ONE fenced ```briefmc JavaScript blueprint block (no prose outside!) using these exact built-in 3D helpers (all coordinates relative to player ~0 ~0 ~0, build starts around X=+4..+12):',
    '- clear(x1,y1,z1, x2,y2,z2)',
    '- box(x1,y1,z1, x2,y2,z2, block) | wall(x1,y1,z1, x2,y2,z2, block) | floor(x1,y,z1, x2,z2, block)',
    '- hollowBox(x1,y1,z1, x2,y2,z2, block)   // walls+floor+ceiling hollowed cleanly',
    '- set(x,y,z, block) | line(x1,y1,z1, x2,y2,z2, block) | pillars(x1,z1, x2,z2, yBot,yTop, step, block) | column(x,yBot,z, h, block)',
    '- dome(cx,cy,cz, r, block, hollow) | sphere(cx,cy,cz, r, block, hollow) | cylinder(cx,yBot,cz, r, h, block, hollow)',
    '- cone(cx,yBot,cz, r, h, block, hollow) | ellipsoid(cx,cy,cz, rx,ry,rz, block, hollow) | torus(cx,cy,cz, majorR, minorR, block)',
    '- circle(cx,y,cz, r, block, filled) | ring(cx,y,cz, r, block) | pyramid(cx,yBot,cz, halfBase, block)',
    '- roofGable(x1,y,z1, x2,z2, block) | roofHip(x1,y,z1, x2,z2, block) | arch(cx,yBot,cz, w, h, axis, block)',
    '- stairs(x1,y1,z1, count, dir, block) | tower(cx,yBot,cz, r, h, wallBlock, roofBlock) | windows(x1,y1,z1, x2,y2,z2, step, block)',
    '- door(x,y,z, h, w) | fountain(cx,yBot,cz, r) | tree(x,yBot,z, h) | bridge(x1,y,z1, x2,z2, deck, rail) | road(x1,y,z1, x2,z2, block)',
    '- sign(x,y,z, l1,l2,l3,l4) | railTransit({ startX, y, z, length, stations, tunnelGlass, bedBlock, wallBlock, glassBlock, lampBlock }) | cmd("...")',
    'Design multi-layered, faithful Brief 3D architecture: solid foundation & terrace, accurate tiers/towers/spires, recessed windows, roof overhangs & trims, front entrance door/arch, interior floors/stairs/lighting (sea_lantern/glowstone/lantern), and courtyard details. When real-world reference photos or web notes are attached, study the silhouette, height-to-width ratio, materials, and colors carefully and replicate them faithfully in 3D voxels! NEVER use require, process, or fetch.'
  ].join('\n');
}

function extractTextFromRouterResponse(res) {
  const parts = res && res.candidates && res.candidates[0] && res.candidates[0].content && res.candidates[0].content.parts;
  if (!Array.isArray(parts)) return '';
  const main = parts
    .filter((p) => p && !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('\n')
    .trim();
  if (main) return main;
  return parts
    .filter((p) => p && typeof p.text === 'string')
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

async function generateMinecraftCommands({ router, provider, model, edition, mcVersion, effort, prompt, failedCommands, research, signal }) {
  const chosenModel = resolveBuilderModel(provider, model);
  const sysPrompt = buildMinecraftSystemPrompt(edition, mcVersion);

  const trimmedPrompt = String(prompt || '').trim();
  if (!(Array.isArray(failedCommands) && failedCommands.length) && /^\s*\/?(?:fill|setblock|clone|summon|tellraw|say)\b/i.test(trimmedPrompt)) {
    const direct = validateCommands(trimmedPrompt, edition);
    if (direct.valid.length) {
      return { model: chosenModel, rawText: trimmedPrompt, commands: direct.valid, rejected: direct.rejected };
    }
  }

  const genCfg = {
    temperature: 0.28,
    maxOutputTokens: (effort === 'high' || effort === 'extra' || effort === 'ultra') ? 24576 : 16384
  };
  const tCfg = mapEffortToThinking(chosenModel, effort);
  if (tCfg) genCfg.thinkingConfig = tCfg;

  let userText = trimmedPrompt;
  if (Array.isArray(failedCommands) && failedCommands.length) {
    const sample = failedCommands.slice(0, 60).map((f) => `${f.command}  # ERROR: ${f.statusMessage || f.error || 'failed'}`).join('\n');
    userText = `Fix ONLY the failed Minecraft commands below for ${edition} ${mcVersion || ''} (original goal: "${userText}").\nReturn ONLY corrected raw command lines (no prose, no slashes):\n${sample}`;
  } else if (research && (research.summary || research.howToBuild || (research.images && research.images.length))) {
    const partsTxt = [];
    if (research.summary) partsTxt.push(`Real-world architectural facts:\n${research.summary}`);
    if (research.howToBuild) partsTxt.push(`Minecraft building tutorial & palette guide:\n${research.howToBuild}`);
    userText += `\n\nWeb & Photo Reference for "${research.query}":\n${partsTxt.join('\n\n') || 'Reference photos attached.'}\nStudy any attached reference photos and building guides closely — memorize exact silhouette, height-to-width proportions, tiers, arches/spires, and block palette — and build it faithfully in Minecraft 3D voxels using \`\`\`briefmc helper calls.`;
  }

  const userParts = [{ text: userText }];
  if (!(Array.isArray(failedCommands) && failedCommands.length) && research && Array.isArray(research.images)) {
    for (const img of research.images.slice(0, 2)) {
      if (img && img.data && img.mimeType) {
        userParts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
      }
    }
  }

  const body = {
    systemInstruction: { parts: [{ text: sysPrompt }] },
    contents: [{ role: 'user', parts: userParts }],
    generationConfig: genCfg
  };

  let rawRes;
  try {
    rawRes = await router.generate(chosenModel, body, { signal });
  } catch (err) {
    if (userParts.length > 1) {
      // Safe fallback to text-only if an image format/provider error occurred
      const textOnlyBody = {
        systemInstruction: { parts: [{ text: sysPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userText }] }],
        generationConfig: genCfg
      };
      rawRes = await router.generate(chosenModel, textOnlyBody, { signal });
    } else {
      throw err;
    }
  }
  let rawText = extractTextFromRouterResponse(rawRes);
  let compiled = compileBlueprintOrCommands(rawText, edition, mcVersion);

  if (!compiled.valid.length && !(Array.isArray(failedCommands) && failedCommands.length)) {
    const errReason = (compiled.rejected && compiled.rejected[0] && compiled.rejected[0].reason) || 'No valid helper calls or commands emitted';
    const retryBody = {
      systemInstruction: { parts: [{ text: sysPrompt }] },
      contents: [{
        role: 'user',
        parts: [{
          text: `Previous output produced zero valid commands (${errReason}). Output ONLY ONE valid \`\`\`briefmc JavaScript block (no explanation) calling box, hollowBox, dome, cylinder, cone, tower, roofGable, windows, door, or railTransit for: ${trimmedPrompt}`
        }]
      }],
      generationConfig: { temperature: 0.2, maxOutputTokens: genCfg.maxOutputTokens }
    };
    rawRes = await router.generate(chosenModel, retryBody, { signal });
    rawText = extractTextFromRouterResponse(rawRes);
    compiled = compileBlueprintOrCommands(rawText, edition, mcVersion);
  }

  if (!compiled.valid.length && !(Array.isArray(failedCommands) && failedCommands.length)) {
    const rawFallbackBody = {
      systemInstruction: { parts: [{ text: `You generate ONLY raw Minecraft ${edition} commands (/fill and /setblock with ~ relative coordinates). Zero JavaScript, zero prose, zero markdown.` }] },
      contents: [{
        role: 'user',
        parts: [{
          text: `Generate 25 to 120 raw Minecraft fill and setblock commands (relative ~ ~ ~ starting at ~4 ~0 ~0) to build: ${trimmedPrompt}. Every line must start with fill or setblock.`
        }]
      }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 8192 }
    };
    rawRes = await router.generate(chosenModel, rawFallbackBody, { signal });
    rawText = extractTextFromRouterResponse(rawRes);
    compiled = compileBlueprintOrCommands(rawText, edition, mcVersion);
  }

  return {
    model: chosenModel,
    rawText,
    commands: compiled.valid,
    rejected: compiled.rejected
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
  const verInfo = parseMcVersion(mcVersion);
  const dv = Number(dataVersion) || 0;
  const cleanCmds = Array.isArray(commands) ? commands.filter(Boolean) : [];
  const dpRoot = path.join(worldPath, 'datapacks', 'brief_builder');
  const fnDirNew = path.join(dpRoot, 'data', 'brief', 'function');
  const fnDirOld = path.join(dpRoot, 'data', 'brief', 'functions');

  await fsp.rm(fnDirNew, { recursive: true, force: true });
  await fsp.rm(fnDirOld, { recursive: true, force: true });

  const useSingularFn = verInfo.family === '26plus' || verInfo.family === '1.21plus' || dv >= 3953;
  const targetDirs = [];
  if (verInfo.family === '1.12') {
    const legacy112Dir = path.join(worldPath, 'data', 'functions', 'brief');
    await fsp.mkdir(legacy112Dir, { recursive: true });
    targetDirs.push(legacy112Dir);
    await fsp.mkdir(fnDirOld, { recursive: true });
    targetDirs.push(fnDirOld);
  } else if (useSingularFn) {
    await fsp.mkdir(fnDirNew, { recursive: true });
    targetDirs.push(fnDirNew);
  } else {
    await fsp.mkdir(fnDirOld, { recursive: true });
    targetDirs.push(fnDirOld);
  }

  const mcmeta = JSON.stringify(buildPackMcmeta(mcVersion, dv), null, 2);
  await fsp.writeFile(path.join(dpRoot, 'pack.mcmeta'), mcmeta, 'utf8');

  const chunkSize = 8000;
  const chunkNames = [];
  const filesWritten = [];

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
  if (/\bcurse\s*forge\b/.test(p)) return 'curseforge';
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
  const gameTitleRe = /minecraft|lunar client|feather|badlion|fabric|forge|neoforge|quilt|optifine|singleplayer|multiplayer|\b26\.\d|\b1\.\d{1,2}/i;
  for (const w of wins) {
    const t = String((w && w.title) || '');
    const proc = String((w && w.process) || '').toLowerCase();
    if (!t) continue;
    if (proc === 'javaw' || proc === 'java') return w;
    if (!proc && !excludeRe.test(t) && gameTitleRe.test(t)) return w;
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

async function runChatCommand(automation, cmdLine, clipboard) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const cleanCmd = String(cmdLine || '').trim();
  if (!cleanCmd) return;
  let prevClip = '';
  const canClip = !!(clipboard && typeof clipboard.writeText === 'function' && typeof clipboard.readText === 'function');
  if (canClip) {
    try { prevClip = clipboard.readText(); } catch (_) {}
    clipboard.writeText(cleanCmd);
  }
  try {
    await automation.keys('t');
    await sleep(220);
    if (canClip) {
      // Clipboard paste bypasses Arabic / non-US IME key mapping so /, ~, : always enter cleanly!
      await automation.keys('ctrl+a');
      await sleep(35);
      await automation.keys('backspace');
      await sleep(35);
      await automation.keys('ctrl+v');
      await sleep(110);
    } else {
      await automation.type(cleanCmd);
      await sleep(110);
    }
    await automation.keys('enter');
  } finally {
    if (canClip) {
      setTimeout(() => { try { clipboard.writeText(prevClip); } catch (_) {} }, 120);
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
  const sysText = [
    'You are Brief Vision Eyes navigating Minecraft & its launchers autonomously.',
    'You see a 1000x1000 normalized screenshot (0,0 top-left, 1000,1000 bottom-right).',
    'Output STRICT JSON ONLY (no markdown, no explanation) matching:',
    '{"state":"in_world"|"paused"|"main_menu"|"world_list"|"create_world"|"launcher"|"settings"|"loading"|"dialog"|"other","action":"ready"|"click"|"double_click"|"keys"|"type_text"|"scroll"|"wait","x":500,"y":500,"keys":"","text":"","scrollDelta":-3,"reason":""}',
    '',
    'CRITICAL ANTI-LOOP RULES:',
    '1. If goal is "enter_world":',
    '   - If the screen shows the live 3D Minecraft world (hotbar/crosshair/hand/sky/terrain visible WITHOUT Pause menu buttons over it), IMMEDIATELY return {"state":"in_world","action":"ready","reason":"Already inside world"}. NEVER press esc or click Back!',
    '   - If paused ("Back to Game" or "Resume Game" visible), click "Back to Game" / "Resume Game". NEVER click "Save & Quit"!',
    '   - If on launcher screen (Official, CurseForge, Lunar, Dawn, Modrinth, Prism, Feather, Badlion), click the Play/Launch button (or profile first if needed).',
    '   - If on Main Menu ("Singleplayer"/"Play" button visible), click "Play" (Bedrock) or "Singleplayer" (Java).',
    `   - If on World List / Select World (${createNew ? `USER WANTS A NEW WORLD "${newWorldName}": click "Create New" / "Create New World"` : `select & enter "${targetWorldName || 'top world'}" — click world card on Bedrock, or double-click / select+"Play Selected World" on Java`}), NEVER click Back/Cancel!`,
    `   - If on Create New World screen: set Game Mode to Creative, turn Cheats / Allow Commands / Activate Cheats ON, type "${newWorldName}" into World Name if still default, then click "Create" / "Create New World".`,
    '   - If loading ("Loading terrain", "Generating world", progress bar), return {"state":"loading","action":"wait"}.',
    '   - If a popup/modal blocks ("Proceed", "I understand", "Close", "Dismiss", "Got it"), click the positive dismiss/proceed button.',
    '2. If goal is "enable_bedrock_websockets":',
    '   - If inside world (not paused), press keys "esc" to open Pause menu.',
    '   - On Pause menu, click "Settings".',
    '   - In Settings, click "General" or "Creator" tab if Enable WebSockets is not visible yet.',
    '   - Scroll down if needed, toggle "Enable WebSockets" ON (and "Require Encrypted WebSockets" OFF if visible & ON).',
    '   - Once WebSockets is ON, click Back / press "esc" then click "Resume Game", then return action "ready".'
  ].join('\n');

  const histTxt = history.length ? `\nRecent steps: ${history.slice(-4).join(' -> ')}` : '';
  const userText = `Goal: ${goal}\nEdition: ${edition}\nLauncher: ${launcherName || 'auto'}\nOCR text visible: ${ocrSummary || 'none'}${histTxt}\nRespond with JSON only.`;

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

    for (let step = 0; step < 12; step++) {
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
        screenSvc,
        automation,
        history,
        signal
      });
      if (!dec) break;

      history.push(`${dec.state}:${dec.action}(${dec.reason || ''})`);
      if (dec.state === 'in_world' || dec.action === 'ready') {
        if (ed === 'java' && !activeWorld) {
          const nowWorlds = await findJavaWorlds(extraDirs).catch(() => []);
          activeWorld = nowWorlds.find((w) => !beforePaths.has(w.path)) || nowWorlds.find((w) => w.isOpen) || nowWorlds[0] || null;
        }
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

    if (ed === 'java' && !activeWorld) {
      const nowWorlds = await findJavaWorlds(extraDirs).catch(() => []);
      activeWorld = nowWorlds.find((w) => !beforePaths.has(w.path)) || nowWorlds.find((w) => w.isOpen) || nowWorlds[0] || null;
    }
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
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const gameWin = await findGameWindow(automation, 'bedrock');
  if (!gameWin || !gameWin.title) return { tried: false, paired: false };

  await automation.focusWindow(gameWin.title);
  await sleep(340);
  if (screenSvc) {
    if (await ocrClickText(automation, screenSvc, /resume game/i)) {
      await sleep(240);
    } else {
      try {
        const cPt = screenSvc.mapPoint(500, 520, { scale: 1000 });
        await automation.move(cPt.native.x, cPt.native.y, 90);
        await automation.click('left', 1);
        await sleep(160);
      } catch (_) {}
    }
  }

  const cmds = [connectCmd, ...altCmds].filter(Boolean);
  for (const c of cmds) {
    if (shouldStop && shouldStop()) break;
    if (isPaired && isPaired()) return { tried: true, paired: true };
    await runChatCommand(automation, c, clipboard);
    for (let i = 0; i < 12; i++) {
      await sleep(220);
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
          await runChatCommand(automation, c, clipboard);
          for (let i = 0; i < 12; i++) {
            await sleep(220);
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

  if (verInfo.family !== 'legacy') {
    emit({ phase: 'pairing', sent: 0, total: commands.length, failed: 0, message: `Writing datapack to "${world.name}" (${world.mcVersion || 'Java'})…` });
    await writeJavaDatapack(world.path, commands, world.mcVersion, world.dataVersion);
  }

  const liveGame = await detectRunningJavaMinecraft().catch(() => null);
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

  const runDatapackSequence = async () => {
    await runChatCommand(automation, '/reload', clipboard);
    await sleep(2000);
    if (shouldStop && shouldStop()) throw new Error('Stopped by user.');
    await runChatCommand(automation, '/datapack enable "file/brief_builder"', clipboard);
    await sleep(450);
    const execCmd = verInfo.family === '1.12'
      ? '/function brief:build'
      : '/execute as @p at @s run function brief:build';
    await runChatCommand(automation, execCmd, clipboard);
  };

  await runDatapackSequence();

  const startWait = Date.now();
  let lastDelta = '';
  let seenDone = false;
  let retriedCheats = false;
  let fellBackToChat = false;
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
  buildPackMcmeta,
  parseLevelDatBuffer,
  parseLevelDat,
  detectRunningJavaMinecraft,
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
  extractBuildSubject,
  researchBuildSubject,
  autoConnectBedrockChat,
  ensureGameRunningAndFocused,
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
