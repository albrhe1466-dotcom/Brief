'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  MINECRAFT_MODELS,
  getAllowedModels,
  computeWebSocketAccept,
  encodeWsFrame,
  decodeWsFrames,
  createWsDecoderState,
  validateCommands,
  writeJavaDatapack
} = require('../src/main/minecraft');

const ROOT = path.resolve(__dirname, '..');

// 1. RFC 6455 Sec-WebSocket-Accept canonical test vector
assert.strictEqual(
  computeWebSocketAccept('dGhlIHNhbXBsZSBub25jZQ=='),
  's3pPLMBiTxaQ9kYGzzhZRbK+xOo=',
  'RFC 6455 Sec-WebSocket-Accept vector must match'
);

// 2. Encode + Masked Client Frame Decode round-trip (short, 16-bit >125 bytes, ping)
function makeMaskedClientFrame(payloadBuf, opcode = 0x1) {
  const len = payloadBuf.length;
  const mask = Buffer.from([0x37, 0xfa, 0x21, 0x3d]);
  let hdr;
  if (len < 126) {
    hdr = Buffer.from([0x80 | opcode, 0x80 | len]);
  } else {
    hdr = Buffer.allocUnsafe(4);
    hdr[0] = 0x80 | opcode;
    hdr[1] = 0x80 | 126;
    hdr.writeUInt16BE(len, 2);
  }
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) masked[i] = payloadBuf[i] ^ mask[i & 3];
  return Buffer.concat([hdr, mask, masked]);
}

const shortText = 'hello bedrock';
const st1 = createWsDecoderState();
const dec1 = decodeWsFrames(makeMaskedClientFrame(Buffer.from(shortText, 'utf8'), 0x1), st1);
assert.strictEqual(dec1.length, 1);
assert.strictEqual(dec1[0].text, shortText);

const longText = 'X'.repeat(300);
const dec2 = decodeWsFrames(makeMaskedClientFrame(Buffer.from(longText, 'utf8'), 0x1), st1);
assert.strictEqual(dec2.length, 1);
assert.strictEqual(dec2[0].text, longText);

const encUnmasked = encodeWsFrame('pong-check', 0xA);
const dec3 = decodeWsFrames(encUnmasked, createWsDecoderState());
assert.strictEqual(dec3[0].opcode, 0xA);
assert.strictEqual(dec3[0].payload.toString('utf8'), 'pong-check');

// 3. Command validator whitelist (accepts safe world building, rejects dangerous admin/exec)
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

// 4. Java datapack writer writes both 1.21+ function/ and legacy functions/ + pack.mcmeta
(async () => {
  const tmpWorld = fs.mkdtempSync(path.join(os.tmpdir(), 'brief-mc-test-'));
  try {
    const res = await writeJavaDatapack(tmpWorld, val.valid);
    assert(fs.existsSync(path.join(res.datapackPath, 'pack.mcmeta')), 'pack.mcmeta missing');
    assert(fs.existsSync(path.join(res.datapackPath, 'data/brief/function/build.mcfunction')), '1.21+ build.mcfunction missing');
    assert(fs.existsSync(path.join(res.datapackPath, 'data/brief/functions/build.mcfunction')), 'Legacy build.mcfunction missing');
    assert(fs.existsSync(path.join(res.datapackPath, 'data/brief/function/build_0.mcfunction')), 'Chunk build_0.mcfunction missing');
  } finally {
    fs.rmSync(tmpWorld, { recursive: true, force: true });
  }

  // 5. Provider model gating verification
  assert.strictEqual(getAllowedModels('gemini').length, 2);
  assert.strictEqual(getAllowedModels('anthropic').length, 2);
  assert.strictEqual(getAllowedModels('openai').length, 2);
  assert.strictEqual(MINECRAFT_MODELS.openai[0].id, 'gpt-6-luna');
  assert.strictEqual(MINECRAFT_MODELS.openai[1].id, 'gpt-6.1-terra');
  assert.strictEqual(getAllowedModels('openrouter').length, 6);

  // 6. UI hooks & bundled font verification
  const appHtml = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8');
  assert(appHtml.includes('id="minecraft-screen"'), 'app.html missing #minecraft-screen');
  assert(appHtml.includes('id="sidebar-minecraft-btn"'), 'app.html missing #sidebar-minecraft-btn');
  assert(appHtml.includes('id="phone-tab-minecraft"'), 'app.html missing #phone-tab-minecraft');
  assert(fs.existsSync(path.join(ROOT, 'assets/fonts/PressStart2P-Regular.ttf')), 'Bundled PressStart2P font missing');

  console.log('Minecraft Builder tests passed: RFC6455 WS frames, validator whitelist, dual datapacks, 2/2/2/6 model gates, UI hooks & PressStart2P font verified.');
})();
