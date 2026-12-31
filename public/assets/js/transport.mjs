/* Page side of the relay connection. Pages of the same browser also talk
   directly, so a board on the instructor's laptop works without a relay. */
import { b64 } from './core/bytes.mjs';

const LOCAL_MS = 12000;

export class Transport {
  constructor({ relays, mode }) {
    this.relays = relays;
    this.mode = mode;
    this.topics = [];
    this.seen = new Set();
    this.states = [];
    this.localAt = 0;
    this.ticks = 0;
    this.onmessage = this.ontick = this.onstate = () => {};
    this.worker = new Worker(new URL('./relay-worker.mjs', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }) => this.fromWorker(data);
    this.local = 'BroadcastChannel' in globalThis ? new BroadcastChannel('leader-board') : null;
    if (this.local) {
      this.local.onmessage = ({ data }) => {
        if (data.here) { this.localAt = Date.now(); this.report(); } else { this.deliver(data.topic, data.wire); }
      };
    }
  }
  subscribe(topics) { this.topics = topics; this.worker.postMessage({ cmd: 'start', mode: this.mode, relays: this.relays, topics }); }
  setRelays(relays) {
    if (relays.join() === this.relays.join()) { return; }
    this.relays = relays;
    this.worker.postMessage({ cmd: 'relays', relays });
  }
  publish(topic, wire) {
    this.first(wire);
    this.worker.postMessage({ cmd: 'pub', topic, wire });
    if (this.local) { this.local.postMessage({ topic, wire }); }
  }
  rotate() { this.worker.postMessage({ cmd: 'rotate' }); }
  stop() { this.worker.terminate(); if (this.local) { this.local.close(); } this.onmessage = this.ontick = this.onstate = () => {}; }

  get connected() { return this.states.some((s) => s.up) || (this.mode === 'one' && Date.now() - this.localAt < LOCAL_MS); }
  report() { this.onstate({ connected: this.connected, relays: this.states }); }

  /** The nonce identifies a message, whichever way it arrives. */
  first(wire) {
    const id = b64(wire.subarray(1, 13));
    if (this.seen.has(id)) { return false; }
    this.seen.add(id);
    if (this.seen.size > 5000) { this.seen.delete(this.seen.values().next().value); }
    return true;
  }
  deliver(topic, wire) { if (this.topics.includes(topic) && wire.length > 13 && this.first(wire)) { this.onmessage(topic, wire); } }

  fromWorker(m) {
    if (m.ev === 'msg') { this.deliver(m.topic, m.wire); }
    if (m.ev === 'state') { this.states = m.relays; this.report(); }
    if (m.ev === 'tick') {
      if (this.local && this.mode === 'all' && this.ticks++ % 4 === 0) { this.local.postMessage({ here: true }); }
      this.ontick();
    }
  }
}

/** Resolves to {url, ok, ms}. */
export function testRelay(url) {
  return new Promise((resolve) => {
    const worker = new Worker(new URL('./relay-worker.mjs', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { if (data.ev === 'test') { worker.terminate(); resolve(data); } };
    worker.postMessage({ cmd: 'test', url });
  });
}
