/* Aliases, their check character, name tag payloads and matching. */
import { random } from './bytes.mjs';

const ADJECTIVES = ('amber bold brave bright calm clever cosmic crimson daring eager electric fearless gentle golden happy humble '
  + 'icy jolly keen kind lucky lunar mellow mighty nimble noble polar proud quick quiet rapid royal '
  + 'rustic sharp silver sly solar steady stellar sunny swift tidy topaz vivid wise witty zany zesty').split(' ');
const NOUNS = ('badger beaver bison condor coyote crane dolphin eagle falcon ferret finch fox gazelle gecko heron ibis '
  + 'jaguar koala lemur lynx marmot marten mongoose moose narwhal ocelot orca osprey otter owl panda pelican '
  + 'penguin puffin quokka raven robin salmon seal sparrow stork tapir tiger toucan walrus wombat yak zebra').split(' ');
export const MAX_LENGTH = 32;

/** "Brave  Otter" -> "brave-otter". Returns '' if nothing usable is left. */
export function normalize(input) {
  return String(input).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
export const display = (alias) => alias.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

/** Edit distance. Stops early and returns limit + 1 when it exceeds the limit. */
export function distance(a, b, limit = Infinity) {
  if (Math.abs(a.length - b.length) > limit) { return limit + 1; }
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) { best = cur[j]; }
    }
    if (best > limit) { return limit + 1; }
    prev = cur;
  }
  return prev[b.length];
}

function shuffled(list) {
  const out = list.slice();
  const r = new Uint32Array(random(out.length * 4).buffer);
  for (let i = out.length - 1; i > 0; i--) { const j = r[i] % (i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

/** New aliases, at least 5 edits apart from each other and from existing ones if possible, else 3. */
export function generate(count, existing = []) {
  const pool = shuffled(ADJECTIVES.flatMap((a) => NOUNS.map((n) => a + '-' + n)));
  const all = existing.slice();
  const out = [];
  for (const min of [5, 3]) {
    for (const candidate of pool) {
      if (out.length >= count) { return out; }
      if (all.every((other) => distance(candidate, other, min - 1) >= min)) { all.push(candidate); out.push(candidate); }
    }
  }
  if (out.length < count) { throw new Error('Only ' + out.length + ' more distinct aliases are available.'); }
  return out;
}

/** Turns typed or pasted lines into aliases and lists the problems. */
export function parseList(input, existing = []) {
  const aliases = [], problems = [];
  String(input).split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) { return; }
    const where = 'Line ' + (i + 1) + ': ';
    if (raw.includes('@')) { problems.push(where + 'this looks like an email address. Use aliases only.'); return; }
    const alias = normalize(raw);
    if (alias.length < 3) { problems.push(where + '“' + raw.trim() + '” is too short.'); return; }
    if (alias.length > MAX_LENGTH) { problems.push(where + 'longer than ' + MAX_LENGTH + ' characters.'); return; }
    const near = existing.concat(aliases).find((o) => distance(o, alias, 2) <= 2);
    if (near === alias) { problems.push(where + '“' + display(alias) + '” is already in the list.'); return; }
    if (near) { problems.push(where + '“' + display(alias) + '” is too similar to “' + display(near) + '”.'); return; }
    aliases.push(alias);
  });
  return { aliases, problems };
}

/* ---- Check character ---------------------------------------------------- */
/* A weighted sum modulo the prime 31. It catches every single wrong letter
   and every swap of two different neighbouring letters. */
const CHECK = 'ABCDEFGHJKLMNPQRSTUVWXYZ2345679';
const value = (c) => (c === '-' ? 27 : c >= 'a' ? c.charCodeAt(0) - 96 : 28 + Number(c));
export function checkChar(alias) {
  let sum = 0;
  for (let i = 0; i < alias.length; i++) { sum += value(alias[i]) * ((i % 30) + 1); }
  return CHECK[sum % 31];
}

export const tagPayload = (eventId, alias, mac) => ['lb1', eventId, alias, checkChar(alias)].concat(mac ? [mac] : []).join('|');

/**
 * Matches scanned text against the roster.
 * exact:   {status, alias, mac}
 * suggest: {status, alias}            one clearly closest alias, must be confirmed
 * choose:  {status, candidates}       ambiguous
 * other:   {status}                   a valid tag of another event
 * unknown: {status}                   not a name tag
 */
export function matchTag(scanned, eventId, roster) {
  const p = String(scanned).trim().split('|');
  if (p[0] !== 'lb1' || p.length < 4 || p.length > 5) { return { status: 'unknown' }; }
  const alias = p[2].toLowerCase();
  const valid = /^[a-z0-9-]+$/.test(alias) && checkChar(alias) === p[3];
  if (p[1] !== eventId && valid && !roster.includes(alias)) { return { status: 'other' }; }
  if (p[1] !== eventId) { return { status: distance(p[1], eventId, 2) <= 2 ? 'choose' : 'other', candidates: closest(alias, roster) }; }
  if (valid && roster.includes(alias)) { return { status: 'exact', alias, mac: p[4] || null }; }
  const ranked = rank(alias, roster);
  if (ranked.length && ranked[0].d <= 2 && (ranked.length === 1 || ranked[1].d - ranked[0].d >= 2)) {
    return { status: 'suggest', alias: ranked[0].alias };
  }
  return { status: 'choose', candidates: ranked.slice(0, 5).map((r) => r.alias) };
}
const rank = (alias, roster) => roster.map((a) => ({ alias: a, d: distance(alias, a) }))
  .sort((x, y) => x.d - y.d || (x.alias < y.alias ? -1 : 1));
const closest = (alias, roster) => rank(alias, roster).slice(0, 5).map((r) => r.alias);

/** Filters the roster for the search box: anywhere in the alias, any case. */
export function search(query, roster) {
  const q = normalize(query);
  const loose = q.replace(/-/g, '');
  return q ? roster.filter((a) => a.includes(q) || a.replace(/-/g, '').includes(loose)) : roster.slice();
}
