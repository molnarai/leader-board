/* The receiving side: BoardClient for displays, TaClient for TA phones. */
import { b64, unb64, random } from './bytes.mjs';
import * as C from './crypto.mjs';
import { validTheme } from './theme.mjs';
import { hashOf } from './host.mjs';
import { relayUrl } from './links.mjs';

const SILENT_MS = 40000;      // no sign of the instructor for this long
const SYNC_MS = 4000;
const RESEND_MS = 3000;

export class BoardClient {
  /** rec is the saved record: {id, secret, fp, relays, board?, theme?, ...}. store.save(rec) keeps it. */
  constructor({ rec, transport, store, clock = Date.now, onchange = () => {} }) {
    Object.assign(this, { rec, transport, store, clock, onchange });
    this.connected = false;
    this.heard = 0;
    this.offset = 0;
    this.lastSync = -Infinity;
    this.lastRotate = clock();
    this.need = true;           // a fresh board is needed
    this.queue = Promise.resolve();
  }

  async start() {
    this.board = await C.boardChannel(await this.boardSecret());
    this.transport.onmessage = (topic, wire) => this.enqueue(() => this.receive(topic, wire));
    this.transport.ontick = () => this.enqueue(() => this.tick());
    this.transport.onstate = (s) => {
      const was = this.connected;
      this.connected = s.connected;
      if (s.connected && !was) { this.need = true; this.lastSync = -Infinity; this.enqueue(() => this.tick()); }
      this.onchange('link');
    };
    this.transport.subscribe(this.topics());
  }
  async boardSecret() { return this.rec.secret; }
  topics() { return [this.board.board]; }

  enqueue(job) {
    const run = this.queue.then(job);
    this.queue = run.catch((err) => { console.error(err); });
    return run;
  }

  /** live: hearing the instructor. waiting: connected, but silent. offline: no relay. */
  get status() {
    if (this.heard && this.clock() - this.heard < SILENT_MS) { return 'live'; }
    return this.connected ? 'waiting' : 'offline';
  }
  hostTime() { return this.clock() + this.offset; }

  /** Only the key named in the QR code is trusted. */
  async trusted(opened, topic) {
    const pub = this.rec.hostPub || opened.message.pub;
    if (typeof pub !== 'string') { return false; }
    if (!this.rec.hostPub) {
      try { if (await C.fingerprint(pub) !== this.rec.fp) { return false; } } catch { return false; }
    }
    if (!await C.verify(opened, pub, this.rec.id, topic)) { return false; }
    this.rec.hostPub = pub;
    return true;
  }

  async receive(topic, wire) {
    if (topic !== this.board.board) { return; }
    const opened = await C.open(this.board.key, this.rec.id, topic, wire);
    if (!opened || !await this.trusted(opened, topic)) { return; }
    const m = opened.message, cur = this.rec.board;
    if (m.t === 'theme') {
      const theme = validTheme(m.theme);
      if (theme && cur && await hashOf(theme) === cur.theme) { this.rec.theme = theme; this.rec.themeHash = cur.theme; await this.save(); this.onchange('theme'); }
      return;
    }
    if (m.t !== 'board' && m.t !== 'beat') { return; }
    const newer = !cur || m.epoch > cur.epoch || (m.epoch === cur.epoch && m.ver > cur.ver);
    if (!newer && !(m.epoch === cur.epoch && m.ver === cur.ver)) { return; }
    this.heard = this.clock();
    this.offset = m.now - this.clock();
    if (m.t === 'beat') { if (newer) { this.need = true; } this.onchange('link'); return; }
    this.need = false;
    if (!newer) { this.onchange('link'); return; }
    this.rec.board = m;
    this.useRelays(m.relays);
    if (!m.theme && this.rec.theme) { this.rec.theme = null; this.rec.themeHash = ''; }
    await this.save();
    this.onchange('board');
  }
  /** The instructor can change the relay list during an event. */
  useRelays(list) {
    try {
      const relays = list.map(relayUrl);
      if (relays.length && relays.length <= 5) { this.rec.relays = relays; if (this.transport.setRelays) { this.transport.setRelays(relays); } }
    } catch { /* keep the current list */ }
  }
  save() { return this.store.save(this.rec); }
  get needsTheme() { const b = this.rec.board; return !!b && !!b.theme && b.theme !== this.rec.themeHash; }

  async tick() {
    const now = this.clock();
    if (this.connected && (this.need || this.needsTheme) && now - this.lastSync >= SYNC_MS) {
      this.lastSync = now;
      this.transport.publish(this.board.sync, await C.seal(this.board.key, this.rec.id, this.board.sync, { t: 'sync', theme: this.needsTheme }));
    }
    // Connected but silent: the instructor may be reachable through another relay.
    if (this.connected && now - Math.max(this.heard, this.lastRotate) > SILENT_MS) {
      this.lastRotate = now;
      this.need = true;
      this.transport.rotate();
    }
    this.onchange('tick');
  }
}

export class TaClient extends BoardClient {
  /** phase: new, requesting, pin, enrolled, refused, revoked */
  constructor(options) {
    super(options);
    this.rec.queue = this.rec.queue || [];
    this.phase = this.rec.revoked ? 'revoked' : this.rec.ta ? 'enrolled' : 'new';
    this.pin = '';
    this.recent = [];
    this.liked = false;
    this.lastSend = -Infinity;
  }
  async boardSecret() {
    this.channels = await C.sessionChannels(this.rec.secret);
    return this.channels.boardSecret;
  }
  topics() { return [this.board.board, this.channels.ta.down]; }

  async sendUp(message) {
    const { key, up } = this.channels.ta;
    this.transport.publish(up, await C.seal(key, this.rec.id, up, message, this.rec.privateKey));
  }

  /* ---- Enrollment ------------------------------------------------------ */

  enroll(name) {
    return this.enqueue(async () => {
      this.rec.name = String(name).replace(/\s+/g, ' ').trim().slice(0, 40);
      if (!this.rec.name) { throw new Error('Enter your name.'); }
      const key = await C.newSigningKey(false);
      Object.assign(this.rec, { privateKey: key.privateKey, pub: key.pub, nonce: b64(random(16)), seq: 0, queue: [] });
      this.req = await C.requestId(this.rec.pub, this.rec.nonce);
      this.phase = 'requesting';
      this.pin = '';
      await this.save();
      await this.sendEnroll();
      this.onchange('phase');
    });
  }
  sendEnroll() {
    this.lastSend = this.clock();
    return this.sendUp({ t: 'enroll', name: this.rec.name, pub: this.rec.pub, nonce: this.rec.nonce });
  }

  async receive(topic, wire) {
    if (topic !== this.channels.ta.down) { return super.receive(topic, wire); }
    const opened = await C.open(this.channels.ta.key, this.rec.id, topic, wire);
    if (!opened || !await this.trusted(opened, topic)) { return; }
    const m = opened.message;
    const mine = m.req && m.req === this.req && (this.phase === 'requesting' || this.phase === 'pin');
    if (m.t === 'challenge' && mine) {
      try { this.pin = await C.pin(this.channels.pinKey, this.rec.pub, this.rec.nonce, m.challenge); } catch { return; }
      this.phase = 'pin';
      this.onchange('phase');
    } else if (m.t === 'enroll-no' && mine) {
      this.phase = 'refused';
      this.reason = m.reason;
      this.onchange('phase');
    } else if (m.t === 'enrolled' && mine) {
      this.rec.ta = m.ta;
      this.phase = 'enrolled';
      this.pin = '';
      await this.save();
      this.onchange('phase');
    } else if (m.t === 'status' && this.phase === 'enrolled') {
      await this.onStatus(m);
    }
  }

  async onStatus(m) {
    if (m.epoch < (this.rec.statusEpoch || 0) || (m.epoch === this.rec.statusEpoch && m.now < this.statusNow)) { return; }
    this.rec.statusEpoch = m.epoch;
    this.statusNow = m.now;
    this.recent = m.recent;
    const me = m.tas[this.rec.ta];
    if (!me) { return; }
    this.liked = !!me.like;
    if (me.rev) {
      this.phase = 'revoked';
      Object.assign(this.rec, { privateKey: null, queue: [], revoked: true });
      await this.save();
      return this.onchange('phase');
    }
    const settled = this.rec.queue.filter((a) => a.seq <= me.last);
    if (settled.length) {
      this.rec.queue = this.rec.queue.filter((a) => a.seq > me.last);
      const reasons = new Map(me.rej);
      const refused = settled.filter((a) => reasons.has(a.seq)).map((a) => ({ ...a, reason: reasons.get(a.seq) }));
      await this.save();
      if (refused.length) { this.onchange('refused', refused); }
    }
    this.onchange('recent');
  }

  /* ---- Actions --------------------------------------------------------- */

  /** Queues a check, undo or like. It stays queued until the instructor app confirms it. */
  act(k, alias, task) {
    return this.enqueue(async () => {
      if (this.phase !== 'enrolled') { return; }
      const a = { seq: (this.rec.seq || 0) + 1, k, alias, task, tap: Math.round(this.hostTime()) };
      this.rec.seq = a.seq;
      this.rec.queue.push(a);
      await this.save();
      this.onchange('queue');
      await this.sendAction(a);
      this.lastSend = this.clock();
    });
  }
  sendAction({ seq, ...a }) { return this.sendUp({ t: 'act', ta: this.rec.ta, seq, base: this.rec.queue[0].seq, a }); }

  async tick() {
    await super.tick();
    if (!this.connected || this.clock() - this.lastSend < RESEND_MS) { return; }
    if (this.phase === 'requesting' || this.phase === 'pin') { return this.sendEnroll(); }
    if (this.phase === 'enrolled' && this.rec.queue.length) {
      this.lastSend = this.clock();
      for (const a of this.rec.queue.slice(0, 20)) { await this.sendAction(a); }
    }
  }

  /** The board with this phone's unconfirmed actions on top. */
  view() {
    const b = this.rec.board;
    if (!b) { return []; }
    const rows = b.rows.map(rowOf);
    const byAlias = new Map(rows.map((r) => [r.alias, r]));
    for (const a of this.rec.queue) {
      const r = byAlias.get(a.alias);
      if (!r) { continue; }
      r.pending.add(a.task);
      r.done = r.done.filter((t) => t !== a.task).concat(a.k === 'check' ? [a.task] : []);
    }
    return rows;
  }
}

/** Expands a compact board row. */
export function rowOf([alias, done, rank, place, tied]) {
  return { alias, done: [...done].map((c) => parseInt(c, 36)), rank, place, tied: !!tied, pending: new Set() };
}
