/* Instructor app: events, participants, assistants, podium, activity, look, backup. */
import { revealable, $, el, button, toast, attempt, dialog, confirmBox, download, fileName, ordinal, clockTime, keepAwake } from './ui.mjs';
import { Host, createEvent, importEvent, LIMITS } from './core/host.mjs';
import { generate, parseList, display } from './core/alias.mjs';
import { lockFile, unlockFile } from './core/crypto.mjs';
import { checkPassphrase } from './core/passphrase.mjs';
import { makeLink, DEFAULT_RELAYS, relayUrl } from './core/links.mjs';
import { HOST, isVoided, suspicious } from './core/log.mjs';
import { Transport, testRelay } from './transport.mjs';
import { applyTheme } from './theme-ui.mjs';
import { themeList } from './themes.mjs';
import { printTags, exportWord, exportNames, exportStandings, qrSvg } from './tags.mjs';
import * as db from './db.mjs';

let host = null, tab = 'event', lastTick = 0, relaysUp = 0;
const TABS = ['event', 'participants', 'assistants', 'podium', 'activity', 'look', 'backup'];
const table = (heads, rows, empty) => (rows.length ? el('table', {}, el('thead', {}, el('tr', {}, heads.map((h) => el('th', { scope: 'col' }, h)))), el('tbody', {}, rows))
  : el('p', { class: 'hint' }, empty));
const cells = (...list) => el('tr', {}, list.map((c) => el('td', {}, c)));
const lines = (id) => $(id).value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
const on = (id, type, fn) => $(id).addEventListener(type, attempt(async (e) => { if (type === 'submit') { e.preventDefault(); } await fn(e); }));

/* ---- Start page ---------------------------------------------------------- */

async function home() {
  document.body.dataset.view = 'home';
  $('admin-title').textContent = 'Instructor App';
  document.title = 'Leader Board Instructor';
  const events = (await db.all('events')).sort((a, b) => (b.opened || b.created) - (a.opened || a.created));
  $('event-list').replaceChildren(table(['Event', 'Tasks', 'Participants', 'Created', ''], events.map((e) => cells(
    el('strong', {}, e.title), String(e.tasks.length), String(e.aliases.length - e.withdrawn.length), new Date(e.created).toLocaleDateString(),
    button('Open', 'btn-primary btn-small', () => go(e.id)))), 'There are no events in this browser yet.'));
  await themeList($('home-themes'), null, null, async () => {});
  applyTheme(null);
}
const go = (id) => { location.href = id ? '?e=' + id : location.pathname; };

on('new-form', 'submit', async () => {
  const count = Number($('new-count').value), people = Number($('new-people').value);
  if (!(people >= 0 && people <= LIMITS.participants)) { throw new Error('An event can have at most ' + LIMITS.participants + ' participants.'); }
  const { event, log } = await createEvent({ title: $('new-title').value, tasks: Array.from({ length: count }, (_, i) => String(i + 1)), aliases: generate(people) });
  await db.replaceEvent(event, log);
  db.persist();
  go(event.id);
});

on('import-file', 'change', async () => {
  const file = $('import-file').files[0];
  $('import-file').value = '';
  if (!file) { return; }
  const contents = await file.text(), pass = el('input', { type: 'password', id: 'import-pass', autocomplete: 'off' });
  const data = await dialog('Open Event File', [el('label', { for: 'import-pass' }, 'Passphrase'), revealable(pass).wrap,
    el('p', { class: 'hint' }, 'This browser then runs the event. Any other laptop that still has it open becomes read-only as soon as both are online.')],
  [{ label: 'Cancel', value: null }, { label: 'Open', cls: 'btn-primary', run: async () => importEvent(await unlockFile(contents, pass.value)) }]);
  if (!data) { return; }
  const existing = await db.get('events', data.event.id);
  if (existing) {
    if (!await confirmBox('Replace Event', 'This browser already has “' + existing.title + '”. Replace it with the version from the file? Checks made after the file was saved are lost.', 'Replace', 'btn-danger')) { return; }
    data.event.epoch = Math.max(data.event.epoch, existing.epoch + 1);
  }
  if (data.theme && !await db.get('themes', data.theme.id)) { await db.put('themes', data.theme); }
  data.event.themeId = data.theme ? data.theme.id : '';
  await db.replaceEvent(data.event, data.log);
  go(data.event.id);
});

/* ---- Open an event ------------------------------------------------------- */

function lock(id) {
  if (!navigator.locks) { return Promise.resolve(true); }
  return new Promise((resolve) => {
    navigator.locks.request('lb-host-' + id, { ifAvailable: true }, (got) => { resolve(!!got); return got ? new Promise(() => {}) : null; }).catch(() => stopped('This event was opened in another tab.'));
  });
}
function stopped(message) {
  if (host) { host.takenOver = true; host.transport.stop(); }
  document.body.classList.add('is-stopped');
  $('banner').hidden = false;
  $('banner').replaceChildren(message);
}

async function openEvent(id) {
  const event = await db.get('events', id);
  if (!event) { go(''); return; }
  if (!await lock(id)) {
    document.body.dataset.view = 'busy';
    $('admin-title').textContent = event.title;
    $('btn-steal').onclick = () => {
      navigator.locks.request('lb-host-' + id, { steal: true }, () => { attempt(run)(); return new Promise(() => {}); }).catch(() => stopped('This event was opened in another tab.'));
    };
    return;
  }
  await run();

  async function run() {
    const fresh = await db.get('events', id);
    fresh.opened = Date.now();
    const theme = fresh.themeId ? await db.get('themes', fresh.themeId) : null;
    host = new Host({ event: fresh, log: await db.loadLog(id), theme: theme || null, store: { commit: db.commit }, onchange: changed,
      transport: new Transport({ relays: fresh.relays, mode: 'all' }) });
    host.transport.onstate = relays;
    document.body.dataset.view = 'event';
    applyTheme(host.theme);
    await host.start();
    const tick = host.transport.ontick;
    host.transport.ontick = () => { tick(); second(); };
    db.persist();
    fill();
    select(TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'event');
  }
}

/** Once a second: countdown, sleep warning, backup reminder. */
function second() {
  const now = Date.now();
  if (lastTick && now - lastTick > 60000) { toast('The laptop was asleep for ' + Math.round((now - lastTick) / 60000) + ' min. Late checks arrive now.', 'error'); }
  lastTick = now;
  if (host.window) { const s = Math.max(0, Math.ceil((host.window - now) / 1000)); $('enroll-left').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  const old = !host.event.exported ? host.state.n > 5 : host.state.ts > host.event.exported && now - host.event.exported > 30 * 60000;
  $('backup-hint').hidden = !old;
}

function relays({ relays: list }) {
  const up = list.filter((r) => r.up).length;
  if (up > relaysUp) { host.announce(); }
  relaysUp = up;
  $('conn').className = 'conn conn-' + (up === list.length ? 'ok' : up ? 'warn' : 'bad');
  $('conn-text').textContent = up + ' of ' + list.length + (list.length === 1 ? ' relay' : ' relays');
  $('conn').title = list.map((r) => new URL(r.url).hostname + ': ' + (r.up ? 'connected' : 'not connected')).join('\n');
}

function changed(what) {
  if (what === 'taken-over') { stopped('This event is now run from another device. This laptop is read-only.'); return; }
  if (what === 'enroll' && host.pending.size && tab !== 'assistants') { toast('An assistant is waiting for approval.'); }
  render();
}

/* ---- Tabs ---------------------------------------------------------------- */

document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => select(t.dataset.tab)));
function select(name) {
  tab = name;
  document.querySelectorAll('.tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === name)));
  TABS.forEach((t) => { $('tab-' + t).hidden = t !== name; });
  history.replaceState(null, '', location.search + '#' + name);
  if (name === 'look') { look(); }
  render();
}
function render() {
  if (!host || document.body.dataset.view !== 'event') { return; }
  $('admin-title').textContent = document.title = host.event.title;
  ({ participants, assistants, podium, activity, backup }[tab] || (() => {}))();
}

/* ---- Event --------------------------------------------------------------- */

function fill() {
  const e = host.event, s = e.settings;
  $('ev-title').value = e.title;
  $('ev-tasks').value = e.tasks.join('\n');
  $('ev-undo-on').checked = s.undoMinutes > 0;
  $('ev-undo').value = s.undoMinutes || 10;
  $('ev-ties').value = host.state.window / 60000;
  $('ev-confirm').checked = s.confirmAll;
  $('ev-signed').checked = s.signedTags;
  $('ev-relays').value = e.relays.join('\n');
}
on('event-form', 'submit', async () => {
  const minutes = $('ev-undo-on').checked ? Number($('ev-undo').value) : 0;
  if (!(minutes >= 0 && minutes <= 1440)) { throw new Error('The undo limit must be 1 to 1440 minutes.'); }
  await host.update({ title: $('ev-title').value, tasks: lines('ev-tasks'), tieMinutes: $('ev-ties').value, settings: { undoMinutes: minutes, confirmAll: $('ev-confirm').checked, signedTags: $('ev-signed').checked } });
  fill();
  toast('Saved.');
});
on('relay-form', 'submit', async () => {
  const old = host.event.relays, next = [...new Set(lines('ev-relays').map(relayUrl))];
  if (Object.keys(host.event.tas).length && !next.some((r) => old.includes(r))
    && !await confirmBox('Change Relays', 'None of the current relays is in the new list. Assistants and displays lose the connection and need the code again. Keep one current relay to avoid this.', 'Change Anyway', 'btn-danger')) { return; }
  await host.update({ relays: next });
  host.transport.setRelays(host.event.relays);
  fill();
  toast('Relays saved.');
});
$('btn-relay-default').addEventListener('click', () => { $('ev-relays').value = DEFAULT_RELAYS.join('\n'); });
on('btn-relay-test', 'click', async () => {
  const urls = lines('ev-relays').map(relayUrl), out = $('relay-results');
  out.replaceChildren('Testing…');
  const results = await Promise.all(urls.map(testRelay));
  out.replaceChildren(...results.map((r) => el('p', { class: r.ok ? 'is-ok' : 'is-bad' }, new URL(r.url).hostname + ': ' + (r.ok ? 'works, ' + r.ms + ' ms' : 'no answer'))));
});

/* ---- Codes --------------------------------------------------------------- */

const linkFor = (kind) => { const l = host.links(location.href.split(/[?#]/)[0])[kind]; return makeLink(l.base, l.kind, l); };
const copy = (text) => button('Copy Link', 'btn-ghost', attempt(async () => { await navigator.clipboard.writeText(text); toast('Link copied.'); }));
$('btn-board').addEventListener('click', () => { window.open(linkFor('view'), '_blank', 'noopener'); });
$('btn-view-code').addEventListener('click', () => {
  const l = linkFor('view');
  dialog('View-Only Code', [el('p', {}, 'Scan it with any device to show the board, for example on a projector or a participant’s phone.'), el('div', { class: 'qr-box' }, qrSvg(l)), copy(l)], [{ label: 'Close', value: null }]);
});

/* ---- Participants -------------------------------------------------------- */

function participants() {
  const rows = host.standings().sort((a, b) => (a.alias < b.alias ? -1 : 1));
  $('people-count').textContent = rows.length + (rows.length === 1 ? ' participant' : ' participants');
  $('people-list').replaceChildren(table(['Alias', 'Done', 'Place', ''], rows.map((r) => cells(display(r.alias), r.count + '/' + host.state.count, r.place ? ordinal(r.place) : '',
    button('Remove', 'btn-ghost btn-small', attempt(async () => {
      if (r.count && !await confirmBox('Remove Participant', display(r.alias) + ' has finished tasks. Remove them from the board? Adding the same alias again brings the results back.', 'Remove', 'btn-danger')) { return; }
      await host.update({ remove: r.alias });
    })))), 'Create aliases or paste your own list.'));
}
on('generate-form', 'submit', async () => { await host.update({ add: generate(Number($('gen-count').value), host.event.aliases) }); toast('Aliases created.'); });
on('paste-form', 'submit', async () => {
  const active = host.active();
  const { aliases, problems } = parseList($('paste-list').value, active);
  if (aliases.length) { await host.update({ add: aliases }); }
  $('paste-problems').replaceChildren(...problems.map((p) => el('p', { class: 'parse-error' }, p)));
  if (!problems.length) { $('paste-list').value = ''; }
  toast(aliases.length + (aliases.length === 1 ? ' alias added.' : ' aliases added.'));
});
on('btn-print', 'click', () => printTags(host));
on('btn-word', 'click', () => exportWord(host));
on('btn-names', 'click', () => exportNames(host));
on('btn-standings', 'click', () => exportStandings(host));

/* ---- Assistants ---------------------------------------------------------- */

function assistants() {
  const open = !!host.window;
  $('enroll-open').hidden = open;
  $('enroll-panel').hidden = !open;
  if (open && !$('enroll-qr').firstChild) { const l = linkFor('ta'); $('enroll-qr').replaceChildren(qrSvg(l)); $('enroll-copy').replaceChildren(copy(l)); }
  if (!open) { $('enroll-qr').replaceChildren(); }
  // Keep existing rows, so a PIN being typed is not lost when someone else joins.
  const box = $('pending-list');
  [...box.children].forEach((n) => { if (!host.pending.has(n.dataset.req)) { n.remove(); } });
  for (const p of host.pending.values()) {
    if ([...box.children].some((n) => n.dataset.req === p.req)) { continue; }
    const pin = el('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '7', placeholder: 'PIN', 'aria-label': 'PIN of ' + p.name });
    box.append(el('form', { class: 'pending', 'data-req': p.req, onsubmit: attempt(async (e) => {
      e.preventDefault();
      if (pin.value.replace(/\D/g, '').length !== 6) { throw new Error('The PIN has 6 digits.'); }
      if (await host.approve(p.req, pin.value)) { toast(p.name + ' can now check tasks.'); } else { toast('Wrong PIN. The request was discarded, and ' + p.name + ' can try again.', 'error'); }
    }) }, el('strong', {}, p.name), pin, el('button', { type: 'submit', class: 'btn btn-primary' }, 'Approve'), button('Reject', 'btn-ghost', attempt(() => host.reject(p.req)))));
  }
  $('pending-empty').hidden = host.pending.size > 0;
  const counts = {};
  host.state.entries.forEach((e) => { if (e.k === 'check' || e.k === 'undo') { counts[e.by] = (counts[e.by] || 0) + 1; } });
  $('ta-list').replaceChildren(table(['Name', 'Joined', 'Actions', ''], Object.entries(host.event.tas).map(([id, t]) => cells(t.name, clockTime(t.since), String(counts[id] || 0),
    t.revoked ? el('span', { class: 'badge' }, 'Removed') : button('Remove', 'btn-danger btn-small', attempt(() => removeTa(id, t))))), 'No assistants yet.'));
}
async function removeTa(id, t) {
  const how = await dialog('Remove Assistant', el('p', {}, t.name + ' can no longer check or undo tasks. What should happen to what they did so far?'),
    [{ label: 'Cancel', value: null }, { label: 'Keep It', cls: 'btn-primary', value: 'keep' }, { label: 'Void It', cls: 'btn-danger', value: 'void' }]);
  if (!how) { return; }
  const places = await host.revokeTa(id, how === 'void');
  if (places.length && await confirmBox('Podium', 'These places are no longer backed by finished tasks: ' + places.map((p) => display(p.alias) + ' (' + ordinal(p.place) + ')').join(', ') + '. Revoke them too?', 'Revoke', 'btn-danger')) {
    for (const p of places) { await host.revokeAward(p.alias); }
  }
}
on('btn-enroll-open', 'click', () => { host.openWindow(); });
on('btn-enroll-close', 'click', () => { host.closeWindow(); });

/* ---- Podium and activity ------------------------------------------------- */

function podium() {
  const list = [...host.state.awards].sort((a, b) => a[1].place - b[1].place);
  $('award-list').replaceChildren(table(['Place', 'Alias', 'Finished', ''], list.map(([alias, a]) => cells(ordinal(a.place), display(alias), clockTime(a.ts),
    button('Revoke', 'btn-danger btn-small', attempt(async () => {
      if (await confirmBox('Revoke Place', 'Take ' + ordinal(a.place) + ' place from ' + display(alias) + '? ' + (list.some(([o, b]) => o !== alias && b.place === a.place) ? 'The others keep theirs.' : 'The next participant to finish gets it.'), 'Revoke', 'btn-danger')) { await host.revokeAward(alias); }
    })))), 'Nobody has finished all tasks yet.'));
}
function activity() {
  const all = host.state.entries, flagged = suspicious(all), only = $('only-flagged').checked;
  const list = all.filter((e) => (only ? flagged.has(e.n) : true)).slice(-300).reverse();
  const task = (n) => host.event.tasks[n - 1] || String(n);
  const text = (e) => ({ check: 'Checked', undo: 'Undone', tasks: 'Number of tasks: ' + e.count, window: 'Same place within ' + e.ms / 60000 + ' min', void: 'Voided actions of ' + host.nameOf(e.ta), 'award-revoke': 'Place revoked', like: 'Like' }[e.k]);
  const live = (e) => { const d = host.state.done.get(e.alias), c = d && d.get(e.task); return e.k === 'check' ? !!c && c.ts === e.ts : false; };
  $('activity-list').replaceChildren(table(['Time', 'Who', 'What', 'Alias', 'Task', '', ''], list.map((e) => cells(clockTime(e.ts), e.by ? host.nameOf(e.by) : 'Instructor', text(e), e.alias ? display(e.alias) : '', e.task ? task(e.task) : '',
    [e.late && el('span', { class: 'badge', title: 'Tapped at ' + clockTime(e.tap) }, 'Late'), flagged.has(e.n) && el('span', { class: 'badge badge-warn' }, 'Repeated'), e.by && isVoided(host.state, e) && el('span', { class: 'badge' }, 'Void')].filter(Boolean),
    live(e) ? button('Reverse', 'btn-ghost btn-small', attempt(() => host.reverse(e.n))) : undoneLast(e) ? button('Check Again', 'btn-ghost btn-small', attempt(() => host.reverse(e.n))) : '')), only ? 'No repeated check-and-undo.' : 'Nothing yet.'));
  $('likes').textContent = 'Likes: ' + host.state.likes.size;
  $('btn-like').disabled = host.state.likes.has(HOST);

  /** The latest entry for this alias and task is an undo. */
  function undoneLast(e) {
    return e.k === 'undo' && host.active().includes(e.alias) && !all.some((o) => o.n > e.n && o.alias === e.alias && o.task === e.task) && !(host.state.done.get(e.alias) || new Map()).has(e.task);
  }
}
$('only-flagged').addEventListener('change', activity);
on('btn-like', 'click', () => host.like());

/* ---- Look and backup ----------------------------------------------------- */

const look = attempt(() => themeList($('themes'), host.event.themeId, async (theme, id) => { await host.setTheme(theme, id); applyTheme(theme); }, async (theme, deleted) => {
  if (theme && theme.id === host.event.themeId) { await host.setTheme(theme, theme.id); applyTheme(theme); }
  if (!theme && deleted === host.event.themeId) { await host.setTheme(null, ''); applyTheme(null); }
}));

function backup() {
  const at = host.event.exported;
  $('backup-last').textContent = at ? 'Last saved: ' + new Date(at).toLocaleString() : 'This event has not been saved to a file yet.';
}
const passFields = [$('pass-1'), $('pass-2')].map((input) => ({ input, note: $(input.id + '-note'), ...revealable(input) }));
function checkPass(final) {
  const result = checkPassphrase(...passFields.map((f) => f.input.value), final);
  [result.first, result.second].forEach(({ kind, text }, i) => {
    const { input, note } = passFields[i];
    note.className = 'field-note' + (kind ? ' is-' + kind : '');
    if (note.textContent !== text) { note.textContent = text; }
    input.setAttribute('aria-invalid', String(kind === 'bad'));
  });
  return result;
}
passFields.forEach((f) => f.input.addEventListener('input', () => checkPass(false)));
on('backup-form', 'submit', async () => {
  const check = checkPass(true);
  if (!check.ok) { passFields[check.first.kind === 'ok' ? 1 : 0].input.focus(); return; }
  const a = $('pass-1').value;
  const at = Date.now();
  download(fileName(host.event.title, '.lbevent.json'), await lockFile(host.exportData(), a), 'application/json');
  host.event.exported = at;
  await db.commit(host.event, []);
  passFields.forEach((f) => { f.input.value = ''; f.hide(); });
  checkPass(false);
  toast('Saved. Check your downloads folder.');
  backup();
  second();
});
on('btn-delete', 'click', async () => {
  const typed = el('input', { type: 'text', autocomplete: 'off', id: 'delete-title' });
  const ok = await dialog('Delete Event', [el('p', {}, 'This deletes the event, its results and its keys from this browser. Without a saved file they cannot be brought back.'),
    el('label', { for: 'delete-title' }, 'Type the title of the event to confirm'), typed],
  [{ label: 'Cancel', value: null }, { label: 'Delete', cls: 'btn-danger', run: async () => { if (typed.value.trim() !== host.event.title) { throw new Error('The title does not match.'); } return true; } }]);
  if (!ok) { return; }
  const id = host.event.id;
  stopped('');
  await host.queue;
  await db.removeEvent(id);
  await db.remove('views', id);
  go('');
});

/* ---- Start --------------------------------------------------------------- */

$('btn-home').addEventListener('click', () => go(''));
$('btn-import').addEventListener('click', () => $('import-file').click());
$('btn-backup-now').addEventListener('click', () => select('backup'));
keepAwake();
attempt(async () => {
  const id = new URLSearchParams(location.search).get('e');
  if (id) { await openEvent(id); } else { await home(); }
})();
