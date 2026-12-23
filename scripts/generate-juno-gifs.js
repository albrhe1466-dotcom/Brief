'use strict';
/**
 * Zero-dependency GIF89a + LZW generator for Juno AI's pixel-art Clawd-with-headset mascots:
 *  - assets/juno-clawd-idle.gif      (breathing, glancing eyes left/right, blinking)
 *  - assets/juno-clawd-football.gif  (kicking & juggling a checkered pixel football)
 *  - assets/juno-clawd-working.gif   (typing rapidly at a glowing pixel laptop endlessly)
 */
const fs = require('fs');
const path = require('path');

const OUT_DIR = path.resolve(__dirname, '..', 'assets');
const LW = 28;
const LH = 24;
const SCALE = 4;
const W = LW * SCALE; // 112
const H = LH * SCALE; // 96

// 16-color palette (index 0 = transparent)
const PALETTE = [
  [0, 0, 0],       // 0: transparent
  [220, 107, 75],  // 1: terracotta main (#dc6b4b)
  [184, 75, 46],   // 2: terracotta shadow (#b84b2e)
  [236, 132, 100], // 3: terracotta highlight (#ec8464)
  [13, 14, 17],    // 4: black eyes / football (#0d0e11)
  [248, 250, 252], // 5: crisp white (#f8fafc)
  [42, 51, 66],    // 6: headset slate (#2a3342)
  [100, 116, 139], // 7: headset metal (#64748b)
  [10, 132, 255],  // 8: headset blue cup (#0a84ff)
  [56, 189, 248],  // 9: headset cyan glow (#38bdf8)
  [26, 34, 48],    // 10: headset inner cushion (#1a2230)
  [30, 41, 59],    // 11: laptop dark body (#1e293b)
  [148, 163, 184], // 12: laptop silver lid (#94a3b8)
  [34, 211, 238],  // 13: laptop cyan screen glow (#22d3ee)
  [251, 191, 36],  // 14: gold sparkle (#fbbf24)
  [203, 213, 225]  // 15: soft silver code / sheen (#cbd5e1)
];

function u16le(n) {
  return [n & 0xff, (n >> 8) & 0xff];
}

// GIF variable-length LZW encoder (minCodeSize = 4 for 16-color palette)
function lzwEncode(indices, minCodeSize = 4) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  let dict = new Map();

  const outBytes = [];
  let bitBuf = 0;
  let bitCount = 0;

  function writeCode(code) {
    bitBuf |= (code << bitCount);
    bitCount += codeSize;
    while (bitCount >= 8) {
      outBytes.push(bitBuf & 0xff);
      bitBuf >>= 8;
      bitCount -= 8;
    }
  }

  function resetDict() {
    dict = new Map();
    for (let i = 0; i < clearCode; i++) dict.set(String(i), i);
    codeSize = minCodeSize + 1;
    nextCode = eoiCode + 1;
  }

  resetDict();
  writeCode(clearCode);

  if (indices.length > 0) {
    let prefix = String(indices[0]);
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const combined = prefix + ',' + k;
      if (dict.has(combined)) {
        prefix = combined;
      } else {
        writeCode(dict.get(prefix));
        if (nextCode < 4096) {
          dict.set(combined, nextCode++);
          if (nextCode > (1 << codeSize) && codeSize < 12) {
            codeSize++;
          }
        } else {
          writeCode(clearCode);
          resetDict();
        }
        prefix = String(k);
      }
    }
    writeCode(dict.get(prefix));
  }

  writeCode(eoiCode);
  if (bitCount > 0) outBytes.push(bitBuf & 0xff);
  return Buffer.from(outBytes);
}

function writeSubBlocks(chunks, data) {
  let off = 0;
  while (off < data.length) {
    const len = Math.min(255, data.length - off);
    chunks.push(Buffer.from([len]));
    chunks.push(data.subarray(off, off + len));
    off += len;
  }
  chunks.push(Buffer.from([0x00]));
}

function encodeGif(frames) {
  const chunks = [];
  // Header
  chunks.push(Buffer.from('GIF89a', 'ascii'));
  // Logical Screen Descriptor (Global Color Table, 16 colors -> packed 0xF3)
  chunks.push(Buffer.from([...u16le(W), ...u16le(H), 0xf3, 0x00, 0x00]));
  // Global Color Table (16 * 3 bytes)
  const gct = [];
  for (const [r, g, b] of PALETTE) gct.push(r, g, b);
  chunks.push(Buffer.from(gct));
  // NETSCAPE2.0 Infinite Loop Application Extension
  chunks.push(Buffer.from([
    0x21, 0xff, 0x0b,
    0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
    0x03, 0x01, 0x00, 0x00, 0x00
  ]));

  for (const { grid, delayMs } of frames) {
    const delayCs = Math.max(2, Math.round(delayMs / 10));
    // Graphic Control Extension: disposal=2 (restore to bg), transparency=true, index=0
    chunks.push(Buffer.from([0x21, 0xf9, 0x04, 0x09, ...u16le(delayCs), 0x00, 0x00]));
    // Image Descriptor
    chunks.push(Buffer.from([0x2c, 0x00, 0x00, 0x00, 0x00, ...u16le(W), ...u16le(H), 0x00]));
    // Scale logical 28x24 grid up to 112x96 nearest-neighbor
    const scaled = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      const ly = (y / SCALE) | 0;
      const rowOff = y * W;
      const lRowOff = ly * LW;
      for (let x = 0; x < W; x++) {
        scaled[rowOff + x] = grid[lRowOff + ((x / SCALE) | 0)];
      }
    }
    const minCodeSize = 4;
    chunks.push(Buffer.from([minCodeSize]));
    const compressed = lzwEncode(scaled, minCodeSize);
    writeSubBlocks(chunks, compressed);
  }

  // Trailer
  chunks.push(Buffer.from([0x3b]));
  return Buffer.concat(chunks);
}

function makeCanvas() {
  return new Uint8Array(LW * LH);
}

function px(g, x, y, c) {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || ix >= LW || iy < 0 || iy >= LH) return;
  g[iy * LW + ix] = c;
}

function rect(g, x, y, w, h, c) {
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) px(g, x + dx, y + dy, c);
  }
}

function drawHeadsetFront(g, x0, y0) {
  // Arched headband over Clawd's head (head spans x0..x0+13, top y=y0)
  rect(g, x0 + 2, y0 - 3, 10, 1, 6);
  rect(g, x0 + 4, y0 - 4, 6, 1, 7);
  px(g, x0 + 1, y0 - 2, 6);
  px(g, x0 + 12, y0 - 2, 6);
  px(g, x0 + 0, y0 - 1, 6);
  px(g, x0 + 13, y0 - 1, 6);
  // Left earcup
  rect(g, x0 - 2, y0 + 0, 2, 5, 8);
  px(g, x0 - 2, y0 + 1, 9);
  rect(g, x0, y0 + 0, 1, 5, 10);
  // Right earcup
  rect(g, x0 + 14, y0 + 0, 2, 5, 8);
  px(g, x0 + 15, y0 + 1, 9);
  rect(g, x0 + 13, y0 + 0, 1, 5, 10);
  // Cute tiny mic boom on left earcup
  px(g, x0 - 1, y0 + 5, 6);
  px(g, x0 + 0, y0 + 6, 6);
  px(g, x0 + 1, y0 + 6, 9);
}

function drawIdleFrame({ bob = 0, eyeDx = 0, blink = false, armWave = 0, wiggle = 0 }) {
  const g = makeCanvas();
  const x0 = 7 + wiggle;
  const y0 = 9 + bob;

  // Main terracotta body (14x9)
  rect(g, x0, y0, 14, 9, 1);
  // Top highlight & subtle bottom edge
  rect(g, x0 + 1, y0, 12, 1, 3);
  rect(g, x0, y0 + 8, 14, 1, 2);
  // 4 cute stubby legs
  rect(g, x0 + 1, y0 + 9, 2, 4 - bob, 1);
  rect(g, x0 + 4, y0 + 9, 2, 4 - bob, 1);
  rect(g, x0 + 8, y0 + 9, 2, 4 - bob, 1);
  rect(g, x0 + 11, y0 + 9, 2, 4 - bob, 1);
  // Bottom feet grounding shadow
  px(g, x0 + 1, y0 + 12 - bob, 2);
  px(g, x0 + 4, y0 + 12 - bob, 2);
  px(g, x0 + 8, y0 + 12 - bob, 2);
  px(g, x0 + 11, y0 + 12 - bob, 2);

  // Horizontal stubby arms (sticking out left/right below earcups)
  rect(g, x0 - 3, y0 + 5 - armWave, 3, 2, 1);
  rect(g, x0 + 14, y0 + 5 - armWave, 3, 2, 1);
  rect(g, x0 - 3, y0 + 6 - armWave, 3, 1, 2);
  rect(g, x0 + 14, y0 + 6 - armWave, 3, 1, 2);

  // Crisp square eyes (or blinking lines)
  const lx = x0 + 3 + eyeDx;
  const rx = x0 + 9 + eyeDx;
  if (blink) {
    rect(g, lx, y0 + 3, 2, 1, 4);
    rect(g, rx, y0 + 3, 2, 1, 4);
  } else {
    rect(g, lx, y0 + 2, 2, 2, 4);
    rect(g, rx, y0 + 2, 2, 2, 4);
  }

  // Cute sleek headset
  drawHeadsetFront(g, x0, y0);
  return g;
}

function drawFootball(g, bx, by) {
  // Crisp 5x5 checkered black-and-white pixel football
  const mask = [
    [0, 4, 5, 4, 0],
    [4, 5, 4, 5, 4],
    [5, 4, 5, 4, 5],
    [4, 5, 4, 5, 4],
    [0, 4, 5, 4, 0]
  ];
  for (let dy = 0; dy < 5; dy++) {
    for (let dx = 0; dx < 5; dx++) {
      const c = mask[dy][dx];
      if (c) px(g, bx + dx, by + dy, c);
    }
  }
}

function drawFootballFrame(step) {
  const g = makeCanvas();
  // Match user's football screenshot: Clawd leaning right with 3D terracotta shaded left side
  const kickPhase = [0, 1, 2, 3, 2, 1, 0, -1, 0, 1, 2, 1][step % 12];
  const bob = (step % 6 === 2 || step % 6 === 3) ? -1 : 0;
  const x0 = 5;
  const y0 = 9 + bob;

  // Back 3D shadow edge (tail side on left)
  rect(g, x0 - 2, y0 + 3, 2, 3, 2);
  rect(g, x0 - 1, y0 + 1, 2, 7, 2);

  // Main terracotta body leaning right
  rect(g, x0 + 1, y0, 12, 8, 1);
  rect(g, x0 + 2, y0, 10, 1, 3);
  rect(g, x0 + 1, y0 + 7, 12, 1, 2);
  // Slight forward nose snout
  rect(g, x0 + 12, y0 + 1, 2, 3, 1);
  px(g, x0 + 12, y0 + 1, 3);

  // Eyes looking toward the football
  const eyeShift = kickPhase >= 2 ? 1 : 0;
  rect(g, x0 + 4, y0 + 2, 2, 2, 4);
  rect(g, x0 + 9 + eyeShift, y0 + 2, 2, 2, 4);

  // Cute headset (side-angled view)
  rect(g, x0 + 3, y0 - 3, 8, 1, 6);
  rect(g, x0 + 5, y0 - 4, 4, 1, 7);
  px(g, x0 + 2, y0 - 2, 6);
  px(g, x0 + 11, y0 - 2, 6);
  // Side earcup right on Clawd's cheek
  rect(g, x0 + 1, y0 + 1, 2, 4, 10);
  rect(g, x0 + 0, y0 + 1, 2, 4, 8);
  px(g, x0 + 0, y0 + 2, 9);
  px(g, x0 + 1, y0 + 5, 6);
  px(g, x0 + 2, y0 + 5, 9);

  // 3 planted/supporting legs
  rect(g, x0 + 1, y0 + 8, 2, 5 - bob, 2);
  rect(g, x0 + 4, y0 + 8, 2, 5 - bob, 1);
  rect(g, x0 + 8, y0 + 8, 2, 3, 1);

  // Kicking front leg swinging to kick football!
  if (kickPhase <= 0) {
    rect(g, x0 + 11, y0 + 8, 2, 4, 1);
    px(g, x0 + 12, y0 + 11, 2);
  } else if (kickPhase === 1) {
    rect(g, x0 + 11, y0 + 8, 2, 2, 1);
    rect(g, x0 + 12, y0 + 9, 2, 2, 1);
    px(g, x0 + 14, y0 + 10, 1);
  } else if (kickPhase === 2) {
    rect(g, x0 + 11, y0 + 8, 3, 2, 1);
    rect(g, x0 + 14, y0 + 9, 2, 1, 1);
    px(g, x0 + 15, y0 + 10, 2);
  } else {
    rect(g, x0 + 12, y0 + 7, 3, 2, 1);
    rect(g, x0 + 15, y0 + 8, 2, 1, 1);
    px(g, x0 + 16, y0 + 9, 1);
  }

  // Football juggling trajectory (bounces joyfully off front foot)
  const ballPositions = [
    [19, 15], [19, 12], [20, 8], [21, 5],
    [22, 4], [22, 6], [21, 9], [20, 13],
    [19, 16], [20, 13], [21, 9], [20, 12]
  ];
  const [bx, by] = ballPositions[step % ballPositions.length];
  drawFootball(g, bx, by);

  // Tiny gold sparkle on kick contact!
  if (step === 2 || step === 3 || step === 8) {
    px(g, bx - 1, by + 2, 14);
    px(g, bx - 2, by + 1, 14);
    px(g, bx, by - 1, 14);
  }
  return g;
}

function drawWorkingFrame(step) {
  const g = makeCanvas();
  const x0 = 5;
  const bob = (step % 4 === 0) ? 0 : 0;
  const y0 = 9 + bob;
  const leftType = step % 2 === 0 ? 1 : 0;
  const rightType = 1 - leftType;
  const eyeScan = [0, 0, 1, 1, 2, 2, 1, 0][step % 8];

  // Clawd body sitting behind laptop (14x8)
  rect(g, x0, y0, 14, 8, 1);
  rect(g, x0 + 1, y0, 12, 1, 3);
  rect(g, x0, y0 + 7, 14, 1, 2);

  // 4 little legs peeking under desk/laptop plane
  rect(g, x0 + 1, y0 + 8, 2, 4, 1);
  rect(g, x0 + 4, y0 + 8, 2, 4, 1);
  rect(g, x0 + 8, y0 + 8, 2, 4, 1);
  rect(g, x0 + 11, y0 + 8, 2, 4, 1);

  // Focused eyes glancing across laptop screen
  rect(g, x0 + 3 + (eyeScan > 1 ? 1 : 0), y0 + 2, 2, 2, 4);
  rect(g, x0 + 9 + (eyeScan > 0 ? 1 : 0), y0 + 2, 2, 2, 4);

  // Cute headset with pulsing cyan LED while working!
  drawHeadsetFront(g, x0, y0);
  if (step % 2 === 0) {
    px(g, x0 - 2, y0 + 2, 13);
    px(g, x0 + 15, y0 + 2, 13);
  }

  // Arms reaching forward onto laptop keyboard, alternating rapidly!
  rect(g, x0 - 2, y0 + 5, 2, 2, 1);
  rect(g, x0 + 11, y0 + 6 + leftType, 2, 2, 1);
  rect(g, x0 + 14, y0 + 6 + rightType, 2, 2, 1);

  // Sleek pixel laptop sitting in front-right of Clawd
  // Keyboard base
  rect(g, 13, 19, 13, 2, 11);
  rect(g, 14, 19, 10, 1, 12);
  // Animated glowing lid facing slightly left toward Clawd
  rect(g, 18, 12, 8, 7, 11);
  rect(g, 19, 13, 6, 5, 13);
  // Scrolling "code lines" inside laptop screen
  const lineA = 14 + (step % 3);
  const lineB = 14 + ((step + 1) % 3);
  rect(g, 20, lineA, 4, 1, 5);
  rect(g, 20, lineB, 3, 1, 15);
  // Tiny cyan typing sparks above keyboard
  if (step % 2 === 0) px(g, 16, 17, 13);
  else px(g, 18, 17, 14);
  if (step % 3 === 1) px(g, 17, 16, 9);

  return g;
}

function buildIdleGif() {
  const frames = [
    { grid: drawIdleFrame({ bob: 0, eyeDx: 0 }), delayMs: 260 },
    { grid: drawIdleFrame({ bob: 0, eyeDx: 0 }), delayMs: 220 },
    { grid: drawIdleFrame({ bob: 1, eyeDx: 0 }), delayMs: 200 },
    { grid: drawIdleFrame({ bob: 0, eyeDx: 1 }), delayMs: 260 },
    { grid: drawIdleFrame({ bob: 0, eyeDx: 1 }), delayMs: 240 },
    { grid: drawIdleFrame({ bob: 0, eyeDx: 0, blink: true }), delayMs: 120 },
    { grid: drawIdleFrame({ bob: 0, eyeDx: 0 }), delayMs: 260 },
    { grid: drawIdleFrame({ bob: 1, eyeDx: 0, armWave: 1 }), delayMs: 180 },
    { grid: drawIdleFrame({ bob: 0, eyeDx: -1 }), delayMs: 260 },
    { grid: drawIdleFrame({ bob: 0, eyeDx: -1 }), delayMs: 240 },
    { grid: drawIdleFrame({ bob: 0, eyeDx: 0 }), delayMs: 200 },
    { grid: drawIdleFrame({ bob: 0, eyeDx: 0, blink: true }), delayMs: 110 },
    { grid: drawIdleFrame({ bob: 0, eyeDx: 0 }), delayMs: 140 },
    { grid: drawIdleFrame({ bob: 0, eyeDx: 0, blink: true }), delayMs: 110 },
    { grid: drawIdleFrame({ bob: 1, eyeDx: 0, wiggle: 0 }), delayMs: 220 },
    { grid: drawIdleFrame({ bob: 0, eyeDx: 0 }), delayMs: 280 }
  ];
  return encodeGif(frames);
}

function buildFootballGif() {
  const frames = [];
  for (let i = 0; i < 12; i++) {
    frames.push({ grid: drawFootballFrame(i), delayMs: 95 });
  }
  return encodeGif(frames);
}

function buildWorkingGif() {
  const frames = [];
  for (let i = 0; i < 8; i++) {
    frames.push({ grid: drawWorkingFrame(i), delayMs: 85 });
  }
  return encodeGif(frames);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const outputs = [
  ['juno-clawd-idle.gif', buildIdleGif()],
  ['juno-clawd-football.gif', buildFootballGif()],
  ['juno-clawd-working.gif', buildWorkingGif()]
];
for (const [name, buf] of outputs) {
  const fp = path.join(OUT_DIR, name);
  fs.writeFileSync(fp, buf);
  console.log(`Generated ${name}: ${buf.length} bytes (${buf.subarray(0, 6).toString('ascii')})`);
}
