/* Crypto, links, aliases, log and themes. */
import { checkPassphrase } from '../../public/assets/js/core/passphrase.mjs';
import test from 'node:test';
import assert from 'node:assert';
import * as C from '../../public/assets/js/core/crypto.mjs';
import * as A from '../../public/assets/js/core/alias.mjs';
import * as L from '../../public/assets/js/core/log.mjs';
import * as T from '../../public/assets/js/core/theme.mjs';
import { makeLink, parseLink, relayUrl, DEFAULT_RELAYS } from '../../public/assets/js/core/links.mjs';
import { random, b64, unb64, concat } from '../../public/assets/js/core/bytes.mjs';

test('sealed messages: tampering, moving and forging are detected', async () => {
  const ch = await C.sessionChannels(random(32));
  const { key, up, down } = ch.ta;
  const me = await C.newSigningKey(false), other = await C.newSigningKey(false);
  const wire = await C.seal(key, 'event111', up, { t: 'act', x: 'ä' }, me.privateKey);
  const opened = await C.open(key, 'event111', up, wire);
  assert.strictEqual(opened.message.x, 'ä');
  assert.ok(await C.verify(opened, me.pub, 'event111', up));
  assert.ok(!await C.verify(opened, other.pub, 'event111', up), 'other key');
  assert.strictEqual(await C.open(key, 'event111', down, wire), null, 'other topic');
  assert.strictEqual(await C.open(key, 'event222', up, wire), null, 'other event');
  assert.strictEqual(await C.open(ch.board.key, 'event111', up, wire), null, 'board key');
  for (const i of [0, 5, 20, wire.length - 1]) { const bad = wire.slice(); bad[i] ^= 1; assert.strictEqual(await C.open(key, 'event111', up, bad), null); }
  const unsigned = await C.open(key, 'event111', up, await C.seal(key, 'event111', up, { t: 'act' }));
  assert.ok(!await C.verify(unsigned, me.pub, 'event111', up), 'unsigned');
  assert.strictEqual(await C.open(key, 'event111', up, new Uint8Array(3)), null);
  await assert.rejects(C.seal(key, 'e', up, { t: 'x', big: 'x'.repeat(70000) }));
});

test('a viewer holding the board secret has different keys and topics', async () => {
  const s = random(32), ch = await C.sessionChannels(s), viewer = await C.boardChannel(ch.boardSecret);
  assert.strictEqual(viewer.board, ch.board.board);
  assert.notStrictEqual(b64(ch.boardSecret), b64(s));
  assert.strictEqual(new Set([ch.ta.up, ch.ta.down, ch.board.board, ch.board.sync]).size, 4);
  const again = await C.sessionChannels(s);
  assert.strictEqual(again.ta.up, ch.ta.up);
});

test('the PIN depends on key, nonce and challenge', async () => {
  const { pinKey } = await C.sessionChannels(random(32));
  const { pub } = await C.newSigningKey(false);
  const [n, c] = [b64(random(16)), b64(random(16))];
  const p = await C.pin(pinKey, pub, n, c);
  assert.match(p, /^\d{6}$/);
  assert.strictEqual(await C.pin(pinKey, pub, n, c), p);
  const others = new Set();
  for (let i = 0; i < 20; i++) { others.add(await C.pin(pinKey, pub, n, b64(random(16)))); }
  assert.ok(others.size > 15);
});

test('TA keys cannot be exported', async () => {
  await assert.rejects(C.exportPrivateKey((await C.newSigningKey(false)).privateKey));
});

test('passphrase messages while typing and when saving', () => {
  const kinds = (...args) => { const r = checkPassphrase(...args); return [r.first.kind, r.second.kind, r.ok]; };
  assert.deepStrictEqual(kinds('', ''), ['', '', false], 'no complaints before typing');
  assert.deepStrictEqual(kinds('', '', true), ['bad', 'bad', false]);
  assert.deepStrictEqual(kinds('123456789', ''), ['bad', '', false]);
  assert.match(checkPassphrase('123456789', '').first.text, /1 more character needed/);
  assert.deepStrictEqual(kinds('1234567890', '12345'), ['ok', '', false], 'still typing');
  assert.deepStrictEqual(kinds('1234567890', '12345', true), ['ok', 'bad', false]);
  assert.deepStrictEqual(kinds('1234567890', '12x'), ['ok', 'bad', false]);
  assert.deepStrictEqual(kinds('1234567890', '1234567890'), ['ok', 'ok', true]);
  assert.deepStrictEqual(kinds('short', 'short'), ['bad', '', false]);
  for (const p of [' four random words', 'four random words ']) { assert.deepStrictEqual(kinds(p, p), ['bad', '', false]); }
});

test('event files open only with the right passphrase', async () => {
  const file = await C.lockFile({ a: 1 }, 'correct horse');
  assert.ok(!file.includes('"a"'));
  assert.deepStrictEqual(await C.unlockFile(file, 'correct horse'), { a: 1 });
  await assert.rejects(C.unlockFile(file, 'wrong'), /Wrong passphrase/);
  await assert.rejects(C.unlockFile('hello', 'x'), /not a Leader Board/);
});

test('links round-trip and reject anything else', () => {
  const v = { eventId: 'abcd2345', secret: random(32), fp: b64(random(32)), relays: [DEFAULT_RELAYS[1], 'wss://relay.example.org/mqtt'] };
  for (const kind of ['ta', 'view']) {
    const link = makeLink('https://leader-board.molnar.ai/admin.html', kind, v);
    const p = parseLink(link);
    assert.deepStrictEqual(p, { kind, ...v });
    assert.ok(link.length < 300);
    assert.ok(!link.split('#')[0].includes(v.eventId));
    assert.strictEqual(parseLink(link.replace('lb1/', 'lb2/')), null);
    assert.strictEqual(parseLink(link.slice(0, -60)), null);
  }
  assert.strictEqual(parseLink('https://example.org/'), null);
  assert.throws(() => relayUrl('http://x.org'));
  assert.throws(() => relayUrl('ws://x.org'));
  assert.throws(() => relayUrl('wss://user:pw@x.org'));
  assert.strictEqual(relayUrl('ws://localhost:9001'), 'ws://localhost:9001/');
});

test('200 aliases are at least 5 edits apart, 400 at least 3', () => {
  for (const [count, min] of [[200, 5], [400, 3]]) {
    const list = A.generate(count);
    assert.strictEqual(new Set(list).size, count);
    for (let i = 0; i < count; i++) { for (let j = 0; j < i; j++) { assert.ok(A.distance(list[i], list[j], min) >= min, list[i] + ' ' + list[j]); } }
  }
});

test('the check character catches every single wrong letter and neighbour swap', () => {
  const abc = 'abcdefghijklmnopqrstuvwxyz-';
  for (const alias of A.generate(30)) {
    const c = A.checkChar(alias);
    for (let i = 0; i < alias.length; i++) {
      for (const x of abc) { if (x !== alias[i]) { assert.notStrictEqual(A.checkChar(alias.slice(0, i) + x + alias.slice(i + 1)), c); } }
      if (i && alias[i] !== alias[i - 1]) { assert.notStrictEqual(A.checkChar(alias.slice(0, i - 1) + alias[i] + alias[i - 1] + alias.slice(i + 1)), c); }
    }
  }
});

test('scanned tags: exact, misread, ambiguous, foreign', () => {
  const roster = ['amber-falcon', 'brave-otter', 'cat-one', 'cat-two'];
  const good = A.tagPayload('abcd2345', 'amber-falcon');
  assert.deepStrictEqual(A.matchTag(good, 'abcd2345', roster), { status: 'exact', alias: 'amber-falcon', mac: null });
  assert.deepStrictEqual(A.matchTag(good.replace('amber', 'amfer'), 'abcd2345', roster), { status: 'suggest', alias: 'amber-falcon' });
  assert.strictEqual(A.matchTag('lb1|abcd2345|cat-tne|A', 'abcd2345', roster).status, 'choose');
  assert.strictEqual(A.matchTag(A.tagPayload('zzzz9999', 'lunar-lynx'), 'abcd2345', roster).status, 'other');
  assert.strictEqual(A.matchTag(A.tagPayload('zzzz9999', 'amber-falcon'), 'abcd2345', roster).status, 'other');
  assert.strictEqual(A.matchTag('https://example.org', 'abcd2345', roster).status, 'unknown');
});

test('typed aliases are cleaned and checked', () => {
  const r = A.parseList('Brave Otter\n\n  Éclair 7 \nbrave-otter\nBrave Ottes\nada@example.org\nx', ['lunar-lynx']);
  assert.deepStrictEqual(r.aliases, ['brave-otter', 'eclair-7']);
  assert.strictEqual(r.problems.length, 4);
  assert.deepStrictEqual(A.search('OTT', r.aliases), ['brave-otter']);
  assert.strictEqual(A.display('brave-otter'), 'Brave Otter');
});

/* ---- Log ---------------------------------------------------------------- */

const names = ['a', 'b', 'c', 'd', 'e'];
function world(count = 2) {
  const w = { t: 1000, s: L.replay([{ n: 1, ts: 1, k: 'tasks', count }]) };
  w.do = (k, alias, task, by = 'a1', extra = {}) => {
    w.t += 1000;
    const v = L.judge(w.s, { aliases: names, undoMinutes: 10 }, { k, alias, task, by, ...extra }, w.t);
    if (v.entry) { L.apply(w.s, v.entry); }
    return v;
  };
  w.add = (e) => L.apply(w.s, L.stamp(w.s, e, w.t += 1000));
  w.finish = (alias, by) => { for (let i = 1; i <= w.s.count; i++) { w.do('check', alias, i, by); } };
  w.places = () => Object.fromEntries([...w.s.awards].map(([a, v]) => [a, v.place]));
  return w;
}

test('check, undo, re-check, and what is refused', () => {
  const w = world();
  assert.ok(w.do('check', 'a', 1).entry);
  assert.deepStrictEqual(w.do('check', 'a', 1), { same: true });
  assert.ok(w.do('undo', 'a', 1, 'a2').entry);
  assert.deepStrictEqual(w.do('undo', 'a', 1), { reject: 'nothing-to-undo' });
  assert.ok(w.do('check', 'a', 1).entry);
  assert.deepStrictEqual(w.do('check', 'zz', 1), { reject: 'no-alias' });
  for (const bad of [0, 3, 1.5, '1', undefined]) { assert.deepStrictEqual(w.do('check', 'a', bad), { reject: 'no-task' }); }
});

test('undo limit uses the tap time; the instructor has no limit', () => {
  const w = world();
  w.do('check', 'a', 1);
  const checked = w.t;
  w.t += 20 * 60000;
  assert.deepStrictEqual(w.do('undo', 'a', 1), { reject: 'undo-too-late' });
  const late = w.do('undo', 'a', 1, 'a1', { tap: checked + 5000 });
  assert.ok(late.entry.late, 'tapped in time, arrived late');
  w.do('check', 'a', 1);
  w.t += 20 * 60000;
  assert.ok(w.do('undo', 'a', 1, L.HOST).entry);
});

test('podium is frozen, revocation opens the place', () => {
  const w = world();
  ['a', 'b', 'c', 'd'].forEach((x) => w.finish(x));
  assert.deepStrictEqual(w.places(), { a: 1, b: 2, c: 3 });
  w.do('undo', 'a', 1);
  assert.strictEqual(w.places().a, 1);
  w.add({ k: 'award-revoke', alias: 'b' });
  assert.strictEqual(w.places().b, undefined);
  w.finish('e');
  assert.strictEqual(w.places().e, 2);
});

test('equal finishing times share a place and the next one is skipped', () => {
  // Lowering the number of tasks completes several people at once.
  const s = L.replay([{ n: 1, ts: 1, k: 'tasks', count: 2 }, { n: 2, ts: 2, k: 'check', alias: 'a', task: 1, by: 'x' },
    { n: 3, ts: 3, k: 'check', alias: 'b', task: 1, by: 'x' }]);
  s.done.get('b').get(1).ts = 2;      // force a tie, which arrival order never produces
  L.apply(s, { n: 4, ts: 4, k: 'tasks', count: 1 });
  L.apply(s, { n: 5, ts: 5, k: 'check', alias: 'c', task: 1, by: 'x' });
  assert.deepStrictEqual([...s.awards].map(([a, v]) => [a, v.place]), [['a', 1], ['b', 1], ['c', 3]]);
  assert.ok(L.standings(s, ['a', 'b', 'c'])[0].tied);
  assert.deepStrictEqual(L.standings(s, ['a', 'b', 'c']).map((r) => r.rank), [1, 1, 3]);
});

test('ranking: count, then place, then earliest finish; equal counts share a rank', () => {
  const w = world(3);
  w.do('check', 'b', 1); w.do('check', 'a', 1); w.do('check', 'c', 1); w.do('check', 'c', 2);
  const rows = L.standings(w.s, names);
  assert.deepStrictEqual(rows.map((r) => r.alias), ['c', 'b', 'a', 'd', 'e']);
  assert.deepStrictEqual(rows.map((r) => r.rank), [1, 2, 2, 4, 4]);
});

test('podium winners are numbered 1, 2, 3; later finishers continue by finishing time', () => {
  const w = world();
  ['d', 'b', 'e', 'a', 'c'].forEach((x) => w.finish(x));
  const rows = L.standings(w.s, names);
  assert.deepStrictEqual(rows.map((r) => [r.alias, r.place, r.rank]), [['d', 1, 1], ['b', 2, 2], ['e', 3, 3], ['a', 0, 4], ['c', 0, 5]]);
  // Equal times after the podium share a number and the next one is skipped.
  const crowd = ['p', 'q', 'r', 's', 't', 'u', 'v'], s = L.replay([{ n: 1, ts: 1, k: 'tasks', count: 2 }]);
  crowd.forEach((alias, i) => L.apply(s, { n: i + 2, ts: i + 2, k: 'check', alias, task: 1, by: 'x' }));
  s.done.get('t').get(1).ts = s.done.get('s').get(1).ts;
  assert.deepStrictEqual(L.standings(s, crowd).map((r) => r.rank), [1, 1, 1, 1, 1, 1, 1], 'nobody has finished');
  L.apply(s, { n: 9, ts: 9, k: 'tasks', count: 1 });
  assert.deepStrictEqual(L.standings(s, crowd).map((r) => [r.alias, r.rank]), [['p', 1], ['q', 2], ['r', 3], ['s', 4], ['t', 4], ['u', 6], ['v', 7]]);
});

/** Everyone finishes a one-task event at the given second; returns places and board numbers. */
function race(seconds, ms, change) {
  const s = L.replay([{ n: 1, ts: 1, k: 'tasks', count: 1 }, { n: 2, ts: 2, k: 'window', ms }]);
  seconds.forEach((sec, i) => {
    if (change && change.before === i) { L.apply(s, L.stamp(s, { k: 'window', ms: change.ms }, sec * 1000)); }
    L.apply(s, L.stamp(s, { k: 'check', alias: 'p' + i, task: 1, by: 'x' }, sec * 1000));
  });
  const rows = L.standings(s, seconds.map((_, i) => 'p' + i));
  return { s, places: rows.map((r) => r.place), ranks: rows.map((r) => r.rank) };
}

test('finishing within the time window shares the place; the window starts with its first holder', () => {
  // 100 s and 159 s are each within a minute of the one before, but 161 s is not within a minute of 100 s.
  const { places, ranks } = race([100, 159, 161, 300], 60000);
  assert.deepStrictEqual([places, ranks], [[1, 1, 3, 0], [1, 1, 3, 4]]);
  assert.deepStrictEqual(race([100, 160, 160.001], 60000).places, [1, 1, 3], 'the limit itself still counts');
  assert.deepStrictEqual(race([100, 200, 300, 330, 360, 361], 60000).places, [1, 2, 3, 3, 3, 0]);
});

test('the window also applies after the podium, and 0 switches it off', () => {
  const at = [100, 200, 300, 400, 459, 461, 500, 600];
  assert.deepStrictEqual(race(at, 60000).ranks, [1, 2, 3, 4, 4, 6, 6, 8]);
  assert.deepStrictEqual(race(at, 0).ranks, [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('changing the window leaves places already taken alone', () => {
  assert.deepStrictEqual(race([100, 130, 145, 400], 0, { before: 2, ms: 60000 }).places, [1, 2, 2, 0]);
  assert.deepStrictEqual(race([100, 130, 145, 400], 60000, { before: 2, ms: 0 }).places, [1, 1, 3, 0]);
});

test('after a place is revoked, the window follows the remaining holders', () => {
  const { s } = race([100, 130], 60000);
  L.apply(s, L.stamp(s, { k: 'award-revoke', alias: 'p0' }, 140000));
  L.apply(s, L.stamp(s, { k: 'check', alias: 'z', task: 1, by: 'x' }, 180000));
  assert.deepStrictEqual([...s.awards].map(([a, v]) => [a, v.place]), [['p1', 1], ['z', 1]]);
});

test('voiding a TA removes their checks and restores what they undid', () => {
  const w = world();
  w.do('check', 'a', 1, 'good'); w.do('undo', 'a', 1, 'bad'); w.finish('b', 'bad');
  w.add({ k: 'void', ta: 'bad' });
  assert.deepStrictEqual([...L.tasksOf(w.s, 'a').keys()], [1]);
  assert.strictEqual(L.tasksOf(w.s, 'b').size, 0);
  assert.strictEqual(w.places().b, 1, 'places stay until revoked');
});

test('replaying the log gives the same state; disorder is refused', () => {
  const w = world(3);
  const pick = (n) => random(1)[0] % n;
  for (let i = 0; i < 400; i++) { w.do(pick(3) ? 'check' : 'undo', names[pick(5)], 1 + pick(3), 'a' + pick(3)); if (i % 100 === 50) { w.add({ k: 'void', ta: 'a' + pick(3) }); } }
  const again = L.replay(JSON.parse(JSON.stringify(w.s.entries)));
  assert.deepStrictEqual(again, w.s);
  assert.throws(() => L.replay([w.s.entries[1]]));
  assert.throws(() => L.replay([w.s.entries[0], { ...w.s.entries[1], ts: 0 }]));
});

test('repeated check and undo is flagged', () => {
  const w = world();
  w.do('check', 'b', 1);
  for (let i = 0; i < 2; i++) { w.do('check', 'a', 1); w.do('undo', 'a', 1); }
  assert.deepStrictEqual([...L.suspicious(w.s.entries)], [3, 4, 5, 6]);
});

/* ---- Themes -------------------------------------------------------------- */

const png = 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a0000', 'hex').toString('base64');
const base = { id: 't1', name: 'Uni', primary: '#0039a6', accent: '#cc0000', header: '#ffffff', logo: png };

test('themes with anything unexpected are refused', () => {
  assert.deepStrictEqual(Object.keys(T.validTheme({ ...base, extra: 1 })), ['id', 'name', 'primary', 'accent', 'header', 'logo', 'logoDark']);
  const bad = [{ primary: 'red' }, { primary: '#fff' }, { accent: '#000000;x:url(a)' }, { logo: 'https://x.org/a.png' }, { name: ' ' }, { id: '../x' },
    { logo: 'data:image/svg+xml;base64,PHN2Zz4=' }, { logo: 'data:image/png;base64,PHN2Zz4=' }, { logo: png + 'A'.repeat(40000) }];
  for (const b of bad) { assert.strictEqual(T.validTheme({ ...base, ...b }), null, JSON.stringify(b).slice(0, 60)); }
});

test('derived colors stay readable for any choice', () => {
  const colors = ['#000000', '#ffffff', '#ffff00', '#0039a6', '#cc0000', '#808080', '#00ff00', '#767679', '#ff8800'];
  for (const primary of colors) for (const header of colors) for (const mode of ['light', 'dark']) {
    const t = T.themeTokens({ ...base, primary, header }, mode);
    const surface = mode === 'dark' ? '#282c34' : '#ffffff', ink = mode === 'dark' ? '#ffffff' : '#282c34';
    const label = primary + ' ' + header + ' ' + mode;
    assert.ok(T.contrast(t['--lb-primary-text'], surface) >= 4.5, 'text ' + label);
    assert.ok(T.contrast(t['--lb-primary-text'], t['--lb-tint']) >= 4.5, 'tint ' + label);
    assert.ok(T.contrast(ink, t['--lb-tint']) >= 4.5, 'ink ' + label);
    assert.ok(T.contrast(t['--lb-on-primary'], primary) >= 3.9, 'button ' + label);
    assert.ok(T.contrast(t['--lb-on-header'], t['--lb-header']) >= 3.9, 'header ' + label);
  }
  assert.deepStrictEqual(T.warnings({ ...base, primary: '#0078d4', header: '#ffffff' }), []);
  assert.ok(T.warnings({ ...base, primary: '#ffff66' }).length);
});
