'use strict';
/**
 * Brief Builder v2.4.6 — Mode Picker, Guided Setup & Dark 3D Studio Turntable Workspace
 * Features:
 *  - Mode Picker: Regular Builder Chat vs Dark 3D Studio Workspace
 *  - Guided Setup with Version Selector (Beta 1.0 - 26.4), 3-Layer Clipboard Copy & Slide-Out Fade
 *  - Sleek Dark 3D Studio Turntable: Left-Drag Orbit, Scroll Forward = Zoom Closer / Backward = Zoom Farther, Right-Drag Pan
 *  - Exact 80-Tile 16x16 Minecraft Texture Atlas & Color Fidelity (brown_terracotta, coppers, concretes, iron_bars, glass, lights)
 *  - Client-Side commandsToVoxelsLocal & Sidebar Recents/Projects Snapshot Restore (loadSnapshot)
 *  - Bottom Studio Generation Bar (.mcws-gen-bar) + Plain-English Build Summary (.mcws-build-summary) + Rect-Trace Steps Panel
 */
(function () {
  const VERSIONS = [
    { id: '26.4', label: '26.4 (Latest Drop)' },
    { id: '1.21.4', label: '1.21.x (Modern)' },
    { id: '1.20.4', label: '1.20.x' },
    { id: '1.16.5', label: '1.16.5' },
    { id: '1.12.2', label: '1.12.2' },
    { id: '1.8.9', label: '1.8.9' },
    { id: '1.0', label: 'Beta / 1.0 Legacy' }
  ];

  const PROVIDER_LOGOS = {
    gemini: { img: 'assets/gemini-logo.png', name: 'Gemini' },
    anthropic: { img: 'assets/claude-logo.png', name: 'Claude AI' },
    openai: { img: 'assets/openai-logo.png', name: 'OpenAI' },
    openrouter: { img: 'assets/openrouter-logo.png', name: 'OpenRouter' }
  };

  function providerBadgeInfo(prov) {
    return PROVIDER_LOGOS[String(prov || 'gemini').toLowerCase()] || PROVIDER_LOGOS.gemini;
  }

  function mcGrassSvg(size) {
    return `<svg viewBox="0 0 32 32" width="${size || 15}" height="${size || 15}" aria-hidden="true"><polygon points="16,2 29,9 16,16 3,9" fill="#7cbd3b"/><polygon points="3,9 16,16 16,30 3,23" fill="#8b5a2b"/><polygon points="16,16 29,9 29,23 16,30" fill="#6b4423"/></svg>`;
  }

  function studioCubeSvg(size) {
    const s = size || 18;
    return `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="#60a5fa" stroke-width="1.6" aria-hidden="true"><polygon points="12,3 21,8 12,13 3,8" fill="rgba(56,189,248,0.22)"/><polygon points="3,8 12,13 12,21 3,16" fill="rgba(56,189,248,0.12)"/><polygon points="12,13 21,8 21,16 12,21" fill="rgba(99,102,241,0.22)"/></svg>`;
  }

  function photoSvg() {
    return `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="2"/><circle cx="7.5" cy="8.5" r="1.2" fill="currentColor" stroke="none"/><path d="M4 14l4-4 3 3 2.5-2.5L16 13" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function micSvg() {
    return `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="7.5" y="3" width="5" height="9" rx="2.5"/><path d="M4.5 10a5.5 5.5 0 0 0 11 0M10 15.5v2.5M7 18h6" stroke-linecap="round"/></svg>`;
  }

  function copySvg() {
    return `<svg viewBox="0 0 18 18" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="6" y="6" width="9" height="9" rx="1.6"/><path d="M12 3H4.6A1.6 1.6 0 0 0 3 4.6V12" stroke-linecap="round"/></svg>`;
  }

  function escHtml(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Expanded 80-tile 16x16 Minecraft block texture atlas (16 tiles/row -> 256x256 canvas)
  const TILES = [
    'stone', 'smooth_stone', 'andesite', 'polished_andesite', 'cobblestone', 'stone_bricks', 'deepslate', 'deepslate_bricks',
    'grass_top', 'grass_side', 'dirt', 'oak_planks', 'spruce_planks', 'birch_planks', 'dark_oak_planks', 'oak_log',
    'spruce_log', 'oak_leaves', 'quartz', 'iron', 'gold', 'diamond', 'emerald', 'copper_block',
    'oxidized_copper', 'nether_bricks', 'prismarine', 'dark_prismarine', 'bricks', 'sandstone', 'red_sandstone', 'obsidian',
    'white_concrete', 'light_gray', 'gray_concrete', 'black_concrete', 'brown_concrete', 'red_concrete', 'orange_concrete', 'yellow_concrete',
    'lime_concrete', 'green_concrete', 'cyan_concrete', 'light_blue_concrete', 'blue_concrete', 'purple_concrete', 'magenta_concrete', 'pink_concrete',
    'terracotta', 'brown_terracotta', 'orange_terracotta', 'red_terracotta', 'yellow_terracotta', 'white_terracotta', 'light_gray_terracotta', 'gray_terracotta',
    'black_terracotta', 'cyan_terracotta', 'glass', 'light_blue_glass', 'blue_glass', 'white_glass', 'gray_glass', 'black_glass',
    'iron_bars', 'water', 'soul_sand', 'magma', 'redstone_block', 'redstone_lamp', 'glowstone', 'sea_lantern',
    'lantern', 'bookshelf', 'chest', 'crafting', 'furnace', 'wool_red', 'wool_white', 'bedrock', 'rail'
  ];
  const TILE_INDEX = Object.fromEntries(TILES.map((n, i) => [n, i]));

  function resolveBlockStyle(rawBlk) {
    const b = String(rawBlk || 'stone').toLowerCase().replace(/^minecraft:/, '').replace(/\[.*$/, '');
    if (b === 'grass_block' || b === 'grass') return { top: 'grass_top', side: 'grass_side', bottom: 'dirt', alpha: 1 };
    if (b.includes('stained_glass') || b === 'tinted_glass' || b === 'glass_pane') {
      if (b.includes('light_blue')) return { all: 'light_blue_glass', alpha: 0.50 };
      if (b.includes('blue') || b.includes('cyan')) return { all: 'blue_glass', alpha: 0.52 };
      if (b.includes('black')) return { all: 'black_glass', alpha: 0.56 };
      if (b.includes('gray')) return { all: 'gray_glass', alpha: 0.52 };
      if (b.includes('white')) return { all: 'white_glass', alpha: 0.48 };
      return { all: 'glass', alpha: 0.45 };
    }
    if (b === 'glass') return { all: 'glass', alpha: 0.42 };
    if (b.includes('water')) return { all: 'water', alpha: 0.64 };
    if (b.includes('iron_bars') || b.includes('chain')) return { all: 'iron_bars', alpha: 0.85 };
    if (b.includes('terracotta') || b === 'hardened_clay' || b.includes('stained_hardened_clay')) {
      if (b.includes('brown')) return { all: 'brown_terracotta', alpha: 1 };
      if (b.includes('orange')) return { all: 'orange_terracotta', alpha: 1 };
      if (b.includes('red')) return { all: 'red_terracotta', alpha: 1 };
      if (b.includes('yellow')) return { all: 'yellow_terracotta', alpha: 1 };
      if (b.includes('light_gray')) return { all: 'light_gray_terracotta', alpha: 1 };
      if (b.includes('gray')) return { all: 'gray_terracotta', alpha: 1 };
      if (b.includes('black')) return { all: 'black_terracotta', alpha: 1 };
      if (b.includes('cyan')) return { all: 'cyan_terracotta', alpha: 1 };
      if (b.includes('white')) return { all: 'white_terracotta', alpha: 1 };
      return { all: 'terracotta', alpha: 1 };
    }
    if (b.includes('concrete') || b.includes('wool') || b.includes('carpet')) {
      if (b.includes('brown')) return { all: 'brown_concrete', alpha: 1 };
      if (b.includes('orange')) return { all: 'orange_concrete', alpha: 1 };
      if (b.includes('lime')) return { all: 'lime_concrete', alpha: 1 };
      if (b.includes('green')) return { all: 'green_concrete', alpha: 1 };
      if (b.includes('purple')) return { all: 'purple_concrete', alpha: 1 };
      if (b.includes('magenta')) return { all: 'magenta_concrete', alpha: 1 };
      if (b.includes('pink')) return { all: 'pink_concrete', alpha: 1 };
      if (b.includes('light_blue')) return { all: 'light_blue_concrete', alpha: 1 };
      if (b.includes('light_gray')) return { all: 'light_gray', alpha: 1 };
      if (b.includes('gray')) return { all: 'gray_concrete', alpha: 1 };
      if (b.includes('black')) return { all: 'black_concrete', alpha: 1 };
      if (b.includes('cyan')) return { all: 'cyan_concrete', alpha: 1 };
      if (b.includes('blue')) return { all: 'blue_concrete', alpha: 1 };
      if (b.includes('yellow')) return { all: 'yellow_concrete', alpha: 1 };
      if (b.includes('red')) return { all: b.includes('wool') || b.includes('carpet') ? 'wool_red' : 'red_concrete', alpha: 1 };
      if (b.includes('white')) return { all: b.includes('wool') ? 'wool_white' : 'white_concrete', alpha: 1 };
    }
    if (b.includes('oxidized_copper') || b.includes('weathered_copper')) return { all: 'oxidized_copper', alpha: 1 };
    if (b.includes('copper')) return { all: 'copper_block', alpha: 1 };
    if (b.includes('dark_prismarine')) return { all: 'dark_prismarine', alpha: 1 };
    if (b.includes('prismarine')) return { all: 'prismarine', alpha: 1 };
    if (b.includes('nether_brick')) return { all: 'nether_bricks', alpha: 1 };
    if (b.includes('quartz')) return { all: 'quartz', alpha: 1 };
    if (b.includes('iron')) return { all: 'iron', alpha: 1 };
    if (b.includes('gold') && !b.includes('rail')) return { all: 'gold', alpha: 1 };
    if (b.includes('emerald')) return { all: 'emerald', alpha: 1 };
    if (b.includes('diamond')) return { all: 'diamond', alpha: 1 };
    if (b.includes('obsidian')) return { all: 'obsidian', alpha: 1 };
    if (b.includes('sea_lantern')) return { all: 'sea_lantern', alpha: 1 };
    if (b === 'lantern' || b.includes('soul_lantern')) return { all: 'lantern', alpha: 1 };
    if (b.includes('glowstone') || b.includes('shroomlight')) return { all: 'glowstone', alpha: 1 };
    if (b.includes('redstone_lamp')) return { all: 'redstone_lamp', alpha: 1 };
    if (b.includes('redstone')) return { all: 'redstone_block', alpha: 1 };
    if (b.includes('soul_sand') || b.includes('soul_soil')) return { all: 'soul_sand', alpha: 1 };
    if (b.includes('magma')) return { all: 'magma', alpha: 1 };
    if (b.includes('bookshelf')) return { top: 'oak_planks', side: 'bookshelf', bottom: 'oak_planks', alpha: 1 };
    if (b.includes('chest')) return { all: 'chest', alpha: 1 };
    if (b.includes('crafting')) return { all: 'crafting', alpha: 1 };
    if (b.includes('furnace')) return { all: 'furnace', alpha: 1 };
    if (b.includes('leaves')) return { all: 'oak_leaves', alpha: 0.94 };
    if (b.includes('dark_oak')) return { all: 'dark_oak_planks', alpha: 1 };
    if (b.includes('birch')) return { all: 'birch_planks', alpha: 1 };
    if (b.includes('spruce') && (b.includes('log') || b.includes('wood'))) return { all: 'spruce_log', alpha: 1 };
    if (b.includes('spruce') || b.includes('oak_fence') || b.includes('fence_gate')) return { all: 'spruce_planks', alpha: 1 };
    if (b.includes('log') || b.includes('wood')) return { all: 'oak_log', alpha: 1 };
    if (b.includes('planks') || b.includes('stairs') || b.includes('sign')) return { all: 'oak_planks', alpha: 1 };
    if (b.includes('brick') && !b.includes('stone') && !b.includes('deepslate')) return { all: 'bricks', alpha: 1 };
    if (b.includes('deepslate_brick') || b.includes('deepslate_tile')) return { all: 'deepslate_bricks', alpha: 1 };
    if (b.includes('deepslate')) return { all: 'deepslate', alpha: 1 };
    if (b.includes('stone_brick') || b.includes('stonebrick')) return { all: 'stone_bricks', alpha: 1 };
    if (b.includes('polished_andesite')) return { all: 'polished_andesite', alpha: 1 };
    if (b.includes('andesite')) return { all: 'andesite', alpha: 1 };
    if (b.includes('cobble')) return { all: 'cobblestone', alpha: 1 };
    if (b.includes('smooth_stone') || b.includes('slab')) return { all: 'smooth_stone', alpha: 1 };
    if (b.includes('red_sand')) return { all: 'red_sandstone', alpha: 1 };
    if (b.includes('sand')) return { all: 'sandstone', alpha: 1 };
    if (b.includes('dirt')) return { all: 'dirt', alpha: 1 };
    if (b.includes('rail')) return { all: 'rail', alpha: 1 };
    if (b.includes('bedrock')) return { all: 'bedrock', alpha: 1 };
    return { all: 'stone', alpha: 1 };
  }

  function hash2(x, y, s) {
    return (((Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453) % 1) + 1) % 1;
  }

  function createBlockAtlasCanvas() {
    const cvs = document.createElement('canvas');
    cvs.width = 256; cvs.height = 256;
    const ctx = cvs.getContext('2d');
    const fillTile = (name, baseRgb, amp, cb) => {
      const idx = TILE_INDEX[name];
      if (idx === undefined) return;
      const ox = (idx % 16) * 16;
      const oy = Math.floor(idx / 16) * 16;
      for (let py = 0; py < 16; py++) {
        for (let px = 0; px < 16; px++) {
          const n = (hash2(px, py, idx + 1) - 0.5) * amp;
          let r = Math.max(0, Math.min(255, Math.round(baseRgb[0] + n)));
          let g = Math.max(0, Math.min(255, Math.round(baseRgb[1] + n)));
          let b = Math.max(0, Math.min(255, Math.round(baseRgb[2] + n)));
          let a = baseRgb[3] !== undefined ? baseRgb[3] : 255;
          if (cb) {
            const ov = cb(px, py, r, g, b, a);
            if (ov) { r = ov[0]; g = ov[1]; b = ov[2]; if (ov[3] !== undefined) a = ov[3]; }
          }
          ctx.fillStyle = `rgba(${r},${g},${b},${(a / 255).toFixed(2)})`;
          ctx.fillRect(ox + px, oy + py, 1, 1);
        }
      }
    };

    fillTile('stone', [126, 128, 132], 24);
    fillTile('smooth_stone', [158, 160, 164], 12, (x, y) => (x === 0 || y === 0 || x === 15 || y === 15) ? [120, 122, 126] : null);
    fillTile('andesite', [136, 138, 140], 26);
    fillTile('polished_andesite', [144, 146, 148], 14, (x, y) => (x === 0 || y === 0 || x === 15 || y === 15) ? [108, 110, 114] : null);
    fillTile('cobblestone', [118, 120, 122], 36, (x, y) => (y % 5 === 0 || x % 6 === 0) ? [82, 84, 86] : null);
    fillTile('stone_bricks', [124, 126, 130], 18, (x, y) => (y % 4 === 0 || (Math.floor(y / 4) % 2 ? x === 8 : x === 0)) ? [82, 84, 88] : null);
    fillTile('deepslate', [72, 74, 82], 20, (x, y) => (y % 4 === 0) ? [50, 52, 58] : null);
    fillTile('deepslate_bricks', [64, 66, 72], 16, (x, y) => (y % 4 === 0 || (Math.floor(y / 4) % 2 ? x === 8 : x === 0)) ? [44, 46, 52] : null);
    fillTile('grass_top', [94, 158, 54], 22);
    fillTile('grass_side', [134, 96, 67], 22, (x, y) => y < (4 + (x % 3 === 0 ? 1 : 0)) ? [94, 158, 54] : null);
    fillTile('dirt', [134, 96, 67], 24);
    fillTile('oak_planks', [162, 130, 78], 18, (x, y) => (y % 4 === 0) ? [122, 92, 52] : null);
    fillTile('spruce_planks', [114, 84, 48], 16, (x, y) => (y % 4 === 0) ? [84, 58, 34] : null);
    fillTile('birch_planks', [196, 179, 123], 14, (x, y) => (y % 4 === 0) ? [164, 146, 98] : null);
    fillTile('dark_oak_planks', [66, 43, 24], 14, (x, y) => (y % 4 === 0) ? [44, 27, 14] : null);
    fillTile('oak_log', [108, 84, 50], 20, (x) => (x % 3 === 0) ? [78, 60, 34] : null);
    fillTile('spruce_log', [58, 38, 22], 18, (x) => (x % 3 === 0) ? [40, 26, 14] : null);
    fillTile('oak_leaves', [74, 146, 52], 30);
    fillTile('quartz', [236, 232, 224], 10);
    fillTile('iron', [218, 222, 228], 10, (x, y) => (x === 0 || y === 0 || x === 15 || y === 15) ? [178, 184, 192] : null);
    fillTile('gold', [246, 206, 62], 22, (x, y) => (x === 0 || y === 0) ? [200, 152, 24] : null);
    fillTile('diamond', [96, 228, 220], 24);
    fillTile('emerald', [64, 214, 108], 22);
    fillTile('copper_block', [194, 108, 78], 18, (x, y) => (x % 8 === 0 || y % 8 === 0) ? [146, 78, 56] : null);
    fillTile('oxidized_copper', [82, 162, 134], 20, (x, y) => (x % 8 === 0 || y % 8 === 0) ? [60, 124, 104] : null);
    fillTile('nether_bricks', [48, 26, 30], 12, (x, y) => (y % 4 === 0) ? [30, 16, 18] : null);
    fillTile('prismarine', [98, 162, 152], 22);
    fillTile('dark_prismarine', [52, 92, 78], 18);
    fillTile('bricks', [156, 74, 60], 22, (x, y) => (y % 4 === 0 || (Math.floor(y / 4) % 2 ? x === 8 : x === 0)) ? [198, 192, 182] : null);
    fillTile('sandstone', [224, 210, 158], 16);
    fillTile('red_sandstone', [186, 98, 36], 16);
    fillTile('obsidian', [24, 18, 38], 14, (x, y) => ((x + y) % 7 === 0) ? [56, 34, 88] : null);
    fillTile('white_concrete', [216, 220, 224], 8);
    fillTile('light_gray', [140, 144, 148], 12);
    fillTile('gray_concrete', [74, 78, 84], 12);
    fillTile('black_concrete', [26, 28, 34], 10);
    fillTile('brown_concrete', [96, 60, 32], 12);
    fillTile('red_concrete', [168, 42, 38], 14);
    fillTile('orange_concrete', [224, 98, 24], 14);
    fillTile('yellow_concrete', [236, 192, 42], 14);
    fillTile('lime_concrete', [106, 178, 38], 14);
    fillTile('green_concrete', [74, 108, 42], 14);
    fillTile('cyan_concrete', [36, 126, 146], 14);
    fillTile('light_blue_concrete', [54, 146, 210], 14);
    fillTile('blue_concrete', [48, 66, 166], 14);
    fillTile('purple_concrete', [118, 44, 168], 14);
    fillTile('magenta_concrete', [176, 54, 166], 14);
    fillTile('pink_concrete', [218, 118, 152], 14);
    fillTile('terracotta', [154, 94, 68], 14);
    fillTile('brown_terracotta', [84, 52, 36], 14, (x, y) => (y % 5 === 0) ? [72, 44, 30] : null);
    fillTile('orange_terracotta', [162, 84, 38], 14);
    fillTile('red_terracotta', [142, 62, 46], 14);
    fillTile('yellow_terracotta', [186, 134, 36], 14);
    fillTile('white_terracotta', [209, 178, 161], 12);
    fillTile('light_gray_terracotta', [135, 106, 97], 12);
    fillTile('gray_terracotta', [68, 50, 44], 12);
    fillTile('black_terracotta', [37, 22, 16], 10);
    fillTile('cyan_terracotta', [86, 91, 91], 12);
    fillTile('glass', [208, 236, 250, 105], 8, (x, y) => (x === 0 || y === 0 || x === 15 || y === 15 || (x + y === 6)) ? [242, 250, 255, 210] : null);
    fillTile('light_blue_glass', [112, 188, 248, 145], 10, (x, y) => (x === 0 || y === 0 || x === 15 || y === 15) ? [196, 234, 255, 220] : null);
    fillTile('blue_glass', [68, 118, 218, 150], 10, (x, y) => (x === 0 || y === 0 || x === 15 || y === 15) ? [154, 192, 248, 220] : null);
    fillTile('white_glass', [236, 240, 244, 130], 8, (x, y) => (x === 0 || y === 0 || x === 15 || y === 15) ? [252, 254, 255, 220] : null);
    fillTile('gray_glass', [92, 96, 104, 150], 8, (x, y) => (x === 0 || y === 0 || x === 15 || y === 15) ? [142, 148, 156, 220] : null);
    fillTile('black_glass', [38, 40, 48, 165], 8, (x, y) => (x === 0 || y === 0 || x === 15 || y === 15) ? [78, 82, 92, 220] : null);
    fillTile('iron_bars', [64, 68, 76, 220], 14, (x, y) => (x % 4 !== 0 && x % 4 !== 3 && y % 6 !== 0) ? [0, 0, 0, 0] : null);
    fillTile('water', [48, 118, 224, 165], 24);
    fillTile('soul_sand', [86, 66, 52], 22);
    fillTile('magma', [118, 36, 18], 26, (x, y) => ((x + y) % 5 === 0) ? [248, 148, 32] : null);
    fillTile('redstone_block', [182, 26, 22], 24);
    fillTile('redstone_lamp', [238, 188, 96], 18, (x, y) => (x === 0 || y === 0 || x === 15 || y === 15) ? [126, 78, 36] : null);
    fillTile('glowstone', [248, 214, 108], 28);
    fillTile('sea_lantern', [182, 236, 228], 18, (x, y) => (x < 2 || y < 2 || x > 13 || y > 13) ? [128, 198, 192] : null);
    fillTile('lantern', [64, 68, 76], 10, (x, y) => (x >= 4 && x <= 11 && y >= 5 && y <= 13) ? [250, 206, 98] : null);
    fillTile('bookshelf', [156, 122, 74], 12, (x, y) => (y >= 2 && y <= 6 || y >= 9 && y <= 13) ? (x % 3 === 0 ? [184, 54, 48] : (x % 3 === 1 ? [54, 124, 178] : [76, 152, 82])) : null);
    fillTile('chest', [168, 118, 52], 14, (x, y) => (y === 6 || (y >= 5 && y <= 8 && x >= 6 && x <= 9)) ? [44, 34, 24] : null);
    fillTile('crafting', [154, 114, 68], 14, (x, y) => (x % 4 === 0 || y % 4 === 0) ? [88, 62, 34] : null);
    fillTile('furnace', [122, 124, 128], 18, (x, y) => (x >= 4 && x <= 11 && y >= 8 && y <= 13) ? [42, 36, 36] : null);
    fillTile('wool_red', [176, 44, 42], 16);
    fillTile('wool_white', [228, 230, 234], 12);
    fillTile('bedrock', [64, 64, 68], 42);
    fillTile('rail', [122, 92, 52], 12, (x) => (x === 3 || x === 12) ? [220, 178, 48] : null);
    return cvs;
  }

  function commandsToVoxelsLocal(commands, maxVoxels = 36000) {
    const list = Array.isArray(commands) ? commands : [];
    const grid = new Map();
    const parseCoord = (tok) => Math.round(Number(String(tok || '0').trim().replace(/^~/, '')) || 0);
    const cleanBlock = (raw) => String(raw || 'stone').trim().replace(/^minecraft:/i, '').replace(/\[[^\]]*\]/g, '').replace(/\{[^}]*\}/g, '').split(/\s+/)[0].toLowerCase() || 'stone';
    const isAir = (b) => b === 'air' || b === 'cave_air' || b === 'void_air';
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
        else if (grid.size < maxVoxels * 2) grid.set(key, blk);
      } else if (cmd === 'fill' && parts.length >= 8) {
        const x1 = parseCoord(parts[1]), y1 = parseCoord(parts[2]), z1 = parseCoord(parts[3]);
        const x2 = parseCoord(parts[4]), y2 = parseCoord(parts[5]), z2 = parseCoord(parts[6]);
        const lx = Math.min(x1, x2), hx = Math.max(x1, x2);
        const ly = Math.min(y1, y2), hy = Math.max(y1, y2);
        const lz = Math.min(z1, z2), hz = Math.max(z1, z2);
        if ((hx - lx + 1) * (hy - ly + 1) * (hz - lz + 1) > 26000) continue;
        const blk = cleanBlock(parts.slice(7).join(' '));
        const airFlag = isAir(blk);
        for (let y = ly; y <= hy; y++) {
          for (let z = lz; z <= hz; z++) {
            for (let x = lx; x <= hx; x++) {
              const key = `${x},${y},${z}`;
              if (airFlag) grid.delete(key);
              else if (grid.size < maxVoxels * 2) grid.set(key, blk);
            }
          }
        }
      }
    }
    const palette = [], palMap = new Map(), data = [];
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    const stride = grid.size > maxVoxels ? Math.ceil(grid.size / maxVoxels) : 1;
    let idx = 0;
    for (const [k, blk] of grid.entries()) {
      if (stride > 1 && (idx++ % stride) !== 0 && data.length >= maxVoxels - 1) continue;
      if (data.length >= maxVoxels) break;
      const sp = k.split(',');
      const x = Number(sp[0]), y = Number(sp[1]), z = Number(sp[2]);
      let pIdx = palMap.get(blk);
      if (pIdx === undefined) { pIdx = palette.length; palette.push(blk); palMap.set(blk, pIdx); }
      data.push([x, y, z, pIdx]);
      if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z;
      if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z;
    }
    if (!data.length) return { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0, palette: [], data: [] };
    const mx = (minX + maxX) * 0.5, mz = (minZ + maxZ) * 0.5;
    data.sort((a, b) => (a[1] - b[1]) || ((a[0] - mx) * (a[0] - mx) + (a[2] - mz) * (a[2] - mz)) - ((b[0] - mx) * (b[0] - mx) + (b[2] - mz) * (b[2] - mz)));
    return { minX, minY, minZ, maxX, maxY, maxZ, palette, data };
  }

  function mat4Perspective(fovRad, aspect, near, far) {
    const f = 1.0 / Math.tan(fovRad / 2);
    const nf = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
  }
  function mat4LookAt(eye, target, up) {
    let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
    let len = Math.hypot(zx, zy, zz) || 1;
    zx /= len; zy /= len; zz /= len;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    len = Math.hypot(xx, xy, xz) || 1;
    xx /= len; xy /= len; xz /= len;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return new Float32Array([
      xx, yx, zx, 0,
      xy, yy, zy, 0,
      xz, yz, zz, 0,
      -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
      -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
      -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
      1
    ]);
  }
  function mat4Mul(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return out;
  }

  function buildFaceCulledBuffers(gl, voxelPayload, revealedCount, yShift) {
    const opaquePos = [], opaqueUv = [], opaqueCol = [];
    const transPos = [], transUv = [], transCol = [];
    if (!voxelPayload || !Array.isArray(voxelPayload.data) || !voxelPayload.data.length) {
      return { opaque: null, trans: null };
    }
    const dyShift = Number(yShift) || 0;
    const palette = voxelPayload.palette || [];
    const limit = Math.min(voxelPayload.data.length, revealedCount);
    const map = new Map();
    for (let i = 0; i < limit; i++) {
      const [x, rawY, z, pIdx] = voxelPayload.data[i];
      const y = rawY + dyShift;
      if (y < 0) continue;
      const st = resolveBlockStyle(palette[pIdx]);
      map.set(`${x},${y},${z}`, { x, y, z, st });
    }

    const pushFace = (arrP, arrU, arrC, v0, v1, v2, v3, tileName, shade, alpha) => {
      const idx = TILE_INDEX[tileName] ?? 0;
      const u0 = (idx % 16) / 16 + 0.001, v0t = Math.floor(idx / 16) / 16 + 0.001;
      const u1 = u0 + 1 / 16 - 0.002, v1t = v0t + 1 / 16 - 0.002;
      arrP.push(...v0, ...v1, ...v2, ...v0, ...v2, ...v3);
      arrU.push(u0, v1t, u1, v1t, u1, v0t, u0, v1t, u1, v0t, u0, v0t);
      for (let k = 0; k < 6; k++) arrC.push(shade, shade, shade, alpha);
    };

    const faces = [
      { dir: [0, 1, 0], shade: 1.0, slot: 'top', verts: (x, y, z) => [[x, y + 1, z + 1], [x + 1, y + 1, z + 1], [x + 1, y + 1, z], [x, y + 1, z]] },
      { dir: [0, -1, 0], shade: 0.62, slot: 'bottom', verts: (x, y, z) => [[x, y, z], [x + 1, y, z], [x + 1, y, z + 1], [x, y, z + 1]] },
      { dir: [0, 0, 1], shade: 0.88, slot: 'side', verts: (x, y, z) => [[x, y, z + 1], [x + 1, y, z + 1], [x + 1, y + 1, z + 1], [x, y + 1, z + 1]] },
      { dir: [0, 0, -1], shade: 0.84, slot: 'side', verts: (x, y, z) => [[x + 1, y, z], [x, y, z], [x, y + 1, z], [x + 1, y + 1, z]] },
      { dir: [1, 0, 0], shade: 0.78, slot: 'side', verts: (x, y, z) => [[x + 1, y, z + 1], [x + 1, y, z], [x + 1, y + 1, z], [x + 1, y + 1, z + 1]] },
      { dir: [-1, 0, 0], shade: 0.76, slot: 'side', verts: (x, y, z) => [[x, y, z], [x, y, z + 1], [x, y + 1, z + 1], [x, y + 1, z]] }
    ];

    for (const entry of map.values()) {
      const { x, y, z, st } = entry;
      const isTrans = st.alpha < 0.99;
      for (const f of faces) {
        const nb = map.get(`${x + f.dir[0]},${y + f.dir[1]},${z + f.dir[2]}`);
        if (nb && nb.st.alpha >= 0.99) continue;
        if (isTrans && nb && nb.st.alpha < 0.99) continue;
        const tile = st.all || st[f.slot] || 'stone';
        const [v0, v1, v2, v3] = f.verts(x, y, z);
        if (isTrans) pushFace(transPos, transUv, transCol, v0, v1, v2, v3, tile, f.shade, st.alpha);
        else pushFace(opaquePos, opaqueUv, opaqueCol, v0, v1, v2, v3, tile, f.shade, 1.0);
      }
    }

    const mkBuf = (pos, uv, col) => {
      if (!pos.length) return null;
      const pb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, pb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), gl.STATIC_DRAW);
      const ub = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ub); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uv), gl.STATIC_DRAW);
      const cb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, cb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(col), gl.STATIC_DRAW);
      return { pb, ub, cb, count: pos.length / 3 };
    };
    return {
      opaque: mkBuf(opaquePos, opaqueUv, opaqueCol),
      trans: mkBuf(transPos, transUv, transCol)
    };
  }

  function createWorkspaceEngine(hostEl, deps) {
    const {
      mcApi, api, getProvider, getModel, getEffort, getModelLabel, getUsagePct,
      onClose, onSwitchChat, openModelsPopover, syncUsageRing, showToast, openLightbox,
      getAttachmentImageSrc, fileLogoForPath, techLogoSvg, pickFiles,
      startMic, getEdition, getVersion, onSaveHistory
    } = deps;

    hostEl.innerHTML = `
      <div class="mcws-root">
        <canvas class="mcws-canvas" id="mcws-gl-canvas"></canvas>
        <div class="mcws-hint-pill">Left-Drag Orbit · Scroll Forward Closer / Backward Farther · Right-Drag Pan</div>
        <div class="mcws-topbar">
          <button class="mcws-usage-pill" id="mcws-usage-btn" type="button" title="Usage limit">
            <svg viewBox="0 0 36 36" width="28" height="28"><circle cx="18" cy="18" r="14" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="3"></circle><circle id="mcws-usage-fill" cx="18" cy="18" r="14" fill="none" stroke="#22c55e" stroke-width="3" stroke-dasharray="87.96" stroke-dashoffset="87.96" transform="rotate(-90 18 18)"></circle></svg>
            <span class="mcws-usage-text" id="mcws-usage-text">0%</span>
          </button>
          <button class="mcws-top-btn" id="mcws-feedback-open-btn" type="button" title="Ask Robot or Give Live Feedback">Feedback</button>
          <button class="mcws-top-btn is-export" id="mcws-export-btn" type="button" title="Export exact 3D Studio blocks into Minecraft">${mcGrassSvg(15)}<span>Export</span></button>
          <button class="mcws-top-btn" id="mcws-chat-mode-btn" type="button" title="Switch to Regular Builder Chat">Chat</button>
          <button class="mcws-top-btn" id="mcws-close-btn" type="button" aria-label="Close Workspace">✕</button>
        </div>

        <div class="mcws-robot-card" id="mcws-robot-card" style="top:58px;right:14px;left:auto;transform:none;">
          <div class="mcws-robot-card-head">
            <span style="display:inline-flex;align-items:center;gap:6px;">${studioCubeSvg(16)}<span>Brief 3D Architect</span></span>
            <button class="mcws-robot-close" id="mcws-robot-close-btn" type="button" aria-label="Close Feedback Card">✕</button>
          </div>
          <div class="mcws-robot-card-desc" id="mcws-robot-card-desc">Inspect your 3D Minecraft build from any angle by dragging with the mouse and scrolling to zoom in or out.</div>
          <div class="mcws-robot-actions">
            <button class="mcws-robot-btn" id="mcws-ask-robot-btn" type="button">Ask Robot…</button>
            <button class="mcws-robot-btn" id="mcws-feedback-toggle-btn" type="button">Give feedback as you wait ›</button>
          </div>
          <div class="mcws-feedback-row" id="mcws-feedback-row">
            <input class="mcws-feedback-input" id="mcws-feedback-input" type="text" placeholder="Tell Brief what to tweak or add…"/>
            <button class="mcws-q-btn is-yes" id="mcws-feedback-send-btn" type="button">Apply</button>
          </div>
        </div>

        <div class="mcws-loader-overlay" id="mcws-loader-overlay">
          <div class="mcws-orbit-stage">
            <div class="mcws-orbit-ring"><span class="mcws-orbit-dot d1"></span><span class="mcws-orbit-dot d2"></span><span class="mcws-orbit-dot d3"></span></div>
            <img class="mcws-orbit-logo" id="mcws-loader-logo" src="assets/gemini-logo.png" alt="AI"/>
          </div>
          <div style="font-size:13px;font-weight:600;" id="mcws-loader-text">Initializing Dark 3D Studio Workspace…</div>
        </div>

        <div class="mcws-composer-wrap">
          <div class="mcws-question-pop" id="mcws-question-pop">
            <div id="mcws-question-text">Would you like Brief to build with full interiors and lighting?</div>
            <div class="mcws-q-btns">
              <button class="mcws-q-btn is-yes" data-q-ans="Yes" type="button">Yes</button>
              <button class="mcws-q-btn is-no" data-q-ans="No" type="button">No (Keep Original)</button>
              <button class="mcws-q-btn" data-q-ans="Change of plans" type="button">Change of plans</button>
            </div>
          </div>

          <div class="mcws-steps-panel" id="mcws-steps-panel">
            <svg class="mcws-trace-svg" viewBox="0 0 540 180" preserveAspectRatio="none" aria-hidden="true">
              <rect class="mcws-rect-trace" x="1" y="1" width="538" height="178" rx="14" ry="14"/>
            </svg>
            <div class="mcws-panel-head">
              <span style="display:inline-flex;align-items:center;gap:7px;">
                <span class="mcws-panel-dots"><span></span><span></span><span></span></span>
                <span id="mcws-panel-title">Build Summary &amp; Steps</span>
              </span>
              <span id="mcws-panel-sub" style="font-size:10.5px;color:#94a3b8;font-weight:500;">3D Studio</span>
            </div>
            <div class="mcws-build-summary" id="mcws-build-summary" style="display:none;"></div>
            <div class="mcws-step-list" id="mcws-step-list"></div>
            <div class="mc-research-proof" id="mcws-research-proof" style="display:none;"></div>
            <div id="mcws-history-list" style="display:flex;flex-direction:column;gap:5px;"></div>
          </div>

          <div class="mcws-top-floating-row">
            <button class="mcws-provider-badge" id="mcws-question-chip" type="button" style="display:none;">
              <img id="mcws-q-logo" src="assets/gemini-logo.png" alt="AI"/>
              <span>1 question to answer</span>
            </button>
            <button class="mcws-provider-badge is-hidden" id="mcws-history-btn" type="button" title="View Build Summary, Steps & Web Research">
              <img id="mcws-brand-logo" src="assets/gemini-logo.png" alt="Brief"/>
              <span id="mcws-brand-name">Brief</span>
              <span id="mcws-history-arrow">▲</span>
            </button>
          </div>

          <div class="mcws-gen-bar" id="mcws-gen-bar">
            <div class="mcws-gen-head">
              <span id="mcws-gen-label">Generating 3D Minecraft blocks… 0%</span>
              <span id="mcws-gen-secs" style="opacity:0.75;font-family:var(--font-mono);">0s</span>
            </div>
            <div class="mcws-gen-track"><div class="mcws-gen-fill" id="mcws-gen-fill"></div></div>
          </div>

          <div class="mcws-export-bar" id="mcws-export-bar">
            <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;font-weight:700;">
              <span id="mcws-export-label">Exporting exact blocks into Minecraft…</span>
              <span id="mcws-export-pct">0%</span>
            </div>
            <div class="mcws-robot-bar" style="width:100%;height:7px;"><div class="mcws-robot-bar-fill" id="mcws-export-fill"></div></div>
          </div>

          <div class="mcws-composer-card" id="mcws-composer-card">
            <div class="mc-attachments-strip" id="mcws-attachments-strip" style="display:none;"></div>
            <textarea class="mcws-composer-input" id="mcws-prompt-input" rows="1" placeholder="Describe any 3D Minecraft structure to build on the studio grid…"></textarea>
            <div class="mcws-composer-row">
              <div class="mcws-composer-left">
                <button class="mcws-icon-btn" id="mcws-photo-btn" type="button" title="Attach Photo or File">${photoSvg()}</button>
                <button class="mcws-top-btn" id="mcws-regen-btn" type="button" style="display:none;padding:4px 9px;font-size:11px;" title="Replace & regenerate current build">↻ Regenerate</button>
              </div>
              <div class="mcws-composer-right">
                <button class="mc-model-pill" id="mcws-model-btn" type="button" style="padding:4px 10px;font-size:11.5px;">${mcGrassSvg(13)}<span id="mcws-model-label">Gemini 3.5 Flash-Lite · Light</span></button>
                <button class="mcws-icon-btn" id="mcws-mic-btn" type="button" title="Voice Mic">${micSvg()}</button>
                <button class="mcws-send-btn" id="mcws-send-btn" type="button" title="Build in 3D Studio">↑</button>
              </div>
            </div>
          </div>
        </div>
      </div>`;

    const qs = (id) => hostEl.querySelector('#' + id);
    const canvas = qs('mcws-gl-canvas');
    const gl = canvas.getContext('webgl', { antialias: true, alpha: false });
    const state = {
      running: false,
      rafId: 0,
      attachments: [],
      commands: [],
      voxels: null,
      yShift: 0,
      revealed: 0,
      history: [],
      steps: [],
      summary: '',
      research: null,
      building: false,
      generating: false,
      genStartedAt: 0,
      genTimerId: null,
      genPct: 0,
      pendingQuestion: null,
      cam: { yaw: 0.72, targetYaw: 0.72, pitch: 0.36, targetPitch: 0.36, dist: 52, targetDist: 52, cx: 14, cy: 14, cz: 0, targetCx: 14, targetCy: 14, targetCz: 0 },
      voxelBuffers: null
    };

    function refreshBrand() {
      const info = providerBadgeInfo(getProvider());
      qs('mcws-brand-logo').src = info.img;
      qs('mcws-q-logo').src = info.img;
      qs('mcws-loader-logo').src = info.img;
      qs('mcws-model-label').textContent = (getModelLabel ? getModelLabel() : getModel() || 'Gemini 3.5 Flash-Lite') + ' · ' + (getEffort() || 'Light');
      const pct = Math.max(0, Math.min(100, Number(getUsagePct ? getUsagePct() : 0) || 0));
      qs('mcws-usage-text').textContent = pct + '%';
      qs('mcws-usage-fill').setAttribute('stroke-dashoffset', String(87.96 * (1 - pct / 100)));
      qs('mcws-feedback-toggle-btn').textContent = (state.building || state.generating) ? 'Give feedback as you wait ›' : 'Request tweaks ›';
    }
    refreshBrand();

    function renderWsAttachments() {
      const strip = qs('mcws-attachments-strip');
      strip.innerHTML = '';
      if (!state.attachments.length) { strip.style.display = 'none'; return; }
      strip.style.display = 'flex';
      state.attachments.forEach((att, idx) => {
        const src = getAttachmentImageSrc(att);
        if (src && src.startsWith('data:image/')) {
          const card = document.createElement('div');
          card.className = 'attach-photo-card';
          const im = document.createElement('img');
          im.src = src; im.alt = att.name || 'photo';
          im.addEventListener('click', () => { if (openLightbox) openLightbox(src, att.name || 'Photo'); });
          const rm = document.createElement('button');
          rm.type = 'button'; rm.className = 'attach-photo-remove'; rm.textContent = '✕';
          rm.addEventListener('click', (e) => { e.stopPropagation(); state.attachments.splice(idx, 1); renderWsAttachments(); });
          card.appendChild(im); card.appendChild(rm); strip.appendChild(card);
        } else {
          const chip = document.createElement('div');
          chip.className = 'attach-chip';
          const logo = fileLogoForPath(att.path || att.name || '');
          chip.innerHTML = '<span class="chip-icon">' + techLogoSvg(logo.kind, 14) + '</span><span class="chip-name">' + escHtml(att.name || 'File') + '</span>';
          const rm = document.createElement('button');
          rm.type = 'button'; rm.className = 'chip-remove'; rm.textContent = '✕';
          rm.addEventListener('click', () => { state.attachments.splice(idx, 1); renderWsAttachments(); });
          chip.appendChild(rm); strip.appendChild(chip);
        }
      });
    }

    let panelCloseTimer = 0;
    function updateHistoryBtnVisibility() {
      const btn = qs('mcws-history-btn');
      if (!btn) return;
      const hasWork = state.history.length > 0 || state.steps.length > 0 || state.generating || !!state.summary;
      if (hasWork) {
        if (btn.classList.contains('is-hidden')) {
          btn.classList.remove('is-hidden');
          btn.classList.remove('is-appearing');
          void btn.offsetWidth;
          btn.classList.add('is-appearing');
        }
      } else {
        btn.classList.add('is-hidden');
        btn.classList.remove('is-appearing', 'is-gliding-left', 'is-open');
      }
    }

    function openStepsPanelAnimated() {
      const panel = qs('mcws-steps-panel');
      const btn = qs('mcws-history-btn');
      updateHistoryBtnVisibility();
      if (panelCloseTimer) { clearTimeout(panelCloseTimer); panelCloseTimer = 0; }
      panel.classList.remove('is-closing');
      if (btn) btn.classList.add('is-open', 'is-gliding-left');
      setTimeout(() => {
        panel.classList.add('open');
        panel.classList.remove('is-tracing');
        void panel.offsetWidth;
        panel.classList.add('is-tracing');
        setTimeout(() => { if (btn) btn.classList.remove('is-gliding-left'); }, 220);
      }, 90);
    }

    function closeStepsPanelAnimated() {
      const panel = qs('mcws-steps-panel');
      const btn = qs('mcws-history-btn');
      if (!panel.classList.contains('open') || panel.classList.contains('is-closing')) return;
      if (panelCloseTimer) { clearTimeout(panelCloseTimer); panelCloseTimer = 0; }
      if (btn) btn.classList.add('is-gliding-left');
      if (btn) btn.classList.remove('is-open');
      panel.classList.remove('is-tracing');
      panel.classList.add('is-closing');
      panelCloseTimer = setTimeout(() => {
        panelCloseTimer = 0;
        panel.classList.remove('open', 'is-tracing', 'is-closing');
        if (btn) btn.classList.remove('is-gliding-left');
      }, 290);
    }

    function triggerPanelTraceOpen(autoOpen) {
      updateHistoryBtnVisibility();
      if (autoOpen) openStepsPanelAnimated();
      else {
        const panel = qs('mcws-steps-panel');
        if (panel.classList.contains('open')) openStepsPanelAnimated();
      }
    }

    function renderStepsPanel() {
      const sumEl = qs('mcws-build-summary');
      if (state.summary) {
        sumEl.style.display = 'block';
        sumEl.textContent = state.summary;
      } else {
        sumEl.style.display = 'none';
      }

      const list = qs('mcws-step-list');
      list.innerHTML = '';
      state.steps.forEach((st) => {
        const row = document.createElement('div');
        row.className = 'mcws-step-row ' + (st.status || 'pending');
        const badge = document.createElement('span');
        badge.className = 'mcws-step-badge';
        if (st.status === 'done') badge.textContent = '✓';
        else if (st.status === 'failed') badge.textContent = '✕';
        else if (st.status === 'running') badge.innerHTML = '<span class="mc-step-dots4"><span></span><span></span><span></span><span></span></span>';
        const txt = document.createElement('span');
        txt.textContent = st.title;
        row.appendChild(badge);
        row.appendChild(txt);
        list.appendChild(row);
      });

      const proof = qs('mcws-research-proof');
      proof.innerHTML = '';
      if (state.research && (state.research.query || state.research.fromUserPhotosOnly || (state.research.sources && state.research.sources.length) || (state.research.photoPreviews && state.research.photoPreviews.length))) {
        proof.style.display = 'flex';
        if (state.research.fromPhotoSample && state.research.query) {
          const q = document.createElement('div');
          q.className = 'mc-proof-query';
          q.textContent = 'Identified from photo & searched: "' + state.research.query + '"';
          proof.appendChild(q);
        } else if (state.research.fromUserPhotosOnly && !state.research.query) {
          const q = document.createElement('div');
          q.className = 'mc-proof-query';
          q.textContent = 'Studied ' + (state.research.photoCount || 1) + ' attached photo(s) directly';
          proof.appendChild(q);
        } else if (state.research.query) {
          const q = document.createElement('div');
          q.className = 'mc-proof-query';
          q.textContent = 'Searched web for: "' + state.research.query + '"';
          proof.appendChild(q);
        }
        if (state.research.sources && state.research.sources.length) {
          const sr = document.createElement('div');
          sr.className = 'mc-proof-links';
          state.research.sources.slice(0, 6).forEach((src) => {
            if (!src || !src.url) return;
            const b = document.createElement('button');
            b.type = 'button'; b.className = 'mc-proof-chip'; b.title = src.url;
            const dom = String(src.domain || '').toLowerCase();
            const iconKind = dom.includes('youtube') ? 'youtube' : (dom.includes('github') ? 'github' : 'browser');
            b.innerHTML = techLogoSvg(iconKind, 12) + '<span>' + escHtml((src.title ? src.title.slice(0, 22) + ' · ' : '') + (src.domain || 'Site')) + '</span>';
            b.addEventListener('click', () => { if (api && api.openExternal) api.openExternal(src.url); });
            sr.appendChild(b);
          });
          proof.appendChild(sr);
        }
        if (state.research.photoPreviews && state.research.photoPreviews.length) {
          const pr = document.createElement('div');
          pr.className = 'mc-proof-photos';
          state.research.photoPreviews.slice(0, 4).forEach((ph) => {
            if (!ph || !ph.dataUrl) return;
            const im = document.createElement('img');
            im.className = 'mc-proof-thumb'; im.src = ph.dataUrl; im.alt = 'Reference';
            im.addEventListener('click', () => { if (openLightbox) openLightbox(ph.dataUrl, ph.url || 'Web reference photo'); });
            pr.appendChild(im);
          });
          proof.appendChild(pr);
        }
      } else {
        proof.style.display = 'none';
      }

      const hl = qs('mcws-history-list');
      hl.innerHTML = '';
      if (!state.history.length && !state.steps.length) {
        hl.innerHTML = '<div style="opacity:0.7;">No Studio builds yet. Describe any structure below to generate it in 3D!</div>';
      } else {
        state.history.slice().reverse().slice(0, 5).forEach((item) => {
          const row = document.createElement('div');
          row.className = 'mcws-hist-item';
          const txt = document.createElement('div');
          txt.innerHTML = '<b>' + escHtml(String(item.prompt).slice(0, 56)) + '</b><div style="opacity:0.7;font-size:10.5px;">' + item.count + ' cmds · ' + escHtml(item.model) + '</div>';
          const btn = document.createElement('button');
          btn.type = 'button'; btn.className = 'mcws-q-btn'; btn.textContent = 'Regenerate';
          btn.addEventListener('click', () => runPreview(item.prompt, ''));
          row.appendChild(txt); row.appendChild(btn); hl.appendChild(row);
        });
      }
    }
    renderStepsPanel();
    updateHistoryBtnVisibility();

    // Initialize WebGL Dark Studio Shaders & Wireframe Grid
    let progBg, progGrid, progTex, atlasTex, bgVbo, gridVbo;
    function initGl() {
      if (!gl) return;
      const vsBg = `attribute vec2 aPos; varying vec2 vUv; void main(){ gl_Position = vec4(aPos, 0.999, 1.0); vUv = aPos * 0.5 + 0.5; }`;
      const fsBg = `precision mediump float; varying vec2 vUv; void main(){ float d = distance(vUv, vec2(0.5, 0.44)); vec3 center = vec3(0.165, 0.176, 0.212); vec3 edge = vec3(0.047, 0.052, 0.072); gl_FragColor = vec4(mix(center, edge, smoothstep(0.05, 0.85, d)), 1.0); }`;
      const vsGrid = `attribute vec3 aPos; uniform mat4 uMvp; varying vec3 vW; void main(){ gl_Position = uMvp * vec4(aPos, 1.0); vW = aPos; }`;
      const fsGrid = `precision mediump float; uniform vec3 uCenter; varying vec3 vW; void main(){ float d = length(vW.xz - uCenter.xz); float a = (1.0 - smoothstep(14.0, 56.0, d)) * 0.34; gl_FragColor = vec4(0.62, 0.68, 0.78, max(0.0, a)); }`;
      const vsTex = `attribute vec3 aPos; attribute vec2 aUv; attribute vec4 aCol; uniform mat4 uMvp; varying vec2 vUv; varying vec4 vCol; void main(){ gl_Position = uMvp * vec4(aPos,1.0); vUv = aUv; vCol = aCol; }`;
      const fsTex = `precision mediump float; uniform sampler2D uTex; varying vec2 vUv; varying vec4 vCol; void main(){ vec4 t = texture2D(uTex, vUv); if (t.a * vCol.a < 0.08) discard; gl_FragColor = vec4(t.rgb * vCol.rgb, t.a * vCol.a); }`;

      const compile = (vs, fs) => {
        const s1 = gl.createShader(gl.VERTEX_SHADER); gl.shaderSource(s1, vs); gl.compileShader(s1);
        const s2 = gl.createShader(gl.FRAGMENT_SHADER); gl.shaderSource(s2, fs); gl.compileShader(s2);
        const p = gl.createProgram(); gl.attachShader(p, s1); gl.attachShader(p, s2); gl.linkProgram(p);
        return p;
      };
      progBg = compile(vsBg, fsBg);
      progGrid = compile(vsGrid, fsGrid);
      progTex = compile(vsTex, fsTex);

      atlasTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, atlasTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, createBlockAtlasCanvas());
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      bgVbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, bgVbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);

      gridVbo = gl.createBuffer();
    }

    function renderStudioGrid(vp, cx, cz) {
      const gx = Math.round(cx), gz = Math.round(cz);
      const R = 56, step = 4;
      const verts = [];
      for (let i = -R; i <= R; i += step) {
        verts.push(gx + i, 0, gz - R, gx + i, 0, gz + R);
        verts.push(gx - R, 0, gz + i, gx + R, 0, gz + i);
      }
      gl.useProgram(progGrid);
      gl.uniformMatrix4fv(gl.getUniformLocation(progGrid, 'uMvp'), false, vp);
      gl.uniform3fv(gl.getUniformLocation(progGrid, 'uCenter'), [cx, 0, cz]);
      gl.bindBuffer(gl.ARRAY_BUFFER, gridVbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
      const ap = gl.getAttribLocation(progGrid, 'aPos');
      gl.enableVertexAttribArray(ap); gl.vertexAttribPointer(ap, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.LINES, 0, verts.length / 3);
    }

    function frameBuildBounds(vox, yShift) {
      if (!vox || !vox.data || !vox.data.length) return;
      const cx = (vox.minX + vox.maxX) * 0.5;
      const cz = (vox.minZ + vox.maxZ) * 0.5;
      const h = Math.max(4, (vox.maxY - vox.minY) + 1);
      const span = Math.max(h, vox.maxX - vox.minX + 1, vox.maxZ - vox.minZ + 1);
      state.cam.targetCx = cx;
      state.cam.targetCz = cz;
      state.cam.targetCy = Math.max(2, (vox.minY + yShift + h * 0.44));
      state.cam.targetDist = Math.max(18, Math.min(185, span * 1.48));
      state.cam.targetYaw = 0.68;
      state.cam.targetPitch = 0.28;
    }

    function stopGenTimer(finalPct) {
      if (state.genTimerId) { clearInterval(state.genTimerId); state.genTimerId = null; }
      if (typeof finalPct === 'number') {
        state.genPct = finalPct;
        qs('mcws-gen-fill').style.width = finalPct + '%';
        qs('mcws-gen-label').textContent = `3D Studio Ready · ${finalPct}% complete`;
      }
      setTimeout(() => { if (!state.generating && !state.building) qs('mcws-gen-bar').classList.remove('active'); }, 1500);
    }

    function startGenTimer() {
      if (state.genTimerId) clearInterval(state.genTimerId);
      state.genStartedAt = Date.now();
      state.genPct = 10;
      qs('mcws-gen-bar').classList.add('active');
      qs('mcws-gen-fill').style.width = '10%';
      qs('mcws-gen-secs').textContent = '0s';
      qs('mcws-gen-label').textContent = 'Generating 3D Minecraft blocks… 10%';
      state.genTimerId = setInterval(() => {
        const s = Math.max(0, Math.floor((Date.now() - state.genStartedAt) / 1000));
        qs('mcws-gen-secs').textContent = s + 's';
      }, 500);
    }

    function stepFrame() {
      if (!state.running) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = Math.max(320, canvas.clientWidth || 960);
      const cssH = Math.max(240, canvas.clientHeight || 560);
      if (canvas.width !== cssW * dpr || canvas.height !== cssH * dpr) {
        canvas.width = cssW * dpr;
        canvas.height = cssH * dpr;
      }

      // Smooth turntable camera interpolation
      const c = state.cam;
      c.yaw += (c.targetYaw - c.yaw) * 0.2;
      c.pitch += (c.targetPitch - c.pitch) * 0.2;
      c.dist += (c.targetDist - c.dist) * 0.2;
      c.cx += (c.targetCx - c.cx) * 0.2;
      c.cy += (c.targetCy - c.cy) * 0.2;
      c.cz += (c.targetCz - c.cz) * 0.2;

      // Animate voxel placement bottom-up inside studio when a new build arrives
      if (state.voxels && state.revealed < state.voxels.data.length) {
        state.building = true;
        const batch = Math.max(24, Math.ceil(state.voxels.data.length / 55));
        state.revealed = Math.min(state.voxels.data.length, state.revealed + batch);
        state.voxelBuffers = buildFaceCulledBuffers(gl, state.voxels, state.revealed, state.yShift);
        const buildPct = Math.min(99, 65 + Math.round((state.revealed / Math.max(1, state.voxels.data.length)) * 34));
        qs('mcws-gen-fill').style.width = buildPct + '%';
        qs('mcws-gen-label').textContent = `Placing ${state.revealed.toLocaleString()} / ${state.voxels.data.length.toLocaleString()} Minecraft blocks… ${buildPct}%`;
        if (state.revealed >= state.voxels.data.length) {
          state.building = false;
          state.steps.forEach((s) => { s.status = 'done'; });
          renderStepsPanel();
          refreshBrand();
          stopGenTimer(100);
        }
      }

      // Render Dark 3D Studio Scene
      if (gl) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.useProgram(progBg);
        gl.bindBuffer(gl.ARRAY_BUFFER, bgVbo);
        const bp = gl.getAttribLocation(progBg, 'aPos');
        gl.enableVertexAttribArray(bp); gl.vertexAttribPointer(bp, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

        const eye = [
          c.cx + Math.sin(c.yaw) * Math.cos(c.pitch) * c.dist,
          Math.max(1.2, c.cy + Math.sin(c.pitch) * c.dist),
          c.cz + Math.cos(c.yaw) * Math.cos(c.pitch) * c.dist
        ];
        const proj = mat4Perspective((48 * Math.PI) / 180, cssW / cssH, 0.25, 420);
        const view = mat4LookAt(eye, [c.cx, c.cy, c.cz], [0, 1, 0]);
        const vp = mat4Mul(proj, view);

        renderStudioGrid(vp, c.cx, c.cz);

        const drawTexChunk = (buf) => {
          if (!buf || !buf.count) return;
          gl.useProgram(progTex);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, atlasTex);
          gl.uniform1i(gl.getUniformLocation(progTex, 'uTex'), 0);
          gl.uniformMatrix4fv(gl.getUniformLocation(progTex, 'uMvp'), false, vp);
          const ap = gl.getAttribLocation(progTex, 'aPos');
          const au = gl.getAttribLocation(progTex, 'aUv');
          const ac = gl.getAttribLocation(progTex, 'aCol');
          gl.bindBuffer(gl.ARRAY_BUFFER, buf.pb); gl.enableVertexAttribArray(ap); gl.vertexAttribPointer(ap, 3, gl.FLOAT, false, 0, 0);
          gl.bindBuffer(gl.ARRAY_BUFFER, buf.ub); gl.enableVertexAttribArray(au); gl.vertexAttribPointer(au, 2, gl.FLOAT, false, 0, 0);
          gl.bindBuffer(gl.ARRAY_BUFFER, buf.cb); gl.enableVertexAttribArray(ac); gl.vertexAttribPointer(ac, 4, gl.FLOAT, false, 0, 0);
          gl.drawArrays(gl.TRIANGLES, 0, buf.count);
        };

        if (state.voxelBuffers) {
          drawTexChunk(state.voxelBuffers.opaque);
          if (state.voxelBuffers.trans) {
            gl.depthMask(false);
            drawTexChunk(state.voxelBuffers.trans);
            gl.depthMask(true);
          }
        }
      }

      state.rafId = requestAnimationFrame(stepFrame);
    }

    function exportSnapshot() {
      return {
        commands: state.commands.slice(0, 6000),
        summary: state.summary || '',
        steps: state.steps.map((s) => ({ phase: s.phase, title: s.title, status: s.status })),
        research: state.research ? {
          query: state.research.query || '',
          sources: (state.research.sources || []).slice(0, 6),
          photoPreviews: (state.research.photoPreviews || []).slice(0, 4)
        } : null,
        history: state.history.slice(-10)
      };
    }

    async function runPreview(customPrompt, feedbackText) {
      const inp = qs('mcws-prompt-input');
      let prompt = String(customPrompt || (inp && inp.value) || '').trim();
      if (!prompt && state.attachments.length) {
        prompt = 'Replicate the attached reference photo faithfully in Minecraft';
      }
      if (!prompt || !mcApi || !mcApi.preview) return;
      if (!customPrompt && inp) inp.value = '';
      const sentAtts = state.attachments.slice();
      state.attachments = [];
      renderWsAttachments();

      state.generating = true;
      state.summary = '';
      state.research = null;
      state.steps = [
        { phase: 'researching', title: 'Search web, tutorials & reference photos', status: 'running' },
        { phase: 'generating', title: 'Design 3D blueprint & block palette', status: 'pending' },
        { phase: 'building', title: 'Build blocks on 3D Studio grid', status: 'pending' },
        { phase: 'done', title: 'Summarize build & ready to Export', status: 'pending' }
      ];
      renderStepsPanel();
      triggerPanelTraceOpen(true);
      startGenTimer();

      qs('mcws-send-btn').disabled = true;
      qs('mcws-robot-card-desc').textContent = 'Researching reference guides & photos for "' + prompt.slice(0, 68) + '"…';
      qs('mcws-question-chip').style.display = 'none';
      qs('mcws-question-pop').classList.remove('open');
      refreshBrand();

      try {
        const res = await mcApi.preview({
          edition: getEdition(),
          mcVersion: getVersion(),
          prompt,
          model: getModel(),
          effort: getEffort(),
          attachments: sentAtts,
          history: state.history.map((h) => h.prompt),
          feedback: feedbackText || ''
        });
        if (!res || !res.ok) throw new Error((res && res.error) || 'Preview generation failed.');
        state.commands = Array.isArray(res.commands) ? res.commands : [];
        state.voxels = res.voxels || commandsToVoxelsLocal(state.commands, 36000);
        state.yShift = (state.voxels && typeof state.voxels.minY === 'number' && state.voxels.minY < 0) ? -state.voxels.minY : 0;
        if (res.research) state.research = res.research;
        state.summary = res.summary || `Built ${state.voxels.data.length.toLocaleString()} blocks (${state.commands.length} commands) in 3D Studio.`;
        state.revealed = 0;
        frameBuildBounds(state.voxels, state.yShift);
        state.history.push({ prompt, model: res.model || getModel(), count: state.commands.length });
        state.steps.forEach((s, i) => { s.status = i < 2 ? 'done' : (i === 2 ? 'running' : 'pending'); });
        renderStepsPanel();
        qs('mcws-regen-btn').style.display = 'inline-flex';
        qs('mcws-robot-card-desc').textContent = state.summary;
        if (res.question && res.question.text) {
          state.pendingQuestion = { prompt, question: res.question };
          qs('mcws-question-text').textContent = res.question.text;
          qs('mcws-question-chip').style.display = 'inline-flex';
        }
        if (syncUsageRing && res.usage) syncUsageRing(res.model, res.passes || 1);
        if (typeof onSaveHistory === 'function') {
          onSaveHistory(res.identifiedSubject || prompt, exportSnapshot());
        }
      } catch (err) {
        showToast((err && err.message) || 'Workspace build failed', 'error');
        qs('mcws-robot-card-desc').textContent = (err && err.message) || 'Could not generate build.';
        state.steps.forEach((s) => { if (s.status === 'running') s.status = 'failed'; });
        renderStepsPanel();
        stopGenTimer(0);
      } finally {
        state.generating = false;
        qs('mcws-send-btn').disabled = false;
        refreshBrand();
      }
    }

    qs('mcws-close-btn').addEventListener('click', () => { state.running = false; cancelAnimationFrame(state.rafId); onClose(); });
    qs('mcws-chat-mode-btn').addEventListener('click', () => { state.running = false; cancelAnimationFrame(state.rafId); onSwitchChat(); });
    qs('mcws-model-btn').addEventListener('click', (e) => { e.stopPropagation(); openModelsPopover(e); });
    qs('mcws-photo-btn').addEventListener('click', async () => {
      const files = await pickFiles().catch(() => []);
      if (Array.isArray(files) && files.length) {
        state.attachments = state.attachments.concat(files).slice(0, 6);
        renderWsAttachments();
      }
    });
    qs('mcws-mic-btn').addEventListener('click', () => startMic((txt) => {
      const inp = qs('mcws-prompt-input');
      if (inp && txt) inp.value = (inp.value ? inp.value + ' ' : '') + txt;
    }));
    qs('mcws-send-btn').addEventListener('click', () => runPreview());
    qs('mcws-prompt-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); runPreview(); }
    });
    qs('mcws-prompt-input').addEventListener('paste', (e) => {
      const items = (e.clipboardData && e.clipboardData.items) || [];
      for (const it of items) {
        if (it && /^image\//i.test(it.type)) {
          const blob = it.getAsFile();
          if (!blob) continue;
          e.preventDefault();
          const reader = new FileReader();
          reader.onload = () => {
            const dataUrl = String(reader.result || '');
            if (dataUrl.startsWith('data:image/')) {
              state.attachments = state.attachments.concat([{ name: 'Pasted photo.png', kind: 'image', mime: blob.type || 'image/png', dataUrl, size: blob.size || 0 }]).slice(0, 6);
              renderWsAttachments();
            }
          };
          reader.readAsDataURL(blob);
          break;
        }
      }
    });
    qs('mcws-regen-btn').addEventListener('click', () => {
      const last = state.history[state.history.length - 1];
      if (last) runPreview(last.prompt, '');
    });
    qs('mcws-history-btn').addEventListener('click', () => {
      const panel = qs('mcws-steps-panel');
      if (panel.classList.contains('open') && !panel.classList.contains('is-closing')) closeStepsPanelAnimated();
      else openStepsPanelAnimated();
    });
    qs('mcws-question-chip').addEventListener('click', () => qs('mcws-question-pop').classList.toggle('open'));
    hostEl.querySelectorAll('[data-q-ans]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ans = btn.getAttribute('data-q-ans');
        qs('mcws-question-pop').classList.remove('open');
        qs('mcws-question-chip').style.display = 'none';
        if (ans === 'Yes' && state.pendingQuestion) {
          runPreview(state.pendingQuestion.prompt + ' (with full furnished interiors and warm lighting)', 'Yes, add full interiors and lighting.');
        } else if (ans === 'Change of plans') {
          qs('mcws-prompt-input').focus();
          showToast('Type your new build plan below and press Send.', 'ok');
        } else {
          showToast('Keeping exact original build untouched.', 'ok');
        }
      });
    });

    qs('mcws-feedback-open-btn').addEventListener('click', () => qs('mcws-robot-card').classList.toggle('open'));
    qs('mcws-robot-close-btn').addEventListener('click', () => qs('mcws-robot-card').classList.remove('open'));
    qs('mcws-ask-robot-btn').addEventListener('click', () => { qs('mcws-robot-card').classList.remove('open'); qs('mcws-prompt-input').focus(); });
    qs('mcws-feedback-toggle-btn').addEventListener('click', () => { qs('mcws-feedback-row').classList.toggle('open'); qs('mcws-feedback-input').focus(); });
    qs('mcws-feedback-send-btn').addEventListener('click', () => {
      const fb = qs('mcws-feedback-input').value.trim();
      if (!fb) return;
      qs('mcws-feedback-input').value = '';
      qs('mcws-robot-card').classList.remove('open');
      const last = state.history[state.history.length - 1];
      runPreview(last ? last.prompt : fb, fb);
    });

    qs('mcws-export-btn').addEventListener('click', async () => {
      if (!state.commands.length) { showToast('Build something in 3D Studio first before exporting!', 'warn'); return; }
      if (!mcApi || !mcApi.exportBuild) return;
      qs('mcws-composer-card').style.display = 'none';
      const eb = qs('mcws-export-bar');
      eb.classList.add('active');
      qs('mcws-export-label').textContent = `Exporting ${state.commands.length} exact blocks into Minecraft (${getEdition()})…`;
      qs('mcws-export-pct').textContent = '15%';
      qs('mcws-export-fill').style.width = '15%';
      try {
        const res = await mcApi.exportBuild({ edition: getEdition(), mcVersion: getVersion(), commands: state.commands });
        if (!res || !res.ok) throw new Error((res && res.error) || 'Export failed.');
        qs('mcws-export-pct').textContent = '100%';
        qs('mcws-export-fill').style.width = '100%';
        qs('mcws-export-label').textContent = `Exported all ${res.executed} blocks into Minecraft!`;
        qs('mcws-robot-card-desc').textContent = `Exported all ${res.executed} blocks identically into Minecraft!`;
        showToast(`Successfully added all ${res.executed} blocks into Minecraft!`, 'ok');
      } catch (err) {
        showToast((err && err.message) || 'Export failed', 'error');
      } finally {
        refreshBrand();
        setTimeout(() => { eb.classList.remove('active'); qs('mcws-composer-card').style.display = 'flex'; }, 1400);
      }
    });

    // Mouse-only Turntable Controls: Left-Drag Orbit | Right-Drag (or Shift) Pan | Scroll Forward Closer / Backward Farther
    let dragMode = '', lx = 0, ly = 0;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
      dragMode = (e.button === 2 || e.shiftKey) ? 'pan' : 'orbit';
      lx = e.clientX; ly = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragMode) return;
      const dx = e.clientX - lx, dy = e.clientY - ly;
      lx = e.clientX; ly = e.clientY;
      if (dragMode === 'orbit') {
        state.cam.targetYaw -= dx * 0.0075;
        state.cam.targetPitch = Math.max(0.05, Math.min(1.42, state.cam.targetPitch + dy * 0.0065));
      } else {
        const scale = Math.max(0.04, state.cam.targetDist * 0.0022);
        state.cam.targetCy = Math.max(1, Math.min(120, state.cam.targetCy + dy * scale));
        state.cam.targetCx -= Math.cos(state.cam.targetYaw) * dx * scale;
        state.cam.targetCz += Math.sin(state.cam.targetYaw) * dx * scale;
      }
    });
    canvas.addEventListener('pointerup', () => { dragMode = ''; });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      // Scroll FORWARD (deltaY < 0) gets CLOSER; Scroll BACKWARD (deltaY > 0) gets FARTHER!
      const factor = e.deltaY > 0 ? 1.12 : 0.89;
      state.cam.targetDist = Math.max(5, Math.min(220, state.cam.targetDist * factor));
    }, { passive: false });

    initGl();

    return {
      start() {
        refreshBrand();
        const ov = qs('mcws-loader-overlay');
        ov.classList.add('open');
        qs('mcws-loader-text').textContent = 'Initializing Dark 3D Studio Workspace…';
        setTimeout(() => { ov.classList.remove('open'); }, 380);
        if (!state.running) {
          state.running = true;
          state.rafId = requestAnimationFrame(stepFrame);
        }
      },
      stop() { state.running = false; cancelAnimationFrame(state.rafId); },
      refreshBrand,
      reset() {
        state.commands = [];
        state.voxels = null;
        state.voxelBuffers = null;
        state.revealed = 0;
        state.steps = [];
        state.summary = '';
        state.research = null;
        state.history = [];
        state.cam = { yaw: 0.72, targetYaw: 0.72, pitch: 0.36, targetPitch: 0.36, dist: 52, targetDist: 52, cx: 14, cy: 14, cz: 0, targetCx: 14, targetCy: 14, targetCz: 0 };
        qs('mcws-regen-btn').style.display = 'none';
        if (panelCloseTimer) { clearTimeout(panelCloseTimer); panelCloseTimer = 0; }
        qs('mcws-steps-panel').classList.remove('open', 'is-tracing', 'is-closing');
        updateHistoryBtnVisibility();
        renderStepsPanel();
      },
      loadSnapshot(snap) {
        if (!snap || typeof snap !== 'object') return;
        state.commands = Array.isArray(snap.commands) ? snap.commands : [];
        state.summary = snap.summary || '';
        state.steps = Array.isArray(snap.steps) ? snap.steps.map((s) => Object.assign({}, s, { status: 'done' })) : [];
        state.research = snap.research || null;
        state.history = Array.isArray(snap.history) ? snap.history : [];
        if (state.commands.length) {
          state.voxels = commandsToVoxelsLocal(state.commands, 36000);
          state.yShift = (state.voxels && typeof state.voxels.minY === 'number' && state.voxels.minY < 0) ? -state.voxels.minY : 0;
          state.revealed = state.voxels.data.length;
          state.voxelBuffers = gl ? buildFaceCulledBuffers(gl, state.voxels, state.revealed, state.yShift) : null;
          frameBuildBounds(state.voxels, state.yShift);
          qs('mcws-regen-btn').style.display = 'inline-flex';
        }
        renderStepsPanel();
        updateHistoryBtnVisibility();
        if (state.summary || state.steps.length) openStepsPanelAnimated();
      },
      onProgress(p) {
        if (!p || !state.running) return;
        if (p.message) qs('mcws-robot-card-desc').textContent = p.message;
        if (p.research) state.research = p.research;
        if (p.phase === 'researching') {
          const pct = Math.max(12, Math.min(34, Number(p.sent) || 20));
          qs('mcws-gen-fill').style.width = pct + '%';
          qs('mcws-gen-label').textContent = `Searching web guides & photos… ${pct}%`;
          if (state.steps[0]) state.steps[0].status = 'running';
        } else if (p.phase === 'generating') {
          const pct = Math.max(35, Math.min(68, Number(p.sent) || 48));
          qs('mcws-gen-fill').style.width = pct + '%';
          qs('mcws-gen-label').textContent = (p.message || 'Designing 3D Minecraft blueprint…') + ` ${pct}%`;
          if (state.steps[0]) state.steps[0].status = 'done';
          if (state.steps[1]) state.steps[1].status = 'running';
        } else if (p.phase === 'done') {
          if (p.message && !state.summary) state.summary = p.message;
          state.steps.forEach((s) => { s.status = 'done'; });
          stopGenTimer(100);
        }
        renderStepsPanel();
      }
    };
  }

  function renderModePicker(el, onChoose) {
    el.innerHTML = `
      <div class="mc-pixel-title" style="font-size:13px;text-align:center;color:#ecfccb;">Choose Your Brief Builder Mode</div>
      <div class="mc-mode-grid">
        <button class="mc-mode-card" id="mc-choose-chat-mode" type="button">
          <span class="mc-mode-badge">Direct Streaming</span>
          <div style="display:flex;align-items:center;gap:10px;">${mcGrassSvg(28)}<strong style="font-size:16px;">Regular Builder Chat</strong></div>
          <div style="font-size:12.5px;line-height:1.5;color:#cbd5e1;">Chat normally or dictate by voice while Brief researches guides &amp; photos and streams builds straight into Java, Bedrock, or Pocket Edition.</div>
        </button>
        <button class="mc-mode-card is-workspace" id="mc-choose-ws-mode" type="button">
          <span class="mc-mode-badge">New · Dark 3D Studio</span>
          <div style="display:flex;align-items:center;gap:10px;">${studioCubeSvg(26)}<strong style="font-size:16px;">3D Minecraft Workspace</strong></div>
          <div style="font-size:12.5px;line-height:1.5;color:#cbd5e1;">Generate 3D Minecraft models on a sleek dark studio turntable. Drag with your mouse, scroll closer/farther, read the full build summary, and Export 1:1!</div>
        </button>
      </div>`;
    el.querySelector('#mc-choose-chat-mode').addEventListener('click', () => onChoose('chat'));
    el.querySelector('#mc-choose-ws-mode').addEventListener('click', () => onChoose('workspace'));
  }

  function renderGuidedSetup(el, { edition, version, port, lanIp, paired, onVersionChange, onLaunch, onRefreshPair, onCopyCmd, onDone, onBack }) {
    const isJava = edition === 'java';
    const host = edition === 'pocket' ? (lanIp || '127.0.0.1') : '127.0.0.1';
    const p = port || 19131;
    const cmds = [`/connect ${host}:${p}`, `/wsserver ${host}:${p}`, ...(host !== '127.0.0.1' ? [`/connect 127.0.0.1:${p}`] : [])];
    const verOpts = VERSIONS.map((v) => `<option value="${v.id}"${v.id === version ? ' selected' : ''}>${v.label}</option>`).join('');

    el.innerHTML = `
      <div class="mc-setup-card mc-slide-in-fade">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;">
          <div>
            <div class="mc-pixel-title" style="font-size:12.5px;color:#bef264;">Setup · ${isJava ? 'Minecraft Java Edition' : (edition === 'pocket' ? 'Minecraft Pocket Edition' : 'Minecraft Bedrock Edition')}</div>
            <div style="font-size:12px;color:#94a3b8;margin-top:4px;">Quick 3-step setup so Brief pairs cleanly with every block from Beta 1.0 to 26.4.</div>
          </div>
          <div class="mc-pair-pill${paired ? ' is-paired' : ''}" id="mc-setup-pair-badge">
            <span>${paired ? '● Connected & Paired' : (isJava ? '● Java Datapack Ready' : '● Waiting for /connect…')}</span>
          </div>
        </div>
        <div class="mc-setup-row">
          <label style="font-size:12px;color:#cbd5e1;font-weight:600;">Minecraft Version:</label>
          <select class="mc-version-select" id="mc-setup-ver-select">${verOpts}</select>
        </div>
        ${isJava ? `
          <div class="mc-setup-step"><span class="mc-setup-num">1</span><div>Open <strong>Minecraft Java Edition</strong> (Official, CurseForge, Lunar, Dawn, Modrinth, Prism, or any launcher).</div></div>
          <div class="mc-setup-step"><span class="mc-setup-num">2</span><div>Create or open a world in <strong>Creative Mode</strong> with <strong>Allow Commands / Cheats ON</strong>.</div></div>
          <div class="mc-setup-step"><span class="mc-setup-num">3</span><div>Once inside your world, click <strong>Done</strong> below to start building!</div></div>
        ` : `
          <div class="mc-setup-step"><span class="mc-setup-num">1</span><div>Open <strong>${edition === 'pocket' ? 'Minecraft Pocket Edition' : 'Minecraft Bedrock'}</strong>, create or enter any world with <strong>Creative Mode</strong> &amp; <strong>Cheats ON</strong> (and Settings → Creator → Enable WebSockets ON).</div></div>
          <div class="mc-setup-step"><span class="mc-setup-num">2</span><div>Open in-game chat and copy/paste one of these live bridge commands (if the first fails, try the second!):
            <div class="mc-connect-cmd-list">${cmds.map((c) => `<button type="button" class="mc-connect-cmd-btn" data-copy-cmd="${c}">${copySvg()}<span>${c}</span></button>`).join('')}</div>
          </div></div>
          <div class="mc-setup-step"><span class="mc-setup-num">3</span><div>Return here and click <strong>I Connected the World · Done</strong> — or shrink/minimize Minecraft and let Brief build freely once connected!</div></div>
        `}
        <div class="mc-setup-actions">
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="mc-btn" id="mc-setup-back-btn">← Back</button>
            <button type="button" class="mc-btn" id="mc-setup-launch-btn">Open Minecraft</button>
            ${!isJava ? '<button type="button" class="mc-btn" id="mc-setup-check-btn">Check Connection</button>' : ''}
          </div>
          <button type="button" class="mc-done-btn" id="mc-setup-done-btn">${isJava ? 'Done ›' : 'I Connected the World · Done ›'}</button>
        </div>
      </div>`;

    el.querySelector('#mc-setup-ver-select').addEventListener('change', (e) => onVersionChange(e.target.value));
    el.querySelector('#mc-setup-back-btn').addEventListener('click', onBack);
    el.querySelector('#mc-setup-launch-btn').addEventListener('click', onLaunch);
    const chk = el.querySelector('#mc-setup-check-btn');
    if (chk) chk.addEventListener('click', onRefreshPair);
    el.querySelectorAll('[data-copy-cmd]').forEach((b) => {
      b.addEventListener('click', () => onCopyCmd(b.getAttribute('data-copy-cmd'), b));
    });
    el.querySelector('#mc-setup-done-btn').addEventListener('click', () => {
      const card = el.querySelector('.mc-setup-card');
      if (card) card.classList.add('mc-slide-out-fade');
      setTimeout(() => onDone(), 320);
    });
  }

  window.BriefMcWorkspace3D = {
    createWorkspaceEngine,
    renderModePicker,
    renderGuidedSetup
  };
})();
