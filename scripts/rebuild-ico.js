'use strict';
/**
 * Generates a crisp, Win32-compliant `assets/icon.ico` from `assets/icon.png` (1024x1024 RGBA).
 *
 * Why: Win32 rcedit / Windows Taskbar / Shell `.lnk` shortcuts require uncompressed 32-bit
 * BGRA BITMAPINFOHEADER DIB frames for sizes <= 128px and PNG encoding for 256px.
 * When all frames were PNG-compressed, older Win32 shell paths fell back to a blank white paper icon.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const SRC_PNG = path.join(ROOT, 'assets', 'icon.png');
const OUT_ICO = path.join(ROOT, 'assets', 'icon.ico');

// Pure-Node CRC32 for PNG chunks
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function decodeRgbaPng(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new Error('Source icon.png is not a valid PNG.');
  }
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatParts = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.slice(pos + 4, pos + 8).toString('ascii');
    const data = buf.slice(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatParts.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth} colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idatParts));
  const stride = width * bpp;
  const rgba = Buffer.alloc(width * height * 4);
  const prevRow = Buffer.alloc(stride);
  const curRow = Buffer.alloc(stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
  };
  let off = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[off++];
    for (let x = 0; x < stride; x += 1) {
      const val = raw[off++];
      const a = x >= bpp ? curRow[x - bpp] : 0;
      const b = prevRow[x];
      const c = x >= bpp ? prevRow[x - bpp] : 0;
      let rec = val;
      if (filter === 1) rec = (val + a) & 0xff;
      else if (filter === 2) rec = (val + b) & 0xff;
      else if (filter === 3) rec = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) rec = (val + paeth(a, b, c)) & 0xff;
      curRow[x] = rec;
    }
    for (let x = 0; x < width; x += 1) {
      const dst = (y * width + x) * 4;
      const src = x * bpp;
      rgba[dst] = curRow[src];
      rgba[dst + 1] = curRow[src + 1];
      rgba[dst + 2] = curRow[src + 2];
      rgba[dst + 3] = bpp === 4 ? curRow[src + 3] : 255;
    }
    curRow.copy(prevRow);
  }
  return { width, height, rgba };
}

// High-quality premultiplied area-average downsampler (eliminates dark fringing & blur)
function downsampleRgba(src, targetW, targetH) {
  const dst = Buffer.alloc(targetW * targetH * 4);
  const scaleX = src.width / targetW;
  const scaleY = src.height / targetH;
  for (let dy = 0; dy < targetH; dy += 1) {
    const sy0 = dy * scaleY;
    const sy1 = (dy + 1) * scaleY;
    const iy0 = Math.floor(sy0);
    const iy1 = Math.min(src.height - 1, Math.floor(sy1));
    for (let dx = 0; dx < targetW; dx += 1) {
      const sx0 = dx * scaleX;
      const sx1 = (dx + 1) * scaleX;
      const ix0 = Math.floor(sx0);
      const ix1 = Math.min(src.width - 1, Math.floor(sx1));
      let rAcc = 0, gAcc = 0, bAcc = 0, aAcc = 0, wAcc = 0;
      for (let sy = iy0; sy <= iy1; sy += 1) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        if (wy <= 0) continue;
        for (let sx = ix0; sx <= ix1; sx += 1) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          if (wx <= 0) continue;
          const w = wx * wy;
          const off = (sy * src.width + sx) * 4;
          const a = src.rgba[off + 3] / 255;
          rAcc += src.rgba[off] * a * w;
          gAcc += src.rgba[off + 1] * a * w;
          bAcc += src.rgba[off + 2] * a * w;
          aAcc += a * w;
          wAcc += w;
        }
      }
      const dOff = (dy * targetW + dx) * 4;
      const alpha = wAcc > 0 ? (aAcc / wAcc) : 0;
      if (alpha > 1e-4) {
        dst[dOff] = Math.min(255, Math.round(rAcc / aAcc));
        dst[dOff + 1] = Math.min(255, Math.round(gAcc / aAcc));
        dst[dOff + 2] = Math.min(255, Math.round(bAcc / aAcc));
        dst[dOff + 3] = Math.min(255, Math.round(alpha * 255));
      }
    }
  }
  return dst;
}

function encodePngRgba(w, h, rgba) {
  const makeChunk = (type, data) => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y += 1) {
    const rowStart = y * (1 + w * 4);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * w * 4, (y + 1) * w * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function encodeWin32DibFrame(w, h, rgba) {
  const andStride = Math.ceil(w / 32) * 4;
  const xorBytes = w * h * 4;
  const andBytes = andStride * h;
  const buf = Buffer.alloc(40 + xorBytes + andBytes);
  // BITMAPINFOHEADER
  buf.writeUInt32LE(40, 0);
  buf.writeInt32LE(w, 4);
  buf.writeInt32LE(h * 2, 8); // doubled height (XOR + AND)
  buf.writeUInt16LE(1, 12); // planes
  buf.writeUInt16LE(32, 14); // bpp
  buf.writeUInt32LE(0, 16); // BI_RGB uncompressed
  buf.writeUInt32LE(xorBytes + andBytes, 20);
  // Bottom-up BGRA pixels + 1bpp AND mask
  for (let y = 0; y < h; y += 1) {
    const srcY = h - 1 - y;
    const dstRow = 40 + y * w * 4;
    const andRow = 40 + xorBytes + y * andStride;
    for (let x = 0; x < w; x += 1) {
      const sOff = (srcY * w + x) * 4;
      const dOff = dstRow + x * 4;
      const a = rgba[sOff + 3];
      buf[dOff] = rgba[sOff + 2]; // B
      buf[dOff + 1] = rgba[sOff + 1]; // G
      buf[dOff + 2] = rgba[sOff]; // R
      buf[dOff + 3] = a; // A
      if (a === 0) {
        buf[andRow + (x >> 3)] |= (0x80 >> (x & 7));
      }
    }
  }
  return buf;
}

function buildIcoBuffer(src) {
  const sizes = [256, 128, 64, 48, 32, 24, 16];
  const frames = sizes.map((sz) => {
    const rgba = downsampleRgba(src, sz, sz);
    const data = sz === 256 ? encodePngRgba(sz, sz, rgba) : encodeWin32DibFrame(sz, sz, rgba);
    return { size: sz, data };
  });
  const header = Buffer.alloc(6 + frames.length * 16);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICON
  header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  frames.forEach((f, idx) => {
    const off = 6 + idx * 16;
    header[off] = f.size === 256 ? 0 : f.size;
    header[off + 1] = f.size === 256 ? 0 : f.size;
    header[off + 2] = 0;
    header[off + 3] = 0;
    header.writeUInt16LE(1, off + 4);
    header.writeUInt16LE(32, off + 6);
    header.writeUInt32LE(f.data.length, off + 8);
    header.writeUInt32LE(offset, off + 12);
    offset += f.data.length;
  });
  return Buffer.concat([header, ...frames.map((f) => f.data)]);
}

function main() {
  const src = decodeRgbaPng(SRC_PNG);
  const ico = buildIcoBuffer(src);
  fs.writeFileSync(OUT_ICO, ico);
  console.log(`Rebuilt Win32 DIB+PNG icon: ${OUT_ICO} (${ico.length} bytes, 7 frames: 16..128 DIB + 256 PNG)`);
}

main();
