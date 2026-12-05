import { validPlayback } from "./link.js";

export class VideoTab {
  constructor(tabId) {
    this.tabId = tabId;
    this.frames = new Map();
    this.player = null;
  }

  read() {
    if (!this.player) return null;
    const { playback, moving, at } = this.player;
    const state = { ...playback };
    if (moving && state.position !== null) state.position += (performance.now() - at) / 1000 * state.rate;
    return state;
  }

  blocked() {
    return Boolean(this.player?.blocked);
  }

  apply(playback, latency, gentle) {
    this.player?.port.postMessage({ type: "apply", id: this.player.id, playback, latency, gentle });
  }

  select() {
    let best = null;
    for (const candidate of this.frames.values()) {
      if (candidate && (!best || candidate.score > best.score)) best = candidate;
    }
    const replaced = this.player?.port !== best?.port || this.player?.id !== best?.id;
    const blockedChanged = this.player?.blocked !== best?.blocked;
    this.player = best;
    if (replaced) this.link?.playerChanged();
    else if (blockedChanged && this.link?.peer) this.link.presence(this.link.peer.id);
  }

  attach(port) {
    this.frames.set(port, null);
    port.onMessage.addListener(sample => {
      if (this.closed) return;
      const candidate = Number.isSafeInteger(sample.id) && Number.isFinite(sample.score) && validPlayback(sample.playback)
        ? { port, id: sample.id, score: sample.score, playback: sample.playback,
            moving: sample.moving === true, blocked: sample.blocked === true, at: performance.now() }
        : null;
      this.frames.set(port, candidate);
      this.select();
      if (sample.changed && candidate && this.player === candidate) this.link?.changed(candidate.playback);
    });
    port.onDisconnect.addListener(() => {
      this.frames.delete(port);
      if (!this.closed) this.select();
    });
  }

  inject(documentId) {
    const target = documentId ? { tabId: this.tabId, documentIds: [documentId] } : { tabId: this.tabId, allFrames: true };
    return chrome.scripting.executeScript({ target, files: ["player.js"], injectImmediately: true });
  }

  async close() {
    this.closed = true;
    for (const port of this.frames.keys()) port.disconnect();
    this.frames.clear();
    await this.link?.close();
  }
}
