'use strict';
/**
 * Brief Builder · Minecraft Engine (Java Edition · Bedrock Edition · Pocket Edition)
 * Real loopback RFC 6455 WebSocket server (zero external deps) for Bedrock/Pocket,
 * real Java datapack writer + live `/reload` + `latest.log` verification for Java,
 * strict command whitelist validator, and fast edition-aware AI command generation.
 */
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_COMMANDS = 20000;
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
      const m = line.match(/^fill\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+(~?-?\d+)\s+/i);
      if (m) {
        const a = [m[1], m[2], m[3]];
        const b = [m[4], m[5], m[6]];
        const sameRel = [0, 1, 2].every((i) => a[i].startsWith('~') === b[i].startsWith('~'));
        if (sameRel) {
          const n = (s) => (s === '~' ? 0 : parseInt(s.replace(/^~/, ''), 10));
          const vol = (Math.abs(n(a[0]) - n(b[0])) + 1) * (Math.abs(n(a[1]) - n(b[1])) + 1) * (Math.abs(n(a[2]) - n(b[2])) + 1);
          if (vol > 32768) {
            rejected.push({ command: line, reason: 'fill exceeds 32,768 blocks (' + vol + ')' });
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

function buildMinecraftSystemPrompt(edition) {
  const ed = String(edition || 'java').toLowerCase();
  const isJava = ed === 'java';
  const syntaxRules = isJava
    ? [
      'Edition: Minecraft Java Edition (1.20+ / 1.21+).',
      'Use minecraft: namespaced block IDs (minecraft:stone, minecraft:smooth_stone, minecraft:redstone_block, minecraft:glass, minecraft:oak_planks).',
      'Java rail syntax: minecraft:rail[shape=east_west] or minecraft:powered_rail[powered=true,shape=east_west].',
      'Java sign syntax: setblock ~x ~y ~z minecraft:oak_sign[rotation=4]{front_text:{messages:[\'{"text":"Station Name"}\',\'{"text":""}\',\'{"text":""}\',\'{"text":""}\']}}',
      'Java minecart syntax: summon minecraft:minecart ~x ~y ~z'
    ].join('\n')
    : [
      'Edition: Minecraft Bedrock / Pocket Edition.',
      'Use Bedrock block IDs without java-only keys (stone, smooth_stone, redstone_block, glass, planks).',
      'Bedrock rail syntax: setblock ~x ~y ~z rail ["rail_direction"=1] or fill ~x1 ~y ~z ~x2 ~y ~z golden_rail ["rail_direction"=1,"rail_data_bit"=true] (use 1 for east-west/+X, 0 for north-south/+Z).',
      'Bedrock sign / label syntax: setblock ~x ~y ~z standing_sign or pair stations cleanly with tellraw/say/title landmarks so players know each station.',
      'Bedrock minecart syntax: summon minecart ~x ~y ~z'
    ].join('\n');

  return [
    'You are Brief Builder, an expert Minecraft world engineer.',
    'Return ONLY executable Minecraft commands, ONE command per line. NO markdown fences, NO explanations, NO numbered lists, NO leading slash (/).',
    'Allowed commands ONLY: fill, setblock, clone, summon, say, title, tellraw, gamerule, tp, teleport, kill (only @e[type=minecart] or @e[type=item]). NEVER output execute, function, give, op, gamemode, or data.',
    'All coordinates MUST use tilde relative offsets (~ ~ ~) starting near ~3 ~0 ~0 along +X or +Z.',
    syntaxRules,
    'MINECRAFT ENGINEERING FUNDAMENTALS:',
    '1. Always clear space with air (keep fills <= 32,768 blocks!) BEFORE placing interiors/rails.',
    '2. Build SOLID ground foundations FIRST before placing rails, powered rails, redstone torches, doors, buttons, or signs.',
    '3. Rails & Redstone Transit: place a continuous solid bed block (e.g. smooth_stone / stone_bricks) underneath every rail; place powered rails at least every 8 blocks (or long powered runs with golden_rail/powered_rail + redstone_block directly underneath the bed or rail so minecarts travel endlessly between stations!).',
    '4. Long builds (e.g., 500 to 1,000+ blocks): chain clean 100-block to 250-block fill segments along +X (~3 to ~1003), never exceeding 32,768 blocks per fill command, with stations, platforms, pillars, glass roof/walls, lighting, signs at exact station stops, and summoned minecarts at the start.',
    '5. Never leave floating rails, unpowered powered rails, or blocked tunnel heights (keep >= 3 blocks of air clearance above track).'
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

async function generateMinecraftCommands({ router, provider, model, edition, prompt, failedCommands, signal }) {
  const chosenModel = resolveBuilderModel(provider, model);
  const sysPrompt = buildMinecraftSystemPrompt(edition);

  const genCfg = {
    temperature: 0.25,
    maxOutputTokens: 16384
  };
  if (chosenModel.includes('gemini-3.5-flash-lite')) {
    genCfg.thinkingConfig = { thinkingLevel: 'MINIMAL', includeThoughts: false };
  } else if (!chosenModel.includes('haiku')) {
    genCfg.thinkingConfig = { thinkingLevel: 'LOW', includeThoughts: false };
  }

  let userText = String(prompt || '').trim();
  if (Array.isArray(failedCommands) && failedCommands.length) {
    const sample = failedCommands.slice(0, 60).map((f) => `${f.command}  # ERROR: ${f.statusMessage || f.error || 'failed'}`).join('\n');
    userText = `Fix ONLY the failed Minecraft commands below for ${edition} edition (original goal: "${userText}").\nReturn ONLY corrected raw command lines (no prose, no slashes):\n${sample}`;
  }

  const body = {
    systemInstruction: { parts: [{ text: sysPrompt }] },
    contents: [{ role: 'user', parts: [{ text: userText }] }],
    generationConfig: genCfg
  };

  const rawRes = await router.generate(chosenModel, body, { signal });
  const rawText = extractTextFromRouterResponse(rawRes);
  const validated = validateCommands(rawText, edition);
  return {
    model: chosenModel,
    rawText,
    commands: validated.valid,
    rejected: validated.rejected
  };
}

function findJavaMinecraftDirs() {
  const home = os.homedir();
  const candidates = [];
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    candidates.push(path.join(appData, '.minecraft'));
    candidates.push(path.join(appData, 'PrismLauncher', 'instances'));
  } else if (process.platform === 'darwin') {
    candidates.push(path.join(home, 'Library', 'Application Support', 'minecraft'));
  } else {
    candidates.push(path.join(home, '.minecraft'));
    candidates.push(path.join(home, '.var', 'app', 'com.mojang.Minecraft', '.minecraft'));
    candidates.push(path.join(home, '.local', 'share', 'PrismLauncher', 'instances'));
  }

  const found = [];
  for (const dir of candidates) {
    try {
      if (!fs.existsSync(dir)) continue;
      if (dir.endsWith('instances')) {
        for (const inst of fs.readdirSync(dir)) {
          const mcSub = path.join(dir, inst, '.minecraft');
          if (fs.existsSync(path.join(mcSub, 'saves'))) found.push(mcSub);
          const mcAlt = path.join(dir, inst, 'minecraft');
          if (fs.existsSync(path.join(mcAlt, 'saves'))) found.push(mcAlt);
        }
      } else if (fs.existsSync(path.join(dir, 'saves'))) {
        found.push(dir);
      }
    } catch (_) { /* ignore */ }
  }
  return [...new Set(found)];
}

function findJavaWorlds() {
  const roots = findJavaMinecraftDirs();
  const worlds = [];
  for (const mcRoot of roots) {
    const savesDir = path.join(mcRoot, 'saves');
    try {
      for (const entry of fs.readdirSync(savesDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const wPath = path.join(savesDir, entry.name);
        const levelDat = path.join(wPath, 'level.dat');
        if (!fs.existsSync(levelDat)) continue;
        const st = fs.statSync(levelDat);
        worlds.push({
          name: entry.name,
          path: wPath,
          mcRoot,
          mtimeMs: st.mtimeMs
        });
      }
    } catch (_) { /* ignore */ }
  }
  worlds.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return worlds;
}

async function writeJavaDatapack(worldPath, commands) {
  if (!worldPath || !fs.existsSync(worldPath)) {
    throw new Error('Minecraft Java world folder not found.');
  }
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
      supported_formats: { min_inclusive: 4, max_inclusive: 999 },
      description: 'Brief Builder Real Datapack'
    }
  }, null, 2);
  await fsp.writeFile(path.join(dpRoot, 'pack.mcmeta'), mcmeta, 'utf8');

  const chunkSize = 8000;
  const chunkNames = [];
  const filesWritten = [];

  if (cleanCmds.length === 0) {
    chunkNames.push('build_0');
    for (const dir of [fnDirNew, fnDirOld]) {
      const p = path.join(dir, 'build_0.mcfunction');
      await fsp.writeFile(p, 'say Brief Builder ready\n', 'utf8');
      filesWritten.push(p);
    }
  } else {
    for (let i = 0; i < cleanCmds.length; i += chunkSize) {
      const idx = chunkNames.length;
      const name = `build_${idx}`;
      chunkNames.push(name);
      const chunkBody = cleanCmds.slice(i, i + chunkSize).join('\n') + '\n';
      for (const dir of [fnDirNew, fnDirOld]) {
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
  for (const dir of [fnDirNew, fnDirOld]) {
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

async function runJavaBuild({ world, commands, automation, onProgress, shouldStop }) {
  if (!world || !world.path) {
    throw new Error('No Minecraft Java world found. Open a single-player world with Cheats ON first.');
  }
  const emit = (p) => { if (onProgress) try { onProgress(p); } catch (_) {} };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  emit({ phase: 'pairing', sent: 0, total: commands.length, failed: 0, message: `Writing datapack to "${world.name}"…` });
  await writeJavaDatapack(world.path, commands);

  const logPath = path.join(world.mcRoot || path.dirname(path.dirname(world.path)), 'logs', 'latest.log');
  let logOffset = 0;
  try {
    if (fs.existsSync(logPath)) logOffset = fs.statSync(logPath).size;
  } catch (_) { /* ignore */ }

  emit({ phase: 'building', sent: 0, total: commands.length, failed: 0, message: 'Focusing Minecraft Java & reloading datapack…' });

  let focused = false;
  for (const query of ['Minecraft', 'Java']) {
    try {
      await automation.focusWindow(query);
      focused = true;
      break;
    } catch (_) { /* try next */ }
  }
  if (!focused) {
    throw new Error('Could not find an open Minecraft Java window. Open your single-player world (Cheats ON) first.');
  }

  await sleep(260);
  if (shouldStop && shouldStop()) throw new Error('Stopped by user.');

  // Send /reload
  await automation.keys('t');
  await sleep(200);
  await automation.type('/reload');
  await sleep(120);
  await automation.keys('enter');
  await sleep(1700);

  if (shouldStop && shouldStop()) throw new Error('Stopped by user.');

  // Execute brief:build function as nearest player at player position
  await automation.keys('t');
  await sleep(200);
  await automation.type('/execute as @p at @s run function brief:build');
  await sleep(120);
  await automation.keys('enter');

  // Verify execution via latest.log
  const startWait = Date.now();
  let lastDelta = '';
  let seenDone = false;
  const errors = [];

  while (Date.now() - startWait < 35000) {
    if (shouldStop && shouldStop()) break;
    await sleep(350);
    lastDelta = readLogDelta(logPath, logOffset);
    if (lastDelta.includes('Brief Builder: done')) {
      seenDone = true;
      break;
    }
    if (/Unknown function brief:build/i.test(lastDelta)) {
      errors.push({ command: 'function brief:build', statusMessage: 'Datapack not loaded (enable Cheats or run /datapack enable "file/brief_builder")' });
      break;
    }
    if (/Unknown or incomplete command/i.test(lastDelta)) {
      errors.push({ command: 'chat command', statusMessage: 'Minecraft rejected /reload or /execute — ensure Cheats are ON in this world.' });
      break;
    }
    const elapsedPct = Math.min(0.9, (Date.now() - startWait) / 8000);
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
      if (/(?:Unknown block|Expected|Incorrect argument|Cannot execute)/i.test(ln)) {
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
        .then(() => ({ ok: true, message: 'Launched Minecraft for Windows.' }))
        .catch(() => ({ ok: false, message: 'Open Minecraft for Windows manually, enable Cheats & disable Encrypted Websockets.' }));
    }
    return Promise.resolve({ ok: false, message: 'Open Minecraft manually (Bedrock on Linux is unsupported — use Java on Linux).' });
  }

  const candidates = process.platform === 'win32'
    ? [
      'C:\\XboxGames\\Minecraft Launcher\\Content\\Minecraft.exe',
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Minecraft Launcher', 'MinecraftLauncher.exe'),
      'C:\\Program Files (x86)\\Minecraft Launcher\\MinecraftLauncher.exe'
    ]
    : ['/usr/bin/minecraft-launcher', '/usr/local/bin/minecraft-launcher'];

  for (const exe of candidates) {
    if (exe && fs.existsSync(exe)) {
      try {
        const child = spawn(exe, [], { detached: true, stdio: 'ignore' });
        child.unref();
        return Promise.resolve({ ok: true, message: 'Launched Minecraft Launcher.' });
      } catch (_) { /* try next */ }
    }
  }
  return Promise.resolve({ ok: false, message: 'Could not find Minecraft Launcher automatically — please open Minecraft Java manually.' });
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

  async startBedrockServer(preferredPort = 19131) {
    if (this.wsServer && this.wsPort) {
      return { port: this.wsPort, paired: this.isBedrockPaired() };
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

          // Subscribe to in-game player messages so "brief ..." in chat works too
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
        srv.listen(port, '127.0.0.1', () => resolve(srv));
      });
      if (started) {
        this.wsServer = started;
        this.wsPort = port;
        return { port, paired: this.isBedrockPaired() };
      }
    }
    throw new Error('Could not bind local WebSocket port 19131-19140.');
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
      return Promise.resolve({ ok: false, statusCode: -1, statusMessage: 'Not connected to Minecraft Bedrock' });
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
        throw new Error('Minecraft disconnected mid-build. Re-pair with /connect 127.0.0.1:' + (this.wsPort || 19131));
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
            message: `Sent ${completed} / ${total} blocks/commands (${failedCount} failed)`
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
  computeWebSocketAccept,
  encodeWsFrame,
  decodeWsFrames,
  createWsDecoderState,
  validateCommands,
  buildMinecraftSystemPrompt,
  generateMinecraftCommands,
  findJavaMinecraftDirs,
  findJavaWorlds,
  writeJavaDatapack,
  runJavaBuild,
  launchMinecraftApp,
  MinecraftController
};
