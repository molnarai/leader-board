/* Makes the pictures for the guides in docs/img from the running app, with a
   made-up event and a local relay. Runs in a container:

   docker run --rm --init --ipc=host -e CI=1 -v "$PWD:/work:ro" -v "$PWD/docs/img:/out" -w /work \
     mcr.microsoft.com/playwright:v1.66.1-noble \
     sh -c 'CHROME=$(find /ms-playwright -type f -name chrome | head -1) node tools/screenshots.mjs /out' */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Broker } from '../tests/e2e/broker.mjs';
import { launch, serve, sleep, cameraFile } from '../tests/e2e/browser.mjs';
import { matrix } from '../public/assets/js/core/qr.mjs';
import { tagPayload } from '../public/assets/js/core/alias.mjs';

const out = process.argv[2];
if (!out) { console.error('Give the folder for the pictures.'); process.exit(1); }
const PEOPLE = ['Brave Otter', 'Clever Finch', 'Cosmic Yak', 'Golden Lemur', 'Icy Penguin', 'Jolly Walrus', 'Lucky Otter', 'Lunar Falcon', 'Mighty Quokka', 'Quiet Bison', 'Topaz Heron', 'Zesty Gecko'];
const TASKS = ['Load', 'Sort', 'Join', 'Plot', 'Save'];
const id = (name) => name.toLowerCase().replace(' ', '-');
const chip = (name, task) => `.participant[data-alias="${id(name)}"] [data-task="${task}"]`;

const camera = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lb-cam-')), 'tag.y4m');
cameraFile(camera, matrix('x'));
const web = await serve(path.join(import.meta.dirname, '../public')), relay = await new Broker().listen(9001), chrome = await launch({ camera });

/** Saves the area around the given elements, or the visible page. */
async function shot(page, name, selectors, { pad = 16, scale = 1.5 } = {}) {
  await sleep(400);   // transitions and messages
  const clip = await page.eval(`(() => { const list = ${JSON.stringify(selectors || [])}.map((s) => document.querySelector(s).getBoundingClientRect());
    if (!list.length) { return { x: scrollX, y: scrollY, width: innerWidth, height: innerHeight }; }
    const x = Math.max(0, Math.min(...list.map((r) => r.left)) - ${pad}), y = Math.max(0, Math.min(...list.map((r) => r.top)) - ${pad});
    return { x: x + scrollX, y: y + scrollY, width: Math.min(innerWidth, Math.max(...list.map((r) => r.right)) + ${pad}) - x, height: Math.max(...list.map((r) => r.bottom)) + ${pad} - y }; })()`);
  const { data } = await page.send('Page.captureScreenshot', { clip: { ...clip, scale }, captureBeyondViewport: true });
  fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(data, 'base64'));
  console.log(name);
  return data;
}
const noToasts = (page) => page.eval('document.getElementById("toasts").replaceChildren()');
const tab = (name) => admin.click(`[data-tab="${name}"]`);

/* ---- Set up the event ---------------------------------------------------- */

const admin = await (await chrome.profile()).open(web.url + 'admin.html', { width: 1100, height: 760 });
await admin.wait('document.body.dataset.view === "home"');
await admin.fill('#new-title', 'Python Bootcamp, Day 2'); await admin.fill('#new-count', '5'); await admin.fill('#new-people', '12');
await shot(admin, 'instructor-new-event', ['.view-home .panel:nth-child(2)'], { pad: 0 });
await admin.fill('#new-people', '0');
await admin.press('Create Event');
await admin.wait('document.body.dataset.view === "event"');
await admin.fill('#ev-relays', relay.url); await admin.press('Save Relays'); await admin.see('1 of 1 relay');

// Local relay guide. The example address does not exist, so its test really fails.
const RELAYS = ['#tab-event h2:nth-of-type(2)', '#relay-form'];
const result = (text) => admin.wait(`document.getElementById('relay-results').textContent.includes('${text}')`, text, 15000);
await noToasts(admin);
await admin.press('Test', '#relay-form'); await result('works');
await shot(admin, 'relay-works', RELAYS, { pad: 20 });
await admin.eval('document.getElementById("relay-results").replaceChildren()');
await admin.fill('#ev-relays', 'wss://relay.example.org/mqtt\nwss://broker.emqx.io:8084/mqtt');
await shot(admin, 'relay-room', RELAYS, { pad: 20 });
await admin.fill('#ev-relays', 'wss://relay.example.org/mqtt');
await admin.press('Test', '#relay-form'); await result('no answer');
await shot(admin, 'relay-no-answer', RELAYS, { pad: 20 });
await admin.fill('#ev-relays', relay.url);
await tab('participants'); await admin.fill('#paste-list', PEOPLE.join('\n')); await admin.click('#paste-form button[type="submit"]'); await admin.see('12 participants');
await tab('event'); await admin.fill('#ev-tasks', TASKS.join('\n')); await admin.fill('#ev-ties', '0'); await admin.press('Save', '#event-form');
await admin.see('saved'); await noToasts(admin);
await admin.eval('document.getElementById("ev-tasks").rows = 5');
await shot(admin, 'instructor-event', ['.tabs', '#ev-tasks'], { pad: 12 });

await tab('look'); await admin.click('#tab-look #btn-new-theme');
await admin.fill('#theme-name', 'Our University'); await admin.fill('#theme-primary', '#7a1f5c'); await admin.fill('#theme-accent', '#e0a100'); await admin.fill('#theme-header', '#f6e9f1');
await shot(admin, 'instructor-theme', ['dialog[open]'], { pad: 0 });
await admin.press('Cancel', 'dialog');

// Name tags as they are printed.
await tab('participants');
await admin.eval('window.print = () => { window.printed = true; }');
await admin.press('Print Tags'); await admin.wait('window.printed');
await admin.send('Emulation.setEmulatedMedia', { media: 'print' });
await admin.eval('document.documentElement.dataset.theme = "light"; document.documentElement.style.background = document.body.style.background = "white"');   // paper is white
await shot(admin, 'name-tags', ['#print .tag:nth-child(1)', '#print .tag:nth-child(4)'], { pad: 8 });
const tag = await shot(admin, 'one-tag', ['#print .tag:nth-child(1)'], { pad: 0, scale: 2 });
fs.rmSync(path.join(out, 'one-tag.png'));
await admin.eval('document.documentElement.dataset.theme = "dark"; document.documentElement.style.background = document.body.style.background = ""');
await admin.send('Emulation.setEmulatedMedia', { media: '' });

/* ---- Assistants join ----------------------------------------------------- */

const linkOf = (kind) => admin.eval(`(async () => { const [{ makeLink }, { sessionChannels, fingerprint }, { unb64 }, db] = await Promise.all(['core/links.mjs', 'core/crypto.mjs', 'core/bytes.mjs', 'db.mjs'].map((f) => import('./assets/js/' + f)));
  const e = await db.get('events', new URLSearchParams(location.search).get('e')), s = unb64(e.secret);
  return makeLink(location.href, '${kind}', { eventId: e.id, secret: '${kind}' === 'ta' ? s : (await sessionChannels(s)).boardSecret, fp: await fingerprint(e.pub), relays: e.relays }); })()`);
async function join(name, pictures) {
  const phone = await (await chrome.profile()).open(await linkOf('ta'), { width: 390, height: 700, mobile: true });
  await phone.fill('#ta-name', name);
  if (pictures) { await shot(phone, 'assistant-join', null, { scale: 2 }); }
  await phone.click('#btn-join');
  const pin = (await phone.wait('document.querySelector("#pin")?.textContent')).replace(' ', '');
  await admin.wait('!!document.querySelector(".pending input")');
  if (pictures) { await shot(phone, 'assistant-pin', null, { scale: 2 }); }
  await admin.fill('.pending input', pin);
  if (pictures) { await noToasts(admin); await shot(admin, 'instructor-assistants', ['.tabs', '#enroll-panel', '.pending'], { pad: 12 }); }
  await admin.press('Approve', '.pending');
  await phone.wait('document.querySelectorAll(".participant").length === 12');
  return phone;
}
await tab('assistants'); await admin.click('#btn-enroll-open');
const phone = await join('Kim', true), lee = await join('Lee', false);

/* ---- Check off tasks ----------------------------------------------------- */

const settled = (page) => page.wait('!document.querySelector(".chip.pending")', 'confirmed checks');
async function check(page, name, tasks) {
  for (const n of tasks) {
    await page.click(chip(name, n));
    await sleep(60);
    if (await page.eval('!!document.querySelector("dialog[open]")')) { await page.press('Approve', 'dialog'); }
  }
  await settled(page);
}
for (const [name, count] of [['Lunar Falcon', 5], ['Quiet Bison', 5], ['Golden Lemur', 4], ['Clever Finch', 4], ['Mighty Quokka', 3], ['Icy Penguin', 3], ['Lucky Otter', 2], ['Zesty Gecko', 2], ['Jolly Walrus', 1], ['Topaz Heron', 1]]) {
  await check(count % 2 ? phone : lee, name, TASKS.map((_, i) => i + 1).slice(0, count));
}
await check(phone, 'Brave Otter', [1, 2, 3]);
await sleep(1500);

await phone.fill('#search', 'otter');
await phone.wait('document.querySelectorAll(".participant").length === 2');
await shot(phone, 'assistant-search', null, { scale: 2 });
await phone.click('#search-clear');

// The camera sees a printed tag. The reader finds nothing until the picture is taken.
const luma = await phone.eval(`(async () => { const i = new Image(); i.src = 'data:image/png;base64,${tag}'; await i.decode();
  const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 640; c.height = 480; g.fillStyle = '#777'; g.fillRect(0, 0, 640, 480);
  const k = Math.min(330 / i.width, 440 / i.height), w = i.width * k, h = i.height * k; g.drawImage(i, (640 - w) / 2, (480 - h) / 2, w, h);
  const d = g.getImageData(0, 0, 640, 480).data; let s = ''; for (let n = 0; n < d.length; n += 4) { s += String.fromCharCode(16 + Math.round((d[n] * 0.3 + d[n + 1] * 0.59 + d[n + 2] * 0.11) * 0.859)); } return btoa(s); })()`);
const frame = Buffer.concat([Buffer.from('FRAME\n'), Buffer.from(luma, 'base64'), Buffer.alloc(640 * 480 / 2, 128)]);
fs.writeFileSync(camera, Buffer.concat([Buffer.from('YUV4MPEG2 W640 H480 F10:1 Ip A1:1 C420jpeg\n'), frame, frame]));
await phone.eval('window.realReader = window.BarcodeDetector; window.BarcodeDetector = class { static async getSupportedFormats() { return ["qr_code"]; } async detect() { return []; } }');
await phone.click('#btn-scan'); await phone.wait('document.querySelector(".scan-video")?.videoWidth > 0'); await sleep(500);
await shot(phone, 'assistant-scan', null, { scale: 2 });
await phone.click('#scan-close');
await phone.eval('window.BarcodeDetector = window.realReader; if (!window.realReader) { delete window.BarcodeDetector; }');

const event = await phone.eval('new URLSearchParams(location.search).get("e")');
cameraFile(camera, matrix(tagPayload(event, id('Brave Otter'))));
await phone.click('#btn-scan'); await phone.see('Scan Next Tag');
await shot(phone, 'assistant-scanned', null, { scale: 2 });
await check(phone, 'Brave Otter', [4]);
await phone.click(chip('Brave Otter', 5)); await phone.see('Final Task');
await shot(phone, 'assistant-final', null, { scale: 2 });
await phone.press('Approve', 'dialog'); await settled(phone); await phone.press('Show Everyone');
await sleep(1500);
await phone.press('Recent'); await phone.see('Recent Actions');
await shot(phone, 'assistant-recent', null, { scale: 2 });
await phone.press('Close', 'dialog');

/* ---- Results ------------------------------------------------------------- */

const board = await (await chrome.profile()).open(await linkOf('view'), { width: 1280, height: 720 });
await board.wait('document.getElementById("podium").textContent.includes("Brave Otter")', 'three winners');
await sleep(6000);   // the controls hide by themselves
await shot(board, 'board', null, { scale: 1 });
await tab('activity'); await admin.see('Reverse'); await noToasts(admin);
await admin.eval('document.querySelectorAll("#activity-list tbody tr").forEach((r, i) => { if (i > 7) { r.remove(); } })');
await shot(admin, 'instructor-activity', ['.tabs', '#activity-list'], { pad: 12 });
await tab('backup'); await admin.fill('#pass-1', 'four random words here'); await admin.fill('#pass-2', 'four random words here');
await shot(admin, 'instructor-backup', ['.tabs', '#backup-form'], { pad: 12 });

const errors = [admin, phone, lee, board].flatMap((p) => p.errors);
if (errors.length) { console.error(errors.join('\n')); }
await chrome.close();
process.exit(errors.length ? 1 : 0);
