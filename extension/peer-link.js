import { connect } from "./vendor/mqtt.esm.js";
import { seal, unseal } from "./keys.js";

const HEARTBEAT = 10_000;
const uuid = /^[a-f0-9-]{36}$/;

export class PeerLink {
  constructor(keys, onPacket, { version, prefix, presence = null }) {
    this.version = version;
    this.presenceData = presence;
    this.keys = keys;
    this.onPacket = onPacket;
    this.phase = "connecting";
    this.inbox = Promise.resolve();
    this.outbox = Promise.resolve();
    this.client = connect("wss://broker.emqx.io:8084/mqtt", {
      clean: true, clientId: prefix + crypto.randomUUID().slice(0, 18),
      keepalive: 18, reconnectPeriod: 3000, connectTimeout: 8000,
      queueQoSZero: false, resubscribe: false, timerVariant: "native"
    });
    this.client.on("error", () => { this.phase = "retrying"; });
    this.client.on("close", () => {
      this.session = null;
      this.peer = null;
      this.phase = "retrying";
    });
    this.client.on("connect", () => {
      this.client.subscribe(keys.receiveTopic, { qos: 0 }, (error, granted) => {
        if (this.closed || !this.client.connected) return;
        if (error || granted?.[0]?.qos !== 0) {
          this.client.stream.destroy();
          return;
        }
        this.newSession();
      });
    });
    this.client.on("message", (topic, bytes, packet) => {
      const session = this.session;
      if (!session || this.closed || topic !== keys.receiveTopic || packet.retain || bytes.length > 65536) return;
      this.inbox = this.inbox.then(async () => {
        const message = await unseal(keys.receiveKey, bytes, 65536);
        if (!this.closed && session === this.session && message) await this.receive(message);
      }).catch(() => {});
    });
    this.timer = setInterval(() => this.heartbeat(), HEARTBEAT);
  }

  newSession() {
    this.session = crypto.randomUUID();
    this.phase = "waiting";
    this.sequence = 0;
    this.peer = null;
    this.retired = new Set();
    this.send("hello", null, null);
  }

  send(kind, data, to = this.peer?.id) {
    if (!this.session || this.closed || !this.client.connected) return Promise.resolve();
    const message = { version: this.version, kind, data, to, from: this.session, seq: ++this.sequence };
    this.outbox = this.outbox.then(async () => {
      const bytes = await seal(this.keys.sendKey, message);
      if (message.from === this.session && this.client.connected) {
        this.client.publish(this.keys.sendTopic, bytes, { qos: 0, retain: false });
      }
    }).catch(() => {});
    return this.outbox;
  }

  async receive(message) {
    const { kind, from, to, seq, data } = message;
    if (!uuid.test(from) || this.retired.has(from) || !Number.isSafeInteger(seq) || seq < 1) return;
    if (message.version !== this.version) {
      if (!this.peer && ((kind === "hello" && to === null) || (kind === "presence" && to === this.session))) this.phase = "incompatible";
      return;
    }
    if (kind === "hello" && to === null) {
      this.send("presence", this.presenceData, from);
      return;
    }
    if (to !== this.session) return;
    const now = performance.now();
    if (kind === "presence" && this.peer?.id !== from) {
      if (this.peer) this.retired.add(this.peer.id);
      this.peer = { id: from, seq: 0, seen: now };
      this.phase = "online";
      this.send("presence", this.presenceData, from);
    }
    if (this.peer?.id !== from || seq <= this.peer.seq) return;
    this.peer.seq = seq;
    if (kind === "bye") {
      this.newSession();
    } else if (kind === "presence") {
      const gap = now - this.peer.seen;
      this.peer.seen = now;
      this.peer.presence = data;
      await this.onPacket(this, kind, gap <= 2 * HEARTBEAT ? gap : 0);
    } else if (kind === "action" || kind === "state") {
      await this.onPacket(this, kind, data);
    }
  }

  heartbeat() {
    if (!this.session || this.closed) return;
    if (this.peer && performance.now() - this.peer.seen > 2.5 * HEARTBEAT) this.newSession();
    else if (this.peer) this.send("presence", this.presenceData);
    else this.send("hello", null, null);
  }

  async close() {
    clearInterval(this.timer);
    const flushed = this.peer ? this.send("bye", null) : this.outbox;
    this.closed = true;
    await flushed;
    this.session = null;
    this.peer = null;
    this.client.end(!this.client.connected);
  }
}
