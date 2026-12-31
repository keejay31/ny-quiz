// Связь между телефонами: MQTT поверх WebSocket, сразу через несколько публичных ретрансляторов.
// Всё содержимое шифруется ключом комнаты, который есть только в ссылке из QR-кода.
export const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];
const enc = new TextEncoder(), dec = new TextDecoder();
const hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
const randomHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));

export function newSecret() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(12)))).replace(/\+/g, '-').replace(/\//g, '_');
}
export const newId = () => randomHex(5);

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const str = s => { const b = enc.encode(s); return concat([b.length >> 8, b.length & 255], b); };
function packet(type, body) {
  const len = [];
  let n = body.length;
  do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; len.push(b); } while (n);
  return concat([type], len, body);
}

class Broker {
  constructor(url, topic, onPayload, onStatus) {
    Object.assign(this, { url, topic, onPayload, onStatus, up: false, delay: 500, closed: false });
    this.connect();
  }
  connect() {
    clearTimeout(this.retry);
    if (this.closed) return;
    let ws;
    try { ws = new WebSocket(this.url, 'mqtt'); } catch { return this.later(); }
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    this.buf = new Uint8Array(0);
    this.lastSeen = Date.now();
    // Не дождались ответа — пробуем заново
    const guard = setTimeout(() => { if (!this.up) this.drop(ws); }, 8000);
    ws.onopen = () => ws.send(packet(0x10, concat(str('MQTT'), [4, 2, 0, 40], str('q' + randomHex(9)))));
    ws.onmessage = e => { if (ws === this.ws) this.feed(new Uint8Array(e.data)); };
    ws.onerror = () => {};
    ws.onclose = () => { clearTimeout(guard); this.drop(ws); };
  }
  drop(ws) {
    if (ws !== this.ws) return;
    this.ws = null;
    this.up = false;
    clearInterval(this.ping);
    try { ws.close(); } catch {}
    this.onStatus();
    this.later();
  }
  later() {
    clearTimeout(this.retry);
    if (this.closed) return;
    this.retry = setTimeout(() => this.connect(), this.delay);
    this.delay = Math.min(this.delay * 1.7, 8000);
  }
  feed(chunk) {
    this.lastSeen = Date.now();
    this.buf = concat(this.buf, chunk);
    for (;;) {
      let len = 0, mul = 1, i = 1, b;
      do { if (i >= this.buf.length) return; b = this.buf[i++]; len += (b & 127) * mul; mul *= 128; } while (b & 128);
      if (this.buf.length < i + len) return;
      const type = this.buf[0] >> 4, body = this.buf.slice(i, i + len);
      this.buf = this.buf.slice(i + len);
      if (type === 2) {
        if (body[1] !== 0) return this.drop(this.ws);
        this.ws.send(packet(0x82, concat([0, 1], str(this.topic), [0])));
      } else if (type === 9) {
        this.up = true;
        this.delay = 500;
        this.ping = setInterval(() => {
          if (Date.now() - this.lastSeen > 35000) return this.drop(this.ws);
          this.raw(new Uint8Array([0xc0, 0]));
        }, 12000);
        this.onStatus();
      } else if (type === 3) {
        const t = (body[0] << 8) | body[1];
        this.onPayload(body.slice(2 + t));
      }
    }
  }
  raw(bytes) { if (this.ws && this.ws.readyState === 1) { try { this.ws.send(bytes); } catch {} } }
  publish(topic, payload) { if (this.up) this.raw(packet(0x30, concat(str(topic), payload))); }
  wake() { if (!this.up || Date.now() - this.lastSeen > 14000) { this.delay = 500; if (this.ws) this.drop(this.ws); this.connect(); } }
  close() { this.closed = true; clearTimeout(this.retry); clearInterval(this.ping); if (this.ws) { const w = this.ws; this.ws = null; try { w.close(); } catch {} } }
}

// role 'host' слушает игроков, role 'player' слушает ведущего
export async function openRoom(secret, role, onMessage, onStatus = () => {}, brokers = BROKERS) {
  const digest = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  const room = hex((await digest('room:' + secret)).slice(0, 12));
  const key = await crypto.subtle.importKey('raw', await digest('key:' + secret), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const down = `nyq/${room}/h`, upTopic = `nyq/${room}/p`;
  const [listen, talk] = role === 'host' ? [upTopic, down] : [down, upTopic];
  const seen = new Set();
  const links = [];
  const report = () => onStatus(links.filter(b => b.up).length);

  async function receive(payload) {
    if (payload.length < 29) return;
    const iv = payload.slice(0, 12), id = hex(iv);
    if (seen.has(id)) return; // та же посылка пришла через другой ретранслятор
    seen.add(id);
    if (seen.size > 800) seen.delete(seen.values().next().value);
    let msg;
    try { msg = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, payload.slice(12)))); } catch { return; }
    onMessage(msg);
  }
  for (const url of brokers) links.push(new Broker(url, listen, receive, report));
  return {
    async send(msg) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(msg))));
      const payload = concat(iv, body);
      links.forEach(b => b.publish(talk, payload));
    },
    wake: () => links.forEach(b => b.wake()),
    close: () => links.forEach(b => b.close()),
    links,
  };
}
