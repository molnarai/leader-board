/* Owns the relay connections. Runs in a worker because browsers slow down
   timers of hidden pages, and the instructor often projects another tab.

   Mode "all" keeps every relay connected (instructor). Mode "one" uses one at
   a time and moves to the next when it fails (phones, displays). */
import mqtt from '../vendor/mqtt/mqtt.esm.js';

let mode = 'one', relays = [], topics = [], links = new Map(), current = 0, failures = 0, timer = 0;
const post = (m) => self.postMessage(m);

const options = () => ({
  protocolVersion: 4, clean: true, keepalive: 30, connectTimeout: 8000, resubscribe: false, queueQoSZero: false,
  timerVariant: 'native', clientId: 'lb' + [...crypto.getRandomValues(new Uint8Array(10))].map((b) => (b % 36).toString(36)).join('')
});

function report() {
  post({ ev: 'state', relays: relays.map((url) => ({ url, up: !!(links.get(url) && links.get(url).up) })) });
}

function open(url) {
  const link = { up: false, client: mqtt.connect(url, { ...options(), reconnectPeriod: mode === 'all' ? 3000 : 0 }) };
  links.set(url, link);
  link.client.on('connect', () => {
    link.client.subscribe(topics, { qos: 0 }, (err) => {
      if (err || links.get(url) !== link) { return; }
      link.up = true;
      failures = 0;
      report();
    });
  });
  link.client.on('message', (topic, payload) => { post({ ev: 'msg', topic, wire: new Uint8Array(payload) }); });
  link.client.on('error', () => {});
  link.client.on('close', () => {
    if (links.get(url) !== link) { return; }
    link.up = false;
    report();
    if (mode === 'one') { close(url); next(); }
  });
}
function close(url) {
  const link = links.get(url);
  links.delete(url);
  if (link) { link.client.end(true); }
}
/** Moves on to the next relay. Waits longer after each full round of failures. */
function next() {
  clearTimeout(timer);
  failures++;
  current = (current + 1) % relays.length;
  const rounds = Math.floor(failures / relays.length);
  timer = setTimeout(() => open(relays[current]), Math.min(500 + rounds * 1000, 8000));
}
function restart() {
  clearTimeout(timer);
  [...links.keys()].forEach(close);
  current = Math.min(current, relays.length - 1);
  if (mode === 'all') { relays.forEach(open); } else { open(relays[current]); }
  report();
}

/** Sends a random message to a random topic and waits for it to come back. */
function test(url) {
  const started = Date.now();
  const client = mqtt.connect(url, { ...options(), reconnectPeriod: 0 });
  let done = false;
  const finish = (ok) => { if (!done) { done = true; clearTimeout(limit); client.end(true); post({ ev: 'test', url, ok, ms: Date.now() - started }); } };
  const limit = setTimeout(() => finish(false), 10000);
  const topic = 'lb/test/' + options().clientId;
  client.on('connect', () => client.subscribe(topic, (err) => { if (err) { finish(false); } else { client.publish(topic, 'test'); } }));
  client.on('message', () => finish(true));
  client.on('error', () => finish(false));
  client.on('close', () => finish(false));
}

self.onmessage = ({ data: m }) => {
  if (m.cmd === 'start') { ({ mode, relays, topics } = m); restart(); }
  if (m.cmd === 'relays') { relays = m.relays; restart(); }
  if (m.cmd === 'pub') { for (const l of links.values()) { if (l.up) { l.client.publish(m.topic, m.wire); } } }
  if (m.cmd === 'rotate' && mode === 'one' && relays.length > 1) { close(relays[current]); next(); report(); }
  if (m.cmd === 'test') { test(m.url); }
};

let last = Date.now();
setInterval(() => {
  const now = Date.now();
  // A long gap means the device slept. Old connections look open but are dead.
  if (now - last > 10000 && relays.length) { restart(); }
  last = now;
  post({ ev: 'tick' });
}, 1000);
