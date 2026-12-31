/* The instructor side: the single authority of an event. It receives TA
   messages, keeps the log, and publishes signed boards. No page access here;
   network and storage are passed in. */
import { b64, unb64, concat, random, randomId } from './bytes.mjs';
import * as C from './crypto.mjs';
import * as L from './log.mjs';
import { DEFAULT_RELAYS, relayUrl } from './links.mjs';
import { validTheme } from './theme.mjs';

export const LIMITS = { tasks: 35, participants: 400, title: 80, label: 24, name: 40, pending: 20 };
const WINDOW_MS = 5 * 60 * 1000;
const BEAT_MS = 15000;
/** Finishing within this many minutes of the first holder shares a place. */
export const TIE_MINUTES = 1;
const MIN_GAP_MS = 1000;
const THEME_GAP_MS = 5000;

export async function createEvent({ title, tasks, aliases = [], relays = DEFAULT_RELAYS, themeId = '' }, now = Date.now()) {
  const key = await C.newSigningKey(true);
  const event = {
    id: randomId(8), title: cleanTitle(title), tasks: [], aliases: [...aliases], withdrawn: [],
    settings: { undoMinutes: 10, confirmAll: false, signedTags: false },
    relays: relays.map(relayUrl), themeId, created: now, epoch: 1, ver: 0,
    secret: b64(random(32)), jwk: await C.exportPrivateKey(key.privateKey), pub: key.pub, tas: {}, exported: 0
  };
  event.tasks = cleanTasks(tasks);
  const first = L.stamp(L.emptyState(), { k: 'tasks', count: event.tasks.length }, now);
  return { event, log: [first, L.stamp(first, windowEntry(TIE_MINUTES), now)] };
}

function windowEntry(minutes) {
  const m = Number(minutes);
  if (!(m >= 0 && m <= 60)) { throw new Error('The time for sharing a place must be 0 to 60 minutes.'); }
  return { k: 'window', ms: Math.round(m * 60000) };
}
function cleanTitle(title) {
  const t = String(title || '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.title);
  if (!t) { throw new Error('Enter a title for the event.'); }
  return t;
}
function cleanTasks(tasks) {
  const list = tasks.map((t) => String(t).replace(/\s+/g, ' ').trim().slice(0, LIMITS.label));
  if (list.length < 1 || list.length > LIMITS.tasks) { throw new Error('An event needs 1 to ' + LIMITS.tasks + ' tasks.'); }
  return list;
}

/** Checks an unlocked event file and prepares it for this device. */
export async function importEvent(data) {
  const bad = () => new Error('The file does not contain a complete event.');
  const e = data && data.event;
  if (!e || !/^[a-z0-9]{8}$/.test(e.id) || !Array.isArray(data.log) || !Array.isArray(e.aliases) || !e.tas) { throw bad(); }
  let state;
  try {
    state = L.replay(data.log);
    if (unb64(e.secret).length !== 32) { throw bad(); }
    const key = await C.importPrivateKey(e.jwk);
    const probe = await C.sessionChannels(unb64(e.secret));
    const wire = await C.seal(probe.ta.key, e.id, 'probe', { t: 'probe' }, key);
    if (!await C.verify(await C.open(probe.ta.key, e.id, 'probe', wire), e.pub, e.id, 'probe')) { throw bad(); }
    e.relays = e.relays.map(relayUrl);
    cleanTasks(e.tasks);
  } catch { throw bad(); }
  if (state.count !== e.tasks.length) { throw bad(); }
  return { event: { ...e, epoch: e.epoch + 1 }, log: data.log, theme: data.theme ? validTheme(data.theme) : null };
}

export class Host {
  /** store.commit(event, newEntries) must save both together. */
  constructor({ event, log, theme = null, transport, store, clock = Date.now, defer = (fn, ms) => setTimeout(fn, ms), onchange = () => {} }) {
    Object.assign(this, { event, theme, transport, store, clock, defer, onchange });
    this.state = L.replay(log);
    this.pending = new Map();
    this.window = 0;
    this.takenOver = false;
    this.dirty = { board: true, status: true, theme: !!theme };
    this.sent = { board: 0, status: 0, theme: 0, any: 0 };
    this.dropped = 0;
    this.queue = Promise.resolve();
  }

  async start() {
    this.channels = await C.sessionChannels(unb64(this.event.secret));
    this.key = await C.importPrivateKey(this.event.jwk);
    this.fp = await C.fingerprint(this.event.pub);
    this.themeHash = await hashOf(this.theme);
    const { ta, board } = this.channels;
    this.transport.onmessage = (topic, wire) => this.enqueue(() => this.receive(topic, wire));
    this.transport.ontick = () => this.enqueue(() => this.tick());
    this.transport.subscribe([ta.up, board.sync, board.board]);
    // Events from before this setting existed get the default for whoever finishes from now on.
    if (this.state.window === null) { await this.log(windowEntry(TIE_MINUTES)); }
    await this.enqueue(() => this.tick());
  }

  /** One job at a time, so messages are judged in order of arrival. */
  enqueue(job) {
    const run = this.queue.then(job);
    this.queue = run.catch((err) => { console.error(err); });
    return run;
  }

  /** A relay has just connected: whoever is there needs the current state. */
  announce() { return this.enqueue(() => { this.dirty.board = this.dirty.status = true; return this.flush(); }); }

  links(base) {
    const { event: e, fp } = this;
    return { ta: { base, kind: 'ta', eventId: e.id, secret: unb64(e.secret), fp, relays: e.relays },
      view: { base, kind: 'view', eventId: e.id, secret: this.channels.boardSecret, fp, relays: e.relays } };
  }

  /* ---- Incoming -------------------------------------------------------- */

  async receive(topic, wire) {
    if (this.takenOver) { return; }
    const { ta, board } = this.channels;
    const id = this.event.id;
    if (topic === ta.up) {
      const opened = await C.open(ta.key, id, topic, wire);
      if (!opened) { this.dropped++; return; }
      const m = opened.message;
      if (m.t === 'enroll' && await C.verify(opened, m.pub, id, topic)) { return this.onEnroll(m); }
      const known = m.t === 'act' && Object.hasOwn(this.event.tas, m.ta) && this.event.tas[m.ta];
      if (known && await C.verify(opened, known.pub, id, topic)) { return this.onAction(m, known, opened); }
      this.dropped++;
    } else if (topic === board.sync) {
      const opened = await C.open(board.key, id, topic, wire);
      if (!opened || opened.message.t !== 'sync') { this.dropped++; return; }
      this.dirty.board = this.dirty.status = true;
      if (opened.message.theme) { this.dirty.theme = !!this.theme; }
      return this.flush();
    } else if (topic === board.board) {
      // Our own broadcasts come back. A higher epoch means another laptop took over.
      const opened = await C.open(board.key, id, topic, wire);
      if (opened && opened.message.epoch > this.event.epoch && await C.verify(opened, this.event.pub, id, topic)) {
        this.takenOver = true;
        this.onchange('taken-over');
      }
    }
  }

  async onAction(m, ta, opened) {
    this.dirty.status = true;
    const { seq, base } = m;
    const valid = Number.isSafeInteger(seq) && Number.isSafeInteger(base) && base >= 1 && base <= seq;
    if (ta.revoked || !valid || seq <= ta.seq || seq !== Math.max(ta.seq + 1, base)) { return this.flush(); }
    const a = m.a || {};
    const verdict = L.judge(this.state, { aliases: this.active(), undoMinutes: this.event.settings.undoMinutes },
      { k: a.k, alias: a.alias, task: a.task, tap: a.tap, by: m.ta }, this.clock());
    ta.seq = seq;
    if (verdict.reject) { ta.rejected = (ta.rejected || []).concat([[seq, verdict.reject]]).slice(-20); }
    if (verdict.entry) { verdict.entry.seq = seq; verdict.entry.raw = b64(concat(opened.sig, opened.body)); }
    await this.commit(verdict.entry ? [verdict.entry] : []);
  }

  /** Applies entries, saves, then publishes. */
  async commit(entries) {
    if (this.takenOver) { throw new Error('This event is now run from another device.'); }
    entries.forEach((e) => L.apply(this.state, e));
    this.dirty.board = this.dirty.status = true;
    await this.store.commit(this.event, entries);
    this.onchange('state');
    await this.flush();
  }

  /* ---- Outgoing -------------------------------------------------------- */

  active() { return this.event.aliases.filter((a) => !this.event.withdrawn.includes(a)); }
  standings() { return L.standings(this.state, this.active()); }

  boardMessage() {
    const e = this.event;
    return { t: 'board', epoch: e.epoch, ver: e.ver, now: this.clock(), pub: e.pub, title: e.title, tasks: e.tasks,
      rows: this.standings().map((r) => [r.alias, r.done.map((t) => t.toString(36)).join(''), r.rank, r.place, r.tied ? 1 : 0]),
      likes: this.state.likes.size, set: e.settings, relays: e.relays, theme: this.themeHash };
  }

  statusMessage() {
    const tas = {};
    for (const [id, ta] of Object.entries(this.event.tas)) { tas[id] = { last: ta.seq, rej: ta.rejected || [], rev: ta.revoked ? 1 : 0, like: this.state.likes.has(id) ? 1 : 0 }; }
    const recent = this.state.entries.filter((x) => x.k === 'check' || x.k === 'undo').slice(-30).reverse()
      .map((x) => [x.alias, x.task, x.k, this.nameOf(x.by), x.ts, x.by]);
    return { t: 'status', epoch: this.event.epoch, now: this.clock(), tas, recent };
  }
  nameOf(by) { return by === L.HOST ? 'Instructor' : (this.event.tas[by] || { name: 'Unknown' }).name; }

  async send(channel, topic, message) {
    this.transport.publish(topic, await C.seal(channel.key, this.event.id, topic, message, this.key));
  }

  async flush() {
    const now = this.clock(), { board, ta } = this.channels;
    if (this.takenOver) { return; }
    if (!this.dirty.board && !this.dirty.status && !(this.dirty.theme && now - this.sent.theme >= THEME_GAP_MS)) { return; }
    const wait = this.sent.any + MIN_GAP_MS - now;
    if (wait > 0 && wait <= MIN_GAP_MS) {
      // Send as soon as the gap is over instead of waiting for the next tick.
      if (!this.waiting) { this.waiting = true; this.defer(() => { this.waiting = false; this.enqueue(() => this.flush()); }, wait); }
      return;
    }
    this.sent.any = now;
    if (this.dirty.board) {
      this.dirty.board = false;
      this.event.ver = Math.max(this.event.ver + 1, now);
      this.sent.board = now;
      await this.send(board, board.board, this.boardMessage());
    }
    if (this.dirty.status) { this.dirty.status = false; await this.send(ta, ta.down, this.statusMessage()); }
    if (this.dirty.theme && now - this.sent.theme >= THEME_GAP_MS) {
      this.dirty.theme = false;
      this.sent.theme = now;
      if (this.theme) { await this.send(board, board.board, { t: 'theme', hash: this.themeHash, theme: this.theme }); }
    }
  }

  async tick() {
    if (this.takenOver || !this.channels) { return; }
    const now = this.clock(), { board } = this.channels;
    if (this.window && now > this.window) { this.closeWindow(); }
    await this.flush();
    if (now - Math.max(this.sent.board, this.sent.beat || 0) >= BEAT_MS) {
      this.sent.beat = now;
      await this.send(board, board.board, { t: 'beat', epoch: this.event.epoch, ver: this.event.ver, now });
    }
  }

  /* ---- Enrollment ------------------------------------------------------ */

  openWindow() { this.window = this.clock() + WINDOW_MS; this.onchange('enroll'); }
  closeWindow() {
    this.window = 0;
    for (const req of this.pending.keys()) { this.refuse(req, 'closed'); }
    this.pending.clear();
    this.onchange('enroll');
  }
  refuse(req, reason) { return this.send(this.channels.ta, this.channels.ta.down, { t: 'enroll-no', req, reason }); }

  async onEnroll(m) {
    const { ta } = this.channels;
    const name = String(m.name || '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.name);
    if (!name || typeof m.nonce !== 'string' || m.nonce.length !== 22) { this.dropped++; return; }
    const req = await C.requestId(m.pub, m.nonce);
    const done = Object.entries(this.event.tas).find(([, t]) => t.req === req);
    if (done) { return done[1].revoked ? this.refuse(req, 'revoked') : this.confirmEnrolled(done[0]); }
    if (!this.window) { return this.refuse(req, 'closed'); }
    if (!this.pending.has(req)) {
      const slot = name.toLowerCase();
      if (this.pending.size >= LIMITS.pending || [...this.pending.values()].some((p) => p.slot === slot)) { return this.refuse(req, 'busy'); }
      // The request is fixed at this point; only now is the challenge chosen.
      this.pending.set(req, { req, name, slot, pub: m.pub, nonce: m.nonce, challenge: b64(random(16)), at: this.clock() });
      this.onchange('enroll');
    }
    return this.send(ta, ta.down, { t: 'challenge', req, challenge: this.pending.get(req).challenge, pub: this.event.pub });
  }
  confirmEnrolled(id) {
    const { ta } = this.channels;
    this.dirty.board = this.dirty.status = true;
    return this.send(ta, ta.down, { t: 'enrolled', req: this.event.tas[id].req, ta: id, pub: this.event.pub });
  }

  /** Checks the PIN the TA read aloud. One wrong entry ends the request. */
  approve(req, typed) {
    return this.enqueue(async () => {
      const p = this.pending.get(req);
      if (!p) { throw new Error('This request has expired. The assistant can try again.'); }
      this.pending.delete(req);
      const right = await C.pin(this.channels.pinKey, p.pub, p.nonce, p.challenge);
      if (String(typed).replace(/\D/g, '') !== right) {
        await this.refuse(req, 'pin');
        this.onchange('enroll');
        return false;
      }
      const id = 'a' + (Object.keys(this.event.tas).length + 1);
      this.event.tas[id] = { name: p.name, pub: p.pub, req, seq: 0, since: this.clock() };
      await this.commit([]);
      await this.confirmEnrolled(id);
      this.onchange('enroll');
      return true;
    });
  }
  reject(req) {
    return this.enqueue(async () => { if (this.pending.delete(req)) { await this.refuse(req, 'rejected'); this.onchange('enroll'); } });
  }

  /** Returns the podium places that rest on a voided TA's actions. */
  revokeTa(id, voidActions) {
    return this.enqueue(async () => {
      const ta = this.event.tas[id];
      ta.revoked = this.clock();
      await this.commit(voidActions ? [L.stamp(this.state, { k: 'void', ta: id }, this.clock())] : []);
      if (!voidActions) { return []; }
      const full = new Set(this.standings().filter((r) => r.count === this.state.count).map((r) => r.alias));
      return [...this.state.awards].filter(([alias]) => !full.has(alias)).map(([alias, a]) => ({ alias, place: a.place }));
    });
  }

  /* ---- Instructor actions ---------------------------------------------- */

  act(k, alias, task) {
    return this.enqueue(async () => {
      const verdict = L.judge(this.state, { aliases: this.active(), undoMinutes: 0 }, { k, alias, task, by: L.HOST }, this.clock());
      if (verdict.entry) { await this.commit([verdict.entry]); }
      return verdict;
    });
  }
  /** Reverses the effect of one log entry, if it is still in effect. */
  reverse(n) {
    const e = this.state.entries[n - 1];
    return this.act(e.k === 'check' ? 'undo' : 'check', e.alias, e.task);
  }
  log(entry) { return this.enqueue(() => this.commit([L.stamp(this.state, entry, this.clock())])); }
  revokeAward(alias) { return this.log({ k: 'award-revoke', alias }); }
  like() { return this.state.likes.has(L.HOST) ? Promise.resolve() : this.log({ k: 'like', by: L.HOST }); }

  /** Changes title, tasks, aliases, relays or settings. Throws before anything is changed. */
  update(change) {
    return this.enqueue(async () => {
      const e = this.event, next = {}, entries = [];
      if ('title' in change) { next.title = cleanTitle(change.title); }
      if ('settings' in change) { next.settings = { ...e.settings, ...change.settings }; }
      if ('relays' in change) {
        next.relays = [...new Set(change.relays.map(relayUrl))];
        if (next.relays.length < 1 || next.relays.length > 5) { throw new Error('Use 1 to 5 relays.'); }
      }
      if ('tieMinutes' in change) {
        const w = windowEntry(change.tieMinutes);
        if (w.ms !== this.state.window) { entries.push(L.stamp(this.state, w, this.clock())); }
      }
      if ('tasks' in change) {
        next.tasks = cleanTasks(change.tasks);
        const highest = Math.max(0, ...[...this.state.done.values()].flatMap((m) => [...m.keys()]));
        if (next.tasks.length < highest) { throw new Error('Task ' + highest + ' is already checked for someone, so at least ' + highest + ' tasks are needed.'); }
        if (next.tasks.length !== this.state.count) { entries.push(L.stamp(entries.at(-1) || this.state, { k: 'tasks', count: next.tasks.length }, this.clock())); }
      }
      if ('add' in change) {
        const back = change.add.filter((a) => e.withdrawn.includes(a));
        next.withdrawn = e.withdrawn.filter((a) => !back.includes(a));
        next.aliases = [...new Set(e.aliases.concat(change.add))];
        if (next.aliases.length > LIMITS.participants) { throw new Error('An event can have at most ' + LIMITS.participants + ' participants.'); }
      }
      if ('remove' in change) {
        const used = this.state.entries.some((x) => x.alias === change.remove);
        next.withdrawn = used ? [...new Set(e.withdrawn.concat(change.remove))] : e.withdrawn;
        next.aliases = used ? e.aliases : e.aliases.filter((a) => a !== change.remove);
      }
      Object.assign(e, next);
      await this.commit(entries);
    });
  }

  setTheme(theme, themeId) {
    return this.enqueue(async () => {
      this.theme = theme;
      this.event.themeId = themeId;
      this.themeHash = await hashOf(theme);
      this.dirty.theme = !!theme;
      this.sent.theme = 0;
      await this.commit([]);
    });
  }

  exportData() { return { event: this.event, log: this.state.entries, theme: this.theme }; }
}

export async function hashOf(theme) {
  if (!theme) { return ''; }
  const bytes = new TextEncoder().encode(JSON.stringify(validTheme(theme)));
  return b64((await C.sha256(bytes)).subarray(0, 12));
}
