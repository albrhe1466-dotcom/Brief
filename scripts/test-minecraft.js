'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const {
  MINECRAFT_MODELS,
  getAllowedModels,
  computeWebSocketAccept,
  encodeWsFrame,
  decodeWsFrames,
  createWsDecoderState,
  validateCommands,
  compileBlueprintOrCommands,
  parseLevelDatBuffer,
  parseMcVersion,
  writeJavaDatapack
} = require('../src/main/minecraft');

const ROOT = path.resolve(__dirname, '..');

// 1. RFC 6455 Sec-WebSocket-Accept canonical test vector
assert.strictEqual(
  computeWebSocketAccept('dGhlIHNhbXBsZSBub25jZQ=='),
  's3pPLMBiTxaQ9kYGzzhZRbK+xOo=',
  'RFC 6455 Sec-WebSocket-Accept vector must match'
);

// 2. Encode + Masked Client Frame Decode round-trip
function makeMaskedClientFrame(payloadBuf, opcode = 0x1) {
  const len = payloadBuf.length;
  const mask = Buffer.from([0x37, 0xfa, 0x21, 0x3d]);
  const hdr = len < 126
    ? Buffer.from([0x80 | opcode, 0x80 | len])
    : (() => {
      const b = Buffer.allocUnsafe(4);
      b[0] = 0x80 | opcode;
      b[1] = 0x80 | 126;
      b.writeUInt16BE(len, 2);
      return b;
    })();
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) masked[i] = payloadBuf[i] ^ mask[i & 3];
  return Buffer.concat([hdr, mask, masked]);
}

const st1 = createWsDecoderState();
assert.strictEqual(decodeWsFrames(makeMaskedClientFrame(Buffer.from('hello bedrock', 'utf8'), 0x1), st1)[0].text, 'hello bedrock');
const longText = 'X'.repeat(300);
assert.strictEqual(decodeWsFrames(makeMaskedClientFrame(Buffer.from(longText, 'utf8'), 0x1), st1)[0].text, longText);
assert.strictEqual(decodeWsFrames(encodeWsFrame('pong-check', 0xA), createWsDecoderState())[0].payload.toString('utf8'), 'pong-check');

// 3. Command validator whitelist + oversized tilde fill auto-splitting
const sample = [
  '```mcfunction',
  '/fill ~1 ~0 ~0 ~50 ~0 ~2 minecraft:smooth_stone',
  'setblock ~5 ~1 ~1 minecraft:powered_rail[powered=true]',
  '/clone ~0 ~0 ~0 ~2 ~2 ~2 ~10 ~0 ~10',
  '/summon minecraft:minecart ~4 ~1 ~1',
  '/tellraw @a {"text":"Bedrock Plains"}',
  'kill @e[type=minecart]',
  '/op Hacker',
  '/execute as @a run give @a diamond 64',
  '/function bad:thing',
  '/give @p command_block',
  '/ban player',
  'kill @a',
  '```'
].join('\n');
const val = validateCommands(sample, 'java');
assert.strictEqual(val.valid.length, 6, 'Expected 6 safe commands');
assert.strictEqual(val.rejected.length, 6, 'Expected 6 dangerous commands rejected');

// 4. Parametric BlockGPT `briefmc` blueprint compiler + version parsing (1.12, 1.21, 26.4)
assert.strictEqual(parseMcVersion('26.4').family, '26plus');
assert.strictEqual(parseMcVersion('1.12.2').family, '1.12');
assert.strictEqual(parseMcVersion('1.8.9').family, 'legacy');

const blueprintPrompt = [
  '```briefmc',
  'hollowBox(3, 0, 3, 25, 10, 25, "stone_bricks");',
  'dome(14, 10, 14, 7, "glass", true);',
  'railTransit({ startX: 3, y: 0, z: 0, length: 1000, stations: ["Bedrock Plains", "Redstone Land", "The End"] });',
  '```'
].join('\n');
const bpJava = compileBlueprintOrCommands(blueprintPrompt, 'java', '26.4');
assert(bpJava.valid.length > 50, '1000-block transit + dome blueprint must compile into >50 commands');
assert(bpJava.valid.some((c) => c.includes('Bedrock Plains') && c.includes('front_text')), 'Java 26.4 must emit modern sign syntax with Bedrock Plains');
assert(bpJava.valid.some((c) => c.includes('minecraft:powered_rail[powered=true')), 'Java transit must emit powered rails');
const bpPocket = compileBlueprintOrCommands(blueprintPrompt, 'pocket', '1.21');
assert(bpPocket.valid.some((c) => c.includes('golden_rail')), 'Pocket transit must emit golden_rail');

// 5. Real gzipped NBT level.dat parser
function buildFakeLevelDat(worldTitle, versionStr, allowCmdsByte) {
  const mkStrTag = (k, v) => {
    const kb = Buffer.from(k, 'utf8'), vb = Buffer.from(v, 'utf8');
    const b = Buffer.allocUnsafe(5 + kb.length + vb.length);
    b[0] = 0x08;
    b.writeUInt16BE(kb.length, 1);
    kb.copy(b, 3);
    b.writeUInt16BE(vb.length, 3 + kb.length);
    vb.copy(b, 5 + kb.length);
    return b;
  };
  const mkByteTag = (k, val) => {
    const kb = Buffer.from(k, 'utf8');
    const b = Buffer.allocUnsafe(4 + kb.length);
    b[0] = 0x01;
    b.writeUInt16BE(kb.length, 1);
    kb.copy(b, 3);
    b[3 + kb.length] = val ? 1 : 0;
    return b;
  };
  const raw = Buffer.concat([
    Buffer.from('\x0a\x00\x00\x0a\x00\x04Data', 'latin1'),
    mkStrTag('LevelName', worldTitle),
    mkByteTag('allowCommands', allowCmdsByte),
    Buffer.from('\x0a\x00\x07Version', 'latin1'),
    mkStrTag('Name', versionStr),
    Buffer.from([0x00, 0x00, 0x00])
  ]);
  return zlib.gzipSync(raw);
}
const nbtParsed = parseLevelDatBuffer(buildFakeLevelDat('My Empire', '26.4', true));
assert.strictEqual(nbtParsed.levelName, 'My Empire');
assert.strictEqual(nbtParsed.versionName, '26.4');
assert.strictEqual(nbtParsed.allowCommands, true);

// 6. Dual datapack writer + universal pack.mcmeta + UI checks
(async () => {
  const tmpWorld = fs.mkdtempSync(path.join(os.tmpdir(), 'brief-mc-test-'));
  try {
    const res = await writeJavaDatapack(tmpWorld, val.valid, '26.4');
    const mcmeta = JSON.parse(fs.readFileSync(path.join(res.datapackPath, 'pack.mcmeta'), 'utf8'));
    assert(mcmeta.pack.supported_formats && mcmeta.pack.min_format && mcmeta.pack.max_format, 'pack.mcmeta must include universal format ranges');
    assert(fs.existsSync(path.join(res.datapackPath, 'data/brief/function/build.mcfunction')), '1.21+ / 26.4 build.mcfunction missing');
    assert(fs.existsSync(path.join(res.datapackPath, 'data/brief/functions/build.mcfunction')), 'Legacy build.mcfunction missing');
  } finally {
    fs.rmSync(tmpWorld, { recursive: true, force: true });
  }

  assert.strictEqual(getAllowedModels('gemini').length, 2);
  assert.strictEqual(getAllowedModels('anthropic').length, 2);
  assert.strictEqual(getAllowedModels('openai').length, 2);
  assert.strictEqual(MINECRAFT_MODELS.openai[0].id, 'gpt-6-luna');
  assert.strictEqual(MINECRAFT_MODELS.openai[1].id, 'gpt-6.1-terra');
  assert.strictEqual(getAllowedModels('openrouter').length, 6);

  const appHtml = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8');
  assert(appHtml.includes('id="minecraft-screen"'), 'app.html missing #minecraft-screen');
  assert(appHtml.includes('id="sidebar-minecraft-btn"'), 'app.html missing #sidebar-minecraft-btn');
  assert(appHtml.includes('id="phone-tab-minecraft"'), 'app.html missing #phone-tab-minecraft');
  assert(appHtml.includes('id="mc-pick-pocket"'), 'app.html missing #mc-pick-pocket');
  assert(!appHtml.includes('id="mc-pick-pocket" style="display:none;') && !appHtml.includes('id="mc-pick-pocket" type="button" data-edition="pocket" style="display:none;"'), 'Pocket Edition must be visible on desktop too');
  assert(appHtml.includes('id="mc-mic-btn"'), 'app.html missing #mc-mic-btn');
  assert(appHtml.includes('id="mc-model-effort-btn"'), 'app.html missing #mc-model-effort-btn');
  assert(appHtml.includes('animation-play-state: paused !important'), 'Idle voxel cube animations must pause when Builder is closed');
  assert(fs.existsSync(path.join(ROOT, 'assets/fonts/PressStart2P-Regular.ttf')), 'Bundled PressStart2P font missing');

  console.log('Minecraft Builder tests passed: NBT level.dat, 26.4 & 1.12 compatibility, BlockGPT 3D compiler, WS frames, validator whitelist, Mic/Effort/Pocket UI & paused animations verified.');
})();
