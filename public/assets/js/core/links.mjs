/* Enrollment and view-only links. All values sit in the URL fragment, which
   browsers do not send to the web server. */
import { b64, unb64 } from './bytes.mjs';

export const DEFAULT_RELAYS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
const PAGES = { ta: 'panel.html', view: 'board.html' };

/** Cleans a relay address, or throws with a message for the user. */
export function relayUrl(input) {
  let u;
  try { u = new URL(String(input).trim()); } catch { throw new Error('“' + input + '” is not a valid address.'); }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'wss:' && !(u.protocol === 'ws:' && local)) { throw new Error('Relay addresses must start with wss://'); }
  if (u.username || u.password) { throw new Error('Relay addresses must not contain a password.'); }
  if (u.href.length > 200) { throw new Error('The relay address is too long.'); }
  u.hash = '';
  return u.href;
}

/** kind: "ta" carries the session secret, "view" the board secret. */
export function makeLink(base, kind, { eventId, secret, fp, relays }) {
  const list = relays.map((r) => { const i = DEFAULT_RELAYS.indexOf(r); return i < 0 ? encodeURIComponent(r) : String(i + 1); });
  return new URL(PAGES[kind], base).href + '#' + ['lb1', kind, eventId, b64(secret), fp, list.join(',')].join('/');
}

/** Reads a full link or just its fragment. Returns null if it is not one of ours. */
export function parseLink(input) {
  const s = String(input);
  const parts = s.slice(s.indexOf('#') + 1).split('/');
  if (parts.length !== 6 || parts[0] !== 'lb1' || !PAGES[parts[1]]) { return null; }
  try {
    const [, kind, eventId, secret, fp, list] = parts;
    const relays = list.split(',').map((r) => (/^\d$/.test(r) ? DEFAULT_RELAYS[r - 1] : relayUrl(decodeURIComponent(r))));
    const out = { kind, eventId, secret: unb64(secret), fp, relays };
    if (!/^[a-z0-9]{8}$/.test(eventId) || out.secret.length !== 32 || unb64(fp).length !== 32) { return null; }
    if (relays.length < 1 || relays.length > 5 || relays.some((r) => !r)) { return null; }
    return out;
  } catch { return null; }
}
