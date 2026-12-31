/* Byte and text helpers. */
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export const utf8 = (s) => enc.encode(s);
export const text = (b) => dec.decode(b);
export const random = (n) => crypto.getRandomValues(new Uint8Array(n));

export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) { s += String.fromCharCode(...bytes.subarray(i, i + 8192)); }
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function unb64(s) {
  if (typeof s !== 'string' || !/^[\w-]*$/.test(s)) { throw new Error('Invalid base64url text.'); }
  return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

export function equal(a, b) {
  if (a.length !== b.length) { return false; }
  let diff = 0;
  for (let i = 0; i < a.length; i++) { diff |= a[i] ^ b[i]; }
  return diff === 0;
}

const ID_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';   // 31 characters, none confusable
export function randomId(length) {
  let s = '';
  while (s.length < length) {
    for (const b of random(length)) { if (b < 248 && s.length < length) { s += ID_CHARS[b % 31]; } }
  }
  return s;
}
