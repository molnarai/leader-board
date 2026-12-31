/* QR codes as a matrix, an SVG path or a PNG file. */
import qrcode from '../../vendor/qrcode-generator/qrcode.mjs';
import { utf8, concat } from './bytes.mjs';

export function matrix(text, level = 'M') {
  const q = qrcode(0, level);
  q.addData(text, 'Byte');
  q.make();
  const n = q.getModuleCount();
  return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => q.isDark(y, x)));
}
/** Path data in units of one module, with the quiet zone of 4 modules included in size. */
export function path(m) {
  let d = '';
  m.forEach((row, y) => row.forEach((dark, x) => { if (dark) { d += `M${x + 4} ${y + 4}h1v1h-1z`; } }));
  return { d, size: m.length + 8 };
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) { c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return c >>> 0; });
export function crc32(bytes) { let c = 0xffffffff; for (const b of bytes) { c = CRC[(c ^ b) & 255] ^ (c >>> 8); } return (c ^ 0xffffffff) >>> 0; }
const be32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

/** Black and white PNG. The image data is stored, not compressed: it is tiny. */
export function png(m, scale = 8) {
  const size = (m.length + 8) * scale, stride = Math.ceil(size / 8) + 1;
  const raw = new Uint8Array(stride * size).fill(255);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0;
    const row = m[Math.floor(y / scale) - 4];
    for (let x = 0; row && x < size; x++) { if (row[Math.floor(x / scale) - 4]) { raw[y * stride + 1 + (x >> 3)] &= ~(128 >> (x & 7)); } }
  }
  const blocks = [Uint8Array.of(0x78, 0x01)];
  for (let i = 0; i < raw.length; i += 65535) {
    const part = raw.subarray(i, i + 65535), n = part.length;
    blocks.push(Uint8Array.of(i + n >= raw.length ? 1 : 0, n & 255, n >> 8, ~n & 255, (~n >> 8) & 255), part);
  }
  let a = 1, b = 0;
  for (const v of raw) { a = (a + v) % 65521; b = (b + a) % 65521; }
  blocks.push(Uint8Array.from(be32(((b << 16) | a) >>> 0)));
  const chunk = (type, data) => { const body = concat(utf8(type), data); return concat(Uint8Array.from(be32(data.length)), body, Uint8Array.from(be32(crc32(body)))); };
  return concat(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', Uint8Array.from([...be32(size), ...be32(size), 1, 0, 0, 0, 0])),
    chunk('IDAT', concat(...blocks)), chunk('IEND', new Uint8Array(0)));
}
