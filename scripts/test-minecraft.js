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
  pickPrimaryRunningJava,
  sanitizeJavaBlockSpec,
  sanitizeGeneratedBuildCommands,
  auditMinecraftBuild,
  buildPackMcmeta,
  inferLauncherId,
  extractRequestedLauncher,
  extractWorldIntent,
  patchBedrockOptionsText,
  writeJavaDatapack,
  anchorCommandsToOrigin,
  extractBuildSubject,
  identifySubjectFromPhotos,
  BAD_WEB_RESULT_RE,
  commandsToVoxels,
  fuzzyTokenMatch,
  summarizeMinecraftBuild,
  researchBuildSubject,
  visionNavigateMinecraft,
  generateMinecraftCommands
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

// 4. Parametric Brief 3D `briefmc` & `js` blueprint compiler + 1.0–26.4 version parsing + resilience
assert.strictEqual(parseMcVersion('26.4').family, '26plus');
assert.strictEqual(parseMcVersion('1.16.5').family, '1.13_1.16');
assert.strictEqual(parseMcVersion('1.12.2').family, '1.12');
assert.strictEqual(parseMcVersion('1.8.9').family, 'legacy');
assert.strictEqual(parseMcVersion('1.0').family, 'legacy');

const jsFenceBlueprint = [
  '```js',
  'tower(6, 0, 6, 4, 10, "deepslate_bricks", "dark_oak_planks");',
  'arch(14, 0, 6, 7, 6, "x", "stone_bricks");',
  '```'
].join('\n');
const bpJs116 = compileBlueprintOrCommands(jsFenceBlueprint, 'java', '1.16.5');
assert(bpJs116.valid.length > 10, 'js-fenced 3D blueprint with tower & arch must compile cleanly');
assert(bpJs116.valid.some((c) => c.includes('stone_bricks')), '1.16.5 must normalize deepslate_bricks to stone_bricks');

const resilientBp = compileBlueprintOrCommands([
  '```briefmc',
  'console.log("designing");',
  'hollow_box("~4", "~0", "~4", "~10", "~6", "~10", "stone_bricks");',
  'setBlock(7, 7, 7, "sea_lantern");',
  'nonExistentTrailingCall();',
  '```'
].join('\n'), 'java', '26.4');
const bedrockMapBp = compileBlueprintOrCommands([
  '```briefmc',
  'box(4, 0, 4, 8, 4, 8, "bricks");',
  'box(4, 5, 4, 8, 5, 8, "smooth_quartz");',
  'set(5, 1, 5, "oak_stairs[facing=north]");',
  '```'
].join('\n'), 'bedrock', '1.21');
assert(bedrockMapBp.valid.some((c) => c.includes('brick_block')), 'Bedrock must map bricks -> brick_block');
assert(bedrockMapBp.valid.some((c) => c.includes('quartz_block')), 'Bedrock must map smooth_quartz -> quartz_block');
assert(bedrockMapBp.valid.every((c) => !c.includes('[facing=north]')), 'Bedrock must strip Java blockstate brackets');
assert(resilientBp.valid.length >= 2, 'Resilient briefmc compiler must preserve emitted commands on partial trailing error & support snake_case/tilde args');
assert.strictEqual(extractBuildSubject('Open Lunar Client and build the Burj Khalifa in a new world'), 'Burj Khalifa');
assert.strictEqual(
  extractBuildSubject('or you know what i opened a new world and its better as well!!! Build the Eiffel Tower with steel-iron lattice legs, arches, observation decks, and warm spire lighting'),
  'Eiffel Tower',
  'Smart extractBuildSubject must skip conversational intro clauses and capture target after build verb'
);
const riyadhSubj = extractBuildSubject('If you want to put... make sure create me a Riyadh Metro Beast game with only minecarts');
assert(!/if you want to put|make sure/i.test(riyadhSubj) && /riyadh metro/i.test(riyadhSubj), 'extractBuildSubject must strip filler and capture Riyadh Metro');
assert.strictEqual(extractBuildSubject('create me this kingdom tower for me now').toLowerCase(), 'kingdom tower', 'extractBuildSubject must strip this/for me/now cleanly');
const burjSubj = extractBuildSubject('create me a replica of the Burj Khalifa in Dubai');
assert(/burj khalifa/i.test(burjSubj) && !/replica/i.test(burjSubj), 'extractBuildSubject must strip replica and capture Burj Khalifa');
assert(BAD_WEB_RESULT_RE.test('espresso coffee machine') && BAD_WEB_RESULT_RE.test('facial x-ray scan'), 'BAD_WEB_RESULT_RE must block coffee machines & medical scans');
assert.strictEqual(extractRequestedLauncher('open curser forge and build a castle'), 'curseforge', 'Voice typo curser forge must map to curseforge');
const anchored = anchorCommandsToOrigin(['fill ~1 ~0 ~-2 ~5 ~3 ~2 stone', 'setblock ~ ~1 ~ glass'], { x: 100, y: 64, z: -50 });
assert.deepStrictEqual(anchored, ['fill 101 64 -52 105 67 -48 stone', 'setblock 100 65 -50 glass'], 'anchorCommandsToOrigin must convert tilde coords cleanly to locked integer world coords');

const archBpJava = compileBlueprintOrCommands([
  '```briefmc',
  'redstoneElevator(6, 0, 0, 3, 5);',
  'furnishRoom(14, 1, 2, 22, 10, "bedroom");',
  'spiralStairs(28, 0, 6, 10, 2);',
  'parabolicLatticeTower(50, 0, 0, 12, 40);',
  'taperedSkyscraper(90, 0, 0, 10, 48);',
  'gabledHouse(4, 0, 20, 16, 30, 6);',
  '```'
].join('\n'), 'java', '26.4');
assert(archBpJava.valid.length > 200, 'Master architect helpers must compile into rich voxel/redstone commands on Java');
assert(archBpJava.valid.some((c) => c.includes('soul_sand')) && archBpJava.valid.some((c) => c.includes('magma_block')), 'redstoneElevator must emit real Soul Sand UP + Magma DOWN shafts on Java');
assert(archBpJava.valid.some((c) => c.includes('face=wall,facing=north')), 'Java redstoneElevator buttons must attach cleanly to solid wall');
assert(archBpJava.valid.some((c) => c.includes('redstone_lamp')) && archBpJava.valid.some((c) => c.includes('water')), 'redstoneElevator must include water columns & redstone_lamp indicators');
assert(archBpJava.valid.some((c) => c.includes('bookshelf')) && archBpJava.valid.some((c) => c.includes('chest')), 'furnishRoom / gabledHouse must populate interior furniture');
const archBpBed = compileBlueprintOrCommands('redstoneElevator(6, 0, 0, 3, 5); furnishRoom(14, 1, 2, 22, 10, "living");', 'bedrock', '1.21');
assert(archBpBed.valid.some((c) => c.includes('magma')) && archBpBed.valid.some((c) => c.includes('open_bit')), 'Bedrock redstoneElevator must normalize magma & open_bit fence gate');
assert(archBpBed.valid.some((c) => c.includes('"facing_direction"=2')), 'Bedrock redstoneElevator buttons must specify wall facing_direction');
const skyBp = compileBlueprintOrCommands('skybridgeTower(14, 0, 0, 12, 8, 56);', 'java', '26.4');
assert(skyBp.valid.length > 100 && skyBp.valid.some((c) => c.includes('sea_lantern')), 'skybridgeTower must compile into >100 architectural commands');
assert(!skyBp.valid.some((c) => /\bwater\b/i.test(c)), 'skybridgeTower must have ZERO water blocks');
assert(skyBp.valid.some((c) => /^fill\b.*\bair$/i.test(c)), 'skybridgeTower must carve open sky air through parabolic cutout');
const blockedElevBp = compileBlueprintOrCommands('box(0,0,0,4,4,4,"stone"); redstoneElevator(6,0,0,4,5);', 'java', '26.4', { allowElevator: false });
assert(!blockedElevBp.valid.some((c) => /soul_sand|magma_block/i.test(c)), 'Unrequested redstoneElevator must be suppressed when allowElevator=false');
const voxSample = commandsToVoxels(['setblock ~0 ~4 ~0 stone', 'setblock ~0 ~0 ~0 stone', 'fill ~0 ~0 ~0 ~2 ~2 ~2 stone_bricks', 'setblock ~1 ~1 ~1 air']);
assert.strictEqual(voxSample.data.length, 27, 'commandsToVoxels must carve air blocks cleanly and merge overlapping coords (27 - 1 + 1 = 27 voxels)');
assert(voxSample.data.every((v, idx, arr) => idx === 0 || v[1] >= arr[idx - 1][1]), 'commandsToVoxels must return voxels sorted ascending by y');
assert.strictEqual(fuzzyTokenMatch('Eiffel Tower in Paris', 'eiffle'), true, 'fuzzyTokenMatch must match EIFFLE typo to Eiffel cleanly');
const sumTxt = summarizeMinecraftBuild('Build the Eiffel Tower', voxSample, ['fill ~0 ~0 ~0 ~2 ~2 ~2 stone_bricks'], { sources: [1, 2], images: [1] });
assert(/27 blocks/.test(sumTxt) && /Eiffel Tower/i.test(sumTxt) && /2 web source/.test(sumTxt), 'summarizeMinecraftBuild must describe size, blocks & sources in plain English');
assert.strictEqual(extractBuildSubject('/connect 127.0.0.1:19131'), '');
assert.strictEqual(typeof visionNavigateMinecraft, 'function');
assert.strictEqual(typeof researchBuildSubject, 'function');

const patchedOpt = patchBedrockOptionsText('gfx_vsync:1\nwebsocket_encryption:1\n');
assert(patchedOpt.changed && /^websockets_enabled:1$/m.test(patchedOpt.text) && /^websocket_encryption:0$/m.test(patchedOpt.text), 'Bedrock options.txt patcher must enable websockets_enabled:1 and disable websocket_encryption:0');

const intentNew = extractWorldIntent('Launch Dawn and create a new world called Sky Fortress', [{ name: 'OldWorld', folderName: 'OldWorld', path: '/w/old' }], '');
assert.strictEqual(intentNew.createNew, true);
assert.strictEqual(intentNew.newWorldName, 'Sky Fortress');
const intentExisting = extractWorldIntent('Build a fountain in OldWorld', [{ name: 'OldWorld', folderName: 'OldWorld', path: '/w/old' }], '');
assert.strictEqual(intentExisting.createNew, false);
assert.strictEqual(intentExisting.matchedWorld.name, 'OldWorld');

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

// 6. Version-matched pack.mcmeta + dual datapack writer + launcher matching + UI & zero-lies verification
assert.strictEqual(inferLauncherId('C:\\Users\\Test\\curseforge\\minecraft\\Instances\\AI'), 'curseforge');
assert.strictEqual(inferLauncherId('C:\\Users\\Test\\.lunarclient\\offline\\multiver'), 'lunar');
assert.strictEqual(extractRequestedLauncher('Please open CurseForge and build a castle'), 'curseforge');
assert.strictEqual(extractRequestedLauncher('Launch Official Minecraft launcher'), 'official');

const meta26 = buildPackMcmeta('26.4');
assert(Array.isArray(meta26.pack.min_format) && Array.isArray(meta26.pack.max_format) && !('supported_formats' in meta26.pack), '1.21.9–26.4 pack.mcmeta must use [major,minor] arrays and omit banned supported_formats');
const meta214 = buildPackMcmeta('1.21.4');
assert(meta214.pack.pack_format === 48 && Array.isArray(meta214.pack.supported_formats) && !('min_format' in meta214.pack), '1.21.4 pack.mcmeta must use pack_format + supported_formats');
const meta194 = buildPackMcmeta('1.19.4');
assert(meta194.pack.pack_format === 12 && !('supported_formats' in meta194.pack), '1.19.4 pack.mcmeta must use integer pack_format 12 without supported_formats');

(async () => {
  const tmpWorld = fs.mkdtempSync(path.join(os.tmpdir(), 'brief-mc-test-'));
  try {
    const res26 = await writeJavaDatapack(tmpWorld, val.valid, '26.4');
    const mcmeta = JSON.parse(fs.readFileSync(path.join(res26.datapackPath, 'pack.mcmeta'), 'utf8'));
    assert(Array.isArray(mcmeta.pack.min_format) && Array.isArray(mcmeta.pack.max_format) && !('supported_formats' in mcmeta.pack), '26.4 datapack pack.mcmeta must omit supported_formats');
    assert(fs.existsSync(path.join(res26.datapackPath, 'data/brief/function/build.mcfunction')), '1.21+ / 26.4 build.mcfunction missing');
    const buildMcFn = fs.readFileSync(path.join(res26.datapackPath, 'data/brief/function/build.mcfunction'), 'utf8');
    assert(buildMcFn.includes('brief_anchor') && buildMcFn.includes('minecraft:marker'), 'Java build.mcfunction must anchor chunks using brief_anchor marker');
    const res20 = await writeJavaDatapack(tmpWorld, val.valid, '1.20.1');
    assert(fs.existsSync(path.join(res20.datapackPath, 'data/brief/functions/build.mcfunction')), '1.20.1 legacy build.mcfunction missing');
  } finally {
    fs.rmSync(tmpWorld, { recursive: true, force: true });
  }

  assert.strictEqual(getAllowedModels('gemini').length, 4);
  assert.strictEqual(getAllowedModels('anthropic').length, 3);
  assert.strictEqual(getAllowedModels('openai').length, 3);
  assert.strictEqual(MINECRAFT_MODELS.gemini[2].id, 'gemini-helium');
  assert.strictEqual(MINECRAFT_MODELS.gemini[3].id, 'gemini-4-neon');
  assert.strictEqual(MINECRAFT_MODELS.anthropic[1].id, 'claude-sonnet-5-6');
  assert.strictEqual(MINECRAFT_MODELS.anthropic[2].id, 'claude-opus-5-6');
  assert.strictEqual(MINECRAFT_MODELS.openai[0].id, 'gpt-6-luna');
  assert.strictEqual(MINECRAFT_MODELS.openai[1].id, 'gpt-6.1-terra');
  assert.strictEqual(MINECRAFT_MODELS.openai[2].id, 'gpt-6.2-sol');
  assert.strictEqual(getAllowedModels('openrouter').length, 10);

  const appHtml = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8');
  const mainJs = fs.readFileSync(path.join(ROOT, 'src/main/main.js'), 'utf8');
  assert(appHtml.includes('id="minecraft-screen"'), 'app.html missing #minecraft-screen');
  assert(appHtml.includes('id="sidebar-minecraft-btn"'), 'app.html missing #sidebar-minecraft-btn');
  assert(appHtml.includes('id="phone-tab-minecraft"'), 'app.html missing #phone-tab-minecraft');
  assert(appHtml.includes('id="mc-pick-pocket"'), 'app.html missing #mc-pick-pocket');
  assert(!appHtml.includes('id="mc-pick-pocket" style="display:none;') && !appHtml.includes('id="mc-pick-pocket" type="button" data-edition="pocket" style="display:none;"'), 'Pocket Edition must be visible on desktop too');
  assert(appHtml.includes('id="mc-mic-btn"'), 'app.html missing #mc-mic-btn');
  assert(appHtml.includes('id="mc-voice-memo"') && appHtml.includes('id="mc-voice-live-text"') && appHtml.includes('id="mc-voice-wave-canvas"'), 'app.html missing Builder live-word voice spectrum UI');
  assert(appHtml.includes('id="mc-mic-arrow-btn"') && appHtml.includes('id="mc-mic-popover"'), 'app.html missing Builder inserted microphone selector');
  const mcSection = appHtml.slice(appHtml.indexOf('<section id="minecraft-screen"'), appHtml.indexOf('</section>', appHtml.indexOf('<section id="minecraft-screen"')));
  assert(!mcSection.includes('live-entry-btn') && !mcSection.includes('live-mode-open-btn'), 'Minecraft Builder composer must NOT include a Live Mode button');
  assert(!appHtml.includes('id="mc-pair-panel"'), 'Manual top pairing bar #mc-pair-panel must be removed');
  assert(!appHtml.includes('id="mc-spectrum-stage"') && !appHtml.includes('id="mc-spectrum-canvas"'), 'Moving 3-dot #mc-spectrum-stage pill must be removed');
  assert(!appHtml.includes('id="mc-progress-card"'), 'Clunky top #mc-progress-card banner must be removed');
  assert(!appHtml.includes('class="mc-ws-head"') && appHtml.includes('class="mc-top-minimal"'), 'Green boxed .mc-ws-head must be removed in favor of clean .mc-top-minimal');
  assert(appHtml.includes('id="mc-model-effort-btn"'), 'app.html missing #mc-model-effort-btn');
  assert(appHtml.includes('id="mc-usage-ring-btn"') && appHtml.includes('id="mc-attach-popover"') && appHtml.includes('id="mc-attachments-strip"') && appHtml.includes('chat-item-mc-icon'), 'app.html missing v2.4.0 top-right usage ring, + attachments menu & sidebar Minecraft history icon');
  assert(appHtml.includes('id="mc-effort-analog-track"') && appHtml.includes('mc-tally-counter') && appHtml.includes('playMcTallyClick') && appHtml.includes('getAttachmentImageSrc'), 'app.html missing v2.4.1 morphing analog effort slider, mechanical tally counter & attachment preview helpers');
  assert(appHtml.includes('patchActiveMcStepsDom') && appHtml.includes('user-link-pill') && appHtml.includes('assets/mc-workspace-3d.js'), 'app.html missing v2.4.2 glitch-free steps patch, clickable user link pills & 3D Workspace asset');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const preloadJs = fs.readFileSync(path.join(ROOT, 'src/preload/preload.js'), 'utf8');
  assert.strictEqual(pkg.name, 'brief', 'package.json name must be brief');
  assert.strictEqual(pkg.productName, 'Brief', 'package.json productName must be Brief');
  assert(preloadJs.includes('writeClipboard') && preloadJs.includes("'briefAPI'"), 'preload.js must expose writeClipboard and briefAPI');
  const wsJs = fs.readFileSync(path.join(ROOT, 'assets/mc-workspace-3d.js'), 'utf8');
  const wsCss = fs.readFileSync(path.join(ROOT, 'assets/mc-workspace-3d.css'), 'utf8');
  const agentJs = fs.readFileSync(path.join(ROOT, 'src/main/agent.js'), 'utf8');
  assert(wsJs.includes('Ask Robot') && wsJs.includes('Give feedback as you wait') && !/Freeze Game/i.test(wsJs), 'mc-workspace-3d.js missing feedback controls or contains Freeze Game');
  assert(wsJs.includes('renderStudioGrid') && wsJs.includes('commandsToVoxelsLocal') && wsJs.includes('mcws-gen-bar') && wsJs.includes('mcws-build-summary') && wsJs.includes('brown_terracotta') && wsJs.includes('loadSnapshot') && wsJs.includes('onSaveHistory') && wsJs.includes('mcws-steps-panel') && wsJs.includes('mcws-rect-trace'), 'mc-workspace-3d.js missing v2.4.5 Dark 3D Studio Turntable, 80-tile palette, summary, or history restore');
  assert(wsCss.includes('mcSlideOutFade') && wsCss.includes('user-link-pill') && wsCss.includes('user-link-arrow') && wsCss.includes('composer-link-row') && wsCss.includes('has-draft-link') && wsCss.includes('mcws-rect-trace') && wsCss.includes('mcws-gen-bar') && wsCss.includes('mcws-build-summary'), 'mc-workspace-3d.css missing v2.4.5 live composer link & studio styles');
  assert(agentJs.includes('fetchUserSharedLinks') && agentJs.includes('fetchWebPageText'), 'agent.js missing auto-read user shared links in regular Chat & Work');

  // 7. v2.4.5 regressions: zero bogus "Station:", new sculptural/bridge helpers, additive guards, clean subject extraction, live composer blue links
  const signBedrock = compileBlueprintOrCommands('sign(5, 1, 0, "Eiffel Tower");', 'bedrock', '1.21.50');
  assert(!signBedrock.valid.some((c) => /Station:/i.test(c)), 'helpers.sign must NEVER emit bogus "Station:" prefix on landmarks');
  assert(signBedrock.valid.some((c) => /Added:\s*Eiffel Tower/i.test(c)), 'helpers.sign should emit clean "Added:" update on Bedrock/Pocket');

  const signLegacy = compileBlueprintOrCommands('sign(5, 1, 0, "Eiffel Tower");', 'java', '1.12.2');
  assert(!signLegacy.valid.some((c) => /Station:/i.test(c)), 'Legacy Java sign must NEVER emit bogus "Station:"');
  assert(signLegacy.valid.some((c) => /Added:\s*Eiffel Tower/i.test(c)), 'Legacy Java sign should emit clean "Added:"');

  const bridgeRes = compileBlueprintOrCommands('suspensionBridge(4, 0, -4, 40, 7, 18);', 'java', '26.4');
  assert(bridgeRes.valid.length >= 25, 'suspensionBridge must compile a complete multi-part suspension bridge');
  const archBrRes = compileBlueprintOrCommands('archBridge(4, 0, -4, 32, 7, 9);', 'java', '26.4');
  assert(archBrRes.valid.length >= 20, 'archBridge must compile a complete masonry arch bridge');
  const heartRes = compileBlueprintOrCommands('heartSculpture(16, 0, 0, 10);', 'java', '26.4');
  assert(heartRes.valid.length >= 40, 'heartSculpture must compile a rich 3D anatomical/sculptural heart model');
  const sculptRes = compileBlueprintOrCommands('voxelSculpt(6, 1, -3, 12, 7, 3, "red_concrete", (x,y,z) => (x-9)*(x-9)+(y-4)*(y-4)+z*z <= 9);', 'java', '26.4');
  assert(sculptRes.valid.length >= 10, 'voxelSculpt must compile arbitrary 3D implicit surfaces cleanly');

  const addGuard = compileBlueprintOrCommands('clear(0,0,0, 40,40,40); clearArea(0,0,0, 20,20,20); pool(5,0,5, 12,12); fountain(8,0,8, 4); box(5,1,5, 8,4,8, "water");', 'java', '26.4', { isAdditivePass: true, allowWater: false });
  assert.strictEqual(addGuard.valid.length, 0, 'Additive passes with allowWater=false must block clear(), clearArea(), pool(), fountain(), and water boxes');

  assert.strictEqual(extractBuildSubject('build effile tower to see and check how it looks'), 'Eiffel Tower');
  assert.strictEqual(extractBuildSubject('create a human heart model for a kids anatomy game'), 'human heart');
  assert.strictEqual(extractBuildSubject('replicate this photo'), '');
  assert.strictEqual(extractBuildSubject('Replicate the attached reference photo faithfully in Minecraft'), '');
  assert.strictEqual(extractBuildSubject('build golden gate bridge for my friend city here is what a photo'), 'golden gate bridge');
  assert.strictEqual(typeof identifySubjectFromPhotos, 'function', 'minecraft.js must export identifySubjectFromPhotos');
  const { getBuilderDepthProfile } = require('../src/main/minecraft');
  const noChestRes = compileBlueprintOrCommands('furnishRoom(1, 0, 1, 10, 10, "bedroom"); furnishRoom(1, 0, 1, 10, 10, "living");', 'java', '26.4', { allowChest: false });
  assert(!noChestRes.valid.some((c) => /\bchest\b/i.test(c)), 'furnishRoom must emit zero chests unless allowChest is true');
  const withChestRes = compileBlueprintOrCommands('furnishRoom(1, 0, 1, 10, 10, "bedroom");', 'java', '26.4', { allowChest: true });
  assert(withChestRes.valid.some((c) => /\bchest\b/i.test(c)), 'furnishRoom may emit chest when allowChest is true');
  const neonUltra = getBuilderDepthProfile('gemini-4-neon', 'ultra');
  const liteLow = getBuilderDepthProfile('gemini-3.5-flash-lite', 'low');
  assert(neonUltra.passes === 10 && neonUltra.usageWeight <= 3.0 && neonUltra.patienceLabel.includes('25-35 min'), 'Neon + Ultra depth profile mismatch');
  assert(liteLow.passes === 1 && liteLow.patienceLabel.includes('5-6 min'), 'Flash-Lite + Low depth profile mismatch');
  assert.strictEqual(extractBuildSubject('build golden gate bridge https://example.com/bridge-ref for me'), 'golden gate bridge');
  assert((wsCss.includes('#22c55e') || wsCss.includes('#84cc16')) && wsCss.includes('#f8fafc') && (wsCss.includes('#a16207') || wsCss.includes('#8b5a2b')) && wsCss.includes('mcws-panel-dots.is-gone') && wsJs.includes("dotPhase === 'finishing'") && wsJs.includes('tickDots'), '3D Studio missing Green/White/Brown stops & 60fps orbital dot finale');
  assert(appHtml.includes('resetAllUsageMetersOnUpdate') && appHtml.includes('mc-draft-links') && wsJs.includes('mcws-link-preview'), 'v2.4.7 update usage reset & clickable MC draft links missing');
  (async () => {
    const os = require('os');
    const tmpWorld = fs.mkdtempSync(path.join(os.tmpdir(), 'brief-mc-dp-'));
    try {
      const staleDir = path.join(tmpWorld, 'datapacks', 'brief_builder', 'data', 'brief', 'function');
      fs.mkdirSync(staleDir, { recursive: true });
      fs.writeFileSync(path.join(staleDir, 'stale_old_build.mcfunction'), 'say STALE\n');
      const dp1 = await writeJavaDatapack(tmpWorld, ['setblock ~1 ~0 ~0 minecraft:redstone_lamp'], '26.4', 4700);
      assert(dp1.buildId && !fs.existsSync(path.join(staleDir, 'stale_old_build.mcfunction')), 'writeJavaDatapack must remove stale files cleanly');
      assert(fs.existsSync(path.join(staleDir, `build_${dp1.buildId}.mcfunction`)), 'writeJavaDatapack must emit unique build_<id>.mcfunction');
    } finally {
      fs.rmSync(tmpWorld, { recursive: true, force: true });
    }
  })().catch((e) => { console.error(e); process.exit(1); });
  const mcBannerHtml = fs.readFileSync(path.join(ROOT, 'src/renderer/mc-banner.html'), 'utf8');
  assert(!/please don't move the mouse/i.test(mcBannerHtml), 'mc-banner.html must allow free movement while building');
  assert(wsJs.includes('openStepsPanelAnimated') && wsJs.includes('closeStepsPanelAnimated') && wsJs.includes('mcws-provider-badge is-hidden'), 'mc-workspace-3d.js missing v2.4.6 open/close arrow animations and empty-state hiding');
  assert(wsCss.includes('is-gliding-left') && wsCss.includes('is-closing') && wsCss.includes('mcRectUndraw') && wsCss.includes('mcPanelCollapse'), 'mc-workspace-3d.css missing v2.4.6 arrow glide & close trace animations');
  assert(appHtml.includes('has-draft-link') && appHtml.includes('composer-link-row') && appHtml.includes('user-link-arrow'), 'app.html missing live before-send blue composer link pills & open arrow');
  assert(appHtml.split('\n').length <= 34000, `app.html line count (${appHtml.split('\n').length}) must stay <= 34000`);
  const overlayHtml = fs.readFileSync(path.join(ROOT, 'src/renderer/cursor-overlay.html'), 'utf8');
  assert(overlayHtml.includes('data-provider="minecraft"') && overlayHtml.includes('mc-edge-particles-canvas'), 'cursor-overlay.html missing v2.4.0 green & white particle desktop aura');
  assert(appHtml.includes('mc-steps-card') && appHtml.includes('mc-step-dots4'), 'app.html missing sleek Build Steps card CSS');
  assert(appHtml.includes('news-v275-practice-exam.svg') && appHtml.includes('news-v275-liquid-live.svg') && appHtml.includes('news-v275-security-speed.svg') && !appHtml.includes('news-v236-mc-builder.svg'), 'app.html static News modal must showcase v2.7.5 Practice Exams, Liquid Slide & API Security without old Minecraft news photos');
  assert(appHtml.includes('animation-play-state: paused !important'), 'Idle voxel cube animations must pause when Builder is closed');
  assert(mainJs.includes('if (!javaRes.ok || !javaRes.seenDone)'), 'main.js must never fake Java build completion without latest.log confirmation');
  assert(fs.existsSync(path.join(ROOT, 'assets/fonts/PressStart2P-Regular.ttf')), 'Bundled PressStart2P font missing');

  const scrubFiles = [
    'app.html', 'src/main/minecraft.js', 'src/main/main.js',
    'index.html', 'news.json', 'llms.txt',
    'android/app/src/main/java/com/brief/desktop/MinecraftBridge.kt',
    'android/app/src/main/java/com/brief/desktop/MainActivity.kt'
  ];
  const legacyBrandRe = new RegExp(['blo', 'ck\\s*g', 'pt|blo', 'ck\\s*dr', 'eam'].join(''), 'i');
  for (const rel of scrubFiles) {
    const body = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert(!legacyBrandRe.test(body), `Legacy third-party brand reference found in ${rel}`);
  }

  // 8. v2.4.8 regressions: Java block sanitizer, strict component scope audit, auto Java version, 60fps orbital dot finale
  assert.strictEqual(sanitizeJavaBlockSpec('minecraft:iron_fence'), 'minecraft:iron_bars', 'sanitizeJavaBlockSpec must map iron_fence to iron_bars');
  const javaSanVal = validateCommands('fill ~0 ~0 ~0 ~2 ~2 ~2 minecraft:iron_fence', 'java', '26.4');
  assert(javaSanVal.valid.length === 1 && javaSanVal.valid[0].includes('minecraft:iron_bars'), 'validateCommands must sanitize invalid Java block IDs before datapack write');
  const scopeAudit = auditMinecraftBuild(
    ['fill ~0 ~0 ~0 ~18 ~14 ~14 minecraft:bricks hollow', 'setblock ~9 ~1 ~7 minecraft:redstone_wire'],
    null,
    { isStandaloneContraption: true }
  );
  assert.strictEqual(scopeAudit.scopeViolation, true, 'auditMinecraftBuild must flag unrequested surrounding brick walls on standalone contraptions');
  const autoMcVer = parseMcVersion('auto');
  assert.strictEqual(autoMcVer.family, '26plus', 'parseMcVersion("auto") must resolve cleanly to modern 26plus family');
  assert(wsJs.includes("id: 'auto'") && wsJs.includes('Studied shared link(s):') && appHtml.includes("mcVersion: 'auto'"), 'v2.4.8 Automatic Java version default & link proof label missing');

  // 9. v2.4.9 regressions: zero gamerule crash, array unwrap, Redstone states (Java & Bedrock), flyingMachineElevator, future versions & crisp chat stream
  assert.strictEqual(pickPrimaryRunningJava([{ pid: 1, gameDir: 'C:/mc' }]).gameDir, 'C:/mc', 'pickPrimaryRunningJava must unwrap arrays cleanly');
  assert.strictEqual(sanitizeJavaBlockSpec('minecraft:observer[facing=up]'), 'minecraft:observer[facing=up]', 'sanitizeJavaBlockSpec must keep observer facing=up');
  assert.strictEqual(sanitizeJavaBlockSpec('minecraft:sticky_piston[facing=down,extended=true]'), 'minecraft:sticky_piston[facing=down]', 'sanitizeJavaBlockSpec must strip extended=true on sticky_piston while preserving facing');
  assert.strictEqual(sanitizeJavaBlockSpec('minecraft:repeater[facing=north,delay=3]'), 'minecraft:repeater[facing=north,delay=3]', 'sanitizeJavaBlockSpec must keep valid repeater delay');
  const flyJava = compileBlueprintOrCommands('flyingMachineElevator(6, 0, 0, 14);', 'java', '26.4');
  assert(flyJava.valid.some((c) => c.includes('minecraft:observer[facing=')) && flyJava.valid.some((c) => c.includes('minecraft:sticky_piston[facing=')) && flyJava.valid.some((c) => c.includes('minecraft:honey_block')), 'flyingMachineElevator Java must emit observers, sticky pistons & honey blocks');
  const flyBedrock = compileBlueprintOrCommands('placeObserver(1, 2, 3, "up"); placePiston(1, 3, 3, "up", true);', 'bedrock', '1.21.50');
  assert(flyBedrock.valid.some((c) => c.includes('observer ["minecraft:facing_direction"="up"]')) && flyBedrock.valid.some((c) => c.includes('sticky_piston ["facing_direction"=1]')), 'Bedrock/Pocket must translate directional observer & sticky_piston blockstates');
  assert.strictEqual(parseMcVersion('27.0').family, '26plus', 'Future version 27.0 must map to modern 26plus family');
  assert.strictEqual(parseMcVersion('26w14a').family, '26plus', 'Snapshot 26w14a must map to modern 26plus family');
  assert(!appHtml.includes('@keyframes briefWordSlideFade') && appHtml.includes('filter: none;'), 'app.html must NOT apply briefWordSlideFade blur to streaming .msg-prose paragraphs');
  (async () => {
    const tmpDp = fs.mkdtempSync(path.join(os.tmpdir(), 'brief-mc-nogr-'));
    try {
      const dpRes = await writeJavaDatapack(tmpDp, ['setblock ~1 ~0 ~0 minecraft:observer[facing=up]'], '26.4', 4700);
      const buildText = fs.readFileSync(path.join(dpRes.datapackPath, 'data/brief/function', `build_${dpRes.buildId}.mcfunction`), 'utf8');
      const chunkText = fs.readFileSync(path.join(dpRes.datapackPath, 'data/brief/function', `chunk_${dpRes.buildId}_0.mcfunction`), 'utf8');
      assert(!/\bgamerule\b/i.test(buildText) && !/\bgamerule\b/i.test(chunkText), 'writeJavaDatapack must emit zero gamerule lines to prevent 26.x gamerule crash');
    } finally {
      fs.rmSync(tmpDp, { recursive: true, force: true });
    }
  })().catch((e) => { console.error(e); process.exit(1); });

  // 10. v2.5.0 regressions: full-height surface-culled voxels, zero unrequested water/chest/furnace, clean landmarks/bridges, live export bar & 3D AO shaders
  const giantCmds = [];
  for (let y = 0; y <= 120; y++) giantCmds.push(`fill ~0 ~${y} ~0 ~20 ~${y} ~20 minecraft:quartz_block`);
  const giantVox = commandsToVoxels(giantCmds);
  assert(giantVox.maxY >= 120 && giantVox.totalBlocks > 50000 && giantVox.data.length < giantVox.totalBlocks, 'Surface culling must preserve full Y=120 height while culling interior solids');
  const pass1Clean = compileBlueprintOrCommands('box(0,0,0, 4,1,4, "water"); set(2,2,2, "chest"); set(3,2,2, "furnace"); set(4,2,2, "crafting_table"); taperedSkyscraper(16, 0, 16, 12, 60); skybridgeTower(40, 0, 16, 12, 6, 56); suspensionBridge(0, 0, 40, 32, 7, 16); archBridge(40, 0, 40, 28, 7, 10);', 'java', '26.4', { isAdditivePass: false, allowWater: false, allowChest: false });
  assert(!pass1Clean.valid.some((c) => /\b(?:water|chest|furnace|blast_furnace|smoker|crafting_table|barrel)\b/i.test(c)), 'Pass 1 & landmarks/bridges must emit ZERO unrequested water, chests, furnaces, or crafting tables');
  const postSan = sanitizeGeneratedBuildCommands(['setblock ~1 ~1 ~1 minecraft:water', 'setblock ~2 ~1 ~2 minecraft:furnace', 'setblock ~3 ~1 ~3 minecraft:chest', 'setblock ~4 ~1 ~4 minecraft:quartz_block'], { allowWater: false, allowChest: false });
  assert.strictEqual(postSan.length, 1 && postSan[0].includes('quartz_block') ? 1 : -1, 'sanitizeGeneratedBuildCommands must strip unrequested water, chest, and furnace commands');
  assert(wsJs.includes('state.exporting') && wsJs.includes("p.phase === 'building'") && wsJs.includes('computeVertexAo') && wsJs.includes('uCamPos') && wsJs.includes('140000'), 'mc-workspace-3d.js missing live export bar, smooth voxel AO, 3-point rim shaders or 140k limit');

  // 11. v2.5.1 regressions: oriented stairs + headroom, castle/escalator/tntLauncher, strict furniture/chest gates, hidden planner models, single quota & 60fps 3D rank picker, boot splash & zero Detected Models
  const { getHiddenPlannerModel } = require(path.join(ROOT, 'src/main/providers'));
  assert.strictEqual(getHiddenPlannerModel('gemini'), 'gemini-3.5-flash-lite');
  assert.strictEqual(getHiddenPlannerModel('anthropic'), 'claude-haiku-4-5');
  assert.strictEqual(getHiddenPlannerModel('openai'), 'gpt-6-luna');
  assert.strictEqual(getHiddenPlannerModel('openrouter'), 'google/gemini-3.5-flash-lite');

  const v251Helpers = compileBlueprintOrCommands(
    'stairs(2, 0, 2, 6, "+x", "oak_stairs"); spiralStairs(12, 0, 12, 10, 2); medievalCastle(40, 0, 0, 12, 10, 20); redstoneEscalator(2, 0, 24, 6, "+x"); tntLauncher(20, 0, 24, "+x");',
    'java',
    '26.4',
    { allowWater: false, allowChest: false, allowFurniture: false }
  );
  assert(v251Helpers.valid.some((c) => c.includes('oak_stairs[facing=east')), 'stairs("+x") must emit east-facing ascending stairs');
  assert(v251Helpers.valid.some((c) => c.includes('minecraft:air')), 'stairs & spiralStairs must carve clean headroom openings');
  assert(v251Helpers.valid.some((c) => c.includes('dark_oak_planks')) && v251Helpers.valid.some((c) => c.includes('iron_bars')), 'medievalCastle must build complete turrets, roofs & portcullis');
  assert(v251Helpers.valid.some((c) => c.includes('quartz_stairs[')) && v251Helpers.valid.some((c) => c.includes('repeater[')), 'redstoneEscalator must emit dual stairs & under-step repeater bus');
  assert(v251Helpers.valid.some((c) => c.includes('dispenser[facing=west]')) && v251Helpers.valid.some((c) => c.includes('obsidian')), 'tntLauncher must emit obsidian barrel & dispenser');
  assert(!v251Helpers.valid.some((c) => /\b(?:water|chest|furnace|crafting_table|barrel|bookshelf)\b/i.test(c)), 'Unrequested storage, water & disabled furniture must stay strictly blocked across castle & houses');

  const srcMcText = fs.readFileSync(path.join(ROOT, 'src/main/minecraft.js'), 'utf8');
  assert(/if\s*\(!isMinecraftContraption\s*&&\s*imgUrls\.length\s*<\s*maxPhotos/.test(srcMcText), 'Task F Wikimedia Commons must skip redstone contraptions');
  assert(!wsJs.includes('id="mcws-usage-btn"'), 'mc-workspace-3d.js must remove duplicate topbar quota pill');
  assert(wsJs.includes('renderModelRankPicker') && wsJs.includes('uRevealY') && wsJs.includes('resolveNonCubeBoxes'), 'mc-workspace-3d.js must export renderModelRankPicker and use single-build uRevealY + authentic block shapes');
  assert(wsCss.includes('mc-rank-grid') && wsCss.includes('#22c55e') && wsCss.includes('#a16207'), 'mc-workspace-3d.css must define dual-pane rank picker & green/white/brown dots');

  const bootSplashJs = fs.readFileSync(path.join(ROOT, 'assets/boot-splash.js'), 'utf8');
  assert(bootSplashJs.includes('Brief AI') && bootSplashJs.includes('Ibrahim') && bootSplashJs.includes('Path2D') && !/chat\s*gpt/i.test(bootSplashJs), 'boot-splash.js must run Brief AI canvas animation without prohibited ChatGPT string');
  assert(!appHtml.includes('Challenger & Detected Models on This Key') && appHtml.includes('boot-splash.js'), 'app.html must omit Detected Models clutter and include boot-splash.js');

  // 12. v2.5.2 & v2.5.3 regressions: resilient safeInvoke, 0.9x REBUILD_FULL guard, clean subject steps, load-only crack splash, 4-dot step grid & cleaner houses
  assert(srcMcText.includes('const safeInvoke = async') && srcMcText.includes('allCommands.length * 0.9'), 'minecraft.js must define safeInvoke and 0.9x REBUILD_FULL guard');
  const { buildDeterministicStepPlan } = require(path.join(ROOT, 'src/main/providers'));
  const housePlan = buildDeterministicStepPlan('build here house you see and', { hasLinks: true });
  assert(!/\b(?:you|see|and|here)\b/i.test(housePlan.cleanTitle) && /\bhouse\b/i.test(housePlan.cleanTitle), 'buildDeterministicStepPlan must strip filler words and keep house');
  assert(bootSplashJs.includes('__briefSplashReady') && /let\s+TF\s*=\s*Infinity/.test(bootSplashJs) && bootSplashJs.includes('requestAnimationFrame') && !bootSplashJs.includes('pointerdown'), 'boot-splash.js must loop via TF=Infinity, expose __briefSplashReady, use requestAnimationFrame, and ignore pointerdown');
  assert(wsCss.includes('mcws-step-dots') && wsJs.includes('<span></span><span></span><span></span><span></span>') && appHtml.includes('mcws-step-dots'), 'CSS, 3D Studio, and app.html must wire 4-dot mcws-step-dots on running steps');

  const retryPlan = buildDeterministicStepPlan('Uhmm try again its ruined here is the photo again pleas', { hasImages: true, previousSubject: 'house' });
  assert(/house/i.test(retryPlan.cleanTitle) && !/try|again|ruined|uhm/i.test(retryPlan.cleanTitle) && retryPlan.steps[0] === 'Analyzing your photo', 'Retry prompt with image + previousSubject must keep house and start with Analyzing your photo');
  const pinkHousePlan = buildDeterministicStepPlan('build me a nice house for pink', {});
  assert(!pinkHousePlan.steps.some((s) => /Analyzing photo/i.test(s)) && /Searching for a nice Minecraft house/i.test(pinkHousePlan.steps[0]), 'Prompt without images must omit Analyzing photo and search for Minecraft house');

  // 13. v2.5.5 regressions: Gemini Helium, GPT-6.3 Astra (Chat & Work only), resilient fallbacks & geometric winter snowflakes (zero emojis)
  const { resolveGeminiRuntimeCandidates } = require(path.join(ROOT, 'src/main/gemini'));
  const { GEMINI_PRESETS, OPENAI_PRESETS, OPENROUTER_PRESETS, OpenAIClient } = require(path.join(ROOT, 'src/main/providers'));
  const gemHydIdx = GEMINI_PRESETS.findIndex((m) => m.key === 'hydrogen');
  const gemHelIdx = GEMINI_PRESETS.findIndex((m) => m.key === 'helium');
  const gemNeoIdx = GEMINI_PRESETS.findIndex((m) => m.key === 'neon');
  assert(gemHydIdx >= 0 && gemHelIdx === gemHydIdx + 1 && gemNeoIdx === gemHelIdx + 1, 'Gemini Helium must sit immediately between Hydrogen and Neon in gemini.js');
  assert.strictEqual(GEMINI_PRESETS[gemHelIdx].label, 'Gemini Helium', 'Gemini Helium label must have no digit number');
  const heliumCands = resolveGeminiRuntimeCandidates('gemini-helium', GEMINI_PRESETS.map((m) => ({ id: m.base })));
  assert(Array.isArray(heliumCands) && heliumCands.length >= 2 && heliumCands.includes('gemini-helium'), 'resolveGeminiRuntimeCandidates("gemini-helium") must return resilient fallbacks');

  const orHydIdx = OPENROUTER_PRESETS.findIndex((m) => m.key === 'or_hydrogen');
  const orHelIdx = OPENROUTER_PRESETS.findIndex((m) => m.key === 'or_helium');
  const orNeoIdx = OPENROUTER_PRESETS.findIndex((m) => m.key === 'or_neon');
  assert(orHydIdx >= 0 && orHelIdx === orHydIdx + 1 && orNeoIdx === orHelIdx + 1 && OPENROUTER_PRESETS[orHelIdx].base === 'google/gemini-helium', 'OpenRouter Gemini Helium must sit between Hydrogen and Neon');
  assert(OPENAI_PRESETS.some((m) => m.key === 'gpt63astra' && m.base === 'gpt-6.3-astra') && !OPENAI_PRESETS.some((m) => m.key === 'gpt62astra'), 'providers.js must replace gpt62astra with gpt63astra');
  assert(OPENROUTER_PRESETS.some((m) => m.base === 'openai/gpt-6.3-astra') && !OPENROUTER_PRESETS.some((m) => m.base === 'openai/gpt-6.2-astra'), 'OpenRouter must replace openai/gpt-6.2-astra with openai/gpt-6.3-astra');
  const astraCands = new OpenAIClient('sk-test').resolveRuntimeCandidates('gpt-6.3-astra');
  assert(Array.isArray(astraCands) && astraCands.length >= 3 && astraCands[0] === 'gpt-6.3-astra' && astraCands.includes('gpt-6.2-astra'), 'OpenAIClient.resolveRuntimeCandidates("gpt-6.3-astra") must include real fallback candidates');

  const mcGemHyd = MINECRAFT_MODELS.gemini.findIndex((m) => m.id === 'gemini-helium');
  assert(mcGemHyd === MINECRAFT_MODELS.gemini.findIndex((m) => m.id === 'gemini-4-hydrogen') + 1 && mcGemHyd + 1 === MINECRAFT_MODELS.gemini.findIndex((m) => m.id === 'gemini-4-neon'), 'minecraft.js Gemini Helium must sit between Hydrogen and Neon');
  assert(MINECRAFT_MODELS.openrouter.some((m) => m.id === 'google/gemini-helium'), 'minecraft.js OpenRouter must include google/gemini-helium');
  assert(!MINECRAFT_MODELS.openai.some((m) => /astra/i.test(m.id)) && !MINECRAFT_MODELS.openrouter.some((m) => /astra/i.test(m.id)), 'GPT-6.3 Astra must NOT be added to Minecraft Builder');

  assert(/key:\s*'helium'/.test(appHtml) && /key:\s*'gpt63astra'/.test(appHtml) && !/key:\s*'gpt62astra'/.test(appHtml), 'app.html must add helium & replace gpt62astra with gpt63astra');
  assert(wsJs.includes('helium') && wsJs.includes('mcws-flake-dot') && !wsJs.includes('❄'), 'mc-workspace-3d.js must rank helium (Advanced) and use geometric mcws-flake-dot SVGs with zero snowflake emojis');
  assert(appHtml.includes('winter-flake-trio') && appHtml.includes('buildWinterFlakeTrioHtml') && !appHtml.includes('❄'), 'app.html must use winter-flake-trio / buildWinterFlakeTrioHtml with zero snowflake emojis');

  // 14. v2.5.6 regressions: Claude Sonnet 5.6 & Opus 5.6 (replacing 5.5, keeping Haiku 5.5 & Fable 5.2), migration, reality note, crisp moving snowflakes & new What's New SVG photos
  const { ANTHROPIC_PRESETS, AnthropicClient, OpenRouterClient } = require(path.join(ROOT, 'src/main/providers'));
  const sysPromptText = fs.readFileSync(path.join(ROOT, 'src/main/systemPrompt.js'), 'utf8');
  const { sanitizeModelIdValue } = require(path.join(ROOT, 'src/main/store'));

  assert(ANTHROPIC_PRESETS.some((m) => m.key === 'claudehaiku55' && m.base === 'claude-haiku-5-5'), 'ANTHROPIC_PRESETS must keep Claude Haiku 5.5');
  assert(ANTHROPIC_PRESETS.some((m) => m.key === 'claudesonnet56' && m.base === 'claude-sonnet-5-6'), 'ANTHROPIC_PRESETS must include Claude Sonnet 5.6');
  assert(ANTHROPIC_PRESETS.some((m) => m.key === 'claudeopus56' && m.base === 'claude-opus-5-6'), 'ANTHROPIC_PRESETS must include Claude Opus 5.6');
  assert(!ANTHROPIC_PRESETS.some((m) => /5-5/.test(m.base) && /sonnet|opus/.test(m.base)), 'ANTHROPIC_PRESETS must remove Sonnet/Opus 5.5');
  assert(OPENROUTER_PRESETS.some((m) => m.base === 'anthropic/claude-sonnet-5-6') && OPENROUTER_PRESETS.some((m) => m.base === 'anthropic/claude-opus-5-6') && !OPENROUTER_PRESETS.some((m) => /claude-(?:sonnet|opus)-5-5/.test(m.base)), 'OPENROUTER_PRESETS must replace Sonnet/Opus 5.5 with 5.6');
  assert(MINECRAFT_MODELS.anthropic.some((m) => m.id === 'claude-sonnet-5-6') && MINECRAFT_MODELS.anthropic.some((m) => m.id === 'claude-opus-5-6') && !MINECRAFT_MODELS.anthropic.some((m) => /claude-(?:sonnet|opus)-5-5/.test(m.id)), 'MINECRAFT_MODELS must replace Sonnet/Opus 5.5 with 5.6');
  assert(MINECRAFT_MODELS.openrouter.some((m) => m.id === 'anthropic/claude-sonnet-5-6') && MINECRAFT_MODELS.openrouter.some((m) => m.id === 'anthropic/claude-opus-5-6'), 'MINECRAFT_MODELS.openrouter must include Claude 5.6');

  const ac = new AnthropicClient(() => '', () => {});
  const orClient = new OpenRouterClient(() => '', () => {});
  const sonnetCands = ac.resolveRuntimeCandidates('claude-sonnet-5-6');
  const opusCands = ac.resolveRuntimeCandidates('claude-opus-5-6');
  assert(sonnetCands[0] === 'claude-sonnet-5-6' && sonnetCands.includes('claude-sonnet-4-6') && !sonnetCands.includes('claude-sonnet-5-5'), 'AnthropicClient Sonnet 5.6 must put exact 5.6 first with real 4.x fallbacks and zero 5.5');
  assert(opusCands[0] === 'claude-opus-5-6' && opusCands.includes('claude-opus-4-6') && !opusCands.includes('claude-opus-5-5'), 'AnthropicClient Opus 5.6 must put exact 5.6 first with real 4.x fallbacks and zero 5.5');
  const orSonnetCands = orClient.resolveRuntimeCandidates('anthropic/claude-sonnet-5-6');
  const orOpusCands = orClient.resolveRuntimeCandidates('anthropic/claude-opus-5-6');
  assert(orSonnetCands[0] === 'anthropic/claude-sonnet-5-6' && orSonnetCands.includes('anthropic/claude-sonnet-4.6') && !orSonnetCands.includes('anthropic/claude-sonnet-5-5'), 'OpenRouter Sonnet 5.6 must resolve cleanly without 5.5');
  assert(orOpusCands[0] === 'anthropic/claude-opus-5-6' && orOpusCands.includes('anthropic/claude-opus-4.6') && !orOpusCands.includes('anthropic/claude-opus-5-5'), 'OpenRouter Opus 5.6 must resolve cleanly without 5.5');

  assert(sysPromptText.includes('Claude Sonnet 5.6') && sysPromptText.includes('Claude Opus 5.6') && sysPromptText.includes('Gemini Helium') && sysPromptText.includes('GPT-6.3 Astra'), 'systemPrompt.js MODEL_REALITY_NOTE must affirm all new 2026 models');
  assert(!sysPromptText.includes('Claude Sonnet 5.5') && !sysPromptText.includes('Claude Opus 5.5'), 'systemPrompt.js MODEL_REALITY_NOTE must remove Claude Sonnet/Opus 5.5');
  assert.strictEqual(sanitizeModelIdValue('claude-sonnet-5-5'), 'claude-sonnet-5-6');
  assert.strictEqual(sanitizeModelIdValue('anthropic/claude-opus-5-5'), 'anthropic/claude-opus-5-6');

  assert(appHtml.includes("id: 'claude-sonnet-5-6'") && appHtml.includes("id: 'claude-opus-5-6'") && !/claude-(?:sonnet|opus)-5-5/.test(appHtml), 'app.html must replace Claude Sonnet/Opus 5.5 with 5.6 everywhere');
  assert(appHtml.includes('flakeScale') && appHtml.includes('winter-flake-trio') && !appHtml.includes('❄'), 'app.html must use enlarged crisp flakeScale for Claude moving snowflakes and zero snowflake emojis');
  for (const svgName of ['news-v256-claude56.svg', 'news-v256-models.svg', 'news-v256-snowflakes.svg']) {
    for (const dir of ['assets', 'docs/assets', 'download-site/public/assets']) {
      assert(fs.existsSync(path.join(ROOT, dir, svgName)), `Missing ${dir}/${svgName}`);
    }
  }

  // 15. v2.7.1 regressions: unclosed/multi-fence extraction, truncated JS SyntaxError recovery, numbered raw commands, streaming + generous timeouts & fatal error propagation
  const unclosedProseBp = compileBlueprintOrCommands(
    'Here is your London suspension bridge blueprint!\nLet me explain the cables first.\n```briefmc\nsuspensionBridge(4, 0, 0, 48, 9, 22);\nbox(0, 0, -2, 3, 2, 2, "stone_bricks");',
    'java',
    '26.4'
  );
  assert(unclosedProseBp.valid.length > 20, 'Unclosed briefmc fence with preceding prose must compile cleanly');

  const multiFenceBp = compileBlueprintOrCommands(
    '```text\nPhase 1: Foundation\nPhase 2: Twin Towers\n```\nNow the real blueprint:\n```js\narchBridge(4, 0, 0, 36, 8, 12);\n```\nEnjoy!',
    'java',
    '26.4'
  );
  assert(multiFenceBp.valid.length > 20, 'Multi-fence response must skip prose/text fence and compile the largest blueprint block');

  const truncatedSyntaxBp = compileBlueprintOrCommands(
    '```briefmc\nbox(0, 0, 0, 10, 0, 10, "smooth_stone");\nfor (let i = 0; i < 6; i++) {\n  tower(4 + i * 4, 0, 4, 2, 8, "stone_bricks", "dark_oak_planks");\n  set(4 + i * 4, 9, 4, "sea_lanter',
    'java',
    '26.4'
  );
  assert(truncatedSyntaxBp.valid.length > 10, 'Truncated trailing JS line with SyntaxError must salvage all preceding valid commands');

  const numberedRaw = validateCommands([
    '1. /fill ~0 ~0 ~0 ~10 ~0 ~4 smooth_stone',
    '- /setblock ~5 ~1 ~2 sea_lantern',
    '* fill ~0 ~1 ~0 ~10 ~1 ~0 iron_bars',
    '• setblock ~10 ~1 ~4 torch'
  ].join('\n'), 'java');
  assert.strictEqual(numberedRaw.valid.length, 4, 'Numbered/bulleted raw fill/setblock lines must validate cleanly');

  const seenCalls = [];
  const mockStreamRouter = {
    async stream(model, payload, opts) {
      seenCalls.push({ via: 'stream', model, maxOut: payload.generationConfig.maxOutputTokens, timeoutMs: opts && opts.timeoutMs, chunkTimeoutMs: opts && opts.chunkTimeoutMs });
      const text = payload.systemInstruction.parts[0].text.includes('briefmc')
        ? 'Here is the London bridge:\n```briefmc\nsuspensionBridge(4, 0, 0, 60, 9, 24);\n```'
        : 'Coordinate-exact engineering plan for a long London suspension bridge from Y=0 to Y=30 with twin H-towers and parabolic cables.';
      return {
        text,
        candidates: [{ content: { role: 'model', parts: [{ text }] } }],
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 200, totalTokenCount: 300 }
      };
    },
    async generate() { throw new Error('Should prefer stream when available'); }
  };

  for (const eff of ['medium', 'high', 'ultra']) {
    seenCalls.length = 0;
    const res = await generateMinecraftCommands({
      router: mockStreamRouter,
      provider: 'gemini',
      model: 'gemini-4-neon',
      edition: 'java',
      mcVersion: '26.4',
      effort: eff,
      prompt: 'create me a perfect looong bridge from london please!'
    });
    assert(res.commands.length > 20, `generateMinecraftCommands (${eff}) must compile complete bridge commands`);
    assert(seenCalls.some((c) => c.via === 'stream' && c.timeoutMs >= 180000), `generateMinecraftCommands (${eff}) must stream with timeoutMs >= 180000`);
    const planCalls = seenCalls.filter((c) => c.maxOut <= 10240);
    assert(planCalls.every((c) => c.maxOut >= 8192), `generateMinecraftCommands (${eff}) planning stages must have maxOutputTokens >= 8192`);
  }

  const mockGenOnlyRouter = {
    async generate(model, payload, opts) {
      seenCalls.push({ via: 'generate', model, maxOut: payload.generationConfig.maxOutputTokens, timeoutMs: opts && opts.timeoutMs });
      const text = payload.systemInstruction.parts[0].text.includes('briefmc')
        ? '```briefmc\narchBridge(4, 0, 0, 50, 8, 16);\n```'
        : 'Detailed bridge engineering plan from Y=0 to Y=22.';
      return {
        text,
        candidates: [{ content: { role: 'model', parts: [{ text }] } }],
        usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 100, totalTokenCount: 150 }
      };
    }
  };
  seenCalls.length = 0;
  const genRes = await generateMinecraftCommands({
    router: mockGenOnlyRouter,
    provider: 'openai',
    model: 'gpt-6.2-sol',
    edition: 'java',
    mcVersion: '26.4',
    effort: 'medium',
    prompt: 'create me a perfect looong bridge from london please!'
  });
  assert(genRes.commands.length > 20 && seenCalls.every((c) => c.timeoutMs >= 180000), 'generate fallback router must pass timeoutMs >= 180000 and compile cleanly');

  const quotaRouter = {
    async stream() {
      const err = new Error('You reached your usage limit on your API key.');
      err.kind = 'quota';
      err.status = 429;
      throw err;
    }
  };
  let caughtQuota = null;
  try {
    await generateMinecraftCommands({
      router: quotaRouter,
      provider: 'gemini',
      model: 'gemini-4-neon',
      edition: 'java',
      mcVersion: '26.4',
      effort: 'high',
      prompt: 'create me a perfect looong bridge from london please!'
    });
  } catch (err) {
    caughtQuota = err;
  }
  assert(caughtQuota && caughtQuota.kind === 'quota' && !/lighter Thinking Effort/i.test(caughtQuota.message), 'Fatal quota error must propagate honestly without "lighter Thinking Effort" message');

  console.log('Minecraft Builder tests passed: v2.7.1 multi-stage compiler + streaming + recovery + v2.6.0 Snow Mode + Claude Sonnet/Opus 5.6 verified.');
})();
