/* Whole sessions over a simulated network with loss, relay cuts and attackers. */
import test from 'node:test';
import assert from 'node:assert';
import { Host, createEvent, importEvent } from '../../public/assets/js/core/host.mjs';
import { BoardClient, TaClient } from '../../public/assets/js/core/client.mjs';
import * as C from '../../public/assets/js/core/crypto.mjs';
import * as A from '../../public/assets/js/core/alias.mjs';
import { makeLink, parseLink } from '../../public/assets/js/core/links.mjs';
import { b64, unb64, random } from '../../public/assets/js/core/bytes.mjs';

class World {
  constructor() { this.now = 1e12; this.nets = []; this.nodes = []; this.wires = []; this.loss = 0; this.cut = new Set(); }
  /** mode "all": the instructor, on every relay. mode "one": one relay at a time. */
  net(mode) {
    const world = this;
    const n = { mode, relay: 0, topics: [], seen: new Set(), up: true, onmessage() {}, ontick() {}, onstate() {},
      on: (r) => n.up && !world.cut.has(r) && (mode === 'all' || n.relay === r),
      subscribe(t) { n.topics = t; }, rotate() { n.relay = (n.relay + 1) % 2; world.states(); },
      publish(topic, wire) {
        world.wires.push({ topic, wire });
        for (const r of [0, 1]) {
          if (!n.on(r)) { continue; }
          for (const o of world.nets) {
            if (!o.on(r) || !o.topics.includes(topic) || Math.random() < world.loss) { continue; }
            const id = b64(wire.subarray(1, 13));
            if (o.seen.has(id)) { continue; }
            o.seen.add(id);
            o.onmessage(topic, wire);
          }
        }
      } };
    this.nets.push(n);
    return n;
  }
  states() { for (const n of this.nets) { n.onstate({ connected: n.on(0) || n.on(1) }); } }
  async settle() { for (let i = 0; i < 12; i++) { await Promise.all(this.nodes.map((n) => n.queue)); } }
  async run(seconds) { for (let i = 0; i < seconds; i++) { this.now += 1000; if (this.later) { const f = this.later; this.later = null; f(); } for (const n of this.nets) { if (n.up) { n.ontick(); } } await this.settle(); } }
  async host(data, extra = {}) {
    const saved = { event: null, log: [...data.log] };
    const h = new Host({ ...data, transport: this.net('all'), clock: () => this.now, defer: (fn) => { this.later = fn; }, ...extra,
      store: { commit: async (e, entries) => { saved.event = structuredClone(e); saved.log.push(...entries); } } });
    h.saved = saved;
    this.nodes.push(h);
    await h.start();
    return h;
  }
  async client(Type, link, clockError = 0, rec = null) {
    const p = link && parseLink(link);
    const c = new Type({ rec: rec || { id: p.eventId, secret: p.secret, fp: p.fp, relays: p.relays }, transport: this.net('one'),
      store: { save: async () => {} }, clock: () => this.now + clockError, onchange: (what, detail) => { if (what === 'refused') { c.refused = detail; } } });
    this.nodes.push(c);
    await c.start();
    this.states();
    await this.settle();
    return c;
  }
}
const link = (h, kind) => { const l = h.links('https://x.test/')[kind]; return makeLink(l.base, l.kind, l); };
const boardOf = (c) => Object.fromEntries((c.rec.board ? c.rec.board.rows : []).map((r) => [r[0], r[1]]));

async function setup({ tas = 1, tasks = 3, people = 6 } = {}) {
  const w = new World();
  const h = await w.host(await createEvent({ title: 'Test', tasks: Array(tasks).fill(''), aliases: A.generate(people) }, w.now));
  h.openWindow();
  const list = [];
  for (let i = 0; i < tas; i++) { list.push(await enroll(w, h, 'TA ' + i)); }
  return { w, h, tas: list, people: h.event.aliases };
}
async function enroll(w, h, name) {
  const c = await w.client(TaClient, link(h, 'ta'));
  await c.enroll(name);
  await w.run(2);
  assert.strictEqual(c.phase, 'pin');
  assert.ok(await h.approve([...h.pending.values()].find((p) => p.name === name).req, c.pin));
  await w.run(2);
  assert.strictEqual(c.phase, 'enrolled');
  return c;
}

test('enroll, check, undo, and the view-only display follows', async () => {
  const { w, h, tas: [ta], people } = await setup();
  const view = await w.client(BoardClient, link(h, 'view'));
  await w.run(2);
  await ta.act('check', people[0], 1);
  assert.ok(ta.view().find((r) => r.alias === people[0]).pending.has(1), 'pending until confirmed');
  await w.run(2);
  assert.strictEqual(boardOf(view)[people[0]], '1');
  assert.strictEqual(ta.rec.queue.length, 0);
  assert.deepStrictEqual(ta.recent[0].slice(0, 4), [people[0], 1, 'check', 'TA 0']);
  await ta.act('undo', people[0], 1);
  await w.run(2);
  assert.strictEqual(boardOf(view)[people[0]], '');
  await ta.act('undo', people[0], 1);
  await w.run(2);
  assert.strictEqual(ta.refused[0].reason, 'nothing-to-undo');
  await ta.act('like'); await ta.act('like');
  await w.run(2);
  assert.strictEqual(view.rec.board.likes, 1);
});

test('a wrong PIN ends the request, and forged requests get another PIN', async () => {
  const { w, h } = await setup({ tas: 0 });
  const c = await w.client(TaClient, link(h, 'ta')), thief = await w.client(TaClient, link(h, 'ta'));
  await c.enroll('Kim'); await w.run(1);
  await thief.enroll('Kim'); await w.run(1);
  assert.strictEqual(thief.phase, 'refused');
  assert.strictEqual(thief.reason, 'busy');
  const [p] = h.pending.values();
  assert.strictEqual(p.pub, c.rec.pub);
  assert.strictEqual(await h.approve(p.req, c.pin === '000000' ? '111111' : '000000'), false);
  await w.run(1);
  assert.strictEqual(c.phase, 'refused');
  await assert.rejects(h.approve(p.req, c.pin));
  assert.strictEqual(Object.keys(h.event.tas).length, 0);
  h.closeWindow();
  await c.enroll('Kim'); await w.run(1);
  assert.strictEqual(c.reason, 'closed');
});

test('the challenge is only sent after the key is fixed', async () => {
  const { w, h } = await setup({ tas: 0 });
  const c = await w.client(TaClient, link(h, 'ta'));
  await c.enroll('Kim'); await w.run(8);
  const [p] = h.pending.values(), first = p.challenge;
  await c.sendEnroll(); await w.run(2);
  assert.strictEqual(h.pending.get(p.req).challenge, first);
  assert.strictEqual(p.nonce, c.rec.nonce);
});

test('forged, replayed and foreign messages change nothing', async () => {
  const { w, h, tas: [ta], people } = await setup();
  const { up } = h.channels.ta, id = h.event.id;
  await ta.act('check', people[0], 1); await w.run(2);
  const recorded = w.wires.filter((x) => x.topic === up).at(-1);
  await ta.act('undo', people[0], 1); await w.run(2);
  const n = h.state.n;
  const thief = await C.newSigningKey(false);
  const msg = { t: 'act', ta: 'a1', seq: 99, base: 99, a: { k: 'check', alias: people[0], task: 1 } };
  for (const wire of [recorded.wire, await C.seal(h.channels.ta.key, id, up, msg), await C.seal(h.channels.ta.key, id, up, msg, thief.privateKey),
    await C.seal(h.channels.ta.key, id, up, { ...msg, ta: '__proto__' }, thief.privateKey), random(100)]) { h.transport.onmessage(up, wire); }
  await w.run(2);
  assert.strictEqual(h.state.n, n);
  // A TA cannot forge a board either.
  const fake = { ...h.boardMessage(), ver: h.event.ver + 1e9, title: 'Fake' };
  const viewer = await w.client(BoardClient, link(h, 'view'));
  viewer.transport.onmessage(viewer.board.board, await C.seal(viewer.board.key, id, viewer.board.board, fake, thief.privateKey));
  viewer.transport.onmessage(viewer.board.board, await C.seal(viewer.board.key, id, viewer.board.board, { ...fake, pub: thief.pub }, thief.privateKey));
  await w.run(6);
  assert.strictEqual(viewer.rec.board.title, 'Test');
});

test('40% message loss: every tap arrives exactly once and in order', async () => {
  const { w, h, tas, people } = await setup({ tas: 3, tasks: 10 });
  w.loss = 0.4;
  const expected = {};
  for (let i = 0; i < 90; i++) {
    const who = i % 3, alias = people[who], task = 1 + (random(1)[0] % 10), key = alias + task;
    expected[key] = !expected[key];
    await tas[who].act(expected[key] ? 'check' : 'undo', alias, task);
    if (i % 4 === 0) { await w.run(1); }
  }
  await w.run(120);
  w.loss = 0;
  await w.run(20);
  const got = {};
  h.state.done.forEach((m, a) => m.forEach((_, t) => { got[a + t] = true; }));
  assert.deepStrictEqual(Object.keys(got).sort(), Object.keys(expected).filter((k) => expected[k]).sort());
  assert.strictEqual(h.state.n, 92, 'two entries at the start plus 90 actions');
  tas.forEach((t) => assert.strictEqual(t.rec.queue.length, 0));
});

test('a cut relay: clients move to the other one and nobody is split off', async () => {
  const { w, h, tas: [ta], people } = await setup();
  const view = await w.client(BoardClient, link(h, 'view'));
  view.transport.relay = 1; w.states();
  await w.run(3);
  w.cut.add(0); w.states();
  await ta.act('check', people[0], 2);
  await w.run(2);
  assert.strictEqual(ta.status !== 'live' || ta.rec.queue.length === 1, true);
  ta.transport.rotate();          // what the relay worker does when its connection drops
  await w.run(5);
  assert.strictEqual(boardOf(view)[people[0]], '2');
  assert.strictEqual(ta.rec.queue.length, 0);
});

test('taps made while the laptop sleeps arrive later and are flagged', async () => {
  const { w, h, tas: [ta], people } = await setup();
  h.transport.up = false;
  await ta.act('check', people[1], 1);
  await w.run(600);
  assert.strictEqual(ta.status === 'live', false);
  h.transport.up = true; w.states();
  await w.run(50);
  const e = h.state.entries.at(-1);
  assert.strictEqual(e.alias, people[1]);
  assert.ok(e.late);
});

test('a phone clock that is an hour off does not matter', async () => {
  const { w, h, people } = await setup({ tas: 0 });
  const c = await w.client(TaClient, link(h, 'ta'), -3600e3);
  await c.enroll('Off'); await w.run(2);
  await h.approve([...h.pending.keys()][0], c.pin); await w.run(2);
  await c.act('check', people[0], 1); await w.run(2);
  const e = h.state.entries.at(-1);
  assert.ok(!e.late && Math.abs(e.tap - e.ts) < 3000);
});

test('revoking a TA stops them; voiding reports affected places', async () => {
  const { w, h, tas: [bad], people } = await setup({ tasks: 2 });
  await bad.act('check', people[0], 1); await bad.act('check', people[0], 2); await w.run(3);
  assert.deepStrictEqual(await h.revokeTa('a1', true), [{ alias: people[0], place: 1 }]);
  const n = h.state.n;
  await w.run(2);
  assert.strictEqual(bad.phase, 'revoked');
  assert.strictEqual(bad.rec.privateKey, null);
  await bad.act('check', people[1], 1); await w.run(2);
  assert.strictEqual(h.state.n, n);
});

test('another laptop takes over: no new enrollment, the old one stops', async () => {
  const { w, h, tas: [ta], people } = await setup();
  const view = await w.client(BoardClient, link(h, 'view'));
  await ta.act('check', people[0], 1); await w.run(3);
  const file = await C.lockFile(h.exportData(), 'pass phrase');
  await ta.act('check', people[0], 2); await w.run(3);     // after the export, so not in the file
  h.transport.up = false;
  const h2 = await w.host(await importEvent(await C.unlockFile(file, 'pass phrase')));
  w.states();
  await w.run(4);
  assert.strictEqual(view.rec.board.epoch, 2);
  assert.strictEqual(boardOf(view)[people[0]], '1');
  await ta.act('check', people[2], 3); await w.run(4);
  assert.strictEqual(boardOf(view)[people[2]], '3');
  h.transport.up = true; w.states();
  await w.run(20);
  assert.ok(h.takenOver);
  assert.strictEqual(boardOf(view)[people[2]], '3');
  await assert.rejects(h.act('check', people[3], 1));
  assert.ok(!h2.takenOver);
});

test('damaged event files are refused', async () => {
  const { h } = await setup({ tas: 0 });
  const good = () => structuredClone(h.exportData());
  await importEvent(good());
  const cases = [(d) => { d.log.shift(); }, (d) => { d.event.secret = 'AAAA'; }, (d) => { d.event.pub = b64(random(65)); }, (d) => { delete d.event.tas; }, (d) => { d.event.relays = ['http://x']; }];
  for (const f of cases) { const d = good(); f(d); await assert.rejects(importEvent(d), /complete event/); }
  await assert.rejects(importEvent(null));
});

test('themes reach late joiners, follow changes, and can be removed', async () => {
  const { w, h } = await setup({ tas: 0 });
  const theme = { id: 't1', name: 'Uni', primary: '#0039a6', accent: '#cc0000', header: '#ffffff', logo: '', logoDark: '' };
  await h.setTheme(theme, 't1'); await w.run(6);
  const view = await w.client(BoardClient, link(h, 'view'));
  await w.run(10);
  assert.deepStrictEqual(view.rec.theme, theme);
  await h.setTheme({ ...theme, primary: '#00aa00' }, 't1'); await w.run(10);
  assert.strictEqual(view.rec.theme.primary, '#00aa00');
  await h.setTheme(null, ''); await w.run(3);
  assert.strictEqual(view.rec.theme, null);
});

test('event changes: tasks, participants, settings', async () => {
  const { w, h, tas: [ta], people } = await setup();
  await ta.act('check', people[0], 3); await w.run(2);
  await assert.rejects(h.update({ tasks: ['a', 'b'] }), /Task 3/);
  await h.update({ tasks: ['a', 'b', 'c', 'd'], title: ' New  title ' });
  await h.update({ remove: people[0] }); await h.update({ remove: people[1] });
  await w.run(2);
  assert.strictEqual(ta.rec.board.title, 'New title');
  assert.strictEqual(ta.rec.board.tasks.length, 4);
  assert.ok(!(people[0] in boardOf(ta)) && !(people[1] in boardOf(ta)));
  assert.ok(h.event.withdrawn.includes(people[0]) && !h.event.aliases.includes(people[1]));
  await h.update({ add: [people[0]] }); await w.run(2);
  assert.strictEqual(boardOf(ta)[people[0]], '3');
  await assert.rejects(h.update({ relays: ['http://x'] }));
});

test('sharing a place: one minute by default, can be changed, and older events get it for later finishers', async () => {
  const { w, h, tas: [ta], people } = await setup({ tasks: 1 });
  const place = (alias) => { const r = ta.view().find((x) => x.alias === alias); return [r.rank, r.place, r.tied]; };
  await ta.act('check', people[0], 1); await w.run(30);
  await ta.act('check', people[1], 1); await w.run(40);
  await ta.act('check', people[2], 1); await w.run(3);
  assert.deepStrictEqual(people.slice(0, 3).map(place), [[1, 1, true], [1, 1, true], [3, 3, false]]);
  for (const bad of [-1, 61, 'x']) { await assert.rejects(h.update({ tieMinutes: bad }), /0 to 60/); }
  await h.update({ tieMinutes: 0, tasks: ['a', 'b'] });
  assert.deepStrictEqual([h.state.window, h.state.count], [0, 2], 'both changes in one step');

  const event = await createEvent({ title: 'Old', tasks: [''], aliases: people }, w.now);
  event.log.length = 1;                         // as saved before the setting existed
  for (const [i, alias] of people.slice(0, 2).entries()) { event.log.push({ n: i + 2, ts: w.now + i + 1, k: 'check', alias, task: 1, by: 'instructor' }); }
  w.now += 1000;
  const old = await w.host(event);
  assert.strictEqual(old.state.window, 60000);
  assert.deepStrictEqual([...old.state.awards.values()].map((a) => a.place), [1, 2], 'places already taken stay');
});

test('at most one board per second, however many devices ask', async () => {
  const { w, h } = await setup({ tas: 0 });
  await w.run(3);
  const { sync, board, key } = h.channels.board;
  const before = w.wires.filter((x) => x.topic === board).length;
  for (let i = 0; i < 50; i++) { h.transport.onmessage(sync, await C.seal(key, h.event.id, sync, { t: 'sync' })); }
  await w.settle(); await w.run(1);
  assert.ok(w.wires.filter((x) => x.topic === board).length - before <= 2);
});

test('the largest allowed event fits into one message', async () => {
  const w = new World();
  const h = await w.host(await createEvent({ title: 'x'.repeat(80), tasks: Array(35).fill('x'.repeat(24)), aliases: A.generate(400) }, w.now));
  for (const a of h.event.aliases) { h.state.done.set(a, new Map(Array.from({ length: 35 }, (_, i) => [i + 1, { ts: 1 }]))); }
  const { board, key } = h.channels.board;
  const wire = await C.seal(key, h.event.id, board, h.boardMessage(), h.key);
  assert.ok(wire.length < 50000, String(wire.length));
});
