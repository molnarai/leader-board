/* QR matrix, PNG and Word file structure. The QR code is read back with jsQR. */
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { inflateSync } from 'node:zlib';
import { matrix, png, crc32 } from '../../public/assets/js/core/qr.mjs';
import { tagDocument, csv } from '../../public/assets/js/core/docx.mjs';
import { tagPayload } from '../../public/assets/js/core/alias.mjs';
import { utf8, text } from '../../public/assets/js/core/bytes.mjs';

const jsQR = createRequire(import.meta.url)('../../public/assets/vendor/jsqr/jsQR.js');

test('the PNG of a tag contains a readable QR code', () => {
  assert.strictEqual(crc32(utf8('123456789')), 0xcbf43926);
  const payload = tagPayload('abcd2345', 'fearless-mongoose', 'A'.repeat(16)), file = Buffer.from(png(matrix(payload), 4));
  const size = file.readUInt32BE(16);
  const raw = inflateSync(file.subarray(41, 41 + file.readUInt32BE(33)));
  const stride = Math.ceil(size / 8) + 1, rgba = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const v = (raw[y * stride + 1 + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0; rgba.fill(v, (y * size + x) * 4, (y * size + x) * 4 + 3); }
  assert.strictEqual(jsQR(rgba, size, size).data, payload);
});

test('the Word file has one tag, code and name field per alias', () => {
  const tags = ['amber-falcon', 'brave-otter', 'calm-yak'].map((alias) => ({ alias, payload: tagPayload('abcd2345', alias) }));
  const file = tagDocument('A & B <Test>', tags), s = Buffer.from(file).toString('latin1');
  assert.strictEqual(file[0], 0x50);
  assert.strictEqual((s.match(/MERGEFIELD Name/g) || []).length, 3);
  assert.strictEqual((s.match(/ NEXT /g) || []).length, 2);
  assert.strictEqual((s.match(/PNG\r\n/g) || []).length, 3);
  assert.ok(s.includes('A &amp; B &lt;Test&gt;') && s.includes('Brave Otter'));
});

test('CSV quoting', () => { assert.strictEqual(csv([['a,b', 'c"d'], [1, '']]), '\ufeff"a,b","c""d"\r\n1,\r\n'); assert.ok(text(utf8('ok'))); });
