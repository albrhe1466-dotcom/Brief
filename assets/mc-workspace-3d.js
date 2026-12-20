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
    { id: 'auto', label: 'Automatic (Detect My World Version)' },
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

  // Expanded 130+ tile 16x16 Minecraft block texture atlas (16 tiles/row -> 256x256 = 256 slots) covering all 700+ block families
  const TILES = [
    'stone', 'smooth_stone', 'andesite', 'polished_andesite', 'cobblestone', 'stone_bricks', 'deepslate', 'deepslate_bricks',
    'granite', 'diorite', 'tuff', 'calcite', 'mud_bricks', 'end_stone', 'purpur_block', 'blackstone',
    'grass_top', 'grass_side', 'dirt', 'oak_planks', 'spruce_planks', 'birch_planks', 'dark_oak_planks', 'acacia_planks',
    'jungle_planks', 'cherry_planks', 'mangrove_planks', 'bamboo_planks', 'crimson_planks', 'warped_planks', 'oak_log', 'spruce_log',
    'oak_leaves', 'moss_block', 'hay_block', 'quartz', 'iron', 'gold', 'diamond', 'emerald',
    'lapis_block', 'netherite_block', 'amethyst_block', 'copper_block', 'exposed_copper', 'weathered_copper', 'oxidized_copper', 'nether_bricks',
    'prismarine', 'dark_prismarine', 'bricks', 'sandstone', 'red_sandstone', 'obsidian', 'crying_obsidian', 'bedrock',
    'white_concrete', 'light_gray', 'gray_concrete', 'black_concrete', 'brown_concrete', 'red_concrete', 'orange_concrete', 'yellow_concrete',
    'lime_concrete', 'green_concrete', 'cyan_concrete', 'light_blue_concrete', 'blue_concrete', 'purple_concrete', 'magenta_concrete', 'pink_concrete',
    'terracotta', 'brown_terracotta', 'orange_terracotta', 'red_terracotta', 'yellow_terracotta', 'white_terracotta', 'light_gray_terracotta', 'gray_terracotta',
    'black_terracotta', 'cyan_terracotta', 'blue_terracotta', 'light_blue_terracotta', 'green_terracotta', 'lime_terracotta', 'purple_terracotta', 'magenta_terracotta',
    'pink_terracotta', 'glass', 'light_blue_glass', 'blue_glass', 'white_glass', 'gray_glass', 'black_glass', 'red_glass',
    'orange_glass', 'yellow_glass', 'lime_glass', 'green_glass', 'cyan_glass', 'purple_glass', 'magenta_glass', 'pink_glass',
    'brown_glass', 'tinted_glass', 'iron_bars', 'water', 'lava', 'soul_sand', 'magma', 'netherrack',
    'redstone_block', 'redstone_wire', 'repeater', 'comparator', 'piston', 'sticky_piston', 'observer', 'hopper',
    'dispenser', 'dropper', 'lever', 'target', 'daylight_detector', 'note_block', 'jukebox', 'sculk_sensor',
    'redstone_lamp', 'redstone_torch', 'glowstone', 'sea_lantern', 'lantern', 'soul_lantern', 'campfire', 'bookshelf',
    'chest', 'ender_chest', 'barrel', 'shulker_box', 'crafting', 'furnace', 'blast_furnace', 'smoker',
    'anvil', 'enchanting_table', 'brewing_stand', 'lectern', 'bell', 'cauldron', 'wool_red', 'wool_white',
    'rail', 'sand', 'red_sand', 'gravel', 'snow_block', 'ice', 'packed_ice', 'clay',
    'tnt', 'sponge', 'slime_block', 'honey_block', 'honeycomb_block', 'bone_block', 'coal_ore', 'iron_ore',
    'gold_ore', 'diamond_ore', 'emerald_ore', 'lapis_ore', 'redstone_ore', 'copper_ore', 'sculk', 'basalt'
  ];
  const TILE_INDEX = Object.fromEntries(TILES.map((n, i) => [n, i]));

  function resolveBlockStyle(rawBlk) {
    const b = String(rawBlk || 'stone').toLowerCase().replace(/^minecraft:/, '').replace(/\[.*$/, '').replace(/^waxed_/, '');
    if (b === 'grass_block' || b === 'grass') return { top: 'grass_top', side: 'grass_side', bottom: 'dirt', alpha: 1 };
    if (b === 'tinted_glass') return { all: 'tinted_glass', alpha: 0.62 };
    if (b.includes('stained_glass') || b === 'glass_pane') {
      if (b.includes('light_blue')) return { all: 'light_blue_glass', alpha: 0.50 };
      if (b.includes('blue')) return { all: 'blue_glass', alpha: 0.52 };
      if (b.includes('cyan')) return { all: 'cyan_glass', alpha: 0.52 };
      if (b.includes('black')) return { all: 'black_glass', alpha: 0.56 };
      if (b.includes('gray')) return { all: 'gray_glass', alpha: 0.52 };
      if (b.includes('white')) return { all: 'white_glass', alpha: 0.48 };
      if (b.includes('red')) return { all: 'red_glass', alpha: 0.52 };
      if (b.includes('orange')) return { all: 'orange_glass', alpha: 0.52 };
      if (b.includes('yellow')) return { all: 'yellow_glass', alpha: 0.50 };
      if (b.includes('lime')) return { all: 'lime_glass', alpha: 0.50 };
      if (b.includes('green')) return { all: 'green_glass', alpha: 0.52 };
      if (b.includes('purple')) return { all: 'purple_glass', alpha: 0.54 };
      if (b.includes('magenta')) return { all: 'magenta_glass', alpha: 0.52 };
      if (b.includes('pink')) return { all: 'pink_glass', alpha: 0.50 };
      if (b.includes('brown')) return { all: 'brown_glass', alpha: 0.54 };
      return { all: 'glass', alpha: 0.45 };
    }
    if (b === 'glass') return { all: 'glass', alpha: 0.42 };
    if (b.includes('water')) return { all: 'water', alpha: 0.64 };
    if (b.includes('lava')) return { all: 'lava', alpha: 0.96 };
    if (b.includes('iron_bars') || b.includes('chain') || b.includes('lightning_rod')) return { all: 'iron_bars', alpha: 0.85 };
    // Redstone components
    if (b === 'redstone_wire') return { all: 'redstone_wire', alpha: 0.95 };
    if (b.includes('repeater')) return { all: 'repeater', alpha: 1 };
    if (b.includes('comparator')) return { all: 'comparator', alpha: 1 };
    if (b.includes('sticky_piston')) return { top: 'sticky_piston', side: 'piston', bottom: 'cobblestone', alpha: 1 };
    if (b.includes('piston')) return { top: 'oak_planks', side: 'piston', bottom: 'cobblestone', alpha: 1 };
    if (b.includes('observer')) return { top: 'stone', side: 'observer', bottom: 'stone', alpha: 1 };
    if (b.includes('hopper')) return { all: 'hopper', alpha: 1 };
    if (b.includes('dispenser')) return { all: 'dispenser', alpha: 1 };
    if (b.includes('dropper')) return { all: 'dropper', alpha: 1 };
    if (b.includes('lever')) return { all: 'lever', alpha: 1 };
    if (b === 'target') return { all: 'target', alpha: 1 };
    if (b.includes('daylight_detector')) return { all: 'daylight_detector', alpha: 1 };
    if (b.includes('note_block')) return { all: 'note_block', alpha: 1 };
    if (b.includes('jukebox')) return { all: 'jukebox', alpha: 1 };
    if (b.includes('sculk_sensor') || b.includes('sculk_shrieker')) return { all: 'sculk_sensor', alpha: 1 };
    if (b === 'redstone_torch' || b === 'redstone_wall_torch') return { all: 'redstone_torch', alpha: 1 };
    if (b.includes('redstone_lamp')) return { all: 'redstone_lamp', alpha: 1 };
    if (b.includes('redstone_ore')) return { all: 'redstone_ore', alpha: 1 };
    if (b.includes('redstone')) return { all: 'redstone_block', alpha: 1 };
    // Furniture & functional blocks
    if (b.includes('ender_chest')) return { all: 'ender_chest', alpha: 1 };
    if (b.includes('shulker_box')) return { all: 'shulker_box', alpha: 1 };
    if (b === 'barrel') return { all: 'barrel', alpha: 1 };
    if (b.includes('blast_furnace')) return { all: 'blast_furnace', alpha: 1 };
    if (b === 'smoker') return { all: 'smoker', alpha: 1 };
    if (b.includes('anvil')) return { all: 'anvil', alpha: 1 };
    if (b.includes('enchanting_table')) return { all: 'enchanting_table', alpha: 1 };
    if (b.includes('brewing_stand')) return { all: 'brewing_stand', alpha: 1 };
    if (b === 'lectern') return { all: 'lectern', alpha: 1 };
    if (b === 'bell') return { all: 'bell', alpha: 1 };
    if (b.includes('cauldron')) return { all: 'cauldron', alpha: 1 };
    if (b.includes('soul_campfire')) return { all: 'soul_lantern', alpha: 1 };
    if (b.includes('campfire')) return { all: 'campfire', alpha: 1 };
    if (b.includes('soul_lantern')) return { all: 'soul_lantern', alpha: 1 };
    if (b === 'lantern' || b === 'torch' || b === 'wall_torch' || b.includes('candle')) return { all: 'lantern', alpha: 1 };
    if (b.includes('bookshelf')) return { top: 'oak_planks', side: 'bookshelf', bottom: 'oak_planks', alpha: 1 };
    if (b.includes('chest')) return { all: 'chest', alpha: 1 };
    if (b.includes('crafting') || b.includes('loom') || b.includes('cartography') || b.includes('fletching')) return { all: 'crafting', alpha: 1 };
    if (b.includes('furnace') || b.includes('stonecutter') || b.includes('smithing_table') || b.includes('grindstone')) return { all: 'furnace', alpha: 1 };
    // Terracotta / glazed terracotta
    if (b.includes('terracotta') || b === 'hardened_clay' || b.includes('stained_hardened_clay')) {
      if (b.includes('brown')) return { all: 'brown_terracotta', alpha: 1 };
      if (b.includes('orange')) return { all: 'orange_terracotta', alpha: 1 };
      if (b.includes('red')) return { all: 'red_terracotta', alpha: 1 };
      if (b.includes('yellow')) return { all: 'yellow_terracotta', alpha: 1 };
      if (b.includes('light_gray')) return { all: 'light_gray_terracotta', alpha: 1 };
      if (b.includes('gray')) return { all: 'gray_terracotta', alpha: 1 };
      if (b.includes('black')) return { all: 'black_terracotta', alpha: 1 };
      if (b.includes('cyan')) return { all: 'cyan_terracotta', alpha: 1 };
      if (b.includes('light_blue')) return { all: 'light_blue_terracotta', alpha: 1 };
      if (b.includes('blue')) return { all: 'blue_terracotta', alpha: 1 };
      if (b.includes('lime')) return { all: 'lime_terracotta', alpha: 1 };
      if (b.includes('green')) return { all: 'green_terracotta', alpha: 1 };
      if (b.includes('purple')) return { all: 'purple_terracotta', alpha: 1 };
      if (b.includes('magenta')) return { all: 'magenta_terracotta', alpha: 1 };
      if (b.includes('pink')) return { all: 'pink_terracotta', alpha: 1 };
      if (b.includes('white')) return { all: 'white_terracotta', alpha: 1 };
      return { all: 'terracotta', alpha: 1 };
    }
    if (b.includes('concrete') || b.includes('wool') || b.includes('carpet') || b.includes('bed') || b.includes('banner')) {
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
      if (b.includes('red')) return { all: b.includes('wool') || b.includes('carpet') || b.includes('bed') ? 'wool_red' : 'red_concrete', alpha: 1 };
      if (b.includes('white')) return { all: b.includes('wool') ? 'wool_white' : 'white_concrete', alpha: 1 };
    }
    // Copper oxidation stages & ores
    if (b.includes('oxidized_copper')) return { all: 'oxidized_copper', alpha: 1 };
    if (b.includes('weathered_copper')) return { all: 'weathered_copper', alpha: 1 };
    if (b.includes('exposed_copper')) return { all: 'exposed_copper', alpha: 1 };
    if (b.includes('copper_ore')) return { all: 'copper_ore', alpha: 1 };
    if (b.includes('copper')) return { all: 'copper_block', alpha: 1 };
    if (b.includes('coal_ore')) return { all: 'coal_ore', alpha: 1 };
    if (b.includes('iron_ore')) return { all: 'iron_ore', alpha: 1 };
    if (b.includes('gold_ore')) return { all: 'gold_ore', alpha: 1 };
    if (b.includes('diamond_ore')) return { all: 'diamond_ore', alpha: 1 };
    if (b.includes('emerald_ore')) return { all: 'emerald_ore', alpha: 1 };
    if (b.includes('lapis_ore')) return { all: 'lapis_ore', alpha: 1 };
    if (b.includes('lapis')) return { all: 'lapis_block', alpha: 1 };
    if (b.includes('netherite') || b.includes('ancient_debris')) return { all: 'netherite_block', alpha: 1 };
    if (b.includes('amethyst')) return { all: 'amethyst_block', alpha: 1 };
    // Building stones, nether, end, woods, nature
    if (b.includes('dark_prismarine')) return { all: 'dark_prismarine', alpha: 1 };
    if (b.includes('prismarine')) return { all: 'prismarine', alpha: 1 };
    if (b.includes('nether_brick')) return { all: 'nether_bricks', alpha: 1 };
    if (b.includes('netherrack')) return { all: 'netherrack', alpha: 1 };
    if (b.includes('crying_obsidian') || b.includes('respawn_anchor')) return { all: 'crying_obsidian', alpha: 1 };
    if (b.includes('obsidian')) return { all: 'obsidian', alpha: 1 };
    if (b.includes('quartz')) return { all: 'quartz', alpha: 1 };
    if (b.includes('iron')) return { all: 'iron', alpha: 1 };
    if (b.includes('gold') && !b.includes('rail')) return { all: 'gold', alpha: 1 };
    if (b.includes('emerald')) return { all: 'emerald', alpha: 1 };
    if (b.includes('diamond')) return { all: 'diamond', alpha: 1 };
    if (b.includes('sea_lantern')) return { all: 'sea_lantern', alpha: 1 };
    if (b.includes('glowstone') || b.includes('shroomlight') || b.includes('ochre_froglight') || b.includes('pearlescent_froglight') || b.includes('verdant_froglight')) return { all: 'glowstone', alpha: 1 };
    if (b.includes('soul_sand') || b.includes('soul_soil')) return { all: 'soul_sand', alpha: 1 };
    if (b.includes('magma')) return { all: 'magma', alpha: 1 };
    if (b.includes('sculk')) return { all: 'sculk', alpha: 1 };
    if (b.includes('basalt')) return { all: 'basalt', alpha: 1 };
    if (b.includes('blackstone')) return { all: 'blackstone', alpha: 1 };
    if (b.includes('end_stone')) return { all: 'end_stone', alpha: 1 };
    if (b.includes('purpur')) return { all: 'purpur_block', alpha: 1 };
    if (b.includes('tuff')) return { all: 'tuff', alpha: 1 };
    if (b.includes('calcite')) return { all: 'calcite', alpha: 1 };
    if (b.includes('mud')) return { all: 'mud_bricks', alpha: 1 };
    if (b.includes('granite')) return { all: 'granite', alpha: 1 };
    if (b.includes('diorite')) return { all: 'diorite', alpha: 1 };
    if (b.includes('leaves') || b.includes('vine') || b.includes('hedge')) return { all: 'oak_leaves', alpha: 0.94 };
    if (b.includes('moss') || b.includes('azalea')) return { all: 'moss_block', alpha: 1 };
    if (b.includes('hay') || b.includes('wheat')) return { all: 'hay_block', alpha: 1 };
    if (b.includes('honeycomb')) return { all: 'honeycomb_block', alpha: 1 };
    if (b.includes('honey_block')) return { all: 'honey_block', alpha: 0.88 };
    if (b.includes('slime')) return { all: 'slime_block', alpha: 0.85 };
    if (b === 'tnt') return { top: 'red_concrete', side: 'tnt', bottom: 'red_concrete', alpha: 1 };
    if (b.includes('sponge')) return { all: 'sponge', alpha: 1 };
    if (b.includes('bone_block')) return { all: 'bone_block', alpha: 1 };
    if (b.includes('ice') && b.includes('packed')) return { all: 'packed_ice', alpha: 1 };
    if (b.includes('ice')) return { all: 'ice', alpha: 0.72 };
    if (b.includes('snow')) return { all: 'snow_block', alpha: 1 };
    if (b.includes('clay')) return { all: 'clay', alpha: 1 };
    if (b.includes('gravel')) return { all: 'gravel', alpha: 1 };
    if (b.includes('red_sand')) return { all: 'red_sand', alpha: 1 };
    if (b.includes('sandstone')) return { all: b.includes('red_') ? 'red_sandstone' : 'sandstone', alpha: 1 };
    if (b === 'sand') return { all: 'sand', alpha: 1 };
    if (b.includes('brick')) return { all: b.includes('stone_brick') ? 'stone_bricks' : (b.includes('deepslate') ? 'deepslate_bricks' : 'bricks'), alpha: 1 };
    if (b.includes('spruce') && (b.includes('log') || b.includes('wood'))) return { top: 'spruce_planks', side: 'spruce_log', bottom: 'spruce_planks', alpha: 1 };
    if (b.includes('log') || b.includes('wood') || b.includes('stem') || b.includes('hyphae')) return { top: 'oak_planks', side: 'oak_log', bottom: 'oak_planks', alpha: 1 };
    if (b.includes('spruce')) return { all: 'spruce_planks', alpha: 1 };
    if (b.includes('birch')) return { all: 'birch_planks', alpha: 1 };
    if (b.includes('dark_oak')) return { all: 'dark_oak_planks', alpha: 1 };
    if (b.includes('acacia')) return { all: 'acacia_planks', alpha: 1 };
    if (b.includes('jungle')) return { all: 'jungle_planks', alpha: 1 };
    if (b.includes('cherry')) return { all: 'cherry_planks', alpha: 1 };
    if (b.includes('mangrove')) return { all: 'mangrove_planks', alpha: 1 };
    if (b.includes('bamboo')) return { all: 'bamboo_planks', alpha: 1 };
    if (b.includes('crimson')) return { all: 'crimson_planks', alpha: 1 };
    if (b.includes('warped')) return { all: 'warped_planks', alpha: 1 };
    if (b.includes('oak') || b.includes('planks') || b.includes('slab') || b.includes('stairs') || b.includes('fence') || b.includes('door') || b.includes('trapdoor')) return { all: 'oak_planks', alpha: 1 };
    if (b.includes('deepslate')) return { all: b.includes('brick') ? 'deepslate_bricks' : 'deepslate', alpha: 1 };
    if (b.includes('cobble')) return { all: 'cobblestone', alpha: 1 };
    if (b.includes('polished_andesite')) return { all: 'polished_andesite', alpha: 1 };
    if (b.includes('andesite')) return { all: 'andesite', alpha: 1 };
    if (b.includes('smooth_stone')) return { all: 'smooth_stone', alpha: 1 };
    if (b.includes('dirt') || b.includes('podzol') || b.includes('mycelium')) return { all: 'dirt', alpha: 1 };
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
    fillTile('granite', [149, 103, 86], 24);
    fillTile('diorite', [206, 206, 208], 34, (x, y) => ((x + y) % 5 === 0) ? [146, 146, 152] : null);
    fillTile('tuff', [108, 109, 102], 22);
    fillTile('calcite', [224, 224, 220], 14);
    fillTile('mud_bricks', [137, 103, 79], 16, (x, y) => (y % 4 === 0 || x % 8 === 0) ? [94, 72, 56] : null);
    fillTile('end_stone', [222, 226, 158], 20);
    fillTile('purpur_block', [170, 126, 170], 14, (x, y) => (x % 8 === 0 || y % 8 === 0) ? [132, 92, 132] : null);
    fillTile('blackstone', [44, 41, 48], 18);
    fillTile('acacia_planks', [168, 90, 50], 16, (x, y) => (y % 4 === 0) ? [126, 66, 36] : null);
    fillTile('jungle_planks', [160, 115, 80], 16, (x, y) => (y % 4 === 0) ? [118, 84, 58] : null);
    fillTile('cherry_planks', [226, 178, 172], 14, (x, y) => (y % 4 === 0) ? [190, 142, 138] : null);
    fillTile('mangrove_planks', [118, 54, 48], 16, (x, y) => (y % 4 === 0) ? [88, 38, 34] : null);
    fillTile('bamboo_planks', [193, 173, 80], 14, (x, y) => (y % 4 === 0) ? [154, 136, 56] : null);
    fillTile('crimson_planks', [101, 48, 70], 14, (x, y) => (y % 4 === 0) ? [72, 32, 48] : null);
    fillTile('warped_planks', [43, 104, 99], 14, (x, y) => (y % 4 === 0) ? [28, 74, 70] : null);
    fillTile('moss_block', [89, 118, 48], 26);
    fillTile('hay_block', [188, 152, 44], 18, (x, y) => (y === 6 || y === 10) ? [156, 46, 38] : null);
    fillTile('lapis_block', [30, 68, 154], 18);
    fillTile('netherite_block', [66, 62, 66], 16, (x, y) => (x === 0 || y === 0 || x === 15 || y === 15) ? [42, 38, 42] : null);
    fillTile('amethyst_block', [134, 98, 192], 24);
    fillTile('exposed_copper', [161, 125, 103], 18, (x, y) => (x % 8 === 0 || y % 8 === 0) ? [128, 96, 78] : null);
    fillTile('weathered_copper', [108, 153, 110], 18, (x, y) => (x % 8 === 0 || y % 8 === 0) ? [84, 122, 86] : null);
    fillTile('crying_obsidian', [32, 22, 54], 16, (x, y) => ((x + y) % 5 === 0) ? [146, 48, 228] : null);
    fillTile('blue_terracotta', [74, 59, 91], 12);
    fillTile('light_blue_terracotta', [112, 108, 138], 12);
    fillTile('green_terracotta', [76, 82, 42], 12);
    fillTile('lime_terracotta', [103, 117, 52], 12);
    fillTile('purple_terracotta', [118, 70, 86], 12);
    fillTile('magenta_terracotta', [149, 88, 108], 12);
    fillTile('pink_terracotta', [161, 78, 78], 12);
    fillTile('red_glass', [196, 56, 54, 150], 10);
    fillTile('orange_glass', [228, 124, 48, 150], 10);
    fillTile('yellow_glass', [236, 206, 68, 150], 10);
    fillTile('lime_glass', [124, 198, 56, 150], 10);
    fillTile('green_glass', [84, 124, 54, 150], 10);
    fillTile('cyan_glass', [68, 148, 168, 150], 10);
    fillTile('purple_glass', [142, 68, 192, 150], 10);
    fillTile('magenta_glass', [192, 78, 178, 150], 10);
    fillTile('pink_glass', [236, 148, 178, 150], 10);
    fillTile('brown_glass', [114, 78, 52, 155], 10);
    fillTile('tinted_glass', [44, 38, 54, 175], 8);
    fillTile('lava', [232, 92, 22, 240], 32);
    fillTile('netherrack', [112, 44, 44], 24);
    fillTile('redstone_wire', [224, 32, 24, 245], 14, (x, y) => (x >= 6 && x <= 9 || y >= 6 && y <= 9) ? [252, 52, 36, 255] : [0, 0, 0, 0]);
    fillTile('repeater', [156, 156, 160], 10, (x, y) => (y === 4 || y === 11) && (x >= 5 && x <= 10) ? [216, 40, 32] : null);
    fillTile('comparator', [156, 156, 160], 10, (x, y) => ((y === 4 || y === 12) && x % 4 === 0) ? [220, 44, 32] : null);
    fillTile('piston', [142, 144, 148], 14, (x, y) => (y < 4) ? [178, 142, 86] : null);
    fillTile('sticky_piston', [142, 144, 148], 14, (x, y) => (y < 4) ? [108, 178, 72] : null);
    fillTile('observer', [98, 100, 104], 16, (x, y) => (y === 5 && (x === 4 || x === 11) || y === 10 && x >= 5 && x <= 10) ? [216, 48, 42] : null);
    fillTile('hopper', [74, 78, 84], 12, (x, y) => (x >= 4 && x <= 11 && y <= 6) ? [48, 52, 56] : null);
    fillTile('dispenser', [124, 126, 130], 16, (x, y) => (x >= 6 && x <= 9 && y >= 5 && y <= 9) ? [34, 36, 40] : null);
    fillTile('dropper', [124, 126, 130], 16, (x, y) => (x >= 6 && x <= 9 && y >= 5 && y <= 9) ? [44, 46, 52] : null);
    fillTile('lever', [118, 120, 122], 12, (x, y) => (x >= 6 && x <= 9 && y <= 9) ? [138, 104, 62] : null);
    fillTile('target', [224, 214, 198], 12, (x, y) => ((x - 7.5) ** 2 + (y - 7.5) ** 2 < 20 && (x - 7.5) ** 2 + (y - 7.5) ** 2 > 7) ? [196, 42, 38] : null);
    fillTile('daylight_detector', [104, 92, 74], 10, (x, y) => (y >= 4 && y <= 11 && x >= 3 && x <= 12) ? [154, 178, 212] : null);
    fillTile('note_block', [104, 66, 44], 14, (x, y) => (x === 8 && y >= 4 && y <= 11) ? [218, 96, 48] : null);
    fillTile('jukebox', [108, 68, 44], 14, (x, y) => (y >= 6 && y <= 9 && x >= 5 && x <= 10) ? [72, 208, 224] : null);
    fillTile('sculk_sensor', [12, 62, 78], 14, (x, y) => (y < 4) ? [46, 212, 218] : null);
    fillTile('redstone_torch', [128, 96, 54], 10, (x, y) => (x >= 6 && x <= 9 && y <= 6) ? [252, 62, 42] : [0, 0, 0, 0]);
    fillTile('soul_lantern', [58, 62, 72], 10, (x, y) => (x >= 4 && x <= 11 && y >= 5 && y <= 13) ? [92, 232, 242] : null);
    fillTile('campfire', [108, 78, 46], 14, (x, y) => (x >= 5 && x <= 10 && y <= 8) ? [252, 162, 48] : null);
    fillTile('ender_chest', [28, 52, 54], 12, (x, y) => (y >= 5 && y <= 8 && x >= 6 && x <= 9) ? [124, 236, 208] : null);
    fillTile('barrel', [134, 102, 62], 14, (x, y) => (y === 4 || y === 11) ? [82, 84, 88] : null);
    fillTile('shulker_box', [146, 98, 152], 14, (x, y) => (y === 7 || y === 8) ? [112, 72, 118] : null);
    fillTile('blast_furnace', [88, 90, 96], 14, (x, y) => (x >= 4 && x <= 11 && y >= 8 && y <= 13) ? [246, 128, 38] : null);
    fillTile('smoker', [98, 84, 68], 14, (x, y) => (x >= 4 && x <= 11 && y >= 8 && y <= 13) ? [38, 32, 28] : null);
    fillTile('anvil', [66, 68, 72], 10, (x, y) => (y >= 6 && y <= 10 && (x < 4 || x > 11)) ? [0, 0, 0, 0] : null);
    fillTile('enchanting_table', [34, 24, 52], 12, (x, y) => (x >= 4 && x <= 11 && y <= 4) ? [182, 42, 48] : null);
    fillTile('brewing_stand', [88, 86, 82], 12, (x, y) => (y <= 4 && (x < 4 || x > 11)) ? [216, 174, 62] : null);
    fillTile('lectern', [154, 120, 72], 12, (x, y) => (y <= 4 && x >= 4 && x <= 11) ? [228, 220, 198] : null);
    fillTile('bell', [236, 194, 48], 16, (x, y) => (x < 3 || x > 12) ? [126, 94, 54] : null);
    fillTile('cauldron', [68, 70, 74], 12, (x, y) => (y <= 5 && x >= 3 && x <= 12) ? [52, 128, 222] : null);
    fillTile('sand', [219, 207, 163], 18);
    fillTile('red_sand', [190, 102, 33], 18);
    fillTile('gravel', [132, 128, 126], 28);
    fillTile('snow_block', [244, 248, 252], 8);
    fillTile('ice', [148, 194, 252, 185], 12);
    fillTile('packed_ice', [141, 180, 250], 14);
    fillTile('clay', [160, 166, 179], 14);
    fillTile('tnt', [198, 52, 42], 14, (x, y) => (y >= 5 && y <= 10) ? [238, 238, 238] : null);
    fillTile('sponge', [196, 194, 72], 24);
    fillTile('slime_block', [118, 198, 92, 215], 18);
    fillTile('honey_block', [236, 164, 52, 220], 14);
    fillTile('honeycomb_block', [228, 148, 36], 18);
    fillTile('bone_block', [224, 220, 198], 14);
    fillTile('coal_ore', [126, 128, 132], 22, (x, y) => ((x + y) % 5 === 0 && x > 2 && x < 13) ? [32, 32, 36] : null);
    fillTile('iron_ore', [126, 128, 132], 22, (x, y) => ((x + y) % 5 === 0 && x > 2 && x < 13) ? [212, 178, 152] : null);
    fillTile('gold_ore', [126, 128, 132], 22, (x, y) => ((x + y) % 5 === 0 && x > 2 && x < 13) ? [246, 206, 62] : null);
    fillTile('diamond_ore', [126, 128, 132], 22, (x, y) => ((x + y) % 5 === 0 && x > 2 && x < 13) ? [88, 228, 220] : null);
    fillTile('emerald_ore', [126, 128, 132], 22, (x, y) => ((x + y) % 5 === 0 && x > 2 && x < 13) ? [56, 214, 98] : null);
    fillTile('lapis_ore', [126, 128, 132], 22, (x, y) => ((x + y) % 5 === 0 && x > 2 && x < 13) ? [42, 86, 198] : null);
    fillTile('redstone_ore', [126, 128, 132], 22, (x, y) => ((x + y) % 5 === 0 && x > 2 && x < 13) ? [212, 36, 32] : null);
    fillTile('copper_ore', [126, 128, 132], 22, (x, y) => ((x + y) % 5 === 0 && x > 2 && x < 13) ? [214, 114, 78] : null);
    fillTile('sculk', [10, 44, 58], 20, (x, y) => ((x + y) % 4 === 0) ? [38, 196, 206] : null);
    fillTile('basalt', [78, 78, 86], 18, (x) => (x % 3 === 0) ? [54, 54, 62] : null);
    return cvs;
  }

  function commandsToVoxelsLocal(commands, maxVoxels = 140000) {
    const list = Array.isArray(commands) ? commands : [];
    const grid = new Map();
    const maxRawGrid = 400000;
    const parseCoord = (tok) => Math.round(Number(String(tok || '0').trim().replace(/^~/, '')) || 0);
    const cleanBlock = (raw) => {
      const s = String(raw || 'stone').trim().replace(/^minecraft:/i, '').replace(/\{[^}]*\}/g, '');
      const base = s.replace(/\[[^\]]*\]/g, '').split(/\s+/)[0].toLowerCase() || 'stone';
      if (base.endsWith('_stairs') || base.endsWith('_slab')) {
        const fM = s.match(/facing=([a-z]+)/i);
        const wM = s.match(/"weirdo_direction"\s*=\s*(\d+)/i);
        const tM = s.match(/half=(top|bottom)|type=(top|bottom|double)/i);
        const wMap = ['east', 'west', 'south', 'north'];
        const facing = fM ? fM[1].toLowerCase() : (wM ? (wMap[parseInt(wM[1], 10)] || 'north') : 'north');
        const half = tM ? (tM[1] || tM[2] || 'bottom').toLowerCase() : 'bottom';
        return `${base}[facing=${facing},half=${half}]`;
      }
      return base;
    };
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
        if ((hx - lx + 1) * (hy - ly + 1) * (hz - lz + 1) > 65536) continue;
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
    const palette = [], palMap = new Map(), data = [];
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    const totalSurface = surface.length;
    const stride = totalSurface > maxVoxels ? Math.ceil(totalSurface / maxVoxels) : 1;
    for (let i = 0; i < totalSurface; i++) {
      if (stride > 1 && (i % stride) !== 0) continue;
      if (data.length >= maxVoxels) break;
      const [k, blk] = surface[i];
      const sp = k.split(',');
      const x = Number(sp[0]), y = Number(sp[1]), z = Number(sp[2]);
      let pIdx = palMap.get(blk);
      if (pIdx === undefined) { pIdx = palette.length; palette.push(blk); palMap.set(blk, pIdx); }
      data.push([x, y, z, pIdx]);
      if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z;
      if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z;
    }
    if (!data.length) return { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0, totalBlocks: 0, surfaceBlocks: 0, palette: [], data: [] };
    const mx = (minX + maxX) * 0.5, mz = (minZ + maxZ) * 0.5;
    data.sort((a, b) => (a[1] - b[1]) || ((a[0] - mx) * (a[0] - mx) + (a[2] - mz) * (a[2] - mz)) - ((b[0] - mx) * (b[0] - mx) + (b[2] - mz) * (b[2] - mz)));
    return { minX, minY, minZ, maxX, maxY, maxZ, totalBlocks: grid.size, surfaceBlocks: data.length, palette, data };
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

  function disposeVoxelBuffers(gl, payload) {
    if (!gl || !payload) return;
    for (const chunk of [payload.opaque, payload.trans]) {
      if (!chunk) continue;
      try {
        if (chunk.pb) gl.deleteBuffer(chunk.pb);
        if (chunk.ub) gl.deleteBuffer(chunk.ub);
        if (chunk.lub) gl.deleteBuffer(chunk.lub);
        if (chunk.nb) gl.deleteBuffer(chunk.nb);
        if (chunk.cb) gl.deleteBuffer(chunk.cb);
        if (chunk.mb) gl.deleteBuffer(chunk.mb);
      } catch (_) {}
    }
  }

  function resolveNonCubeBoxes(nm) {
    const base = nm.replace(/\[.*$/, '');
    if (base.endsWith('_stairs')) {
      const fM = nm.match(/facing=([a-z]+)/);
      const hM = nm.match(/half=([a-z]+)/);
      const f = fM ? fM[1] : 'north';
      const topHalf = hM && hM[1] === 'top';
      const lo = topHalf ? [0, 0.5, 0, 1, 1, 1] : [0, 0, 0, 1, 0.5, 1];
      let hi;
      if (f === 'east') hi = topHalf ? [0.5, 0, 0, 1, 0.5, 1] : [0.5, 0.5, 0, 1, 1, 1];
      else if (f === 'west') hi = topHalf ? [0, 0, 0, 0.5, 0.5, 1] : [0, 0.5, 0, 0.5, 1, 1];
      else if (f === 'south') hi = topHalf ? [0, 0, 0.5, 1, 0.5, 1] : [0, 0.5, 0.5, 1, 1, 1];
      else hi = topHalf ? [0, 0, 0, 1, 0.5, 0.5] : [0, 0.5, 0, 1, 1, 0.5];
      return [lo, hi];
    }
    if (base.endsWith('_slab') && !nm.includes('type=double')) {
      return nm.includes('type=top') || nm.includes('half=top')
        ? [[0, 0.5, 0, 1, 1, 1]]
        : [[0, 0, 0, 1, 0.5, 1]];
    }
    if (/(?:_fence$|_wall$|iron_bars|glass_pane|chain|lightning_rod|end_rod)/.test(base)) {
      return [[0.34, 0, 0.34, 0.66, 1, 0.66]];
    }
    if (/(?:redstone_wire|carpet|pressure_plate|rail|repeater|comparator)/.test(base)) {
      return [[0, 0, 0, 1, 0.14, 1]];
    }
    if (/(?:^torch$|^wall_torch$|redstone_torch|lantern|soul_lantern|_button$|^lever$)/.test(base)) {
      return [[0.30, 0, 0.30, 0.70, 0.68, 0.70]];
    }
    return null;
  }

  function buildFaceCulledBuffers(gl, voxelPayload, revealedCount, yShift) {
    const opaquePos = [], opaqueUv = [], opaqueLocUv = [], opaqueNorm = [], opaqueCol = [], opaqueMat = [];
    const transPos = [], transUv = [], transLocUv = [], transNorm = [], transCol = [], transMat = [];
    if (!voxelPayload || !Array.isArray(voxelPayload.data) || !voxelPayload.data.length) {
      return { opaque: null, trans: null };
    }
    const dyShift = Number(yShift) || 0;
    const palette = voxelPayload.palette || [];
    const limit = Math.min(voxelPayload.data.length, revealedCount);
    // Numeric hash key (no per-voxel GC string keys!) + fast typed-array occupancy mask for AO/culling
    const keyOf = (x, y, z) => (x + 4096) * 68719476736 + (y + 2048) * 16777216 + (z + 4096);
    const map = new Map();
    const minX = Math.floor(voxelPayload.minX || 0) - 1;
    const minY = Math.max(0, Math.floor((voxelPayload.minY || 0) + dyShift)) - 1;
    const minZ = Math.floor(voxelPayload.minZ || 0) - 1;
    const maxX = Math.ceil(voxelPayload.maxX || 0) + 1;
    const maxY = Math.ceil((voxelPayload.maxY || 0) + dyShift) + 1;
    const maxZ = Math.ceil(voxelPayload.maxZ || 0) + 1;
    const sx = Math.max(1, maxX - minX + 1), sy = Math.max(1, maxY - minY + 1), sz = Math.max(1, maxZ - minZ + 1);
    const useDense = (sx * sy * sz) <= 16000000;
    const solidGrid = useDense ? new Uint8Array(sx * sy * sz) : null;

    for (let i = 0; i < limit; i++) {
      const [x, rawY, z, pIdx] = voxelPayload.data[i];
      const y = rawY + dyShift;
      if (y < 0) continue;
      const nm = String(palette[pIdx] || 'stone').toLowerCase();
      const st = resolveBlockStyle(nm);
      const subBoxes = resolveNonCubeBoxes(nm);
      const isOpaqueFull = st.alpha >= 0.99 && !subBoxes;
      const isEmissive = /(?:sea_lantern|lantern|glowstone|redstone_lamp|torch|end_rod|shroomlight|jack_o_lantern|beacon|froglight|magma)/.test(nm);
      const isGloss = !isEmissive && /(?:glass|quartz|polished_|concrete|iron_block|gold_block|diamond|emerald|copper|terracotta|glazed|water|ice|prismarine|amethyst|slime|honey|iron_bars)/.test(nm);
      map.set(keyOf(x, y, z), { x, y, z, st, subBoxes, isOpaqueFull, mat: isEmissive ? 2.0 : (isGloss ? 1.0 : 0.0) });
      if (solidGrid && isOpaqueFull && x >= minX && x <= maxX && y >= minY && y <= maxY && z >= minZ && z <= maxZ) {
        solidGrid[(x - minX) + sx * ((z - minZ) + sz * (y - minY))] = 1;
      }
    }

    const getOccEntry = (bx, by, bz) => map.get(keyOf(bx, by, bz));
    const isSolidForAo = (bx, by, bz) => {
      if (solidGrid) {
        if (bx < minX || bx > maxX || by < minY || by > maxY || bz < minZ || bz > maxZ) return false;
        return solidGrid[(bx - minX) + sx * ((bz - minZ) + sz * (by - minY))] === 1;
      }
      const e = getOccEntry(bx, by, bz);
      return !!(e && e.isOpaqueFull);
    };
    const computeVertexAo = (vx, vy, vz, ax, ay, az, bx, by, bz) => {
      const s1 = isSolidForAo(vx + ax, vy + ay, vz + az);
      const s2 = isSolidForAo(vx + bx, vy + by, vz + bz);
      if (s1 && s2) return 0.48;
      const cr = isSolidForAo(vx + ax + bx, vy + ay + by, vz + az + bz);
      const occ = (s1 ? 1 : 0) + (s2 ? 1 : 0) + (cr ? 1 : 0);
      return occ === 0 ? 1.0 : (occ === 1 ? 0.82 : (occ === 2 ? 0.65 : 0.48));
    };

    const pushFace = (arrP, arrU, arrLU, arrN, arrC, arrM, v0, v1, v2, v3, ao0, ao1, ao2, ao3, norm, tileName, alpha, matId) => {
      const idx = TILE_INDEX[tileName] ?? 0;
      const u0 = (idx % 16) / 16 + 0.001, v0t = Math.floor(idx / 16) / 16 + 0.001;
      const u1 = u0 + 1 / 16 - 0.002, v1t = v0t + 1 / 16 - 0.002;
      const flip = (ao0 + ao2) < (ao1 + ao3);
      const verts = flip ? [v1, v2, v3, v1, v3, v0] : [v0, v1, v2, v0, v2, v3];
      const uvs = flip
        ? [u1, v1t, u1, v0t, u0, v0t, u1, v1t, u0, v0t, u0, v1t]
        : [u0, v1t, u1, v1t, u1, v0t, u0, v1t, u1, v0t, u0, v0t];
      const luvs = flip
        ? [1, 1, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1]
        : [0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0];
      const aos = flip ? [ao1, ao2, ao3, ao1, ao3, ao0] : [ao0, ao1, ao2, ao0, ao2, ao3];
      for (let i = 0; i < 6; i++) {
        arrP.push(verts[i][0], verts[i][1], verts[i][2]);
        arrN.push(norm[0], norm[1], norm[2]);
        arrC.push(aos[i], aos[i], aos[i], alpha);
        arrM.push(matId);
      }
      arrU.push(...uvs);
      arrLU.push(...luvs);
    };

    const pushSubBox = (x, y, z, b0, st, mat, isTrans) => {
      const [x0, y0, z0, x1, y1, z1] = [x + b0[0], y + b0[1], z + b0[2], x + b0[3], y + b0[4], z + b0[5]];
      const alpha = isTrans ? st.alpha : 1.0;
      const boxFaces = [
        { dir: [0, 1, 0], slot: 'top', v: [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]] },
        { dir: [0, -1, 0], slot: 'bottom', v: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]] },
        { dir: [0, 0, 1], slot: 'side', v: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]] },
        { dir: [0, 0, -1], slot: 'side', v: [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]] },
        { dir: [1, 0, 0], slot: 'side', v: [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]] },
        { dir: [-1, 0, 0], slot: 'side', v: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]] }
      ];
      for (const bf of boxFaces) {
        const tile = st.all || st[bf.slot] || 'stone';
        const [v0, v1, v2, v3] = bf.v;
        if (isTrans) pushFace(transPos, transUv, transLocUv, transNorm, transCol, transMat, v0, v1, v2, v3, 0.94, 0.94, 0.94, 0.94, bf.dir, tile, alpha, mat);
        else pushFace(opaquePos, opaqueUv, opaqueLocUv, opaqueNorm, opaqueCol, opaqueMat, v0, v1, v2, v3, 0.94, 0.94, 0.94, 0.94, bf.dir, tile, 1.0, mat);
      }
    };

    const faces = [
      { dir: [0, 1, 0], slot: 'top', verts: (x, y, z) => [[x, y + 1, z + 1], [x + 1, y + 1, z + 1], [x + 1, y + 1, z], [x, y + 1, z]], tangs: [[-1, 0, 0, 0, 0, 1], [1, 0, 0, 0, 0, 1], [1, 0, 0, 0, 0, -1], [-1, 0, 0, 0, 0, -1]] },
      { dir: [0, -1, 0], slot: 'bottom', verts: (x, y, z) => [[x, y, z], [x + 1, y, z], [x + 1, y, z + 1], [x, y, z + 1]], tangs: [[-1, 0, 0, 0, 0, -1], [1, 0, 0, 0, 0, -1], [1, 0, 0, 0, 0, 1], [-1, 0, 0, 0, 0, 1]] },
      { dir: [0, 0, 1], slot: 'side', verts: (x, y, z) => [[x, y, z + 1], [x + 1, y, z + 1], [x + 1, y + 1, z + 1], [x, y + 1, z + 1]], tangs: [[-1, 0, 0, 0, -1, 0], [1, 0, 0, 0, -1, 0], [1, 0, 0, 0, 1, 0], [-1, 0, 0, 0, 1, 0]] },
      { dir: [0, 0, -1], slot: 'side', verts: (x, y, z) => [[x + 1, y, z], [x, y, z], [x, y + 1, z], [x + 1, y + 1, z]], tangs: [[1, 0, 0, 0, -1, 0], [-1, 0, 0, 0, -1, 0], [-1, 0, 0, 0, 1, 0], [1, 0, 0, 0, 1, 0]] },
      { dir: [1, 0, 0], slot: 'side', verts: (x, y, z) => [[x + 1, y, z + 1], [x + 1, y, z], [x + 1, y + 1, z], [x + 1, y + 1, z + 1]], tangs: [[0, 0, 1, 0, -1, 0], [0, 0, -1, 0, -1, 0], [0, 0, -1, 0, 1, 0], [0, 0, 1, 0, 1, 0]] },
      { dir: [-1, 0, 0], slot: 'side', verts: (x, y, z) => [[x, y, z], [x, y, z + 1], [x, y + 1, z + 1], [x, y + 1, z]], tangs: [[0, 0, -1, 0, -1, 0], [0, 0, 1, 0, -1, 0], [0, 0, 1, 0, 1, 0], [0, 0, -1, 0, 1, 0]] }
    ];

    for (const entry of map.values()) {
      const { x, y, z, st, subBoxes, mat } = entry;
      const isTrans = st.alpha < 0.99;
      if (subBoxes) {
        for (const sb of subBoxes) pushSubBox(x, y, z, sb, st, mat, isTrans);
        continue;
      }
      for (const f of faces) {
        const nx = x + f.dir[0], ny = y + f.dir[1], nz = z + f.dir[2];
        if (isSolidForAo(nx, ny, nz)) continue;
        const nb = isTrans ? getOccEntry(nx, ny, nz) : null;
        if (isTrans && nb && nb.st.alpha < 0.99 && !nb.subBoxes) continue;
        const tile = st.all || st[f.slot] || 'stone';
        const [v0, v1, v2, v3] = f.verts(x, y, z);
        let ao0 = 1.0, ao1 = 1.0, ao2 = 1.0, ao3 = 1.0;
        if (!isTrans) {
          ao0 = computeVertexAo(nx, ny, nz, ...f.tangs[0]);
          ao1 = computeVertexAo(nx, ny, nz, ...f.tangs[1]);
          ao2 = computeVertexAo(nx, ny, nz, ...f.tangs[2]);
          ao3 = computeVertexAo(nx, ny, nz, ...f.tangs[3]);
        }
        if (isTrans) pushFace(transPos, transUv, transLocUv, transNorm, transCol, transMat, v0, v1, v2, v3, ao0, ao1, ao2, ao3, f.dir, tile, st.alpha, mat);
        else pushFace(opaquePos, opaqueUv, opaqueLocUv, opaqueNorm, opaqueCol, opaqueMat, v0, v1, v2, v3, ao0, ao1, ao2, ao3, f.dir, tile, 1.0, mat);
      }
    }

    const mkBuf = (pos, uv, luv, nrm, col, matArr) => {
      if (!pos.length) return null;
      const mk = (arr) => {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW);
        return b;
      };
      return { pb: mk(pos), ub: mk(uv), lub: mk(luv), nb: mk(nrm), cb: mk(col), mb: mk(matArr), count: pos.length / 3 };
    };
    return {
      opaque: mkBuf(opaquePos, opaqueUv, opaqueLocUv, opaqueNorm, opaqueCol, opaqueMat),
      trans: mkBuf(transPos, transUv, transLocUv, transNorm, transCol, transMat)
    };
  }

  const WINTER_FLAKE_PATHS = '<path d="M12 2v20M3.34 7l17.32 10M20.66 7L3.34 17M9.6 4.4L12 6.8l2.4-2.4M9.6 19.6L12 17.2l2.4 2.4M5.4 10.6L7.6 9.4 6.4 7.1M18.6 13.4L16.4 14.6l1.2 2.3M17.6 7.1L16.4 9.4l2.2 1.2M6.4 16.9L7.6 14.6 5.4 13.4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>';
  const WINTER_FLAKE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true">' + WINTER_FLAKE_PATHS + '</svg>';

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
            <div class="mcws-orbit-ring"><span class="mcws-orbit-dot d1">${WINTER_FLAKE_SVG}</span><span class="mcws-orbit-dot d2">${WINTER_FLAKE_SVG}</span><span class="mcws-orbit-dot d3">${WINTER_FLAKE_SVG}</span></div>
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
                <span class="mcws-panel-dots is-gone" id="mcws-panel-dots" data-phase="idle"><span class="mcws-flake-dot">${WINTER_FLAKE_SVG}</span><span class="mcws-flake-dot">${WINTER_FLAKE_SVG}</span><span class="mcws-flake-dot">${WINTER_FLAKE_SVG}</span></span>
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
            <div class="mc-live-link-bar" id="mcws-link-preview"></div>
            <div class="mc-attachments-strip" id="mcws-attachments-strip" style="display:none;"></div>
            <textarea class="mcws-composer-input" id="mcws-prompt-input" rows="1" placeholder="Describe any 3D Minecraft structure (or paste URLs) to build on the studio grid…"></textarea>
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
      revealY: 1e6,
      revealMinY: 0,
      revealMaxY: 1,
      revealStartTs: 0,
      history: [],
      steps: [],
      summary: '',
      research: null,
      building: false,
      exporting: false,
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
      if (qs('mcws-usage-text')) qs('mcws-usage-text').textContent = pct + '%';
      if (qs('mcws-usage-fill')) qs('mcws-usage-fill').setAttribute('stroke-dashoffset', String(87.96 * (1 - pct / 100)));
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

    function webGlobeSvg() {
      return '<svg viewBox="0 0 18 18" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="9" cy="9" r="7"/><ellipse cx="9" cy="9" rx="3.2" ry="7"/><line x1="2" y1="9" x2="16" y2="9"/></svg>';
    }

    function extractStudioUrls(txt) {
      const s = String(txt || '');
      const urls = [];
      const seen = new Set();
      const re = /(?:^|[\s([{"'])((?:https?:\/\/|www\.)[^\s<>)"'`]+[^\s<>)"'`.,;!?]|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|org|net|io|ai|dev|app|gg|tv|me|co|edu|gov|be|uk|sa)(?:\/[^\s<>)"'`]*[^\s<>)"'`.,;!?])?)/gi;
      let m;
      while ((m = re.exec(s)) !== null && urls.length < 4) {
        const idx = m.index + (m[0].length - m[1].length);
        if (idx > 0 && s[idx - 1] === '@') continue;
        let u = m[1];
        if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
        if (!seen.has(u)) { seen.add(u); urls.push(u); }
      }
      return urls;
    }

    function renderWsLiveLinks() {
      const bar = qs('mcws-link-preview');
      const inp = qs('mcws-prompt-input');
      if (!bar || !inp) return;
      const urls = extractStudioUrls(inp.value);
      bar.innerHTML = '';
      if (!urls.length) { bar.classList.remove('has-links'); return; }
      bar.classList.add('has-links');
      urls.forEach((u) => {
        const pill = document.createElement('a');
        pill.href = u;
        pill.className = 'mc-live-link-pill';
        pill.title = 'Open ' + u;
        let label = u;
        try { const parsed = new URL(u); label = parsed.hostname.replace(/^www\./, '') + (parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.slice(0, 22) : ''); } catch (_) {}
        pill.innerHTML = webGlobeSvg() + '<span>' + escHtml(label) + '</span><span>↗</span>';
        pill.addEventListener('click', (e) => {
          e.preventDefault();
          if (api && api.openExternal) api.openExternal(u);
          else window.open(u, '_blank');
        });
        bar.appendChild(pill);
      });
    }

    let dotPhase = 'idle';
    let dotPhaseStart = 0;
    let dotAngle = 0;
    let dotLastTs = 0;
    let dotRafId = 0;
    let flakeSpinIdx = -1;
    let flakeSpinStart = 0;
    let flakeSpinNext = 0;
    function stopDotRaf() {
      if (dotRafId) {
        cancelAnimationFrame(dotRafId);
        dotRafId = 0;
      }
      dotLastTs = 0;
    }
    function tickDots(ts) {
      const dots = qs('mcws-panel-dots');
      if (!dots || dotPhase === 'idle' || dotPhase === 'gone') {
        dotRafId = 0;
        return;
      }
      const spans = dots.querySelectorAll('span');
      if (spans.length < 3) { dotRafId = 0; return; }
      if (!dotLastTs) dotLastTs = ts;
      const dt = Math.min(0.05, Math.max(0.001, (ts - dotLastTs) / 1000));
      dotLastTs = ts;
      const elapsed = Math.max(0, (ts - dotPhaseStart) / 1000);
      if (!flakeSpinNext) flakeSpinNext = ts + 900 + Math.random() * 1400;
      let activeSpinDeg = 0;
      if (ts >= flakeSpinNext && flakeSpinIdx < 0) {
        flakeSpinIdx = Math.floor(Math.random() * 3);
        flakeSpinStart = ts;
      }
      if (flakeSpinIdx >= 0) {
        const sp = Math.min(1, Math.max(0, (ts - flakeSpinStart) / 620));
        if (sp >= 1) {
          flakeSpinIdx = -1;
          flakeSpinNext = ts + 1500 + Math.random() * 1700;
        } else {
          activeSpinDeg = (sp * sp * (3 - 2 * sp)) * 360;
        }
      }

      if (dotPhase === 'searching') {
        dotAngle += dt * 3.1;
        for (let i = 0; i < 3; i++) {
          const a = dotAngle + (i * Math.PI * 2) / 3;
          const x = Math.cos(a) * 12;
          const depth = Math.sin(a);
          const y = depth * 2.4;
          const s = 0.80 + ((depth + 1) * 0.16);
          const rDeg = i === flakeSpinIdx ? activeSpinDeg : 0;
          spans[i].style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${s.toFixed(3)}) rotate(${rDeg.toFixed(1)}deg)`;
          spans[i].style.opacity = (0.72 + ((depth + 1) * 0.14)).toFixed(3);
          spans[i].style.zIndex = depth >= 0 ? '3' : '1';
        }
      } else if (dotPhase === 'loading') {
        for (let i = 0; i < 3; i++) {
          const wave = Math.sin(elapsed * 5.2 - i * 1.15);
          const x = (i - 1) * 13;
          const y = -Math.max(0, wave) * 4.5;
          const s = 0.94 + Math.max(0, wave) * 0.16;
          const rDeg = i === flakeSpinIdx ? activeSpinDeg : 0;
          spans[i].style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${s.toFixed(3)}) rotate(${rDeg.toFixed(1)}deg)`;
          spans[i].style.opacity = (0.72 + Math.max(0, wave) * 0.28).toFixed(3);
          spans[i].style.zIndex = '2';
        }
      } else if (dotPhase === 'rendering') {
        for (let i = 0; i < 3; i++) {
          const pulse = 0.5 + 0.5 * Math.sin(elapsed * 5.6 - i * 0.95);
          const x = (i - 1) * 13;
          const s = 0.65 + pulse * 0.48;
          const rDeg = i === flakeSpinIdx ? activeSpinDeg : 0;
          spans[i].style.transform = `translate(${x.toFixed(2)}px, 0px) scale(${s.toFixed(3)}) rotate(${rDeg.toFixed(1)}deg)`;
          spans[i].style.opacity = (0.50 + pulse * 0.50).toFixed(3);
          spans[i].style.zIndex = '2';
        }
      } else if (dotPhase === 'finishing') {
        if (elapsed < 0.28) {
          const k = elapsed / 0.28;
          const ease = k * k * (3 - 2 * k);
          dotAngle += dt * (3.0 + ease * 2.5);
          for (let i = 0; i < 3; i++) {
            const targetA = dotAngle + (i * Math.PI * 2) / 3;
            const x = ((i - 1) * 8.5) * (1 - ease) + (Math.cos(targetA) * 7.2) * ease;
            const y = (Math.sin(targetA) * 7.2) * ease;
            const s = 0.95 + ease * 0.1;
            spans[i].style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${s.toFixed(3)})`;
            spans[i].style.opacity = '1';
          }
        } else if (elapsed < 1.45) {
          const k = (elapsed - 0.28) / 1.17;
          // Smooth spin-up: slow -> fast -> very fast -> insanely fast
          const omega = 3.5 + Math.pow(k, 2.8) * 44;
          dotAngle += dt * omega;
          const rad = 7.2 * (1 - k * 0.38);
          for (let i = 0; i < 3; i++) {
            const a = dotAngle + (i * Math.PI * 2) / 3;
            const x = Math.cos(a) * rad;
            const y = Math.sin(a) * rad;
            const s = 1.05 - k * 0.2;
            spans[i].style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${s.toFixed(3)})`;
            spans[i].style.opacity = '1';
          }
        } else if (elapsed < 1.75) {
          const k = (elapsed - 1.45) / 0.30;
          dotAngle += dt * 48;
          const rad = 4.4 * (1 - k);
          const s = Math.max(0.01, (1 - k) * 0.85);
          const op = Math.max(0, 1 - k);
          for (let i = 0; i < 3; i++) {
            const a = dotAngle + (i * Math.PI * 2) / 3;
            const x = Math.cos(a) * rad;
            const y = Math.sin(a) * rad;
            spans[i].style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${s.toFixed(3)})`;
            spans[i].style.opacity = op.toFixed(3);
          }
        } else {
          dots.classList.add('is-gone');
          dots.setAttribute('data-phase', 'gone');
          dotPhase = 'gone';
          dotRafId = 0;
          return;
        }
      }
      dotRafId = requestAnimationFrame(tickDots);
    }
    function setPanelDotPhase(phase) {
      const dots = qs('mcws-panel-dots');
      if (!dots) return;
      const p = String(phase || 'idle');
      if (p === 'idle' || p === 'gone') {
        stopDotRaf();
        dotPhase = p;
        dots.classList.add('is-gone');
        dots.setAttribute('data-phase', p);
        return;
      }
      dots.classList.remove('is-gone');
      if (p === 'done') {
        if (dotPhase === 'gone' || dotPhase === 'idle') return;
        dotPhase = 'finishing';
        dotPhaseStart = performance.now();
        dotLastTs = dotPhaseStart;
        dots.setAttribute('data-phase', 'finishing');
        if (!dotRafId) dotRafId = requestAnimationFrame(tickDots);
        return;
      }
      dotPhase = p;
      dotPhaseStart = performance.now();
      dotLastTs = dotPhaseStart;
      dots.setAttribute('data-phase', p);
      if (!dotRafId) dotRafId = requestAnimationFrame(tickDots);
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
        setTimeout(() => { if (btn) btn.classList.remove('is-gliding-left'); }, 360);
      }, 240);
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
      }, 540);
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
        if (st.status === 'done') {
          badge.innerHTML = '<svg class="mcws-step-circle-svg" viewBox="0 0 18 18"><circle class="mcws-step-circle-path" cx="9" cy="9" r="7.5"/><path d="M5.5 9.2l2.3 2.4 4.8-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        } else if (st.status === 'failed') {
          badge.textContent = '✕';
        } else if (st.status === 'running') {
          badge.innerHTML = '<span class="mcws-step-dots"><span></span><span></span><span></span><span></span></span>';
        } else {
          badge.innerHTML = '<svg class="mcws-step-circle-svg" viewBox="0 0 18 18"><circle class="mcws-step-circle-path" cx="9" cy="9" r="7.5"/></svg>';
        }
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
        if (state.research.fromUserLinks && state.research.query) {
          const q = document.createElement('div');
          q.className = 'mc-proof-query';
          q.textContent = 'Studied shared link(s): "' + state.research.query + '"';
          proof.appendChild(q);
        } else if (state.research.fromPhotoSample && state.research.query) {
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

    // Initialize WebGL Dark Studio 3-Point Lit Shaders & Perspective Grid
    let progBg, progGrid, progTex, atlasTex, bgVbo, gridVbo;
    function initGl() {
      if (!gl) return;
      const vsBg = `attribute vec2 aPos; varying vec2 vUv; void main(){ gl_Position = vec4(aPos, 0.999, 1.0); vUv = aPos * 0.5 + 0.5; }`;
      const fsBg = `precision mediump float; varying vec2 vUv; void main(){
        float d = distance(vUv, vec2(0.5, 0.42));
        vec3 topGlow = vec3(0.155, 0.185, 0.255);
        vec3 midSlate = vec3(0.088, 0.102, 0.140);
        vec3 edgeDark = vec3(0.035, 0.041, 0.060);
        vec3 col = mix(topGlow, midSlate, smoothstep(0.04, 0.52, d));
        col = mix(col, edgeDark, smoothstep(0.45, 0.92, d));
        gl_FragColor = vec4(col, 1.0);
      }`;
      const vsGrid = `attribute vec3 aPos; uniform mat4 uMvp; varying vec3 vW; void main(){ gl_Position = uMvp * vec4(aPos, 1.0); vW = aPos; }`;
      const fsGrid = `precision mediump float; uniform vec3 uCenter; varying vec3 vW; void main(){
        float d = length(vW.xz - uCenter.xz);
        float majorX = step(0.95, cos(vW.x * 1.5707963));
        float majorZ = step(0.95, cos(vW.z * 1.5707963));
        float isMajor = max(majorX, majorZ);
        float a = (1.0 - smoothstep(18.0, 96.0, d)) * mix(0.18, 0.42, isMajor);
        vec3 col = mix(vec3(0.50, 0.58, 0.72), vec3(0.68, 0.80, 0.96), isMajor);
        gl_FragColor = vec4(col, max(0.0, a));
      }`;
      const vsTex = `attribute vec3 aPos; attribute vec2 aUv; attribute vec2 aLocalUv; attribute vec3 aNormal; attribute vec4 aCol; attribute float aMat;
        uniform mat4 uMvp;
        varying vec2 vUv; varying vec2 vLocUv; varying vec3 vNorm; varying vec3 vWorld; varying vec4 vCol; varying float vMat;
        void main(){
          gl_Position = uMvp * vec4(aPos, 1.0);
          vUv = aUv; vLocUv = aLocalUv; vNorm = aNormal; vWorld = aPos; vCol = aCol; vMat = aMat;
        }`;
      const fsTex = `precision mediump float;
        uniform sampler2D uTex; uniform vec3 uCamPos; uniform float uRevealY; uniform float uBuildDone;
        varying vec2 vUv; varying vec2 vLocUv; varying vec3 vNorm; varying vec3 vWorld; varying vec4 vCol; varying float vMat;
        void main(){
          if (vWorld.y > uRevealY) discard;
          vec4 t = texture2D(uTex, vUv);
          float alphaOut = t.a * vCol.a;
          if (alphaOut < 0.08) discard;
          vec3 N = normalize(vNorm);
          vec3 V = normalize(uCamPos - vWorld);
          vec3 sunDir = normalize(vec3(0.54, 0.84, 0.42));
          float nDotL = max(dot(N, sunDir), 0.0);
          float wrapSun = clamp(dot(N, sunDir) * 0.5 + 0.5, 0.0, 1.0);
          float skyHemi = N.y * 0.5 + 0.5;
          vec3 sunCol = vec3(1.06, 0.99, 0.90) * (nDotL * 0.52 + wrapSun * 0.16);
          vec3 skyCol = mix(vec3(0.24, 0.27, 0.34), vec3(0.42, 0.49, 0.62), skyHemi);
          float ao = vCol.r;
          vec3 baseLit = t.rgb * (skyCol * (0.62 + 0.38 * ao) + sunCol * ao);
          float fresnel = pow(clamp(1.0 - abs(dot(N, V)), 0.0, 1.0), 2.8);
          baseLit += vec3(0.68, 0.82, 1.0) * fresnel * 0.14 * ao;
          if (vMat > 0.5 && vMat < 1.5) {
            vec3 H = normalize(sunDir + V);
            float spec = pow(max(dot(N, H), 0.0), 28.0);
            baseLit += vec3(0.95, 0.98, 1.0) * spec * 0.32 * ao;
          } else if (vMat >= 1.5) {
            baseLit = max(baseLit, t.rgb * 1.18 + vec3(0.10, 0.08, 0.04));
          }
          if (uBuildDone < 0.5) {
            float scanGlow = smoothstep(0.95, 0.0, uRevealY - vWorld.y);
            baseLit += vec3(0.42, 0.92, 0.45) * scanGlow * 0.35;
          }
          float edgeDist = min(min(vLocUv.x, 1.0 - vLocUv.x), min(vLocUv.y, 1.0 - vLocUv.y));
          float bevel = smoothstep(0.0, 0.085, edgeDist);
          baseLit *= mix(0.87, 1.02, bevel);
          float camDist = length(uCamPos - vWorld);
          float fogAmt = smoothstep(140.0, 420.0, camDist) * 0.32;
          vec3 fogCol = vec3(0.075, 0.088, 0.120);
          vec3 finalCol = clamp(mix(baseLit, fogCol, fogAmt), 0.0, 1.0);
          gl_FragColor = vec4(finalCol, alphaOut);
        }`;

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
      const R = 96, step = 4;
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
      const span = Math.max(h * 1.12, vox.maxX - vox.minX + 1, vox.maxZ - vox.minZ + 1);
      state.cam.targetCx = cx;
      state.cam.targetCz = cz;
      state.cam.targetCy = Math.max(2, (vox.minY + yShift + h * 0.46));
      state.cam.targetDist = Math.max(18, Math.min(310, span * 1.45));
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

      // Single-upload GPU scanline reveal (zero per-frame geometry rebuilds -> 60fps smooth with zero lag!)
      if (state.voxels && state.building) {
        const elapsed = Math.max(0.016, (performance.now() - (state.revealStartTs || performance.now())) / 1000);
        const tNorm = Math.min(1, elapsed / 1.35);
        const eased = 1 - Math.pow(1 - tNorm, 2.2);
        state.revealY = state.revealMinY + eased * Math.max(1, (state.revealMaxY - state.revealMinY + 2));
        const shownCount = Math.min(state.voxels.data.length, Math.max(1, Math.round(eased * state.voxels.data.length)));
        const buildPct = Math.min(99, 65 + Math.round(eased * 34));
        qs('mcws-gen-fill').style.width = buildPct + '%';
        qs('mcws-gen-label').textContent = `Placing ${shownCount.toLocaleString()} / ${state.voxels.data.length.toLocaleString()} visible blocks… ${buildPct}%`;
        if (tNorm >= 1) {
          state.building = false;
          state.revealY = 1e6;
          state.revealed = state.voxels.data.length;
          state.steps.forEach((s) => { s.status = 'done'; });
          setPanelDotPhase('done');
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
        const proj = mat4Perspective((48 * Math.PI) / 180, cssW / cssH, 0.3, 1200);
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
          gl.uniform3fv(gl.getUniformLocation(progTex, 'uCamPos'), eye);
          gl.uniform1f(gl.getUniformLocation(progTex, 'uRevealY'), state.building ? state.revealY : 1e6);
          gl.uniform1f(gl.getUniformLocation(progTex, 'uBuildDone'), state.building ? 0.0 : 1.0);
          const bindAttr = (name, b, size) => {
            const loc = gl.getAttribLocation(progTex, name);
            if (loc < 0 || !b) return;
            gl.bindBuffer(gl.ARRAY_BUFFER, b);
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
          };
          bindAttr('aPos', buf.pb, 3);
          bindAttr('aUv', buf.ub, 2);
          bindAttr('aLocalUv', buf.lub, 2);
          bindAttr('aNormal', buf.nb, 3);
          bindAttr('aCol', buf.cb, 4);
          bindAttr('aMat', buf.mb, 1);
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
        commands: state.commands.slice(0, 24000),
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

    function deriveStudioTopicLabel(rawPrompt, hasImgs, links) {
      if (links && links.length) {
        try { return new URL(links[0]).hostname.replace(/^www\./, ''); } catch (_) {}
      }
      let s = String(rawPrompt || '')
        .replace(/https?:\/\/[^\s]+/gi, ' ')
        .replace(/\b(?:build|create|construct|design|replicate|generate|spawn|make|me|a|an|the|in|minecraft|please|this|that|photo|image|using)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!s) return hasImgs ? 'Attached Photo Subject' : '3D Structure';
      return s.split(' ').slice(0, 4).join(' ');
    }

    async function runPreview(customPrompt, feedbackText) {
      const inp = qs('mcws-prompt-input');
      let prompt = String(customPrompt || (inp && inp.value) || '').trim();
      if (!prompt && state.attachments.length) {
        prompt = 'Replicate the attached reference photo faithfully in Minecraft';
      }
      if (!prompt || !mcApi || !mcApi.preview) return;
      if (!customPrompt && inp) { inp.value = ''; renderWsLiveLinks(); }
      const sentAtts = state.attachments.slice();
      const hasImgs = sentAtts.some((a) => a && (a.kind === 'image' || /^image\//i.test(String(a.mime || a.mimeType || ''))));
      const linksInPrompt = extractStudioUrls(prompt);
      const topicLbl = deriveStudioTopicLabel(prompt, hasImgs, linksInPrompt);
      state.attachments = [];
      renderWsAttachments();

      state.generating = true;
      state.summary = '';
      state.research = null;
      state.steps = [
        { phase: 'researching', title: linksInPrompt.length ? `Studying shared link(s) for ${topicLbl}` : (hasImgs ? `Analyzing photo for ${topicLbl}` : `Searching for ${topicLbl}`), status: 'running' },
        { phase: 'generating', title: `Creating ${topicLbl}`, status: 'pending' },
        { phase: 'building', title: `Rendering ${topicLbl} into 3D`, status: 'pending' },
        { phase: 'done', title: `Finishing final touches`, status: 'pending' }
      ];
      setPanelDotPhase(hasImgs ? 'rendering' : 'searching');
      renderStepsPanel();
      triggerPanelTraceOpen(true);
      startGenTimer();

      if (api && api.planSteps) {
        api.planSteps({ prompt, mode: 'minecraft', hasImages: hasImgs, hasLinks: linksInPrompt.length > 0 }).then((plan) => {
          if (!state.generating || !plan || !Array.isArray(plan.steps) || !plan.steps.length) return;
          const prevStatus = state.steps.map((s) => s.status);
          state.steps = plan.steps.slice(0, 6).map((t, i) => ({
            phase: i === 0 ? 'researching' : (i === 1 ? 'generating' : (i === 2 ? 'building' : 'done')),
            title: String(t),
            status: prevStatus[i] || (i === 0 ? 'running' : 'pending')
          }));
          renderStepsPanel();
        }).catch(() => {});
      }

      qs('mcws-send-btn').disabled = true;
      qs('mcws-robot-card-desc').textContent = linksInPrompt.length
        ? `Opening & reading shared link(s) for "${topicLbl}"…`
        : 'Researching reference guides & photos for "' + topicLbl + '"…';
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
        state.voxels = res.voxels || commandsToVoxelsLocal(state.commands, 140000);
        state.yShift = (state.voxels && typeof state.voxels.minY === 'number' && state.voxels.minY < 0) ? -state.voxels.minY : 0;
        if (res.research) state.research = res.research;
        state.summary = res.summary || `Built ${state.voxels.data.length.toLocaleString()} blocks (${state.commands.length} commands) in 3D Studio.`;
        disposeVoxelBuffers(gl, state.voxelBuffers);
        state.voxelBuffers = gl ? buildFaceCulledBuffers(gl, state.voxels, state.voxels.data.length, state.yShift) : null;
        state.revealMinY = Math.max(0, (state.voxels.minY || 0) + state.yShift);
        state.revealMaxY = Math.max(state.revealMinY + 2, (state.voxels.maxY || 8) + state.yShift);
        state.revealY = state.revealMinY;
        state.revealStartTs = performance.now();
        state.building = true;
        state.revealed = 0;
        frameBuildBounds(state.voxels, state.yShift);
        state.history.push({ prompt, model: res.model || getModel(), count: state.commands.length });
        state.steps.forEach((s, i) => { s.status = i < 2 ? 'done' : (i === 2 ? 'running' : 'pending'); });
        setPanelDotPhase('loading');
        renderStepsPanel();
        qs('mcws-regen-btn').style.display = 'inline-flex';
        qs('mcws-robot-card-desc').textContent = state.summary;
        if (res.question && res.question.text) {
          state.pendingQuestion = { prompt, question: res.question };
          qs('mcws-question-text').textContent = res.question.text;
          qs('mcws-question-chip').style.display = 'inline-flex';
        }
        if (syncUsageRing && res.usage) syncUsageRing(res.model, res.usageWeight || res.passes || 1);
        if (typeof onSaveHistory === 'function') {
          onSaveHistory(res.identifiedSubject || prompt, exportSnapshot());
        }
      } catch (err) {
        showToast((err && err.message) || 'Workspace build failed', 'error');
        qs('mcws-robot-card-desc').textContent = (err && err.message) || 'Could not generate build.';
        state.steps.forEach((s) => { if (s.status === 'running') s.status = 'failed'; });
        setPanelDotPhase('done');
        renderStepsPanel();
        stopGenTimer(0);
      } finally {
        state.generating = false;
        qs('mcws-send-btn').disabled = false;
        refreshBrand();
      }
    }

    qs('mcws-close-btn').addEventListener('click', () => { state.running = false; cancelAnimationFrame(state.rafId); stopDotRaf(); onClose(); });
    qs('mcws-chat-mode-btn').addEventListener('click', () => { state.running = false; cancelAnimationFrame(state.rafId); stopDotRaf(); onSwitchChat(); });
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
    qs('mcws-prompt-input').addEventListener('input', renderWsLiveLinks);
    qs('mcws-prompt-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); runPreview(); }
    });
    qs('mcws-prompt-input').addEventListener('paste', (e) => {
      setTimeout(renderWsLiveLinks, 10);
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
      state.exporting = true;
      qs('mcws-composer-card').style.display = 'none';
      const eb = qs('mcws-export-bar');
      eb.classList.add('active');
      qs('mcws-export-label').textContent = `Preparing ${state.commands.length.toLocaleString()} exact blocks for Minecraft (${getEdition()})…`;
      qs('mcws-export-pct').textContent = '2%';
      qs('mcws-export-fill').style.width = '2%';
      try {
        const res = await mcApi.exportBuild({ edition: getEdition(), mcVersion: getVersion(), commands: state.commands });
        if (!res || !res.ok) throw new Error((res && res.error) || 'Export failed.');
        qs('mcws-export-pct').textContent = '100%';
        qs('mcws-export-fill').style.width = '100%';
        qs('mcws-export-label').textContent = `Exported all ${res.executed.toLocaleString()} blocks into Minecraft!`;
        qs('mcws-robot-card-desc').textContent = `Exported all ${res.executed.toLocaleString()} blocks identically into Minecraft!`;
        showToast(`Successfully added all ${res.executed.toLocaleString()} blocks into Minecraft!`, 'ok');
      } catch (err) {
        showToast((err && err.message) || 'Export failed', 'error');
      } finally {
        state.exporting = false;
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
        state.cam.targetCy = Math.max(1, Math.min(180, state.cam.targetCy + dy * scale));
        state.cam.targetCx -= Math.cos(state.cam.targetYaw) * dx * scale;
        state.cam.targetCz += Math.sin(state.cam.targetYaw) * dx * scale;
      }
    });
    canvas.addEventListener('pointerup', () => { dragMode = ''; });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      // Scroll FORWARD (deltaY < 0) gets CLOSER; Scroll BACKWARD (deltaY > 0) gets FARTHER!
      const factor = e.deltaY > 0 ? 1.12 : 0.89;
      state.cam.targetDist = Math.max(5, Math.min(340, state.cam.targetDist * factor));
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
      stop() { state.running = false; cancelAnimationFrame(state.rafId); stopDotRaf(); },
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
        setPanelDotPhase('gone');
        renderWsLiveLinks();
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
          state.voxels = commandsToVoxelsLocal(state.commands, 140000);
          state.yShift = (state.voxels && typeof state.voxels.minY === 'number' && state.voxels.minY < 0) ? -state.voxels.minY : 0;
          state.revealed = state.voxels.data.length;
          disposeVoxelBuffers(gl, state.voxelBuffers);
          state.voxelBuffers = gl ? buildFaceCulledBuffers(gl, state.voxels, state.revealed, state.yShift) : null;
          frameBuildBounds(state.voxels, state.yShift);
          qs('mcws-regen-btn').style.display = 'inline-flex';
        }
        setPanelDotPhase('gone');
        renderStepsPanel();
        updateHistoryBtnVisibility();
        if (state.summary || state.steps.length) openStepsPanelAnimated();
      },
      onProgress(p) {
        if (!p || !state.running) return;
        if (p.message) qs('mcws-robot-card-desc').textContent = p.message;
        if (p.research) state.research = p.research;
        if (state.exporting || p.phase === 'exporting' || p.phase === 'building' || p.phase === 'pairing' || p.phase === 'launching') {
          const sentN = Math.max(0, Number(p.sent) || 0);
          const totalN = Math.max(1, Number(p.total) || state.commands.length || 100);
          const pct = Math.max(2, Math.min(99, Math.round((sentN / totalN) * 100)));
          const eb = qs('mcws-export-bar');
          if (eb && !eb.classList.contains('active')) eb.classList.add('active');
          if (qs('mcws-export-fill')) qs('mcws-export-fill').style.width = pct + '%';
          if (qs('mcws-export-pct')) qs('mcws-export-pct').textContent = pct + '%';
          if (qs('mcws-export-label')) {
            qs('mcws-export-label').textContent = p.message || `Exporting ${sentN.toLocaleString()} / ${totalN.toLocaleString()} blocks into Minecraft…`;
          }
          return;
        }
        if (p.phase === 'plan' && p.plan && Array.isArray(p.plan.steps) && p.plan.steps.length) {
          const prevSt = state.steps.map((s) => s.status);
          state.steps = p.plan.steps.slice(0, 6).map((t, i) => ({
            phase: i === 0 ? 'researching' : (i === 1 ? 'generating' : (i === 2 ? 'building' : 'done')),
            title: String(t),
            status: prevSt[i] || (i === 0 ? 'running' : 'pending')
          }));
          renderStepsPanel();
          return;
        }
        if (p.phase === 'rendering') {
          setPanelDotPhase('rendering');
          const pct = Math.max(14, Math.min(96, Number(p.sent) || 22));
          qs('mcws-gen-fill').style.width = pct + '%';
          qs('mcws-gen-label').textContent = (p.message || 'Rendering photo to 3D spec…') + ` ${pct}%`;
          if (state.steps[0]) state.steps[0].status = 'running';
        } else if (p.phase === 'researching') {
          setPanelDotPhase('searching');
          const pct = Math.max(12, Math.min(34, Number(p.sent) || 20));
          qs('mcws-gen-fill').style.width = pct + '%';
          qs('mcws-gen-label').textContent = `Searching web guides & photos… ${pct}%`;
          if (state.steps[0]) state.steps[0].status = 'running';
        } else if (p.phase === 'generating') {
          setPanelDotPhase('loading');
          const pct = Math.max(25, Math.min(95, Number(p.sent) || 48));
          qs('mcws-gen-fill').style.width = pct + '%';
          qs('mcws-gen-label').textContent = (p.message || 'Designing 3D Minecraft blueprint…') + ` ${pct}%`;
          if (state.steps[0]) state.steps[0].status = 'done';
          if (state.steps[1]) state.steps[1].status = 'running';
        } else if (p.phase === 'done') {
          if (p.message && !state.summary) state.summary = p.message;
          state.steps.forEach((s) => { s.status = 'done'; });
          setPanelDotPhase('done');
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

  function renderGuidedSetup(el, { edition, version, detectedVersion, latestRelease, port, lanIp, paired, onVersionChange, onLaunch, onRefreshPair, onCopyCmd, onDone, onBack }) {
    const isJava = edition === 'java';
    const host = edition === 'pocket' ? (lanIp || '127.0.0.1') : '127.0.0.1';
    const p = port || 19131;
    const cmds = [`/connect ${host}:${p}`, `/wsserver ${host}:${p}`, ...(host !== '127.0.0.1' ? [`/connect 127.0.0.1:${p}`] : [])];
    const detVer = String(detectedVersion || '').trim();
    const latVer = String(latestRelease || detVer || '26.4').trim();
    const topLabelVer = latVer || '26.4';
    const dynVersions = VERSIONS.map((v) => (
      v.id === 'auto'
        ? { id: 'auto', label: detVer ? `Automatic (Detected: ${detVer})` : `Automatic (Auto-Detect · Latest ${topLabelVer})` }
        : v
    ));
    if (detVer && !dynVersions.some((v) => v.id === detVer)) {
      dynVersions.splice(1, 0, { id: detVer, label: `${detVer} (Installed / Detected)` });
    }
    if (latVer && !dynVersions.some((v) => v.id === latVer)) {
      dynVersions.splice(1, 0, { id: latVer, label: `${latVer} (Latest Mojang Release)` });
    }
    const verOpts = dynVersions.map((v) => `<option value="${v.id}"${v.id === version ? ' selected' : ''}>${v.label}</option>`).join('');

    el.innerHTML = `
      <div class="mc-setup-card mc-slide-in-fade">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;">
          <div>
            <div class="mc-pixel-title" style="font-size:12.5px;color:#bef264;">Setup · ${isJava ? 'Minecraft Java Edition' : (edition === 'pocket' ? 'Minecraft Pocket Edition' : 'Minecraft Bedrock Edition')}</div>
            <div style="font-size:12px;color:#94a3b8;margin-top:4px;">Automatic detection &amp; 3-step setup supporting Beta 1.0 through ${topLabelVer}+${detVer ? ` (Detected: <strong style="color:#e2e8f0;">${detVer}</strong>)` : ''}.</div>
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

  function getModelRankStats(m) {
    const id = String((m && m.id) || '').toLowerCase();
    const spd = String((m && m.speed) || '').toLowerCase();
    const isStrong = spd === 'strong' || /neon|opus|sol|astra|carbon/.test(id);
    const isAdvanced = spd === 'advanced' || /helium/.test(id);
    const isFast = spd === 'fast' || /flash-?lite|haiku|luna/.test(id);
    if (isStrong) return { tierLabel: 'Flagship', building: 5, speed: 3, models3d: 5, mapBuilding: 5, quota: 5 };
    if (isAdvanced) return { tierLabel: 'Advanced', building: 5, speed: 4, models3d: 5, mapBuilding: 4, quota: 4 };
    if (isFast) return { tierLabel: 'Fast', building: 3, speed: 5, models3d: 3, mapBuilding: 3, quota: 1 };
    return { tierLabel: 'Balanced', building: 4, speed: 4, models3d: 4, mapBuilding: 4, quota: 3 };
  }

  function renderModelRankPicker(containerEl, { models, activeModel, provider, onSelectModel }) {
    if (!containerEl) return;
    const list = Array.isArray(models) && models.length ? models : [];
    const wordMap = ['', 'Bad', 'Low', 'Good', 'Great', 'Excellent'];
    const provInfo = providerBadgeInfo(provider);
    let previewId = (list.find((m) => m.id === activeModel) || list[0] || {}).id || '';

    const draw = () => {
      const selModel = list.find((m) => m.id === previewId) || list[0] || { id: '', label: 'Select model' };
      const st = getModelRankStats(selModel);
      const modelProv = /claude/i.test(selModel.id) ? 'anthropic' : (/gpt|luna|terra|sol/i.test(selModel.id) ? 'openai' : (/gemini|hydrogen|helium|neon/.test(selModel.id) ? 'gemini' : provider));
      const badge = providerBadgeInfo(modelProv);

      const renderRow = (label, val, isQuota) => {
        const score = Math.max(1, Math.min(5, Number(val) || 1));
        const word = isQuota ? (score <= 1 ? 'Very Low' : (score <= 2 ? 'Low' : (score === 3 ? 'Medium' : (score === 4 ? 'High' : 'Very High')))) : (wordMap[score] || 'Good');
        const cls = isQuota ? (score <= 2 ? 'is-good' : (score === 3 ? 'is-mid' : 'is-high-cost')) : (score >= 4 ? 'is-good' : '');
        const dashes = [1, 2, 3, 4, 5].map((i) => `<span class="mc-rank-dash${i <= score ? ' filled ' + cls : ''}"></span>`).join('');
        return `<div class="mc-rank-row"><span class="mc-rank-row-label">${label}</span><div class="mc-rank-dashes">${dashes}</div><span class="mc-rank-word">${word}</span></div>`;
      };

      const leftHtml = list.map((m) => {
        const mst = getModelRankStats(m);
        const mp = /claude/i.test(m.id) ? 'anthropic' : (/gpt|luna|terra|sol/i.test(m.id) ? 'openai' : (/gemini|hydrogen|helium|neon/.test(m.id) ? 'gemini' : provider));
        const bi = providerBadgeInfo(mp);
        return `<button type="button" class="mc-rank-item${m.id === previewId ? ' previewing' : ''}" data-rank-id="${escHtml(m.id)}">
          <span class="mc-rank-item-left"><img src="${bi.img}" alt=""/><span style="min-width:0;"><div class="mc-rank-item-name">${escHtml(m.label || m.id)}</div><div class="mc-rank-item-sub">${mst.tierLabel}</div></span></span>
          ${m.id === activeModel ? '<span style="color:#84cc16;font-weight:800;font-size:12px;">✓</span>' : ''}
        </button>`;
      }).join('');

      containerEl.innerHTML = `
        <div class="mc-rank-grid">
          <div class="mc-rank-list">${leftHtml}</div>
          <div class="mc-rank-detail">
            <div>
              <div class="mc-rank-detail-head">
                <div style="display:flex;align-items:center;gap:7px;"><img src="${badge.img}" alt="" style="width:17px;height:17px;object-fit:contain;"/><span class="mc-rank-detail-title">${escHtml(selModel.label || selModel.id)}</span></div>
                <span class="mc-rank-detail-badge">${st.tierLabel}</span>
              </div>
              <div style="font-size:11px;color:#94a3b8;margin:4px 0 10px;">1=Bad · 2=Low · 3=Good · 4=Great · 5=Excellent</div>
              <div class="mc-rank-rows">
                ${renderRow('Building', st.building, false)}
                ${renderRow('Speed', st.speed, false)}
                ${renderRow('3D Models', st.models3d, false)}
                ${renderRow('Map Building', st.mapBuilding, false)}
                ${renderRow('Quota Usage', st.quota, true)}
              </div>
            </div>
            <div class="mc-rank-foot">
              <span style="font-size:10.5px;color:#94a3b8;">${escHtml(provInfo.name)} key</span>
              <button type="button" class="mc-rank-select-btn" id="mc-rank-commit-btn">Select Model</button>
            </div>
          </div>
        </div>`;

      containerEl.querySelectorAll('[data-rank-id]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          previewId = btn.getAttribute('data-rank-id') || '';
          draw();
        });
      });
      const commitBtn = containerEl.querySelector('#mc-rank-commit-btn');
      if (commitBtn) {
        commitBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const chosen = list.find((m) => m.id === previewId) || list[0];
          if (chosen && typeof onSelectModel === 'function') onSelectModel(chosen);
        });
      }
    };
    draw();
  }

  window.BriefMcWorkspace3D = {
    createWorkspaceEngine,
    renderModePicker,
    renderGuidedSetup,
    renderModelRankPicker
  };
})();
