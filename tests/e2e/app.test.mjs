/* The whole app in real browsers: instructor, phone and projector in separate
   profiles, connected only through two local relays. */
import { describe, test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { Broker } from './broker.mjs';
import { launch, serve, sleep, downloaded, cameraFile } from './browser.mjs';
import { matrix } from '../../public/assets/js/core/qr.mjs';
import { tagPayload } from '../../public/assets/js/core/alias.mjs';

const root = path.join(import.meta.dirname, '../../public');
const shots = process.env.SHOTS;
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><script>alert(1)</script><rect width="300" height="100" rx="12" fill="#7a1f5c"/><text x="150" y="66" font-size="44" font-family="Arial" font-weight="bold" fill="#fff" text-anchor="middle">Acme Uni</text></svg>';

async function world(t, options) {
  const [web, one, two] = await Promise.all([serve(root), new Broker().listen(), new Broker().listen()]);
  const chrome = await launch(options);
  const w = { web, one, two, chrome, pages: [] };
  w.open = async (profile, url, size) => { const p = await profile.open(url, size); w.pages.push(p); return p; };
  t.after(async () => { try { await chrome.close(); } finally { web.close(); } await Promise.all([one, two].map((b) => b.stop().catch(() => {}))); });
  w.adminProfile = await chrome.profile();
  w.admin = await w.open(w.adminProfile, web.url + 'admin.html');
  return w;
}
const shoot = (page, name) => (shots ? page.shot(path.join(shots, name + '.png')) : null);
const tabTo = (admin, name) => admin.click(`[data-tab="${name}"]`);
const linkOf = (admin, kind) => admin.eval(`(async () => { const [{ makeLink }, { sessionChannels, fingerprint }, { unb64 }, db] = await Promise.all(['core/links.mjs', 'core/crypto.mjs', 'core/bytes.mjs', 'db.mjs'].map((f) => import('./assets/js/' + f)));
  const e = await db.get('events', new URLSearchParams(location.search).get('e')), s = unb64(e.secret);
  return makeLink(location.href, '${kind}', { eventId: e.id, secret: '${kind}' === 'ta' ? s : (await sessionChannels(s)).boardSecret, fp: await fingerprint(e.pub), relays: e.relays }); })()`);

async function createEvent(w, { title = 'Python Bootcamp', tasks = 3, people = 8 } = {}) {
  const { admin } = w;
  await admin.wait('document.body.dataset.view === "home"');
  await admin.fill('#new-title', title); await admin.fill('#new-count', String(tasks)); await admin.fill('#new-people', String(people));
  await admin.press('Create Event');
  await admin.wait('document.body.dataset.view === "event"');
  await admin.fill('#ev-relays', w.one.url + '\n' + w.two.url);
  await admin.press('Save Relays');
  await admin.see('2 of 2 relays');
}
async function enroll(w, name) {
  const { admin } = w;
  await tabTo(admin, 'assistants');
  await admin.wait('!document.querySelector("#enroll-panel").hidden || (document.querySelector("#btn-enroll-open").click(), false)');
  const phone = await w.open(await w.chrome.profile(), await linkOf(admin, 'ta'), { width: 390, height: 780, mobile: true });
  await phone.fill('#ta-name', name);
  await phone.click('#btn-join');
  const pin = (await phone.wait('document.querySelector("#pin")?.textContent')).replace(' ', '');
  if (name === 'Kim') { await shoot(phone, 'phone-pin'); await shoot(admin, 'admin-assistants'); }
  const row = await admin.wait(`[...document.querySelectorAll('.pending')].find((p) => p.textContent.includes('${name}'))?.dataset.req`);
  await admin.fill(`.pending[data-req="${row}"] input`, pin);
  await admin.press('Approve', `.pending[data-req="${row}"]`);
  await phone.wait('document.querySelectorAll(".participant").length > 0', 'participant list');
  return phone;
}
const aliases = (phone) => phone.eval('[...document.querySelectorAll(".participant")].map((p) => p.dataset.alias)');
const chip = (alias, task) => `.participant[data-alias="${alias}"] [data-task="${task}"]`;
const doneOn = (board, alias) => `document.querySelectorAll('.row[data-id="${alias}"] .cell.done').length`;
const clean = (w) => w.pages.forEach((p) => assert.deepStrictEqual(p.errors, []));

describe('app', { concurrency: 4 }, () => {

test('two columns when there is room, one when there is not', { timeout: 60000 }, async (t) => {
  const w = await world(t);
  await createEvent(w, { people: 20, title: 'Two Columns' });
  assert.strictEqual(await w.admin.eval('document.querySelector("#ev-ties").value'), '1');
  await w.admin.fill('#ev-ties', '0'); await w.admin.press('Save', '#event-form'); await w.admin.see('Saved.');
  const phone = await enroll(w, 'Ana'), names = await aliases(phone);
  const board = await w.open(await w.chrome.profile(), await linkOf(w.admin, 'view'), { width: 1600, height: 1000 });
  const resize = (width, height) => board.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const look = () => board.eval(`(() => {
    const rows = [...document.querySelectorAll('#rows .row')], x = rows.map((r) => Math.round(r.getBoundingClientRect().left)), b = document.querySelector('#btn-columns');
    return { ids: rows.map((r) => r.dataset.id), columns: new Set(x).size, inLeft: x.filter((v) => v === x[0]).length, disabled: b.disabled, pressed: b.getAttribute('aria-pressed'),
      cut: rows.some((r) => r.children[1].scrollWidth > r.children[1].clientWidth || r.getBoundingClientRect().right > innerWidth), low: rows.some((r) => r.getBoundingClientRect().bottom > innerHeight) };
  })()`);
  const columns = async (n) => { await board.wait(`document.querySelectorAll('.grid-head').length === ${n}`, n + ' column(s)'); await sleep(600); };
  await board.wait('document.querySelectorAll("#rows .row").length > 0');
  let v = await look();
  assert.deepStrictEqual([v.columns, v.disabled, v.pressed], [1, false, 'false']);
  await board.click('#btn-columns'); await columns(2);
  v = await look();
  assert.deepStrictEqual([v.columns, v.inLeft, v.pressed, v.cut, v.low], [2, 10, 'true', false, false]);
  assert.deepStrictEqual(v.ids, names, 'places run down the left column first');
  await shoot(board, 'board-two');

  await resize(800, 1000); await columns(1);
  v = await look();
  assert.deepStrictEqual([v.columns, v.disabled, v.pressed], [1, true, 'false'], 'narrow window');
  await shoot(board, 'board-two-narrow');
  await resize(1600, 1000); await columns(2);
  for (let i = 0; i < 10; i++) { await board.click('#btn-larger'); }
  await columns(1);
  assert.ok((await look()).disabled, 'large text');
  for (let i = 0; i < 10; i++) { await board.click('#btn-smaller'); }
  await columns(2);

  for (const alias of names.slice(5, 8)) {
    for (const task of [1, 2]) { await phone.click(chip(alias, task)); await phone.wait(`!!document.querySelector('${chip(alias, task)}.done')`, 'tick'); }
    await phone.click(chip(alias, 3)); await phone.press('Approve', 'dialog');
    await board.wait(`!!document.querySelector('.row.awarded[data-id="${alias}"]')`, 'place for ' + alias);
  }
  await resize(1600, 420);
  await board.wait('!document.querySelector("#podium").hidden && !document.querySelector("#pager").hidden', 'pinned winners'); await sleep(600);
  v = await look();
  assert.deepStrictEqual([v.columns, v.cut, v.low], [2, false, false], 'with pages');
  assert.strictEqual(await board.eval('new Set([...document.querySelectorAll("#podium .row")].map((r) => Math.round(r.getBoundingClientRect().left))).size'), 2);
  assert.strictEqual(await board.eval('[...document.querySelectorAll("#podium .rank")].map((r) => r.textContent).join()'), '1,2,3');
  const edges = await board.eval(`(() => { const left = document.querySelector('#rows .row').getBoundingClientRect().left;
    return [...document.querySelectorAll('.grid-head .col-rank, .row .rank')].filter((e) => e.getBoundingClientRect().left - left < 50).map((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().right; }); })()`);
  assert.ok(edges.length > 4 && Math.max(...edges) - Math.min(...edges) < 1.5, '# and all numbers end at the same edge: ' + edges);
  await shoot(board, 'board-two-podium');
  await board.reload(); await columns(2);
  clean(w);
});

test('fullscreen board keeps its background and messages, in light and dark', { timeout: 60000 }, async (t) => {
  const w = await world(t);
  const board = await w.open(w.adminProfile, w.web.url + 'board.html', { width: 2000, height: 900 });
  await board.wait('document.readyState === "complete" && !!document.querySelector("#btn-fullscreen")');
  await sleep(300);
  await board.send('Runtime.evaluate', { expression: 'document.querySelector("#btn-fullscreen").click()', userGesture: true });
  await board.wait('!!document.fullscreenElement', 'fullscreen');
  assert.ok(await board.eval('document.fullscreenElement.contains(document.querySelector("#toasts"))'), 'messages are visible in fullscreen');
  for (const mode of ['light', 'dark']) {
    await board.eval(`document.documentElement.setAttribute('data-theme', '${mode}')`);
    await sleep(400);
    await shoot(board, 'board-fullscreen-' + mode);
    const { data } = await board.send('Page.captureScreenshot');
    const { seen, want } = await board.eval(`(async () => {
      const img = new Image(); img.src = 'data:image/png;base64,${data}'; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const px = (x, y) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3).join();
      const probe = document.createElement('i'); probe.style.color = 'var(--lb-surface)'; document.body.append(probe);
      const want = getComputedStyle(probe).color.match(/\\d+/g).slice(0, 3).join(); probe.remove();
      return { want, seen: [px(5, img.height >> 1), px(img.width - 5, img.height >> 1), px(img.width >> 1, img.height - 5)] };
    })()`);
    assert.deepStrictEqual(seen, [want, want, want], mode);
  }
  clean(w);
});

test('a session: enroll, check, undo, podium, relay outage, revoke', { timeout: 120000 }, async (t) => {
  const w = await world(t);
  await createEvent(w);
  assert.ok(!w.admin.errors.length, w.admin.errors.join());
  const phone = await enroll(w, 'Kim');
  assert.strictEqual(await phone.eval('location.hash'), '', 'secret is removed from the address bar');
  const board = await w.open(await w.chrome.profile(), await linkOf(w.admin, 'view'), { width: 1280, height: 720 });
  await board.wait('document.querySelectorAll("#rows .row").length === 8');
  assert.strictEqual(await board.eval('location.hash'), '');
  const [a, b] = await aliases(phone);

  const started = Date.now();
  await phone.click(chip(a, 1));
  await board.wait(doneOn(board, a) + ' === 1');
  const ms = Date.now() - started;
  t.diagnostic('phone to board: ' + ms + ' ms');
  assert.ok(ms < 2000);
  await phone.wait(`!document.querySelector('${chip(a, 1)}').classList.contains('pending')`);

  await phone.click(chip(a, 1)); await phone.press('Undo', 'dialog');
  await board.wait(doneOn(board, a) + ' === 0');

  for (const n of [1, 2]) { await phone.click(chip(a, n)); }
  await board.wait(doneOn(board, a) + ' === 2');
  await phone.click(chip(a, 3));
  await phone.see('Final Task'); await phone.press('Approve', 'dialog');
  await board.see('1st');
  await shoot(board, 'board'); await shoot(phone, 'phone');
  await phone.press('Recent'); await phone.see('Kim'); await shoot(phone, 'phone-recent'); await phone.press('Close', 'dialog');
  await phone.click('#btn-like'); await phone.see('Liked (1)');

  // Outage of the relay the phone and the display are using.
  await w.one.stop();
  await w.admin.see('1 of 2 relays');
  await phone.click(chip(b, 2));
  await board.wait(doneOn(board, b) + ' === 1', 'check after relay outage', 20000);

  await tabTo(w.admin, 'activity'); await w.admin.see('Kim'); await shoot(w.admin, 'admin-activity');
  await w.admin.press('Reverse');
  await board.wait(doneOn(board, b) + ' === 0');

  // Reload everything: nothing is lost and nobody enrolls again.
  await Promise.all([w.admin.reload(), phone.reload(), board.reload()]);
  await w.admin.wait('document.body.dataset.view === "event"');
  await board.wait(doneOn(board, a) + ' === 3');
  await phone.click(chip(b, 1));
  await board.wait(doneOn(board, b) + ' === 1', 'check after reload', 20000);

  await tabTo(w.admin, 'assistants');
  await w.admin.press('Remove', '#ta-list'); await w.admin.press('Void It', 'dialog');
  await w.admin.see('no longer backed'); await w.admin.press('Revoke', 'dialog');
  await phone.see('removed from the event');
  await board.wait(doneOn(board, a) + ' === 0');
  await board.wait('!document.body.innerText.includes("1st")');
  clean(w);
});

test('themes reach the display and the phone; the event moves to another laptop', { timeout: 120000 }, async (t) => {
  const w = await world(t);
  await createEvent(w, { title: 'Move Test' });
  const phone = await enroll(w, 'Lee');
  const board = await w.open(await w.chrome.profile(), await linkOf(w.admin, 'view'), { width: 1280, height: 720 });
  const [a] = await aliases(phone);
  const svg = path.join(w.chrome.dir, 'logo.svg');
  fs.writeFileSync(svg, LOGO);
  await tabTo(w.admin, 'look');
  await w.admin.click('#tab-look #btn-new-theme');
  await w.admin.fill('#theme-name', 'Acme');
  await w.admin.upload('#theme-logo', svg);
  await w.admin.wait('!!document.querySelector(".tp-head img")', 'logo in the preview');
  await w.admin.fill('#theme-primary', '#ffee66');
  await w.admin.see('Use #');
  await w.admin.fill('#theme-primary', '#7a1f5c'); await w.admin.fill('#theme-accent', '#e0a100'); await w.admin.fill('#theme-header', '#f6e9f1');
  await shoot(w.admin, 'theme-dialog');
  await w.admin.press('Save Theme');
  await w.admin.press('Use', '#tab-look .theme-item[data-theme-id]');
  for (const p of [board, phone, w.admin]) { await p.see('Powered by Molnar.AI'); await p.wait('!!document.querySelector("[data-brand] img")?.src.startsWith("data:image/png")', 'logo'); }
  assert.strictEqual(await board.eval('getComputedStyle(document.documentElement).getPropertyValue("--lb-primary")'), '#7a1f5c');
  await phone.click(chip(a, 1)); await board.wait(doneOn(board, a) + ' === 1');
  await shoot(board, 'board-theme'); await shoot(phone, 'phone-theme');

  await tabTo(w.admin, 'backup');
  const pass = () => w.admin.eval(`['pass-1', 'pass-2'].flatMap((id) => { const i = document.getElementById(id), n = document.getElementById(id + '-note'); return [i.type, n.textContent, i.getAttribute('aria-invalid')]; })`);
  await w.admin.press('Save File');
  assert.deepStrictEqual(await pass(), ['password', 'Enter a passphrase.', 'true', 'password', 'Repeat the passphrase.', 'true']);
  await w.admin.fill('#pass-1', 'four'); await w.admin.fill('#pass-2', 'five');
  await w.admin.press('Show', '#backup-form');
  assert.deepStrictEqual(await pass(), ['text', 'Too short: 6 more characters needed.', 'true', 'password', 'Does not match the passphrase above.', 'true']);
  assert.ok(await w.admin.eval(`(() => { const c = (id) => getComputedStyle(document.getElementById(id)); return c('pass-2').borderTopColor === c('pass-2-note').color; })()`), 'red border');
  await shoot(w.admin, 'backup');
  await w.admin.fill('#pass-1', 'four random words here'); await w.admin.fill('#pass-2', 'four random words here');
  assert.deepStrictEqual(await pass(), ['text', 'Meets the requirements.', 'false', 'password', 'Both passphrases match.', 'false']);
  await w.admin.press('Save File');
  const file = await downloaded(w.adminProfile.downloads, '.lbevent.json');
  assert.ok(!fs.readFileSync(file, 'utf8').includes('Move Test'), 'file is encrypted');

  const second = await w.open(await w.chrome.profile(), w.web.url + 'admin.html');
  await second.wait('document.body.dataset.view === "home"');
  await second.upload('#import-file', file);
  await second.fill('#import-pass', 'wrong'); await second.press('Open', 'dialog'); await second.see('Wrong passphrase');
  await second.fill('#import-pass', 'four random words here'); await second.press('Open', 'dialog');
  await second.see('2 of 2 relays');
  await w.admin.see('now run from another device');
  await second.see('Powered by Molnar.AI');
  await phone.click(chip(a, 2)); await board.wait(doneOn(board, a) + ' === 2', 'check after the move');
  await tabTo(second, 'participants'); await second.see('2/3');
  clean(w);
});

test('scanning name tags with the camera, printing and Word export', { timeout: 120000 }, async (t) => {
  const camera = path.join(fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'lb-cam-')), 'tag.y4m');
  cameraFile(camera, matrix('x'));
  const w = await world(t, { camera });
  await createEvent(w, { title: 'Scan Test' });
  const phone = await enroll(w, 'Mia');
  const id = await phone.eval('new URLSearchParams(location.search).get("e")'), [, , c] = await aliases(phone);
  const scan = async (text) => { cameraFile(camera, matrix(text)); await phone.click('#btn-scan'); };

  await scan(tagPayload(id, c));
  await phone.wait(`document.querySelectorAll('.participant').length === 1 && document.querySelector('.participant').dataset.alias === '${c}'`, 'scanned participant');
  await phone.press('Show Everyone');

  // One wrong letter: only a suggestion, and the check must be confirmed.
  const wrong = (c[0] === 'q' ? 'z' : 'q') + c.slice(1);
  await scan(tagPayload(id, c).replace(c, wrong));
  await phone.see('Which Participant?'); await shoot(phone, 'phone-suggest');
  await phone.eval('document.querySelector("dialog .sheet-actions button").click()');
  await phone.click(chip(c, 1)); await phone.see('Approve task 1'); await phone.press('Approve', 'dialog');
  await phone.wait(`document.querySelector('${chip(c, 1)}').classList.contains('done')`);
  await phone.press('Show Everyone');

  await scan(tagPayload('zzzz9999', 'lunar-lynx')); await phone.see('different event'); await shoot(phone, 'phone-scan'); await phone.click('#scan-close');

  // With signed tags, an unsigned one is refused.
  await tabTo(w.admin, 'event'); await w.admin.eval('document.querySelector("#ev-signed").checked = true'); await w.admin.press('Save', '#event-form');
  await sleep(1500);
  await scan(tagPayload(id, c)); await phone.see('was not made by the instructor app');

  await tabTo(w.admin, 'participants');
  await w.admin.eval('window.print = () => { window.printed = true; }');
  await w.admin.press('Print Tags'); await w.admin.wait('window.printed');
  assert.strictEqual(await w.admin.eval('document.querySelectorAll("#print .tag svg.qr").length'), 8);
  await shoot(w.admin, 'admin-participants');
  if (shots) { await w.admin.pdf(path.join(shots, 'tags.pdf')); }
  await w.admin.press('Download Tags (Word)');
  const docx = await downloaded(w.adminProfile.downloads, '.docx');
  if (shots) { fs.copyFileSync(docx, path.join(shots, 'tags.docx')); }
  await w.admin.press('Download List (CSV)');
  const names = fs.readFileSync(await downloaded(w.adminProfile.downloads, '-names.csv'), 'utf8');
  assert.strictEqual(names.trim().split('\r\n').length, 9);
  if (shots) { fs.writeFileSync(path.join(shots, 'names.csv'), names); }
  clean(w);
});

test('board on the instructor laptop without any relay; one tab per event', { timeout: 60000 }, async (t) => {
  const w = await world(t);
  await createEvent(w, { title: 'No Net' });
  await Promise.all([w.one.stop(), w.two.stop()]);
  await w.admin.see('0 of 2 relays');
  const board = await w.open(w.adminProfile, await linkOf(w.admin, 'view'));
  await board.wait('document.querySelectorAll("#rows .row").length === 8');
  const other = await w.open(w.adminProfile, await w.admin.eval('location.href'));
  await other.see('Only one tab can run an event');
  await other.press('Use It Here');
  await other.wait('document.body.dataset.view === "event"');
  await w.admin.see('opened in another tab');
  clean(w);
});

});
