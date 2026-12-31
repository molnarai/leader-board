/* The event log and everything computed from it. The same functions run for a
   live update, a reload and an import, so the result is always the same.

   Entries, in order of acceptance (ts is strictly increasing):
     {n, ts, k: 'check'|'undo', alias, task, by, tap?, late?, seq?, raw?}
     {n, ts, k: 'tasks', count}          number of tasks set or changed
     {n, ts, k: 'window', ms}            finishing this soon after the first holder shares the place;
                                         places already taken stay as they are
     {n, ts, k: 'void', ta}              earlier entries of this TA stop counting
     {n, ts, k: 'award-revoke', alias}
     {n, ts, k: 'like', by}
   by is a TA id or 'instructor'. */

export const HOST = 'instructor';
export const LATE_MS = 2 * 60 * 1000;

export function emptyState() {
  return { n: 0, ts: 0, count: 0, window: null, done: new Map(), awards: new Map(), likes: new Set(), voids: new Map(), entries: [] };
}
export const tasksOf = (state, alias) => state.done.get(alias) || new Map();

function setDone(state, e) {
  if (!state.done.has(e.alias)) { state.done.set(e.alias, new Map()); }
  if (e.k === 'check') { state.done.get(e.alias).set(e.task, { ts: e.ts, by: e.by }); } else { state.done.get(e.alias).delete(e.task); }
}

const completed = (state, alias) => {
  const times = [...tasksOf(state, alias)].filter(([task]) => task <= state.count).map(([, d]) => d.ts);
  return { count: times.length, last: times.length ? Math.max(...times) : 0 };
};

const together = (state, start, ts) => ts >= start && ts - start <= (state.window || 0);

/** The place that was opened last, if its time window is still open; otherwise the lowest free place.
    The window starts with the first holder's finishing time. */
function award(state, alias) {
  if (state.count < 1 || state.awards.has(alias)) { return; }
  const { count, last } = completed(state, alias);
  if (count < state.count) { return; }
  const covered = new Set(), groups = new Map(), opened = new Map();
  for (const a of state.awards.values()) {
    groups.set(a.place, (groups.get(a.place) || 0) + 1);
    opened.set(a.place, Math.min(a.ts, opened.get(a.place) ?? Infinity));
  }
  const [shared] = [...opened].filter(([, start]) => together(state, start, last)).sort((x, y) => y[1] - x[1]);
  if (shared) { state.awards.set(alias, { place: shared[0], ts: last }); return; }
  for (const [place, holders] of groups) { for (let p = place; p < place + holders; p++) { covered.add(p); } }
  let place = 1;
  while (covered.has(place)) { place++; }
  if (place <= 3) { state.awards.set(alias, { place, ts: last }); }
}
function awardAll(state) {
  [...state.done.keys()].filter((a) => !state.awards.has(a) && completed(state, a).count >= state.count)
    .sort((a, b) => completed(state, a).last - completed(state, b).last || (a < b ? -1 : 1))
    .forEach((a) => award(state, a));
}

/** Applies one entry. Mutates and returns the state. */
export function apply(state, e) {
  if (e.n !== state.n + 1 || !(e.ts > state.ts)) { throw new Error('Log entry ' + e.n + ' is out of order.'); }
  state.n = e.n;
  state.ts = e.ts;
  state.entries.push(e);
  switch (e.k) {
    case 'check': setDone(state, e); award(state, e.alias); break;
    case 'undo': setDone(state, e); break;
    case 'tasks': state.count = e.count; awardAll(state); break;
    case 'window': state.window = e.ms; break;
    case 'void':
      state.voids.set(e.ta, e.n);
      state.done = new Map();
      for (const old of state.entries) {
        if ((old.k === 'check' || old.k === 'undo') && !isVoided(state, old)) { setDone(state, old); }
      }
      awardAll(state);
      break;
    case 'award-revoke': state.awards.delete(e.alias); break;
    case 'like': state.likes.add(e.by); break;
    default: throw new Error('Unknown log entry: ' + e.k);
  }
  return state;
}
export const isVoided = (state, e) => e.n < (state.voids.get(e.by) || 0);
export const replay = (entries) => entries.reduce(apply, emptyState());

/** Adds number and time to a new entry. Times never repeat or run backwards. */
export const stamp = (state, entry, now) => ({ n: state.n + 1, ts: Math.max(now, state.ts + 1), ...entry });

/**
 * Decides whether a TA's action is accepted.
 * Returns {entry} to log, {same: true} if nothing would change, or {reject: reason}.
 */
export function judge(state, { aliases, undoMinutes }, action, now) {
  const { k, alias, task, by } = action;
  if (k === 'like') { return state.likes.has(by) ? { same: true } : { entry: stamp(state, { k, by }, now) }; }
  if (k !== 'check' && k !== 'undo') { return { reject: 'unknown' }; }
  if (!aliases.includes(alias)) { return { reject: 'no-alias' }; }
  if (!Number.isInteger(task) || task < 1 || task > state.count) { return { reject: 'no-task' }; }
  const current = tasksOf(state, alias).get(task);
  if (k === 'check' && current) { return { same: true }; }
  if (k === 'undo' && !current) { return { reject: 'nothing-to-undo' }; }
  const tap = Number.isFinite(action.tap) ? Math.min(action.tap, now) : now;
  if (k === 'undo' && by !== HOST && undoMinutes > 0 && tap - current.ts > undoMinutes * 60000) { return { reject: 'undo-too-late' }; }
  const entry = { k, alias, task, by };
  if (by !== HOST) { entry.tap = tap; if (now - tap > LATE_MS) { entry.late = true; } }
  return { entry: stamp(state, entry, now) };
}

/** Board rows: tasks done, then place, then earliest finish. Winners are numbered by place and later finishers by time;
    those within the time window of the first one share a number. People who have not finished share a rank if they have done the same number of tasks. */
export function standings(state, aliases) {
  const places = new Map();
  for (const a of state.awards.values()) { places.set(a.place, (places.get(a.place) || 0) + 1); }
  const rows = aliases.map((alias) => {
    const { count, last } = completed(state, alias);
    const a = state.awards.get(alias);
    return { alias, done: [...tasksOf(state, alias).keys()].filter((t) => t <= state.count).sort((x, y) => x - y),
      count, last, place: a ? a.place : 0, tied: !!a && places.get(a.place) > 1 };
  });
  rows.sort((x, y) => y.count - x.count || (x.place || 99) - (y.place || 99) || x.last - y.last || (x.alias < y.alias ? -1 : 1));
  let first = null;      // the row that opened the current number
  rows.forEach((r, i) => {
    const same = first && first.count === r.count && first.place === r.place && (r.place > 0 || r.count < state.count || together(state, first.last, r.last));
    if (!same) { first = r; }
    r.rank = same ? first.rank : i + 1;
  });
  return rows;
}

/** Numbers of entries that belong to a repeated check-and-undo pattern on one task. */
export function suspicious(entries, minutes = 10) {
  const flagged = new Set(), runs = new Map();
  for (const e of entries) {
    if (e.k !== 'check' && e.k !== 'undo') { continue; }
    const key = e.alias + ' ' + e.task;
    const run = (runs.get(key) || []).filter((o) => e.ts - o.ts <= minutes * 60000).concat(e);
    runs.set(key, run);
    if (run.length >= 4) { run.forEach((o) => flagged.add(o.n)); }
  }
  return flagged;
}
