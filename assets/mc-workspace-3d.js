'use strict';
/**
 * Brief Builder v2.4.2 — Mode Picker, Guided Setup & Native WebGL 3D Minecraft Workspace
 * Features:
 *  - Mode Picker: Regular Builder Chat vs 3D Minecraft Workspace
 *  - Guided Setup with Version Selector (Beta 1.0 – 26.4), Multi-Command Auto-Pair & Slide-Out Fade Animation
 *  - Procedural 16x16 Minecraft Texture Atlas + Face-Culled Opaque & Translucent WebGL Voxel Engine
 *  - Playable 3D Steve (WASD + Space Jump + E/Q Up/Down + Right-Mouse Orbit + Natural Walk Cycle)
 *  - Animated Builder Robot with Cyan Welding Laser + Overhead Progress Pill & Hover/Click Feedback Card
 *  - Seamless 1:1 Minecraft Export (exact Workspace commands -> Bedrock / Pocket / Java)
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

  function robotHeadSvg(size) {
    const s = size || 16;
    return `<svg viewBox="0 0 24 24" width="${s}" height="${s}" aria-hidden="true"><rect x="4" y="6" width="16" height="12" rx="3" fill="#2c3e50" stroke="#60a5fa" stroke-width="1.5"/><rect x="6" y="9" width="12" height="5" rx="1.5" fill="#dc2626"/><rect x="8.5" y="10.5" width="7" height="2" rx="1" fill="#fde047"/><path d="M12 2v4M8 4h8" stroke="#93c5fd" stroke-width="1.6" stroke-linecap="round"/></svg>`;
  }

  function photoSvg() {
    return `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="2"/><circle cx="7.5" cy="8.5" r="1.2" fill="currentColor" stroke="none"/><path d="M4 14l4-4 3 3 2.5-2.5L16 13" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function micSvg() {
    return `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="7.5" y="3" width="5" height="9" rx="2.5"/><path d="M4.5 10a5.5 5.5 0 0 0 11 0M10 15.5v2.5M7 18h6" stroke-linecap="round"/></svg>`;
  }

  // Procedural 16x16 Minecraft texture atlas (16 tiles per row -> 256x256 canvas)
  const TILES = [
    'stone', 'smooth_stone', 'cobblestone', 'stone_bricks', 'deepslate',
    'grass_top', 'grass_side', 'dirt', 'oak_planks', 'dark_oak_planks',
    'spruce_planks', 'oak_log', 'quartz', 'iron', 'gold', 'diamond',
    'white_concrete', 'light_gray', 'gray_concrete', 'black_concrete',
    'blue_concrete', 'cyan_concrete', 'red_concrete', 'yellow_concrete',
    'glass', 'blue_glass', 'water', 'soul_sand', 'magma',
    'redstone_block', 'redstone_lamp', 'glowstone', 'sea_lantern',
    'bricks', 'sandstone', 'bookshelf', 'chest', 'crafting',
    'furnace', 'oak_leaves', 'wool_red', 'rail', 'bedrock', 'iron_bars'
  ];
  const TILE_INDEX = Object.fromEntries(TILES.map((n, i) => [n, i]));

  function resolveBlockStyle(rawBlk) {
    const b = String(rawBlk || 'stone').toLowerCase().replace(/^minecraft:/, '');
    if (b === 'grass_block' || b === 'grass') return { top: 'grass_top', side: 'grass_side', bottom: 'dirt', alpha: 1 };
    if (b.includes('stained_glass') || b === 'tinted_glass' || b === 'glass_pane') {
      const blue = b.includes('blue') || b.includes('cyan') ? 'blue_glass' : 'glass';
      return { top: blue, side: blue, bottom: blue, alpha: 0.48 };
    }
    if (b === 'glass') return { top: 'glass', side: 'glass', bottom: 'glass', alpha: 0.42 };
    if (b.includes('water')) return { top: 'water', side: 'water', bottom: 'water', alpha: 0.62 };
    if (b.includes('quartz')) return { all: 'quartz', alpha: 1 };
    if (b.includes('iron_bars')) return { all: 'iron_bars', alpha: 0.78 };
    if (b.includes('iron')) return { all: 'iron', alpha: 1 };
    if (b.includes('gold') && !b.includes('rail')) return { all: 'gold', alpha: 1 };
    if (b.includes('diamond') || b.includes('emerald')) return { all: 'diamond', alpha: 1 };
    if (b.includes('sea_lantern')) return { all: 'sea_lantern', alpha: 1 };
    if (b.includes('glowstone') || b.includes('shroomlight') || b === 'lantern') return { all: 'glowstone', alpha: 1 };
    if (b.includes('redstone_lamp')) return { all: 'redstone_lamp', alpha: 1 };
    if (b.includes('redstone')) return { all: 'redstone_block', alpha: 1 };
    if (b.includes('soul_sand') || b.includes('soul_soil')) return { all: 'soul_sand', alpha: 1 };
    if (b.includes('magma')) return { all: 'magma', alpha: 1 };
    if (b.includes('bookshelf')) return { top: 'oak_planks', side: 'bookshelf', bottom: 'oak_planks', alpha: 1 };
    if (b.includes('chest')) return { all: 'chest', alpha: 1 };
    if (b.includes('crafting')) return { all: 'crafting', alpha: 1 };
    if (b.includes('furnace')) return { all: 'furnace', alpha: 1 };
    if (b.includes('leaves')) return { all: 'oak_leaves', alpha: 0.92 };
    if (b.includes('dark_oak')) return { all: 'dark_oak_planks', alpha: 1 };
    if (b.includes('spruce') || b.includes('oak_fence') || b.includes('fence_gate')) return { all: 'spruce_planks', alpha: 1 };
    if (b.includes('log') || b.includes('wood')) return { all: 'oak_log', alpha: 1 };
    if (b.includes('planks') || b.includes('stairs') || b.includes('sign')) return { all: 'oak_planks', alpha: 1 };
    if (b.includes('carpet') || b.includes('red_wool') || b.includes('bed')) return { all: 'wool_red', alpha: 1 };
    if (b.includes('light_gray')) return { all: 'light_gray', alpha: 1 };
    if (b.includes('gray')) return { all: 'gray_concrete', alpha: 1 };
    if (b.includes('white')) return { all: 'white_concrete', alpha: 1 };
    if (b.includes('black') || b.includes('obsidian')) return { all: 'black_concrete', alpha: 1 };
    if (b.includes('cyan') || b.includes('terracotta')) return { all: 'cyan_concrete', alpha: 1 };
    if (b.includes('blue')) return { all: 'blue_concrete', alpha: 1 };
    if (b.includes('yellow')) return { all: 'yellow_concrete', alpha: 1 };
    if (b.includes('red')) return { all: 'red_concrete', alpha: 1 };
    if (b.includes('brick') && !b.includes('stone')) return { all: 'bricks', alpha: 1 };
    if (b.includes('stone_brick') || b.includes('stonebrick')) return { all: 'stone_bricks', alpha: 1 };
    if (b.includes('deepslate')) return { all: 'deepslate', alpha: 1 };
    if (b.includes('cobble')) return { all: 'cobblestone', alpha: 1 };
    if (b.includes('smooth_stone') || b.includes('andesite') || b.includes('slab')) return { all: 'smooth_stone', alpha: 1 };
    if (b.includes('sand')) return { all: 'sandstone', alpha: 1 };
    if (b.includes('dirt')) return { all: 'dirt', alpha: 1 };
    if (b.includes('rail')) return { all: 'rail', alpha: 1 };
    if (b.includes('bedrock')) return { all: 'bedrock', alpha: 1 };
    return { all: 'stone', alpha: 1 };
  }

  function createBlockAtlasCanvas() {
    const cvs = document.createElement('canvas');
    cvs.width = 256;
    cvs.height = 256;
    const ctx = cvs.getContext('2d');
    const hash = (x, y, s) => (((Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453) % 1) + 1) % 1;

    const fillNoiseTile = (name, baseRgb, amp, cb) => {
      const idx = TILE_INDEX[name];
      const ox = (idx % 16) * 16;
      const oy = Math.floor(idx / 16) * 16;
      for (let py = 0; py < 16; py++) {
        for (let px = 0; px < 16; px++) {
          const n = (hash(px, py, idx + 1) - 0.5) * amp;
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

    fillNoiseTile('stone', [132, 134, 138], 26);
    fillNoiseTile('smooth_stone', [156, 158, 162], 14, (x, y) => (x === 0 || y === 0 || x === 15 || y === 15) ? [120, 122, 126] : null);
    fillNoiseTile('cobblestone', [118, 120, 122], 36, (x, y) => (y % 5 === 0 || x % 6 === 0) ? [84, 86, 88] : null);
    fillNoiseTile('stone_bricks', [124, 126, 130], 18, (x, y) => (y % 4 === 0 || (Math.floor(y / 4) % 2 ? x === 8 : x === 0)) ? [82, 84, 88] : null);
    fillNoiseTile('deepslate', [72, 74, 82], 20, (x, y) => (y % 4 === 0) ? [52, 54, 60] : null);
    fillNoiseTile('grass_top', [98, 168, 62], 24);
    fillNoiseTile('grass_side', [134, 96, 67], 22, (x, y) => y < (4 + (x % 3 === 0 ? 1 : 0)) ? [96, 166, 60] : null);
    fillNoiseTile('dirt', [134, 96, 67], 26);
    fillNoiseTile('oak_planks', [162, 130, 78], 18, (x, y) => (y % 4 === 0) ? [122, 92, 52] : null);
    fillNoiseTile('dark_oak_planks', [68, 44, 24], 14, (x, y) => (y % 4 === 0) ? [46, 28, 14] : null);
    fillNoiseTile('spruce_planks', [112, 82, 48], 16, (x, y) => (y % 4 === 0) ? [84, 58, 34] : null);
    fillNoiseTile('oak_log', [104, 82, 48], 20, (x) => (x % 3 === 0) ? [78, 60, 34] : null);
    fillNoiseTile('quartz', [236, 232, 224], 10);
    fillNoiseTile('iron', [218, 222, 228], 10, (x, y) => (x === 0 || y === 0 || x === 15 || y === 15) ? [178, 184, 192] : null);
    fillNoiseTile('gold', [246, 206, 62], 22, (x, y) => (x === 0 || y === 0) ? [200, 152, 24] : null);
    fillNoiseTile('diamond', [96, 228, 220], 24);
    fillNoiseTile('white_concrete', [214, 218, 224], 8);
    fillNoiseTile('light_gray', [168, 174, 182], 12);
    fillNoiseTile('gray_concrete', [76, 80, 88], 12);
    fillNoiseTile('black_concrete', [28, 30, 36], 10);
    fillNoiseTile('blue_concrete', [54, 102, 196], 14);
    fillNoiseTile('cyan_concrete', [42, 142, 168], 14);
    fillNoiseTile('red_concrete', [176, 46, 42], 14);
    fillNoiseTile('yellow_concrete', [234, 196, 48], 14);
    fillNoiseTile('glass', [208, 236, 250, 105], 8, (x, y) => (x === 0 || y === 0 || x === 15 || y === 15 || (x + y === 6)) ? [242, 250, 255, 210] : null);
    fillNoiseTile('blue_glass', [92, 176, 244, 145], 12, (x, y) => (x === 0 || y === 0 || x === 15 || y === 15 || (x + y === 7)) ? [190, 232, 255, 220] : null);
    fillNoiseTile('water', [48, 118, 224, 165], 24);
    fillNoiseTile('soul_sand', [86, 66, 52], 22);
    fillNoiseTile('magma', [118, 36, 18], 26, (x, y) => ((x + y) % 5 === 0) ? [248, 148, 32] : null);
    fillNoiseTile('redstone_block', [182, 26, 22], 24);
    fillNoiseTile('redstone_lamp', [238, 188, 96], 18, (x, y) => (x === 0 || y === 0 || x === 15 || y === 15) ? [126, 78, 36] : null);
    fillNoiseTile('glowstone', [248, 214, 108], 28);
    fillNoiseTile('sea_lantern', [182, 236, 228], 18, (x, y) => (x < 2 || y < 2 || x > 13 || y > 13) ? [128, 198, 192] : null);
    fillNoiseTile('bricks', [156, 74, 60], 22, (x, y) => (y % 4 === 0 || (Math.floor(y / 4) % 2 ? x === 8 : x === 0)) ? [198, 192, 182] : null);
    fillNoiseTile('sandstone', [224, 210, 158], 16);
    fillNoiseTile('bookshelf', [156, 122, 74], 12, (x, y) => (y >= 2 && y <= 6 || y >= 9 && y <= 13) ? (x % 3 === 0 ? [184, 54, 48] : (x % 3 === 1 ? [54, 124, 178] : [76, 152, 82])) : null);
    fillNoiseTile('chest', [168, 118, 52], 14, (x, y) => (y === 6 || (y >= 5 && y <= 8 && x >= 6 && x <= 9)) ? [44, 34, 24] : null);
    fillNoiseTile('crafting', [154, 114, 68], 14, (x, y) => (x % 4 === 0 || y % 4 === 0) ? [88, 62, 34] : null);
    fillNoiseTile('furnace', [122, 124, 128], 18, (x, y) => (x >= 4 && x <= 11 && y >= 8 && y <= 13) ? [42, 36, 36] : null);
    fillNoiseTile('oak_leaves', [76, 148, 54], 32);
    fillNoiseTile('wool_red', [176, 44, 42], 16);
    fillNoiseTile('rail', [122, 92, 52], 12, (x, y) => (x === 3 || x === 12) ? [220, 178, 48] : null);
    fillNoiseTile('bedrock', [64, 64, 68], 42);
    fillNoiseTile('iron_bars', [120, 128, 138, 190], 10, (x) => (x % 4 !== 0 && x % 4 !== 3) ? [0, 0, 0, 0] : null);
    return cvs;
  }

  // Minimal Mat4 helpers (column-major Float32Array)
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

  function buildFaceCulledBuffers(gl, voxelPayload, revealedCount) {
    const opaquePos = [], opaqueUv = [], opaqueCol = [];
    const transPos = [], transUv = [], transCol = [];
    if (!voxelPayload || !Array.isArray(voxelPayload.data) || !voxelPayload.data.length) {
      return { opaque: null, trans: null, opaqueCount: 0, transCount: 0, center: [0, 0, 0] };
    }
    const palette = voxelPayload.palette || [];
    const limit = Math.min(voxelPayload.data.length, revealedCount);
    const map = new Map();
    for (let i = 0; i < limit; i++) {
      const [x, y, z, pIdx] = voxelPayload.data[i];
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
    const latest = voxelPayload.data[Math.max(0, limit - 1)];
    return {
      opaque: mkBuf(opaquePos, opaqueUv, opaqueCol),
      trans: mkBuf(transPos, transUv, transCol),
      latestTarget: latest ? [latest[0] + 0.5, latest[1] + 0.5, latest[2] + 0.5] : [8, 2, 0]
    };
  }

  function createColoredBoxGeom() {
    const pos = [];
    const nrm = [];
    const faces = [
      [[0, 1, 0], [[-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5]]],
      [[0, -1, 0], [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]]],
      [[0, 0, 1], [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]]],
      [[0, 0, -1], [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]]],
      [[1, 0, 0], [[0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5]]],
      [[-1, 0, 0], [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5]]]
    ];
    for (const [n, q] of faces) {
      pos.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]);
      for (let i = 0; i < 6; i++) nrm.push(...n);
    }
    return { pos: new Float32Array(pos), nrm: new Float32Array(nrm) };
  }

  function createWorkspaceEngine(hostEl, deps) {
    const {
      mcApi, api, getProvider, getModel, getEffort, getModelLabel, getUsagePct,
      onClose, onSwitchChat, openModelsPopover, syncUsageRing, showToast, openLightbox,
      getAttachmentImageSrc, fileLogoForPath, techLogoSvg, formatBytes, pickFiles,
      startMic, getEdition, getVersion
    } = deps;

    hostEl.innerHTML = `
      <div class="mcws-root">
        <canvas class="mcws-canvas" id="mcws-gl-canvas"></canvas>
        <div class="mcws-hint-pill">WASD Move · Space Jump · E/Q Fly · Right-Drag Orbit · Wheel Zoom</div>
        <div class="mcws-topbar">
          <button class="mcws-usage-pill" id="mcws-usage-btn" type="button" title="Usage limit">
            <svg viewBox="0 0 36 36" width="28" height="28"><circle cx="18" cy="18" r="14" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="3"></circle><circle id="mcws-usage-fill" cx="18" cy="18" r="14" fill="none" stroke="#22c55e" stroke-width="3" stroke-dasharray="87.96" stroke-dashoffset="87.96" transform="rotate(-90 18 18)"></circle></svg>
            <span class="mcws-usage-text" id="mcws-usage-text">0%</span>
          </button>
          <button class="mcws-top-btn is-export" id="mcws-export-btn" type="button" title="Export exact 3D Workspace build into Minecraft">${mcGrassSvg(15)}<span>Export</span></button>
          <button class="mcws-top-btn" id="mcws-chat-mode-btn" type="button" title="Switch to Regular Builder Chat">Chat</button>
          <button class="mcws-top-btn" id="mcws-close-btn" type="button" aria-label="Close Workspace">✕</button>
        </div>

        <div class="mcws-robot-pill" id="mcws-robot-pill" style="display:none;">
          <div class="mcws-robot-pill-row">${robotHeadSvg(15)}<span id="mcws-robot-pill-label">Thinking</span></div>
          <div class="mcws-robot-bar"><div class="mcws-robot-bar-fill" id="mcws-robot-pill-fill"></div></div>
        </div>

        <div class="mcws-robot-card" id="mcws-robot-card">
          <div class="mcws-robot-card-head">
            <span id="mcws-robot-card-title" style="display:inline-flex;align-items:center;gap:6px;">${robotHeadSvg(16)}<span>Brief Builder Robot</span></span>
            <button class="mcws-robot-close" id="mcws-robot-close-btn" type="button" aria-label="Close Robot Card">✕</button>
          </div>
          <div class="mcws-robot-card-desc" id="mcws-robot-card-desc">Ready in Workspace. Describe any structure, redstone contraption, or landmark and I will build it here in 3D before you export to Minecraft.</div>
          <div class="mcws-robot-bar" style="width:100%;"><div class="mcws-robot-bar-fill" id="mcws-robot-card-fill"></div></div>
          <div class="mcws-robot-actions">
            <button class="mcws-robot-btn" id="mcws-ask-robot-btn" type="button">Ask Robot…</button>
            <button class="mcws-robot-btn" id="mcws-feedback-toggle-btn" type="button">Give feedback as you wait ›</button>
          </div>
          <div class="mcws-feedback-row" id="mcws-feedback-row">
            <input class="mcws-feedback-input" id="mcws-feedback-input" type="text" placeholder="Tell robot what to adjust or replace…"/>
            <button class="mcws-q-btn is-yes" id="mcws-feedback-send-btn" type="button">Apply</button>
          </div>
        </div>

        <div class="mcws-touch-pad" id="mcws-touch-pad">
          <button class="mcws-touch-btn" data-key="q" type="button">↓</button>
          <button class="mcws-touch-btn" data-key="w" type="button">▲</button>
          <button class="mcws-touch-btn" data-key="e" type="button">↑</button>
          <button class="mcws-touch-btn" data-key="a" type="button">◀</button>
          <button class="mcws-touch-btn" data-key="s" type="button">▼</button>
          <button class="mcws-touch-btn" data-key="d" type="button">▶</button>
          <button class="mcws-touch-btn" data-key=" " type="button" style="grid-column:span 3;">Jump</button>
        </div>

        <div class="mcws-loader-overlay" id="mcws-loader-overlay">
          <div class="mcws-orbit-stage">
            <div class="mcws-orbit-ring"><span class="mcws-orbit-dot d1"></span><span class="mcws-orbit-dot d2"></span><span class="mcws-orbit-dot d3"></span></div>
            <img class="mcws-orbit-logo" id="mcws-loader-logo" src="assets/gemini-logo.png" alt="AI"/>
          </div>
          <div style="font-size:13px;font-weight:600;" id="mcws-loader-text">Loading 3D Minecraft Workspace…</div>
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
          <div class="mcws-history-drawer" id="mcws-history-drawer"></div>
          <div class="mcws-top-floating-row">
            <button class="mcws-provider-badge" id="mcws-question-chip" type="button" style="display:none;">
              <img id="mcws-q-logo" src="assets/gemini-logo.png" alt="AI"/>
              <span>1 question to answer</span>
            </button>
            <button class="mcws-provider-badge" id="mcws-history-btn" type="button" title="View Brief build log">
              <img id="mcws-brand-logo" src="assets/gemini-logo.png" alt="Brief"/>
              <span id="mcws-brand-name">Brief</span>
              <span id="mcws-history-arrow">▲</span>
            </button>
          </div>
          <div class="mcws-load-bar" id="mcws-load-bar"><div class="mcws-load-bar-fill" id="mcws-load-bar-fill"></div></div>
          <div class="mcws-export-bar" id="mcws-export-bar">
            <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;font-weight:700;">
              <span id="mcws-export-label">Exporting exact blocks into Minecraft…</span>
              <span id="mcws-export-pct">0%</span>
            </div>
            <div class="mcws-robot-bar" style="width:100%;height:7px;"><div class="mcws-robot-bar-fill" id="mcws-export-fill"></div></div>
          </div>
          <div class="mcws-composer-card" id="mcws-composer-card">
            <div class="mc-attachments-strip" id="mcws-attachments-strip" style="display:none;"></div>
            <textarea class="mcws-composer-input" id="mcws-prompt-input" rows="1" placeholder="Ask or change anything in your 3D Workspace…"></textarea>
            <div class="mcws-composer-row">
              <div class="mcws-composer-left">
                <button class="mcws-icon-btn" id="mcws-photo-btn" type="button" title="Attach Photo or File">${photoSvg()}</button>
                <button class="mcws-top-btn" id="mcws-regen-btn" type="button" style="display:none;padding:4px 9px;font-size:11px;" title="Replace & regenerate current build">↻ Regenerate</button>
              </div>
              <div class="mcws-composer-right">
                <button class="mc-model-pill" id="mcws-model-btn" type="button" style="padding:4px 10px;font-size:11.5px;">${mcGrassSvg(13)}<span id="mcws-model-label">Gemini 3.5 Flash-Lite · Light</span></button>
                <button class="mcws-icon-btn" id="mcws-mic-btn" type="button" title="Voice Mic">${micSvg()}</button>
                <button class="mcws-send-btn" id="mcws-send-btn" type="button" title="Build in 3D Workspace">↑</button>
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
      revealed: 0,
      history: [],
      building: false,
      robotState: 'idle',
      robotStatusText: 'Ready',
      robotProgress: 0,
      robotCardPinned: false,
      pendingQuestion: null,
      steve: { x: 0, y: 0.01, z: 6, vy: 0, yaw: 0, pitch: 0.28, camDist: 10.5, camYaw: -0.68, walkPhase: 0, onGround: true, speed: 0 },
      robot: { x: 4, y: 1.0, z: 0, yaw: -0.5, phase: 0, target: [8, 2, 0] },
      keys: Object.create(null),
      voxelBuffers: null,
      solidSet: new Set()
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
          im.src = src;
          im.alt = att.name || 'photo';
          im.addEventListener('click', () => { if (openLightbox) openLightbox(src, att.name || 'Photo'); });
          const rm = document.createElement('button');
          rm.type = 'button'; rm.className = 'attach-photo-remove'; rm.textContent = '✕';
          rm.addEventListener('click', (e) => { e.stopPropagation(); state.attachments.splice(idx, 1); renderWsAttachments(); });
          card.appendChild(im); card.appendChild(rm); strip.appendChild(card);
        } else {
          const chip = document.createElement('div');
          chip.className = 'attach-chip';
          const logo = fileLogoForPath(att.path || att.name || '');
          chip.innerHTML = '<span class="chip-icon">' + techLogoSvg(logo.kind, 14) + '</span><span class="chip-name">' + (att.name || 'File') + '</span>';
          const rm = document.createElement('button');
          rm.type = 'button'; rm.className = 'chip-remove'; rm.textContent = '✕';
          rm.addEventListener('click', () => { state.attachments.splice(idx, 1); renderWsAttachments(); });
          chip.appendChild(rm); strip.appendChild(chip);
        }
      });
    }

    function renderHistoryDrawer() {
      const dr = qs('mcws-history-drawer');
      dr.innerHTML = '';
      if (!state.history.length) {
        dr.innerHTML = '<div style="opacity:0.7;">No Workspace builds yet. Ask Brief to generate a 3D build!</div>';
        return;
      }
      state.history.slice().reverse().forEach((item) => {
        const row = document.createElement('div');
        row.className = 'mcws-hist-item';
        const txt = document.createElement('div');
        txt.innerHTML = '<b>' + String(item.prompt).slice(0, 64) + '</b><div style="opacity:0.7;font-size:10.5px;">' + item.count + ' commands · ' + item.model + '</div>';
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'mcws-q-btn'; btn.textContent = 'Regenerate';
        btn.addEventListener('click', () => { runPreview(item.prompt, ''); });
        row.appendChild(txt); row.appendChild(btn); dr.appendChild(row);
      });
    }

    // Initialize WebGL shaders & buffers
    let progTex, progBox, atlasTex, boxVbo, groundBuf;
    function initGl() {
      if (!gl) return;
      const vsTex = `attribute vec3 aPos; attribute vec2 aUv; attribute vec4 aCol; uniform mat4 uMvp; varying vec2 vUv; varying vec4 vCol; void main(){ gl_Position = uMvp * vec4(aPos,1.0); vUv = aUv; vCol = aCol; }`;
      const fsTex = `precision mediump float; uniform sampler2D uTex; varying vec2 vUv; varying vec4 vCol; void main(){ vec4 t = texture2D(uTex, vUv); if (t.a * vCol.a < 0.08) discard; gl_FragColor = vec4(t.rgb * vCol.rgb, t.a * vCol.a); }`;
      const vsBox = `attribute vec3 aPos; attribute vec3 aNrm; uniform mat4 uMvp; uniform vec4 uTint; varying vec3 vNrm; uniform mat4 uModel; void main(){ gl_Position = uMvp * vec4(aPos,1.0); vNrm = (uModel * vec4(aNrm, 0.0)).xyz; }`;
      const fsBox = `precision mediump float; uniform vec4 uTint; varying vec3 vNrm; void main(){ float l = 0.65 + 0.35 * clamp(dot(normalize(vNrm), normalize(vec3(0.4,0.85,0.3))), 0.0, 1.0); gl_FragColor = vec4(uTint.rgb * l, uTint.a); }`;
      const compile = (vs, fs) => {
        const s1 = gl.createShader(gl.VERTEX_SHADER); gl.shaderSource(s1, vs); gl.compileShader(s1);
        const s2 = gl.createShader(gl.FRAGMENT_SHADER); gl.shaderSource(s2, fs); gl.compileShader(s2);
        const p = gl.createProgram(); gl.attachShader(p, s1); gl.attachShader(p, s2); gl.linkProgram(p);
        return p;
      };
      progTex = compile(vsTex, fsTex);
      progBox = compile(vsBox, fsBox);
      atlasTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, atlasTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, createBlockAtlasCanvas());
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

      const boxGeom = createColoredBoxGeom();
      boxVbo = { pb: gl.createBuffer(), nb: gl.createBuffer() };
      gl.bindBuffer(gl.ARRAY_BUFFER, boxVbo.pb); gl.bufferData(gl.ARRAY_BUFFER, boxGeom.pos, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, boxVbo.nb); gl.bufferData(gl.ARRAY_BUFFER, boxGeom.nrm, gl.STATIC_DRAW);

      // Tiled gray architectural grid baseplate (-90..90)
      const gp = [], gu = [], gc = [];
      const stoneIdx = TILE_INDEX.smooth_stone;
      const u0 = (stoneIdx % 16) / 16 + 0.001, v0t = Math.floor(stoneIdx / 16) / 16 + 0.001;
      const u1 = u0 + 1 / 16 - 0.002, v1t = v0t + 1 / 16 - 0.002;
      for (let gx = -48; gx < 48; gx += 2) {
        for (let gz = -48; gz < 48; gz += 2) {
          gp.push(gx, 0, gz + 2, gx + 2, 0, gz + 2, gx + 2, 0, gz, gx, 0, gz + 2, gx + 2, 0, gz, gx, 0, gz);
          gu.push(u0, v1t, u1, v1t, u1, v0t, u0, v1t, u1, v0t, u0, v0t);
          const sh = ((gx + gz) & 2) ? 0.94 : 0.88;
          for (let k = 0; k < 6; k++) gc.push(sh, sh, sh, 1.0);
        }
      }
      groundBuf = { pb: gl.createBuffer(), ub: gl.createBuffer(), cb: gl.createBuffer(), count: gp.length / 3 };
      gl.bindBuffer(gl.ARRAY_BUFFER, groundBuf.pb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(gp), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, groundBuf.ub); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(gu), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, groundBuf.cb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(gc), gl.STATIC_DRAW);
    }

    function modelMat(tx, ty, tz, rx, ry, sx, sy, sz) {
      const cy = Math.cos(ry), syaw = Math.sin(ry);
      const cx = Math.cos(rx), sxp = Math.sin(rx);
      // Scale -> RotateX -> RotateY -> Translate
      return new Float32Array([
        cy * sx, 0, -syaw * sx, 0,
        syaw * sxp * sy, cx * sy, cy * sxp * sy, 0,
        syaw * cx * sz, -sxp * sz, cy * cx * sz, 0,
        tx, ty, tz, 1
      ]);
    }

    function drawBoxPart(vp, tx, ty, tz, rx, ry, sx, sy, sz, rgba) {
      const mm = modelMat(tx, ty, tz, rx, ry, sx, sy, sz);
      const mvp = mat4Mul(vp, mm);
      gl.uniformMatrix4fv(gl.getUniformLocation(progBox, 'uMvp'), false, mvp);
      gl.uniformMatrix4fv(gl.getUniformLocation(progBox, 'uModel'), false, mm);
      gl.uniform4fv(gl.getUniformLocation(progBox, 'uTint'), rgba);
      gl.drawArrays(gl.TRIANGLES, 0, 36);
    }

    function renderSteveAndRobot(vp, nowSec) {
      gl.useProgram(progBox);
      const ap = gl.getAttribLocation(progBox, 'aPos');
      const an = gl.getAttribLocation(progBox, 'aNrm');
      gl.bindBuffer(gl.ARRAY_BUFFER, boxVbo.pb); gl.enableVertexAttribArray(ap); gl.vertexAttribPointer(ap, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, boxVbo.nb); gl.enableVertexAttribArray(an); gl.vertexAttribPointer(an, 3, gl.FLOAT, false, 0, 0);

      // Draw Steve (accurate proportions + damped natural opposite-phase walk)
      const st = state.steve;
      const swing = Math.sin(st.walkPhase) * 0.58 * st.speed;
      const sy = st.y;
      drawBoxPart(vp, st.x - Math.cos(st.yaw) * 0.12, sy + 0.36, st.z + Math.sin(st.yaw) * 0.12, swing, st.yaw, 0.24, 0.72, 0.24, [0.22, 0.24, 0.62, 1]);
      drawBoxPart(vp, st.x + Math.cos(st.yaw) * 0.12, sy + 0.36, st.z - Math.sin(st.yaw) * 0.12, -swing, st.yaw, 0.24, 0.72, 0.24, [0.22, 0.24, 0.62, 1]);
      drawBoxPart(vp, st.x, sy + 1.08, st.z, 0, st.yaw, 0.48, 0.72, 0.25, [0.06, 0.62, 0.68, 1]);
      drawBoxPart(vp, st.x - Math.cos(st.yaw) * 0.36, sy + 1.08, st.z + Math.sin(st.yaw) * 0.36, -swing * 0.85, st.yaw, 0.22, 0.68, 0.22, [0.76, 0.56, 0.44, 1]);
      drawBoxPart(vp, st.x + Math.cos(st.yaw) * 0.36, sy + 1.08, st.z - Math.sin(st.yaw) * 0.36, swing * 0.85, st.yaw, 0.22, 0.68, 0.22, [0.76, 0.56, 0.44, 1]);
      drawBoxPart(vp, st.x, sy + 1.68, st.z, 0, st.yaw, 0.48, 0.48, 0.48, [0.78, 0.58, 0.45, 1]);
      drawBoxPart(vp, st.x, sy + 1.88, st.z, 0, st.yaw, 0.50, 0.12, 0.50, [0.26, 0.16, 0.10, 1]);

      // Draw Builder Robot (silver helmet, red welding visor, yellow chest, orange welding gun)
      const rb = state.robot;
      const rSwing = Math.sin(rb.phase) * (state.building ? 0.38 : 0.08);
      const bob = Math.sin(nowSec * 2.4) * 0.08;
      const ry = rb.y + bob;
      drawBoxPart(vp, rb.x - Math.cos(rb.yaw) * 0.16, ry + 0.38, rb.z + Math.sin(rb.yaw) * 0.16, rSwing, rb.yaw, 0.28, 0.76, 0.28, [0.18, 0.22, 0.29, 1]);
      drawBoxPart(vp, rb.x + Math.cos(rb.yaw) * 0.16, ry + 0.38, rb.z - Math.sin(rb.yaw) * 0.16, -rSwing, rb.yaw, 0.28, 0.76, 0.28, [0.18, 0.22, 0.29, 1]);
      drawBoxPart(vp, rb.x, ry + 1.15, rb.z, 0, rb.yaw, 0.58, 0.76, 0.32, [0.92, 0.80, 0.24, 1]);
      drawBoxPart(vp, rb.x - Math.cos(rb.yaw) * 0.42, ry + 1.15, rb.z + Math.sin(rb.yaw) * 0.42, -rSwing, rb.yaw, 0.24, 0.70, 0.24, [0.16, 0.20, 0.26, 1]);
      const armPitch = state.building ? -0.95 : rSwing;
      drawBoxPart(vp, rb.x + Math.cos(rb.yaw) * 0.42, ry + 1.18, rb.z - Math.sin(rb.yaw) * 0.42, armPitch, rb.yaw, 0.24, 0.70, 0.24, [0.16, 0.20, 0.26, 1]);
      drawBoxPart(vp, rb.x, ry + 1.78, rb.z, 0, rb.yaw, 0.54, 0.50, 0.50, [0.76, 0.80, 0.86, 1]);
      drawBoxPart(vp, rb.x + Math.sin(rb.yaw) * 0.26, ry + 1.78, rb.z + Math.cos(rb.yaw) * 0.26, 0, rb.yaw, 0.56, 0.24, 0.10, [0.80, 0.14, 0.14, 1]);
      drawBoxPart(vp, rb.x + Math.sin(rb.yaw) * 0.31, ry + 1.78, rb.z + Math.cos(rb.yaw) * 0.31, 0, rb.yaw, 0.32, 0.08, 0.04, [0.98, 0.88, 0.22, 1]);

      // Welding gun & cyan laser beam while building blocks
      const gx = rb.x + Math.cos(rb.yaw) * 0.42 + Math.sin(rb.yaw) * 0.45;
      const gy = ry + 1.28;
      const gz = rb.z - Math.sin(rb.yaw) * 0.42 + Math.cos(rb.yaw) * 0.45;
      drawBoxPart(vp, gx, gy, gz, 0, rb.yaw, 0.16, 0.16, 0.36, [0.95, 0.48, 0.12, 1]);
      if (state.building && rb.target) {
        const dx = rb.target[0] - gx, dy = rb.target[1] - gy, dz = rb.target[2] - gz;
        const dist = Math.hypot(dx, dy, dz);
        if (dist > 0.2) {
          const lyaw = Math.atan2(dx, dz);
          const lpitch = -Math.atan2(dy, Math.hypot(dx, dz));
          drawBoxPart(vp, gx + dx * 0.5, gy + dy * 0.5, gz + dz * 0.5, lpitch, lyaw, 0.09, 0.09, dist, [0.45, 0.92, 1.0, 0.88]);
        }
      }

      // Drifting Minecraft clouds
      for (let c = 0; c < 6; c++) {
        const cx = ((c * 24 + nowSec * 0.7) % 120) - 60;
        const cz = -32 + c * 13;
        drawBoxPart(vp, cx, 42 + (c % 2) * 3, cz, 0, 0, 12, 1.8, 7, [0.97, 0.98, 1.0, 0.88]);
      }
    }

    function projectRobotUi(vp, cssW, cssH) {
      const rb = state.robot;
      const p = [rb.x, rb.y + 2.45, rb.z, 1.0];
      const cx = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12];
      const cy = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13];
      const cw = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
      const pill = qs('mcws-robot-pill');
      const card = qs('mcws-robot-card');
      if (cw <= 0.1) { pill.style.display = 'none'; return; }
      const sx = Math.max(80, Math.min(cssW - 80, ((cx / cw) * 0.5 + 0.5) * cssW));
      const sy = Math.max(64, Math.min(cssH - 140, (0.5 - (cy / cw) * 0.5) * cssH));
      pill.style.display = state.robotCardPinned ? 'none' : 'inline-flex';
      pill.style.left = sx + 'px';
      pill.style.top = sy + 'px';
      card.style.left = Math.max(150, Math.min(cssW - 150, sx)) + 'px';
      card.style.top = Math.max(190, sy) + 'px';
    }

    function stepFrame(ts) {
      if (!state.running) return;
      const nowSec = ts * 0.001;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = Math.max(320, canvas.clientWidth || 960);
      const cssH = Math.max(240, canvas.clientHeight || 560);
      if (canvas.width !== cssW * dpr || canvas.height !== cssH * dpr) {
        canvas.width = cssW * dpr;
        canvas.height = cssH * dpr;
      }

      // Update Steve WASD + Jump + Fly + Collision
      const st = state.steve;
      let mx = 0, mz = 0;
      if (state.keys.w) { mx -= Math.sin(st.camYaw); mz -= Math.cos(st.camYaw); }
      if (state.keys.s) { mx += Math.sin(st.camYaw); mz += Math.cos(st.camYaw); }
      if (state.keys.a) { mx -= Math.cos(st.camYaw); mz += Math.sin(st.camYaw); }
      if (state.keys.d) { mx += Math.cos(st.camYaw); mz -= Math.sin(st.camYaw); }
      const mLen = Math.hypot(mx, mz);
      if (mLen > 0.01) {
        mx /= mLen; mz /= mLen;
        const speedPerFrame = 0.14;
        const nx = st.x + mx * speedPerFrame;
        const nz = st.z + mz * speedPerFrame;
        if (!state.solidSet.has(`${Math.floor(nx)},${Math.floor(st.y + 0.4)},${Math.floor(st.z)}`)) st.x = nx;
        if (!state.solidSet.has(`${Math.floor(st.x)},${Math.floor(st.y + 0.4)},${Math.floor(nz)}`)) st.z = nz;
        const targetYaw = Math.atan2(mx, mz);
        let diff = targetYaw - st.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        st.yaw += diff * 0.22;
        st.walkPhase += 0.24;
        st.speed = Math.min(1, st.speed + 0.2);
      } else {
        st.speed *= 0.72;
        if (st.speed < 0.02) st.speed = 0;
      }
      if (state.keys.e) { st.y += 0.16; st.vy = 0; }
      else if (state.keys.q) { st.y = Math.max(0.01, st.y - 0.16); st.vy = 0; }
      else {
        if (state.keys[' '] && st.onGround) { st.vy = 0.24; st.onGround = false; }
        st.vy -= 0.014;
        st.y += st.vy;
        const standing = state.solidSet.has(`${Math.floor(st.x)},${Math.floor(st.y - 0.05)},${Math.floor(st.z)}`);
        if (standing && st.vy <= 0) {
          st.y = Math.floor(st.y - 0.05) + 1.01;
          st.vy = 0;
          st.onGround = true;
        } else if (st.y <= 0.01) {
          st.y = 0.01;
          st.vy = 0;
          st.onGround = true;
        }
      }

      // Animate Robot circling/aiming laser while building blocks smoothly
      const rb = state.robot;
      if (state.voxels && state.revealed < state.voxels.data.length) {
        state.building = true;
        const batch = Math.max(12, Math.ceil(state.voxels.data.length / 75));
        state.revealed = Math.min(state.voxels.data.length, state.revealed + batch);
        state.voxelBuffers = buildFaceCulledBuffers(gl, state.voxels, state.revealed);
        if (state.voxelBuffers && state.voxelBuffers.latestTarget) rb.target = state.voxelBuffers.latestTarget;
        const pct = Math.round((state.revealed / Math.max(1, state.voxels.data.length)) * 100);
        qs('mcws-robot-pill-label').textContent = 'Building ' + pct + '%';
        qs('mcws-robot-pill-fill').style.width = pct + '%';
        qs('mcws-robot-card-fill').style.width = pct + '%';
        rb.phase += 0.18;
        const ang = nowSec * 0.55;
        rb.x += ((rb.target[0] - 8 + Math.cos(ang) * 7) - rb.x) * 0.04;
        rb.z += ((rb.target[2] + Math.sin(ang) * 7) - rb.z) * 0.04;
        rb.y += (Math.max(1.0, rb.target[1] - 2) - rb.y) * 0.04;
        rb.yaw = Math.atan2(rb.target[0] - rb.x, rb.target[2] - rb.z);
        if (state.revealed >= state.voxels.data.length) {
          state.building = false;
          qs('mcws-robot-pill-label').textContent = 'Built (' + state.commands.length + ' cmds)';
        }
      } else {
        rb.phase += 0.03;
      }

      // Render 3D scene
      if (gl) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0.54, 0.72, 0.99, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

        const eye = [
          st.x + Math.sin(st.camYaw) * Math.cos(st.pitch) * st.camDist,
          Math.max(0.8, st.y + 1.5 + Math.sin(st.pitch) * st.camDist),
          st.z + Math.cos(st.camYaw) * Math.cos(st.pitch) * st.camDist
        ];
        const proj = mat4Perspective(Math.PI / 3.2, cssW / cssH, 0.15, 280);
        const view = mat4LookAt(eye, [st.x, st.y + 1.35, st.z], [0, 1, 0]);
        const vp = mat4Mul(proj, view);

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

        drawTexChunk(groundBuf);
        if (state.voxelBuffers) {
          drawTexChunk(state.voxelBuffers.opaque);
        }
        renderSteveAndRobot(vp, nowSec);
        if (state.voxelBuffers && state.voxelBuffers.trans) {
          gl.depthMask(false);
          drawTexChunk(state.voxelBuffers.trans);
          gl.depthMask(true);
        }
        projectRobotUi(vp, cssW, cssH);
      }

      state.rafId = requestAnimationFrame(stepFrame);
    }

    async function runPreview(customPrompt, feedbackText) {
      const inp = qs('mcws-prompt-input');
      const prompt = String(customPrompt || (inp && inp.value) || '').trim();
      if (!prompt || !mcApi || !mcApi.preview) return;
      if (!customPrompt && inp) inp.value = '';
      const sentAtts = state.attachments.slice();
      state.attachments = [];
      renderWsAttachments();

      qs('mcws-load-bar').classList.add('active');
      qs('mcws-load-bar-fill').style.width = '28%';
      qs('mcws-send-btn').disabled = true;
      qs('mcws-robot-pill-label').textContent = 'Thinking…';
      qs('mcws-robot-pill-fill').style.width = '25%';
      qs('mcws-robot-card-desc').textContent = 'Researching reference guides & photos and planning exact 3D blocks for: "' + prompt.slice(0, 72) + '"…';
      qs('mcws-question-chip').style.display = 'none';
      qs('mcws-question-pop').classList.remove('open');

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
        state.voxels = res.voxels || { data: [], palette: [] };
        state.revealed = 0;
        state.solidSet = new Set();
        (state.voxels.data || []).forEach(([x, y, z]) => state.solidSet.add(`${x},${y},${z}`));
        state.history.push({ prompt, model: res.model || getModel(), count: state.commands.length });
        renderHistoryDrawer();
        qs('mcws-regen-btn').style.display = 'inline-flex';
        qs('mcws-load-bar-fill').style.width = '100%';
        qs('mcws-robot-card-desc').textContent = `Building ${state.voxels.data.length} blocks (${state.commands.length} commands) in 3D Workspace. Inspect from any angle with WASD + Right-Mouse, then click Export!`;
        if (res.question && res.question.text) {
          state.pendingQuestion = { prompt, question: res.question };
          qs('mcws-question-text').textContent = res.question.text;
          qs('mcws-question-chip').style.display = 'inline-flex';
        }
        if (syncUsageRing && res.usage) syncUsageRing(res.model, res.passes || 1);
      } catch (err) {
        showToast((err && err.message) || 'Workspace build failed', 'error');
        qs('mcws-robot-pill-label').textContent = 'Error';
        qs('mcws-robot-card-desc').textContent = (err && err.message) || 'Could not generate build.';
      } finally {
        qs('mcws-send-btn').disabled = false;
        setTimeout(() => { qs('mcws-load-bar').classList.remove('active'); }, 450);
      }
    }

    // Bind Workspace events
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
    qs('mcws-regen-btn').addEventListener('click', () => {
      const last = state.history[state.history.length - 1];
      if (last) runPreview(last.prompt, '');
    });
    qs('mcws-history-btn').addEventListener('click', () => {
      const dr = qs('mcws-history-drawer');
      const open = dr.classList.toggle('open');
      qs('mcws-history-arrow').textContent = open ? '▼' : '▲';
    });
    qs('mcws-question-chip').addEventListener('click', () => qs('mcws-question-pop').classList.toggle('open'));
    hostEl.querySelectorAll('[data-q-ans]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ans = btn.getAttribute('data-q-ans');
        qs('mcws-question-pop').classList.remove('open');
        qs('mcws-question-chip').style.display = 'none';
        if (ans === 'Yes' && state.pendingQuestion) {
          runPreview(state.pendingQuestion.prompt + ' (with full furnished interiors, lighting, stairs/elevator details)', 'Yes, add full interiors and lighting.');
        } else if (ans === 'Change of plans') {
          qs('mcws-prompt-input').focus();
          showToast('Type your new build plan below and press Send.', 'ok');
        } else {
          showToast('Keeping exact original build untouched.', 'ok');
        }
      });
    });

    const showRobotCard = () => { state.robotCardPinned = true; qs('mcws-robot-card').classList.add('open'); };
    qs('mcws-robot-pill').addEventListener('click', showRobotCard);
    qs('mcws-robot-pill').addEventListener('mouseenter', showRobotCard);
    qs('mcws-robot-close-btn').addEventListener('click', () => { state.robotCardPinned = false; qs('mcws-robot-card').classList.remove('open'); });
    qs('mcws-ask-robot-btn').addEventListener('click', () => { qs('mcws-prompt-input').focus(); });
    qs('mcws-feedback-toggle-btn').addEventListener('click', () => { qs('mcws-feedback-row').classList.toggle('open'); qs('mcws-feedback-input').focus(); });
    qs('mcws-feedback-send-btn').addEventListener('click', () => {
      const fb = qs('mcws-feedback-input').value.trim();
      if (!fb) return;
      qs('mcws-feedback-input').value = '';
      const last = state.history[state.history.length - 1];
      runPreview(last ? last.prompt : fb, fb);
    });

    // Export button: morph composer card into Export progress bar & call mcApi.exportBuild
    qs('mcws-export-btn').addEventListener('click', async () => {
      if (!state.commands.length) { showToast('Build something in Workspace first before exporting!', 'warn'); return; }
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
        qs('mcws-export-label').textContent = `Exported all ${res.executed} blocks identically into Minecraft!`;
        showToast(`Successfully added all ${res.executed} blocks into Minecraft!`, 'ok');
      } catch (err) {
        showToast((err && err.message) || 'Export failed', 'error');
      } finally {
        setTimeout(() => { eb.classList.remove('active'); qs('mcws-composer-card').style.display = 'flex'; }, 1600);
      }
    });

    // Orbit camera & WASD keyboard + touch handlers
    let orbiting = false, lx = 0, ly = 0;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 2 || e.button === 0) {
        orbiting = true; lx = e.clientX; ly = e.clientY;
        canvas.setPointerCapture(e.pointerId);
      }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!orbiting) return;
      state.steve.camYaw -= (e.clientX - lx) * 0.008;
      state.steve.pitch = Math.max(-0.2, Math.min(1.25, state.steve.pitch + (e.clientY - ly) * 0.007));
      lx = e.clientX; ly = e.clientY;
    });
    canvas.addEventListener('pointerup', () => { orbiting = false; });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      state.steve.camDist = Math.max(3.5, Math.min(36, state.steve.camDist + e.deltaY * 0.015));
    }, { passive: false });

    const onKey = (down) => (e) => {
      if (!state.running || document.activeElement === qs('mcws-prompt-input') || document.activeElement === qs('mcws-feedback-input')) return;
      const k = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', ' ', 'e', 'q'].includes(k)) {
        state.keys[k] = down;
        if (k === ' ') e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKey(true));
    window.addEventListener('keyup', onKey(false));
    hostEl.querySelectorAll('[data-key]').forEach((b) => {
      const k = b.getAttribute('data-key');
      b.addEventListener('pointerdown', () => { state.keys[k] = true; });
      b.addEventListener('pointerup', () => { state.keys[k] = false; });
      b.addEventListener('pointerleave', () => { state.keys[k] = false; });
    });

    initGl();

    return {
      start() {
        refreshBrand();
        const ov = qs('mcws-loader-overlay');
        ov.classList.add('open');
        qs('mcws-loader-text').textContent = 'Initializing 3D Minecraft Workspace…';
        setTimeout(() => { ov.classList.remove('open'); }, 650);
        if (!state.running) {
          state.running = true;
          state.rafId = requestAnimationFrame(stepFrame);
        }
      },
      stop() { state.running = false; cancelAnimationFrame(state.rafId); },
      refreshBrand,
      onProgress(p) {
        if (!p || !state.running) return;
        if (p.message) qs('mcws-robot-card-desc').textContent = p.message;
        if (p.phase === 'researching') {
          qs('mcws-robot-pill-label').textContent = 'Searching';
          qs('mcws-robot-pill-fill').style.width = (p.sent || 20) + '%';
          qs('mcws-load-bar-fill').style.width = (p.sent || 20) + '%';
        } else if (p.phase === 'generating') {
          qs('mcws-robot-pill-label').textContent = 'Thinking';
          qs('mcws-robot-pill-fill').style.width = (p.sent || 55) + '%';
          qs('mcws-load-bar-fill').style.width = (p.sent || 55) + '%';
        }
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
          <span class="mc-mode-badge">New · Interactive 3D</span>
          <div style="display:flex;align-items:center;gap:10px;">${robotHeadSvg(24)}<strong style="font-size:16px;">3D Minecraft Workspace</strong></div>
          <div style="font-size:12.5px;line-height:1.5;color:#cbd5e1;">Watch Brief's Builder Robot construct in a live 3D Minecraft world first. Walk around with Steve (WASD/Jump), inspect &amp; refine, then Export 1:1 to Minecraft!</div>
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
            <div class="mc-connect-cmd-list">${cmds.map((c) => `<button type="button" class="mc-connect-cmd-btn" data-copy-cmd="${c}">📋 ${c}</button>`).join('')}</div>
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
      b.addEventListener('click', () => onCopyCmd(b.getAttribute('data-copy-cmd')));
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
