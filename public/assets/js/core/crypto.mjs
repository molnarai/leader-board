/* Keys, sealed messages, signatures, the enrollment PIN and passphrase files.
   Everything here uses WebCrypto; no algorithm is implemented by hand. */
import { utf8, text, random, concat, b64, unb64 } from './bytes.mjs';

const subtle = globalThis.crypto.subtle;
const EC = { name: 'ECDSA', namedCurve: 'P-256' };
const SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const VERSION = 1;
const NONCE = 12;
const SIG = 64;
export const MAX_MESSAGE = 64 * 1024;

async function hkdf(secret, label, length) {
  const key = await subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  const params = { name: 'HKDF', hash: 'SHA-256', salt: utf8('leader-board/v1'), info: utf8(label) };
  return new Uint8Array(await subtle.deriveBits(params, key, length * 8));
}
const aes = (raw) => subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
const hmacKey = (raw) => subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);

export async function sha256(bytes) { return new Uint8Array(await subtle.digest('SHA-256', bytes)); }

/** Keys a viewer needs. The board secret cannot be turned back into the session secret. */
export async function boardChannel(boardSecret) {
  const topic = 'lb/' + b64(await hkdf(boardSecret, 'board-topic', 16));
  return { key: await aes(await hkdf(boardSecret, 'board-key', 32)), board: topic + '/board', sync: topic + '/sync' };
}

/** All keys of an event, for the instructor and TA apps. */
export async function sessionChannels(sessionSecret) {
  const boardSecret = await hkdf(sessionSecret, 'board', 32);
  const topic = 'lb/' + b64(await hkdf(sessionSecret, 'ta-topic', 16));
  return {
    boardSecret,
    board: await boardChannel(boardSecret),
    ta: { key: await aes(await hkdf(sessionSecret, 'ta-key', 32)), up: topic + '/up', down: topic + '/down' },
    tagKey: await hmacKey(await hkdf(sessionSecret, 'tag-key', 32)),
    pinKey: await hmacKey(await hkdf(sessionSecret, 'pin-key', 32))
  };
}

/* ---- Signing keys ------------------------------------------------------- */

export async function newSigningKey(extractable) {
  const pair = await subtle.generateKey(EC, extractable, ['sign', 'verify']);
  return { privateKey: pair.privateKey, pub: b64(new Uint8Array(await subtle.exportKey('raw', pair.publicKey))) };
}
export const exportPrivateKey = (key) => subtle.exportKey('jwk', key);
export const importPrivateKey = (jwk) => subtle.importKey('jwk', jwk, EC, true, ['sign']);
export const fingerprint = async (pub) => b64(await sha256(unb64(pub)));

const verifiers = new Map();
function verifier(pub) {
  if (!verifiers.has(pub)) {
    const raw = unb64(pub);
    verifiers.set(pub, subtle.importKey('raw', raw, EC, false, ['verify']));
    if (verifiers.size > 200) { verifiers.delete(verifiers.keys().next().value); }
  }
  return verifiers.get(pub);
}

/* ---- Sealed messages ---------------------------------------------------- */
/* wire  = version (1) | nonce (12) | AES-GCM( flag (1) | [signature (64)] | JSON )
   The event and topic are authenticated with the ciphertext and are part of
   what is signed; the type is inside the signed JSON. A message therefore
   cannot be moved to another event, topic or purpose. */

const context = (eventId, topic) => utf8('lb1\n' + eventId + '\n' + topic + '\n');

export async function seal(key, eventId, topic, message, privateKey = null) {
  const body = utf8(JSON.stringify(message));
  const ctx = context(eventId, topic);
  const inner = privateKey
    ? concat([1], new Uint8Array(await subtle.sign(SIGN, privateKey, concat(ctx, body))), body)
    : concat([0], body);
  const nonce = random(NONCE);
  const box = await subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: ctx }, key, inner);
  const wire = concat([VERSION], nonce, new Uint8Array(box));
  if (wire.length > MAX_MESSAGE) { throw new Error('Message is larger than 64 KB.'); }
  return wire;
}

/** Decrypts. Returns {message, body, sig} or null. The signature is NOT checked yet. */
export async function open(key, eventId, topic, wire) {
  if (!(wire instanceof Uint8Array) || wire.length < 1 + NONCE + 17 || wire.length > MAX_MESSAGE || wire[0] !== VERSION) { return null; }
  try {
    const params = { name: 'AES-GCM', iv: wire.subarray(1, 1 + NONCE), additionalData: context(eventId, topic) };
    const inner = new Uint8Array(await subtle.decrypt(params, key, wire.subarray(1 + NONCE)));
    const signed = inner[0] === 1;
    const body = inner.subarray(signed ? 1 + SIG : 1);
    const message = JSON.parse(text(body));
    if (!message || typeof message !== 'object' || typeof message.t !== 'string') { return null; }
    return { message, body, sig: signed ? inner.subarray(1, 1 + SIG) : null };
  } catch { return null; }
}

export async function verify(opened, pub, eventId, topic) {
  if (!opened || !opened.sig) { return false; }
  try {
    return await subtle.verify(SIGN, await verifier(pub), opened.sig, concat(context(eventId, topic), opened.body));
  } catch { return false; }
}

/* ---- Enrollment --------------------------------------------------------- */

/** Identifies one enrollment request. Fixed before the challenge is chosen. */
export const requestId = async (pub, nonce) => b64((await sha256(concat(unb64(pub), unb64(nonce)))).subarray(0, 16));

export async function pin(pinKey, pub, nonce, challenge) {
  const data = concat(unb64(pub), unb64(nonce), unb64(challenge));
  const mac = new DataView(await subtle.sign('HMAC', pinKey, data));
  // 48 bits keep the modulo bias below one in a hundred million.
  const n = mac.getUint32(0) * 65536 + mac.getUint16(4);
  return String(n % 1000000).padStart(6, '0');
}

/* ---- Name tag signature (optional setting) ------------------------------ */

export async function tagMac(tagKey, eventId, alias) {
  return b64(new Uint8Array(await subtle.sign('HMAC', tagKey, utf8(eventId + '|' + alias))).subarray(0, 12));
}

/* ---- Passphrase-encrypted files ----------------------------------------- */

const ITERATIONS = 600000;
async function passKey(passphrase, salt, iterations) {
  const base = await subtle.importKey('raw', utf8(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function lockFile(data, passphrase) {
  const salt = random(16), iv = random(NONCE);
  const key = await passKey(passphrase, salt, ITERATIONS);
  const box = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8('lb-event-1') }, key, utf8(JSON.stringify(data)));
  return JSON.stringify({ format: 'lb-event', version: 1, iterations: ITERATIONS, salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(box)) });
}

export async function unlockFile(fileText, passphrase) {
  let f;
  try { f = JSON.parse(fileText); } catch { f = null; }
  if (!f || f.format !== 'lb-event') { throw new Error('This is not a Leader Board event file.'); }
  if (f.version !== 1) { throw new Error('This file was made by a newer version of the app.'); }
  if (!(f.iterations >= 100000 && f.iterations <= 5000000)) { throw new Error('This file is damaged.'); }
  const key = await passKey(passphrase, unb64(f.salt), f.iterations);
  let plain;
  try {
    plain = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv), additionalData: utf8('lb-event-1') }, key, unb64(f.data));
  } catch { throw new Error('Wrong passphrase, or the file is damaged.'); }
  return JSON.parse(text(new Uint8Array(plain)));
}
