/* Checks on the static files: links resolve, all colors come from tokens.css,
   text stays readable, and vendored libraries match their recorded checksums. */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const pub = path.join(__dirname, '../../public');
const read = (f) => fs.readFileSync(path.join(pub, f), 'utf8');
const pages = fs.readdirSync(pub).filter((f) => f.endsWith('.html')).concat('share/index.html');
const sheets = fs.readdirSync(path.join(pub, 'assets/css')).filter((f) => f.endsWith('.css'));
const tokens = read('assets/css/tokens.css');

function block(selector) {
  const start = tokens.indexOf(selector + ' {');
  assert.ok(start >= 0, 'missing block ' + selector);
  const body = tokens.slice(start, tokens.indexOf('\n}', start));
  return Object.fromEntries([...body.matchAll(/(--lb-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}
const shared = block(':root');
const modes = { light: block(':root, [data-theme="light"]'), dark: block('[data-theme="dark"]') };

test('local links and assets exist', () => {
  assert.ok(pages.length >= 4);
  for (const page of pages) {
    for (const [, ref] of read(page).matchAll(/(?:href|src)="([^"]*)"/g)) {
      if (/^(https:|#|\.\/$)/.test(ref)) { continue; }
      assert.ok(fs.existsSync(path.join(pub, path.dirname(page), ref)), page + ' -> ' + ref);
    }
  }
  for (const sheet of sheets) {
    for (const [, ref] of read('assets/css/' + sheet).matchAll(/url\(([^)]+)\)/g)) {
      assert.ok(fs.existsSync(path.join(pub, 'assets/css', ref)), sheet + ' -> ' + ref);
    }
  }
});

test('shared links show a preview, and share buttons use the share page', () => {
  const site = 'https://leader-board.molnar.ai/';
  for (const [page, url] of [['index.html', site], ['share/index.html', site + 'share/']]) {
    const og = Object.fromEntries([...read(page).matchAll(/property="og:([\w:]+)" content="([^"]+)"/g)].map((m) => [m[1], m[2]]));
    assert.strictEqual(og.url, url);
    assert.ok(read(page).includes(`rel="canonical" href="${url}"`), page);
    assert.ok(og.title && og.description, page);
    const png = fs.readFileSync(path.join(pub, og.image.replace(site, '')));
    assert.deepStrictEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [+og['image:width'], +og['image:height']], page);
  }
  const target = 'https://www.linkedin.com/sharing/share-offsite/?url=' + encodeURIComponent(site + 'share/');
  for (const page of ['index.html', 'admin.html', 'panel.html']) {
    const links = [...read(page).matchAll(/href="(https:\/\/www\.linkedin\.com[^"]*)"/g)].map((m) => m[1]);
    assert.deepStrictEqual(links, [target], page);
  }
});

test('links to the guides point to files in this repository', () => {
  const repo = 'https://github.com/molnarai/leader-board/blob/main/';
  for (const [page, guide] of [['index.html', 'instructor'], ['admin.html', 'instructor'], ['panel.html', 'assistant']]) {
    const files = [...read(page).matchAll(/href="(https:\/\/github\.com[^"]*\.md)"/g)].map((m) => m[1].replace(repo, ''));
    assert.deepStrictEqual(files, ['docs/' + guide + '-guide.md'], page);
    assert.ok(fs.existsSync(path.join(__dirname, '../..', files[0])), files[0]);
  }
});

test('every page has the same content security policy and no inline code', () => {
  const policies = new Set(pages.map((p) => (read(p).match(/Content-Security-Policy" content="([^"]+)"/) || [])[1]));
  assert.strictEqual(policies.size, 1);
  assert.ok(!policies.has(undefined));
  for (const page of pages) {
    assert.doesNotMatch(read(page), /<style|\sstyle="|\son\w+="|<script(?![^>]*\ssrc=)/, page);
  }
});

test('colors are only defined in tokens.css', () => {
  for (const sheet of sheets.filter((s) => s !== 'tokens.css')) {
    assert.doesNotMatch(read('assets/css/' + sheet), /#[0-9a-f]{3,8}\b(?=[^{]*[;}])|\b(?:rgb|hsl)a?\(/i, sheet);
  }
});

test('light and dark define the same tokens, and every used token exists', () => {
  assert.deepStrictEqual(Object.keys(modes.light).sort(), Object.keys(modes.dark).sort());
  for (const sheet of sheets) {
    for (const [, name] of read('assets/css/' + sheet).matchAll(/var\((--lb-[\w-]+)/g)) {
      assert.ok(name in modes.light || name in shared, sheet + ' uses ' + name);
    }
  }
});

test('text has a contrast of at least 4.5', () => {
  const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const pairs = [
    ['on-primary', 'primary'], ['on-primary', 'primary-hover'], ['on-header', 'header'], ['on-toast', 'toast'],
    ['text', 'page'], ['text', 'surface'], ['text', 'surface-subtle'], ['text', 'input'], ['text', 'tint'],
    ['text-muted', 'page'], ['text-muted', 'surface'], ['text-muted', 'surface-subtle'],
    ['primary-text', 'page'], ['primary-text', 'surface'], ['primary-text', 'tint'], ['primary-text', 'header'],
    ['ok', 'surface'], ['warn', 'surface'], ['danger', 'surface'], ['danger', 'danger-tint'],
    ['gold-ink', 'gold'], ['silver-ink', 'silver'], ['bronze-ink', 'bronze']
  ];
  for (const [mode, own] of Object.entries(modes)) {
    const all = { ...shared, ...own };
    for (const [fg, bg] of pairs) {
      const [a, b] = [lum(all['--lb-' + fg]), lum(all['--lb-' + bg])];
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      assert.ok(ratio >= 4.5, `${mode}: ${fg} on ${bg} is ${ratio.toFixed(2)}`);
    }
  }
});

test('vendored files match VERSIONS.txt', () => {
  const dir = path.join(pub, 'assets/vendor');
  const listed = [...read('assets/vendor/VERSIONS.txt').matchAll(/^([0-9a-f]{64})\s+\.\/(.+)$/gm)];
  const onDisk = fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && !['VERSIONS.txt', '.DS_Store'].includes(e.name)).length;
  assert.strictEqual(listed.length, onDisk);
  for (const [, sum, file] of listed) {
    const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, file))).digest('hex');
    assert.strictEqual(actual, sum, file);
  }
});
