/* A minimal MQTT 3.1.1 broker over WebSocket for tests: QoS 0, exact topics.
   No dependencies, and it can be switched off and on to simulate an outage. */
import http from 'node:http';
import { createHash } from 'node:crypto';

export class Broker {
  constructor() { this.clients = new Set(); this.messages = 0; this.bytes = 0; }
  listen(port = 0) {
    this.server = http.createServer((_, res) => res.writeHead(426).end());
    this.server.on('upgrade', (req, socket) => {
      const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept
        + '\r\nSec-WebSocket-Protocol: mqtt\r\n\r\n');
      const c = { socket, topics: new Set(), ws: Buffer.alloc(0), mq: Buffer.alloc(0) };
      this.clients.add(c);
      socket.setNoDelay(true);
      socket.on('data', (d) => { c.ws = Buffer.concat([c.ws, d]); this.frames(c); });
      const gone = () => this.clients.delete(c);
      socket.on('close', gone); socket.on('error', gone);
    });
    return new Promise((resolve) => this.server.listen(port, '127.0.0.1', () => { this.port = this.server.address().port; this.url = `ws://127.0.0.1:${this.port}/mqtt`; resolve(this); }));
  }
  stop() { for (const c of this.clients) { c.socket.destroy(); } this.clients.clear(); return new Promise((r) => this.server.close(r)); }

  frames(c) {
    for (;;) {
      const b = c.ws;
      if (b.length < 6) { return; }
      let len = b[1] & 127, at = 2;
      if (len === 126) { if (b.length < 8) { return; } len = b.readUInt16BE(2); at = 4; } else if (len === 127) { if (b.length < 14) { return; } len = Number(b.readBigUInt64BE(2)); at = 10; }
      if (b.length < at + 4 + len) { return; }
      const mask = b.subarray(at, at + 4), data = Buffer.from(b.subarray(at + 4, at + 4 + len));
      for (let i = 0; i < len; i++) { data[i] ^= mask[i & 3]; }
      c.ws = b.subarray(at + 4 + len);
      const op = b[0] & 15;
      if (op === 8) { c.socket.end(); return; }
      if (op <= 2) { c.mq = Buffer.concat([c.mq, data]); this.packets(c); }
    }
  }
  send(c, data) {
    const head = data.length < 126 ? Buffer.from([130, data.length]) : data.length < 65536
      ? Buffer.from([130, 126, data.length >> 8, data.length & 255]) : (() => { const h = Buffer.alloc(10); h[0] = 130; h[1] = 127; h.writeBigUInt64BE(BigInt(data.length), 2); return h; })();
    c.socket.write(Buffer.concat([head, data]));
  }
  packets(c) {
    for (;;) {
      const b = c.mq;
      let len = 0, at = 1, shift = 0;
      for (;;) { if (at >= b.length) { return; } const x = b[at++]; len |= (x & 127) << shift; shift += 7; if (!(x & 128)) { break; } }
      if (b.length < at + len) { return; }
      const type = b[0] >> 4, p = b.subarray(at, at + len), whole = b.subarray(0, at + len);
      c.mq = b.subarray(at + len);
      if (type === 1) { this.send(c, Buffer.from([32, 2, 0, 0])); }
      if (type === 12) { this.send(c, Buffer.from([208, 0])); }
      if (type === 8) {
        const codes = [];
        for (let i = 2; i < p.length;) { const n = p.readUInt16BE(i); c.topics.add(p.toString('utf8', i + 2, i + 2 + n)); i += n + 3; codes.push(0); }
        this.send(c, Buffer.from([144, 2 + codes.length, p[0], p[1], ...codes]));
      }
      if (type === 3) {
        const topic = p.toString('utf8', 2, 2 + p.readUInt16BE(0));
        this.messages++; this.bytes += p.length;
        for (const o of this.clients) { if (o.topics.has(topic)) { this.send(o, whole); } }
      }
      if (type === 14) { c.socket.end(); }
    }
  }
}
