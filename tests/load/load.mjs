/* Load test: 200 participants, 30 tasks and 10 TAs against a relay you run
   yourself. Never point this at a public relay.
   node tests/load/load.mjs ws://127.0.0.1:9001/mqtt [seconds] */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Host, createEvent } from '../../public/assets/js/core/host.mjs';
import { TaClient, BoardClient } from '../../public/assets/js/core/client.mjs';
import { generate } from '../../public/assets/js/core/alias.mjs';
import { unb64 } from '../../public/assets/js/core/bytes.mjs';

const url = process.argv[2], seconds = Number(process.argv[3] || 40);
if (!url || /emqx|hivemq|mosquitto\.org/.test(url)) { console.error('Give the address of your own relay.'); process.exit(1); }
// Node reads the library as a module only under the name .mjs.
const copy = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lb-load-')), 'mqtt.mjs');
fs.copyFileSync(new URL('../../public/assets/vendor/mqtt/mqtt.esm.js', import.meta.url), copy);
const { default: mqtt } = await import(copy);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bytes = 0, largest = 0;

function transport() {
  const t = { onmessage() {}, ontick() {}, onstate() {}, rotate() {}, client: null,
    subscribe(topics) {
      t.client = mqtt.connect(url, { protocolVersion: 4, reconnectPeriod: 1000, timerVariant: 'native', forceNativeWebSocket: true });
      t.client.on('connect', () => t.client.subscribe(topics, () => t.onstate({ connected: true, relays: [] })));
      t.client.on('message', (topic, p) => t.onmessage(topic, new Uint8Array(p)));
      t.timer = setInterval(() => t.ontick(), 1000);
    },
    publish(topic, wire) { bytes += wire.length; largest = Math.max(largest, wire.length); t.client.publish(topic, wire); } };
  return t;
}
const made = await createEvent({ title: 'Load', tasks: Array.from({ length: 30 }, (_, i) => String(i + 1)), aliases: generate(200), relays: ['ws://127.0.0.1:1/'] });
const host = new Host({ ...made, transport: transport(), store: { commit: async () => {} } });
await host.start();
host.openWindow();
const rec = async () => ({ id: host.event.id, secret: unb64(host.event.secret), fp: host.fp, relays: [] });
const tas = await Promise.all(Array.from({ length: 10 }, async (_, i) => { const c = new TaClient({ rec: await rec(), transport: transport(), store: { save: async () => {} } }); await c.start(); await sleep(500); await c.enroll('TA ' + i); return c; }));
for (const c of tas) { while (c.phase !== 'pin') { await sleep(50); } await host.approve(c.req, c.pin); }
const waiting = new Map(), delays = [];
const view = new BoardClient({ rec: { ...await rec(), secret: host.channels.boardSecret }, transport: transport(), store: { save: async () => {} }, onchange: (what) => {
  if (what !== 'board') { return; }
  for (const [alias, done] of view.rec.board.rows) { for (const c of done) { const k = alias + parseInt(c, 36); if (waiting.has(k)) { delays.push(performance.now() - waiting.get(k)); waiting.delete(k); } } }
} });
await view.start();
while (!view.rec.board || tas.some((c) => c.phase !== 'enrolled')) { await sleep(100); }
const start = Date.now(), cpu = process.cpuUsage();
let taps = 0;
const people = host.event.aliases;
await Promise.all(tas.map(async (c, i) => {
  for (let n = 0; Date.now() - start < seconds * 1000; n++) {
    const alias = people[i * 20 + (n % 20)], task = 1 + Math.floor(n / 20);
    if (task > 30) { return; }
    waiting.set(alias + task, performance.now()); taps++;
    await c.act('check', alias, task);
    await sleep(700 + Math.random() * 600);
  }
}));
const active = (Date.now() - start) / 1000;
for (let i = 0; i < 50 && waiting.size; i++) { await sleep(100); }
delays.sort((a, b) => a - b);
const at = (q) => Math.round(delays[Math.floor((delays.length - 1) * q)]);
const used = process.cpuUsage(cpu);
console.log(JSON.stringify({ taps, arrived: delays.length, logged: host.state.n - 1, median_ms: at(0.5), p95_ms: at(0.95), max_ms: at(1), largest_message_kb: +(largest / 1024).toFixed(1), sent_kb_per_s: +(bytes / 1024 / active).toFixed(1), cpu_percent_all_clients: Math.round((used.user + used.system) / 10000 / active) }, null, 1));
process.exit(waiting.size || at(0.95) > 2000 ? 1 : 0);
