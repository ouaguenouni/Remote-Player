import { connect } from "./vendor/mqtt.esm.js";
import { seal, unseal } from "./keys.js";

const relay = "wss://broker.emqx.io:8084/mqtt";
const heartbeatMs = 12_000;
const sessionId = /^[a-f0-9-]{36}$/;

export function validPlayback(value) {
  return value && typeof value.paused === "boolean"
    && (value.position === null || (Number.isFinite(value.position) && value.position >= 0))
    && Number.isFinite(value.rate) && value.rate >= 0.0625 && value.rate <= 16;
}

export class DuoLink {
  constructor(keys, media, role = "manual") {
    this.keys = keys;
    this.media = media;
    this.role = role;
    this.phase = "connecting";
    this.outbox = Promise.resolve();
    this.inbox = Promise.resolve();
    this.client = connect(relay, {
      clean: true, clientId: "rp-" + crypto.randomUUID().slice(0, 18),
      keepalive: 18, reconnectPeriod: 3000, connectTimeout: 8000,
      queueQoSZero: false, resubscribe: false, timerVariant: "native"
    });
    this.client.on("error", () => { this.phase = "retrying"; });
    this.client.on("close", () => {
      this.id = null;
      this.peer = null;
      this.phase = "retrying";
    });
    this.client.on("connect", () => {
      this.client.subscribe(keys.receiveTopic, { qos: 0 }, (error, granted) => {
        if (this.closed || !this.client.connected) return;
        if (error || granted?.[0]?.qos !== 0) {
          this.phase = "retrying";
          this.client.stream.destroy();
          return;
        }
        this.newSession();
      });
    });
    this.client.on("message", (topic, bytes, packet) => {
      if (!this.id || topic !== keys.receiveTopic || packet.retain || bytes.length > 4096) return;
      const id = this.id;
      this.inbox = this.inbox.then(async () => {
        const message = await unseal(keys.receiveKey, bytes);
        if (this.id === id && !this.closed && message) this.receive(message);
      }).catch(() => {});
    });
    this.timer = setInterval(() => this.tick(), heartbeatMs);
  }

  newSession() {
    this.id = crypto.randomUUID();
    this.started = performance.now();
    this.waitTimes = new Map();
    this.heardHello = new Set();
    this.sequence = 0;
    this.peer = null;
    this.retired = new Set();
    this.latency = 0;
    this.phase = "waiting";
    this.send("hello", { stamp: performance.now() }, null);
  }

  send(kind, fields = {}, to = this.peer?.id) {
    if (!this.id || !this.client.connected || this.closed) return Promise.resolve();
    const message = { ...fields, kind, from: this.id, to, seq: ++this.sequence };
    this.outbox = this.outbox.then(async () => {
      if (this.id !== message.from) return;
      const bytes = await seal(this.keys.sendKey, message);
      if (this.id === message.from && this.client.connected) {
        this.client.publish(this.keys.sendTopic, bytes, { qos: 0, retain: false });
      }
    }).catch(() => {});
    return this.outbox;
  }

  waitTime(id) {
    // Freeze each side's elapsed wait on first contact. The two system clocks may differ.
    if (!this.waitTimes.has(id)) this.waitTimes.set(id, Math.round(performance.now() - this.started));
    return this.waitTimes.get(id);
  }

  presence(to, echo) {
    return this.send("presence", {
      waited: this.waitTime(to), heardHello: this.heardHello.has(to),
      ready: Boolean(this.media.read()), blocked: this.media.blocked(), echo
    }, to);
  }

  receive(m) {
    if (!sessionId.test(m.from) || !Number.isSafeInteger(m.seq) || m.seq < 1 || this.retired.has(m.from)) return;
    if (m.kind === "hello") {
      this.heardHello.add(m.from);
      this.presence(m.from, m.stamp);
      return;
    }
    // Both installations must answer a fresh, encrypted session challenge.
    if (m.to !== this.id) return;
    if (m.kind === "presence" && this.peer?.id !== m.from) {
      if (!Number.isSafeInteger(m.waited) || m.waited < 0 || typeof m.ready !== "boolean") return;
      if (this.peer) this.retired.add(this.peer.id);
      this.peer = { id: m.from, sequence: 0 };
      this.revision = 0;
      const waited = this.waitTime(m.from);
      const heard = this.heardHello.has(m.from);
      const first = heard === m.heardHello ? waited > m.waited || (waited === m.waited && this.id < m.from) : heard;
      const startHere = this.role === "manual" ? first : this.role === "host";
      this.author = startHere ? this.id : m.from;
      this.awaitingSource = this.role === "guest";
      this.requested = false;
      this.phase = "online";
      this.presence(m.from);
      this.peer.ready = m.ready;
      if (this.author === this.id) this.snapshot();
      else if (!this.awaitingSource && !m.ready && this.media.read()) this.changed(this.media.read());
      else this.requestSnapshot();
    }
    if (this.peer?.id !== m.from || m.seq <= this.peer.sequence) return;
    this.peer.sequence = m.seq;
    this.peer.seen = performance.now();

    switch (m.kind) {
      case "presence":
        this.peer.ready = m.ready === true;
        this.peer.blocked = m.blocked === true;
        if (Number.isFinite(m.echo)) {
          this.latency = Math.min(1.5, Math.max(0, (performance.now() - m.echo) / 2000));
        }
        break;
      case "ping":
        this.presence(m.from, m.stamp);
        break;
      case "request":
        this.snapshot();
        break;
      case "state":
      case "snapshot":
      case "tick":
        this.receiveState(m);
        break;
      case "bye":
        this.newSession();
        break;
    }
  }

  receiveState(m) {
    if (!validPlayback(m.playback) || !Number.isSafeInteger(m.revision) || m.revision < 0) return;
    if (m.author !== this.peer.id && m.author !== this.id) return;
    if (m.revision < this.revision || (m.revision === this.revision && m.author < this.author)) return;
    if (m.revision === this.revision && m.author === this.author && m.author === this.id && !this.requested) return;
    this.revision = m.revision;
    this.author = m.author;
    this.requested = false;
    if (this.media.read()) this.awaitingSource = false;
    this.media.apply(m.playback, this.latency, m.kind === "tick");
  }

  changed(playback) {
    if (!this.peer || this.awaitingSource || !validPlayback(playback)) return;
    // A logical clock and stable tie-breaker converge even for simultaneous clicks.
    this.revision++;
    this.author = this.id;
    this.requested = false;
    this.send("state", { playback, revision: this.revision, author: this.author });
  }

  snapshot(kind = "snapshot") {
    const playback = this.media.read();
    if (playback && !this.media.blocked()) this.send(kind, { playback, revision: this.revision, author: this.author });
  }

  requestSnapshot() {
    this.requested = true;
    this.send("request");
  }

  playerChanged() {
    if (!this.peer) return;
    this.presence(this.peer.id);
    if (this.media.read()) {
      if (this.role === "host" && this.author === this.id) this.snapshot();
      else if (this.peer.ready || this.awaitingSource) this.requestSnapshot();
      else this.changed(this.media.read());
    }
  }

  tick() {
    if (!this.id || this.closed) return;
    if (!this.peer) {
      this.send("hello", { stamp: performance.now() }, null);
    } else if (performance.now() - this.peer.seen > 3 * heartbeatMs) {
      this.newSession();
    } else {
      this.send("ping", { stamp: performance.now() });
      if (this.author === this.id) this.snapshot("tick");
    }
  }

  async close() {
    clearInterval(this.timer);
    const goodbye = this.peer ? this.send("bye") : this.outbox;
    this.closed = true;
    await goodbye;
    this.id = null;
    this.peer = null;
    this.client.end(!this.client.connected);
  }
}
