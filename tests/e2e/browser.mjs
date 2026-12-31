/* Drives headless Chrome over its debugging protocol. No dependencies. */
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHROMES = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const TYPES = { html: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon', woff2: 'font/woff2' };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function serve(root) {
  const server = http.createServer((req, res) => {
    const file = path.join(root, path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/\/$/, '/index.html'));
    fs.readFile(file, (err, data) => { res.writeHead(err ? 404 : 200, { 'Content-Type': TYPES[path.extname(file).slice(1)] || 'text/plain' }).end(data); });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() })));
}

export async function launch({ camera } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lb-e2e-'));
  const bin = CHROMES.find((c) => c && fs.existsSync(c));
  if (!bin) { throw new Error('Chrome was not found. Set CHROME to its path.'); }
  const args = ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--mute-audio', '--remote-debugging-port=0', '--user-data-dir=' + dir,
    // Tests must never reach the public relays.
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];
  if (camera) { args.push('--use-file-for-fake-video-capture=' + camera); }
  if (process.env.CI) { args.push('--no-sandbox'); }
  const proc = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  const exited = new Promise((r) => proc.on('exit', () => r(true)));
  const url = await new Promise((resolve, reject) => {
    let out = '';
    proc.stderr.on('data', (d) => { out += d; const m = out.match(/ws:\/\/[^\s]+/); if (m) { resolve(m[0]); } });
    proc.on('exit', () => reject(new Error('Chrome stopped: ' + out.slice(-500))));
  });
  const ws = new WebSocket(url);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let next = 0;
  const calls = new Map(), pages = new Map();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { const c = calls.get(m.id); calls.delete(m.id); if (m.error) { c.reject(new Error(c.method + ': ' + m.error.message)); } else { c.resolve(m.result); } } else if (pages.has(m.sessionId)) { pages.get(m.sessionId).event(m); }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++next; calls.set(id, { resolve, reject, method }); ws.send(JSON.stringify({ id, method, params, sessionId })); });

  return {
    send, dir,
    /** A separate browser profile: own storage, own channels. */
    async profile() {
      const { browserContextId } = await send('Target.createBrowserContext');
      const downloads = fs.mkdtempSync(path.join(dir, 'dl-'));
      await send('Browser.setDownloadBehavior', { behavior: 'allow', browserContextId, downloadPath: downloads });
      await send('Browser.grantPermissions', { browserContextId, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite', 'videoCapture'] });
      return { downloads, open: (u, size) => open(u, browserContextId, size) };
    },
    async close() {
      send('Browser.close').catch(() => {});
      // Chrome writes to its folder until it has exited.
      if (!await Promise.race([exited, sleep(5000)])) { proc.kill('SIGKILL'); await exited; }
      ws.close(); proc.stderr.destroy();   // helper processes can keep the pipe open
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.warn('Temporary folder not removed: ' + e.message); }
    }
  };

  async function open(u, browserContextId, { width = 1200, height = 850, mobile = false } = {}) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const s = (method, params) => send(method, params, sessionId);
    const page = {
      targetId, errors: [], send: s,
      event(m) {
        if (m.method === 'Runtime.exceptionThrown') { page.errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); }
        if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/WebSocket|ERR_NAME_NOT|ERR_CONN|navigator\.vibrate/.test(m.params.entry.text)) { page.errors.push(m.params.entry.text + ' ' + (m.params.entry.url || '')); }
      },
      async eval(expression) {
        const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (r.exceptionDetails) { throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); }
        return r.result.value;
      },
      goto: (to) => s('Page.navigate', { url: to }),
      reload: () => s('Page.reload'),
      async wait(expression, what = expression, ms = 12000) {
        const end = Date.now() + ms;
        for (;;) {
          let v = null;
          try { v = await page.eval(expression); } catch { /* page is navigating */ }
          if (v) { return v; }
          if (Date.now() > end) { throw new Error('Timed out waiting for: ' + what + '\nPage says: ' + (await page.eval('document.body.innerText').catch(() => '')).slice(0, 600) + '\nErrors: ' + page.errors.join('\n')); }
          await sleep(50);
        }
      },
      see: (text, ms) => page.wait(`document.body.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`, 'text “' + text + '”', ms),
      async click(selector) { await page.wait(`!!document.querySelector(${JSON.stringify(selector)})`, selector); await page.eval(`document.querySelector(${JSON.stringify(selector)}).click()`); },
      async press(label, scope = 'body') {
        const find = `[...document.querySelectorAll(${JSON.stringify(scope)} + ' button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)} && b.offsetParent)`;
        await page.wait('!!' + find, 'button ' + label);
        await page.eval(find + '.click()');
      },
      async fill(selector, value) {
        await page.wait(`!!document.querySelector(${JSON.stringify(selector)})`, selector);
        await page.eval(`(() => { const i = document.querySelector(${JSON.stringify(selector)}); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      },
      async upload(selector, file) {
        const { root } = await s('DOM.getDocument');
        const { nodeId } = await s('DOM.querySelector', { nodeId: root.nodeId, selector });
        await s('DOM.setFileInputFiles', { nodeId, files: [file] });
      },
      async shot(file) { const { data } = await s('Page.captureScreenshot'); fs.writeFileSync(file, Buffer.from(data, 'base64')); },
      async pdf(file) { const { data } = await s('Page.printToPDF', { preferCSSPageSize: false, printBackground: false }); fs.writeFileSync(file, Buffer.from(data, 'base64')); },
      close: () => send('Target.closeTarget', { targetId })
    };
    pages.set(sessionId, page);
    await Promise.all([s('Page.enable'), s('Runtime.enable'), s('Log.enable'), s('DOM.enable')]);
    await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    if (u) { await page.goto(u); }
    return page;
  }
}
export async function downloaded(dir, end, ms = 10000) {
  for (const stop = Date.now() + ms; Date.now() < stop; await sleep(100)) { const f = fs.readdirSync(dir).find((n) => n.endsWith(end)); if (f) { return path.join(dir, f); } }
  throw new Error('No download ending in ' + end);
}

/** A still image as camera input: a QR matrix in the middle of a gray frame (y4m format). */
export function cameraFile(file, m) {
  const w = 640, h = 480, scale = Math.floor(360 / (m.length + 8)), size = (m.length + 8) * scale, x0 = (w - size) >> 1, y0 = (h - size) >> 1;
  const y = Buffer.alloc(w * h, 128);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) { const dark = m[Math.floor(j / scale) - 4]?.[Math.floor(i / scale) - 4]; y[(y0 + j) * w + x0 + i] = dark ? 16 : 235; }
  const frame = Buffer.concat([Buffer.from('FRAME\n'), y, Buffer.alloc(w * h / 2, 128)]);
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${w} H${h} F10:1 Ip A1:1 C420jpeg\n`), frame, frame]));
}
