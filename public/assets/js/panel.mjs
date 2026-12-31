/* TA app: enrollment, search, scanning, check and undo. */
import { $, el, button, toast, attempt, store, dialog, confirmBox, takeFragment, keepAwake, ordinal, clockTime } from './ui.mjs';
import { parseLink } from './core/links.mjs';
import { TaClient } from './core/client.mjs';
import { matchTag, search, display } from './core/alias.mjs';
import { tagMac } from './core/crypto.mjs';
import { equal, utf8 } from './core/bytes.mjs';
import { Transport } from './transport.mjs';
import { applyTheme } from './theme-ui.mjs';
import { scan } from './scanner.mjs';
import * as db from './db.mjs';

let client = null, query = '', chosen = '', drawn = '', scanned = [], fuzzy = '';
const screen = $('screen'), results = $('results');

const REFUSED = {
  closed: 'Enrollment is closed. Ask the instructor to open it, then try again.',
  busy: 'Someone with this name is already waiting. Ask the instructor to reject that request, or add an initial to your name.',
  pin: 'The PIN did not match. Try again and read the new PIN aloud.',
  rejected: 'The instructor declined this request.',
  revoked: 'This phone was removed from the event.'
};
const REASONS = {
  'nothing-to-undo': 'there was nothing to undo', 'undo-too-late': 'it is too late to undo this. Ask the instructor',
  'no-alias': 'this participant is no longer in the event', 'no-task': 'this task no longer exists', unknown: 'it was not understood'
};

/* ---- Screens before enrollment ------------------------------------------ */

function show(...nodes) { screen.replaceChildren(...nodes); }
const card = (title, ...content) => el('div', { class: 'card' }, el('h1', {}, title), ...content);
/** The menu is hidden before enrollment, so these screens show the link themselves. */
const guide = () => el('p', {}, el('a', { href: $('guide-link').href, target: '_blank', rel: 'noopener noreferrer' }, 'How to check off tasks'));

function start() {
  show(card('Assistant App', el('p', {}, 'Scan the code that the instructor shows you.'),
    button('Scan Code', 'btn-primary btn-block', attempt(() => scan('Scan the enrollment code', (text) => {
      const link = parseLink(text);
      if (!link) { return 'This is not an enrollment code.'; }
      if (link.kind !== 'ta') { return 'This code only shows the board. Ask for the assistant code.'; }
      open(link);
      return true;
    })), { id: 'btn-scan-code' }), guide()));
}

function phase() {
  const enrolled = client.phase === 'enrolled';
  document.body.classList.toggle('is-enrolled', enrolled);
  if (enrolled) { show(); drawn = ''; render(); return; }
  if (client.phase === 'new' || client.phase === 'refused') {
    const input = el('input', { type: 'text', id: 'ta-name', maxlength: '40', autocomplete: 'name', value: client.rec.name || '' });
    show(card('Join as Assistant',
      client.phase === 'refused' && el('p', { class: 'form-error', role: 'alert' }, REFUSED[client.reason] || 'The request was refused.'),
      el('form', { onsubmit: attempt(async (e) => { e.preventDefault(); await client.enroll(input.value); }) },
        el('label', { for: 'ta-name' }, 'Your name'), input,
        el('p', { class: 'hint' }, 'The instructor and the other assistants see this name. It is not shown on the board.'),
        el('button', { type: 'submit', class: 'btn btn-primary btn-block', id: 'btn-join' }, client.phase === 'refused' ? 'Try Again' : 'Join')), guide()));
  } else if (client.phase === 'requesting') {
    show(card('Contacting the Instructor', el('p', { id: 'wait-text' }, 'This takes a few seconds.')));
  } else if (client.phase === 'pin') {
    show(card('Your PIN', el('p', { class: 'pin', id: 'pin' }, client.pin.slice(0, 3) + ' ' + client.pin.slice(3)),
      el('p', {}, 'Read it aloud to the instructor in person. This page continues by itself.')));
  } else {
    show(card('Removed', el('p', {}, REFUSED.revoked),
      button('Delete Data on This Phone', 'btn-danger btn-block', attempt(wipe))));
  }
}

/* ---- Participant list --------------------------------------------------- */

const settings = () => client.rec.board.set;

/** Recently scanned first, then people with open tasks, then the rest. */
function visible() {
  const rows = new Map(client.view().map((r) => [r.alias, r]));
  if (chosen) { return rows.has(chosen) ? [rows.get(chosen)] : []; }
  const total = client.rec.board.tasks.length;
  const weight = (a) => { const i = scanned.indexOf(a); return i >= 0 ? i - 100 : rows.get(a).done.length >= total ? 1 : 0; };
  return search(query, [...rows.keys()].sort()).sort((a, b) => weight(a) - weight(b)).map((a) => rows.get(a));
}

function render() {
  if (client.phase !== 'enrolled') { return; }
  const b = client.rec.board;
  if (!b) { results.replaceChildren(el('p', { class: 'empty' }, 'Waiting for the instructor app…')); return; }
  $('panel-title').textContent = b.title;
  $('btn-like').disabled = client.liked || client.rec.queue.some((a) => a.k === 'like');
  $('btn-like').textContent = client.liked ? 'Liked (' + b.likes + ')' : 'Like (' + b.likes + ')';
  const rows = visible();
  // Redraw only when something changed, so the list does not jump under the thumb.
  const sig = JSON.stringify([rows.map((r) => [r.alias, r.done, [...r.pending], r.place]), query, chosen, b.tasks]);
  if (sig === drawn) { return; }
  drawn = sig;
  const nodes = rows.slice(0, 60).map(person);
  if (chosen) { nodes.push(button('Scan Next Tag', 'btn-primary btn-block', scanTag, { id: 'btn-scan-next' }), button('Show Everyone', 'btn-ghost btn-block', () => choose(''))); }
  if (!rows.length) { nodes.unshift(el('p', { class: 'empty' }, query ? 'No alias matches “' + query + '”.' : 'There are no participants yet.')); }
  if (rows.length > 60) { nodes.push(el('p', { class: 'empty' }, (rows.length - 60) + ' more. Type to narrow the list.')); }
  results.replaceChildren(...nodes);
}

function person(r) {
  const tasks = client.rec.board.tasks;
  return el('article', { class: 'participant' + (r.place ? ' is-awarded award-' + r.place : ''), 'data-alias': r.alias },
    el('div', { class: 'participant-head' }, el('span', { class: 'participant-name' }, display(r.alias)),
      el('span', { class: 'participant-count' }, r.done.length + '/' + tasks.length + (r.place ? ' · ' + ordinal(r.place) : ''))),
    el('div', { class: 'chips' }, tasks.map((label, i) => {
      const no = i + 1, done = r.done.includes(no);
      return el('button', { type: 'button', class: 'chip' + (done ? ' done' : '') + (r.pending.has(no) ? ' pending' : ''), 'aria-pressed': String(done), 'data-task': String(no),
        'aria-label': 'Task ' + label + ' for ' + display(r.alias) + (done ? ', done' : ', open') + (r.pending.has(no) ? ', not confirmed yet' : ''),
        onclick: attempt(() => tap(r, no, done)) }, label);
    })));
}

async function tap(r, no, done) {
  if (r.pending.has(no)) { return; }
  const tasks = client.rec.board.tasks, name = display(r.alias), label = /^\d+$/.test(tasks[no - 1]) ? 'task ' + tasks[no - 1] : '“' + tasks[no - 1] + '”';
  const last = !done && r.done.length === tasks.length - 1;
  if (done) {
    if (!await confirmBox('Undo', 'Undo ' + label + ' for ' + name + '?', 'Undo')) { return; }
  } else if (last || settings().confirmAll || fuzzy === r.alias) {
    if (!await confirmBox(last ? 'Final Task' : 'Confirm', 'Approve ' + label + ' for ' + name + '?' + (last ? ' It is the last one and may win a place.' : ''), 'Approve')) { return; }
  }
  fuzzy = '';
  await client.act(done ? 'undo' : 'check', r.alias, no);
}

function choose(alias) {
  chosen = alias;
  query = $('search').value = '';
  $('search-clear').hidden = true;
  if (alias) { scanned = [alias, ...scanned.filter((a) => a !== alias)].slice(0, 10); }
  render();
  window.scrollTo(0, 0);
}

/* ---- Scanning tags ------------------------------------------------------ */

const scanTag = attempt(async () => {
  if (!client.rec.board) { throw new Error('The participant list has not arrived yet.'); }
  const roster = client.rec.board.rows.map((r) => r[0]);
  let hit = null;
  await scan('Scan a name tag', (text) => {
    const m = matchTag(text, client.rec.id, roster);
    if (m.status === 'unknown') { return 'This is not a name tag.'; }
    if (m.status === 'other') { return 'This tag belongs to a different event.'; }
    hit = m;
    return true;
  });
  if (!hit) { return; }
  if (settings().signedTags) {
    const right = hit.status === 'exact' && hit.mac && equal(utf8(hit.mac), utf8(await tagMac(client.channels.tagKey, client.rec.id, hit.alias)));
    if (!right) { throw new Error('This tag was not made by the instructor app for this event.'); }
  }
  if (hit.status === 'exact') { choose(hit.alias); return; }
  const options = hit.status === 'suggest' ? [hit.alias] : hit.candidates;
  const picked = await dialog('Which Participant?', el('p', {}, 'The code could not be read exactly. Compare with the name tag.'),
    options.map((a) => ({ label: display(a), cls: 'btn-ghost', value: a })).concat([{ label: 'Search Instead', value: null }]), 'modal-list');
  if (picked) { choose(picked); fuzzy = picked; }
});

/* ---- Recent actions, menu ----------------------------------------------- */

function recent() {
  const board = client.rec.board;
  const list = client.recent.slice(0, 15).map(([alias, task, k, by, ts]) => {
    const row = client.view().find((r) => r.alias === alias);
    const active = k === 'check' && row && row.done.includes(task);
    return el('li', {}, el('span', {}, el('strong', {}, display(alias)), ' ' + (k === 'check' ? 'checked' : 'undone') + ': ' + (board.tasks[task - 1] || task),
      el('br'), el('small', {}, by + ', ' + clockTime(ts))),
      active && button('Undo', 'btn-ghost', attempt(async (e) => { e.target.closest('dialog').querySelector('.sheet-actions button').click(); await tap(row, task, true); })));
  });
  return dialog('Recent Actions', list.length ? el('ul', { class: 'recent' }, list) : el('p', {}, 'Nothing has been checked yet.'), [{ label: 'Close', value: null }]);
}

async function wipe() {
  if (!await confirmBox('Delete Data', 'Delete everything this app stored on this phone? To help again, you need a new code and PIN.', 'Delete', 'btn-danger')) { return; }
  if (client) { client.transport.stop(); }
  await db.wipe();
  location.replace(location.pathname);
}

function link() {
  const s = client.status, waiting = client.rec.queue.length;
  $('conn').className = 'conn conn-' + { live: 'ok', waiting: 'warn', offline: 'bad' }[s];
  const relay = (client.transport.states.find((r) => r.up) || {}).url;
  const text = { live: 'Live', waiting: 'Instructor app not reachable', offline: 'Not connected' }[s] + (waiting ? ' · ' + waiting + ' waiting' : '');
  if ($('conn-text').textContent !== text) { $('conn-text').textContent = text; }
  $('conn').title = relay ? 'Relay: ' + new URL(relay).hostname : 'No relay';
  const wait = $('wait-text');
  if (wait && s !== 'live' && client.phase === 'requesting') { wait.textContent = s === 'offline' ? 'Connecting to the relay…' : 'This takes a few seconds. If nothing happens, ask the instructor to open enrollment.'; }
}

/* ---- Start -------------------------------------------------------------- */

async function open(found) {
  let rec = await db.get('phone', found.eventId || found.id);
  if (found.secret && found.eventId) {
    if (!rec || rec.fp !== found.fp || rec.revoked) { rec = { id: found.eventId, name: rec ? rec.name : '' }; }
    Object.assign(rec, { secret: found.secret, fp: found.fp, relays: found.relays });
  }
  if (!rec) { start(); return; }
  rec.opened = Date.now();
  await db.put('phone', rec);
  db.persist();
  history.replaceState(null, '', '?e=' + rec.id);
  // The newest tab takes over, so one key is never used by two tabs.
  if (navigator.locks) {
    let first = true;
    navigator.locks.request('lb-ta-' + rec.id, { steal: true }, () => new Promise(() => {})).catch(() => {
      if (first) { first = false; client.transport.stop(); document.body.classList.remove('is-enrolled'); show(card('Open in Another Tab', el('p', {}, 'The app continues in the newest tab. You can close this one.'))); }
    });
  }
  client = new TaClient({ rec, transport: new Transport({ relays: rec.relays, mode: 'one' }), store: { save: (r) => db.put('phone', r) },
    onchange: (what, detail) => {
      if (what === 'phase') { phase(); }
      if (what === 'refused') { detail.forEach((a) => toast((a.alias ? display(a.alias) : 'Like') + ': ' + (REASONS[a.reason] || 'not accepted') + '.', 'error')); }
      if (what === 'theme' || what === 'board') { applyTheme(rec.theme); }
      if (what !== 'tick') { render(); }
      link();
    } });
  applyTheme(rec.theme);
  phase();
  await client.start();
}

$('search').addEventListener('input', () => { query = $('search').value.trim(); chosen = ''; $('search-clear').hidden = !query; render(); });
$('search-clear').addEventListener('click', () => { choose(''); $('search').focus(); });
$('btn-scan').addEventListener('click', scanTag);
$('btn-recent').addEventListener('click', attempt(recent));
$('btn-like').addEventListener('click', attempt(() => client.act('like')));
$('btn-menu').addEventListener('click', () => $('menu').showModal());
$('btn-menu-close').addEventListener('click', () => $('menu').close());
$('btn-wipe').addEventListener('click', attempt(async () => { $('menu').close(); await wipe(); }));
window.addEventListener('hashchange', () => location.reload());
keepAwake();

attempt(async () => {
  const raw = takeFragment(), found = parseLink(raw);
  if (found && found.kind === 'ta') { await open(found); return; }
  if (found) { location.replace('board.html' + raw); return; }
  const id = new URLSearchParams(location.search).get('e');
  const saved = (await db.all('phone')).sort((a, b) => b.opened - a.opened);
  const rec = id ? saved.find((r) => r.id === id) : saved[0];
  if (rec) { await open(rec); } else { start(); }
})();
