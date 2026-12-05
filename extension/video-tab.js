import { validPlayback } from "./link.js";
import { webAddress } from "./sharing.js";
import { observation, changeBetween, readChange, newerTrack, atDestination, trackId, samePage } from "./playlist.js";

const sameVideo = (a, b) => a && b && a.page === b.page && a.frame === b.frame &&
  a.source === b.source && a.item === b.item && a.slot === b.slot;

export class VideoTab {
  constructor(tabId, { side, role, page, initialPage, saved, persist }) {
    this.tabId = tabId;
    this.side = side;
    this.role = role;
    this.page = webAddress(page)?.href || null;
    this.initialPage = webAddress(initialPage)?.href || this.page;
    this.seen = saved?.seen || null;
    this.track = readChange(saved?.track);
    this.pending = Boolean(this.track && saved?.pending);
    this.redirectedPage = saved?.redirectedPage || null;
    this.persist = persist;
    this.departed = new Set();
    this.frames = new Map();
    this.player = null;
  }

  remember() {
    this.persist({ seen: this.seen, track: this.track, pending: this.pending, redirectedPage: this.redirectedPage });
  }

  currentVideo() {
    const p = this.player;
    return p && observation(this.page, p.video, p.port.sender.frameId !== 0, true);
  }

  read() {
    if (!this.player || this.departing || this.pending || this.settling) return null;
    if (this.page && this.player.video) {
      const current = this.currentVideo();
      if (!current || (this.seen && changeBetween(this.seen, current))) return null;
    }
    const { playback, moving, at } = this.player;
    const state = { ...playback };
    if (this.outgoingPlayer) {
      if (this.track?.side !== this.side) return null;
      state.position = null;
    }
    if (moving && state.position !== null) state.position += (performance.now() - at) / 1000 * state.rate;
    return state;
  }

  blocked() {
    return Boolean(this.player?.blocked);
  }

  apply(playback, latency, gentle) {
    if (!this.outgoingPlayer && this.read()) this.player.port.postMessage({ type: "apply", id: this.player.id, playback, latency, gentle });
  }

  cancelSettle() {
    clearTimeout(this.timer);
    this.settling = null;
  }

  observe() {
    if (this.departing) return;
    const next = this.currentVideo();
    const old = this.outgoingPlayer;
    if (old && next) {
      const p = this.player;
      const restarted = Number.isFinite(p.playback.position) && Number.isFinite(old.position) && p.playback.position + 0.75 < old.position;
      if (p.port !== old.port || p.id !== old.id || !sameVideo(old.video, next) || restarted || p.userSeek ||
          (Number.isFinite(p.video.duration) && Number.isFinite(old.duration) && Math.abs(p.video.duration - old.duration) > 0.5)) {
        this.outgoingPlayer = null;
        if (!this.pending && this.track?.kind === "page" && this.seen?.page === next.page && old.video.page === next.page) {
          // The address was sent first. This is the player finishing that same transition.
          this.seen = next;
          this.remember();
          this.link?.playerChanged();
        }
      }
    }
    if (this.pending) {
      if (!atDestination(this.track, next, this.redirectedPage, this.usedFallback)) {
        this.moveToTrack();
        return;
      }
      this.seen = next;
      this.pending = false;
      this.departed.clear();
      this.followNotice = "";
      this.remember();
      return;
    }
    if (!next || sameVideo(this.seen, next)) { this.cancelSettle(); return; }
    if (!this.player.video.ready && this.seen && !next.item && !next.source &&
        samePage(this.seen.page, next.page) && this.seen.frame === next.frame && this.seen.slot === next.slot) return;
    let change = null;
    if (this.seen) change = changeBetween(this.seen, next);
    else if (this.initialPage && this.initialPage !== next.page) change = { kind: "page", page: next.page };
    else if (this.role === "host" && !this.track) {
      // An invitation can start in the middle of an in-page playlist.
      change = changeBetween({ page: next.page, frame: next.frame, slot: -1 }, next);
      if (!change && next.frame) change = { kind: "frame", page: next.page, frame: next.frame };
    }
    if (!change) {
      this.cancelSettle();
      this.seen = next;
      this.departed.clear();
      this.remember();
      return;
    }
    // History, the iframe and the media element can change in different tasks
    // during the same playlist transition. Publish the settled selection once.
    if (sameVideo(this.settling, next)) return;
    this.cancelSettle();
    this.settling = next;
    this.timer = setTimeout(() => {
      this.settling = null;
      if (this.closed || this.departing || !sameVideo(next, this.currentVideo())) return;
      this.seen = next;
      this.departed.clear();
      const track = readChange({ ...change, step: (this.track?.step || 0) + 1, side: this.side });
      if (track) {
        this.track = track;
        this.redirectedPage = null;
        this.followNotice = "";
        this.link?.trackChanged();
      }
      this.remember();
    }, 350);
  }

  follow(track) {
    if (this.closed || !newerTrack(track, this.track)) return false;
    const goingTo = this.departing || this.page;
    const leftPage = track.kind === "page" && track.page !== goingTo &&
      (this.departed.has(track.page) || (this.departing && this.page === track.page));
    const leftSelection = this.settling && atDestination(track, this.seen) && !atDestination(track, this.settling);
    if (!this.pending && (leftPage || leftSelection)) {
      // Both players can auto-advance before either packet arrives. If the
      // local viewer has already left that episode, number the newer choice
      // after the incoming one, without sending the tab backwards.
      this.track = track;
      this.remember();
      return false;
    }
    this.cancelSettle();
    this.track = track;
    this.pending = true;
    this.issuedPage = false;
    this.redirectedPage = null;
    this.sentTo = null;
    this.usedFallback = false;
    this.followNotice = "";
    this.remember();
    this.observe();
    return true;
  }

  moveToTrack() {
    if (this.closed || !this.pending) return;
    const track = this.track;
    if (!samePage(this.page, track.page) && !samePage(this.page, this.redirectedPage || track.page)) {
      if (this.issuedPage) return;
      this.issuedPage = true;
      // Reuse only the bound tab. Never focus it or create another tab.
      chrome.tabs.get(this.tabId).then(tab => {
        if (this.closed || this.track !== track || !this.pending || samePage(tab.pendingUrl, track.page) ||
            (!tab.pendingUrl && samePage(tab.url, track.page))) return;
        return chrome.tabs.update(this.tabId, { url: track.page });
      }).catch(() => {
        if (!this.closed && this.track === track) this.followNotice = "Chrome n’a pas pu ouvrir la nouvelle vidéo.";
      });
      return;
    }
    let target = this.player;
    const here = this.currentVideo();
    if (!target || !here || track.kind === "page") return;
    let kind = track.kind;
    if (track.frame && !samePage(here.frame, track.frame)) {
      const embedded = [...this.frames.values()].filter(p => p && p.port.sender.frameId !== 0);
      const match = embedded.find(p => samePage(p.video?.url, track.frame));
      target = match || (target.port.sender.frameId !== 0 ? target : embedded[0]);
      if (!target) return;
      kind = match ? "select" : "frame";
    }
    if (this.sentTo?.port === target.port && this.sentTo.id === target.id && this.sentTo.kind === kind) return;
    this.sentTo = { port: target.port, id: target.id, kind };
    target.port.postMessage({ type: "follow", id: target.id, track: { ...track, kind } });
  }

  pageChanged(url, { committed = false, documentId, redirect = false, userNavigation = false } = {}) {
    const page = webAddress(url)?.href || null;
    const previous = this.page;
    this.departing = null;
    if (committed) this.outgoingPlayer = null;
    else if (this.player && this.seen && !samePage(previous, page) && this.seen.page === previous) {
      // Some SPAs update history while the previous episode is still playing.
      // Its position must never be sent as the start time of the new episode.
      this.outgoingPlayer = { port: this.player.port, id: this.player.id, video: { ...this.seen, page },
        position: this.player.playback.position, duration: this.player.video?.duration };
    }
    if (previous && previous !== page) {
      this.departed.add(previous);
      if (this.departed.size > 8) this.departed.delete(this.departed.values().next().value);
    }
    if (committed && this.documentId !== documentId) {
      this.documentId = documentId;
      // Ports from a cached or outgoing document must not describe the new tab.
      for (const port of this.frames.keys()) {
        if (port.sender.documentId !== documentId) { this.frames.delete(port); port.disconnect(); }
      }
      this.player = null;
      this.cancelSettle();
    }
    this.page = page;
    if (this.pending && page !== previous && page !== this.track.page) {
      if (redirect && this.issuedPage) { this.redirectedPage = page; this.remember(); }
      else if (userNavigation || previous === this.track.page || (this.redirectedPage && previous === this.redirectedPage)) {
        this.pending = false;
        this.remember();
      }
    }
    if (page !== previous || committed) {
      for (const port of this.frames.keys()) port.postMessage({ type: "probe" });
    }
  }

  select() {
    const wasReady = Boolean(this.read());
    let best = null;
    for (const candidate of this.frames.values()) {
      if (candidate && (!best || candidate.score > best.score)) best = candidate;
    }
    const replaced = this.player?.port !== best?.port || this.player?.id !== best?.id;
    const blockedChanged = this.player?.blocked !== best?.blocked;
    this.player = best;
    this.observe();
    if (replaced || wasReady !== Boolean(this.read())) this.link?.playerChanged();
    else if (blockedChanged && this.link?.peer) this.link.presence(this.link.peer.id);
  }

  attach(port) {
    this.frames.set(port, null);
    port.onMessage.addListener(sample => {
      if (this.closed || !this.frames.has(port)) return;
      if (sample.type === "followFailed") {
        if (this.pending && this.player?.port === port && sample.track === trackId(this.track)) {
          this.followNotice = "Ce lecteur ne retrouve pas la vidéo. Choisis-la dans sa playlist.";
        }
        return;
      }
      if (sample.type === "followFallback") {
        if (this.pending && this.player?.port === port && sample.track === trackId(this.track)) this.usedFallback = true;
        return;
      }
      const candidate = Number.isSafeInteger(sample.id) && Number.isFinite(sample.score) && validPlayback(sample.playback)
        ? { port, id: sample.id, score: sample.score, playback: sample.playback,
            video: sample.video, moving: sample.moving === true, blocked: sample.blocked === true,
            userSeek: sample.seeked === true && sample.userChoice === true, at: performance.now() }
        : null;
      if (this.pending && this.followNotice && this.seen && candidate?.video && sample.userChoice) {
        const choice = observation(this.page, candidate.video, port.sender.frameId !== 0);
        if (choice && changeBetween(this.seen, choice) && !atDestination(this.track, choice, this.redirectedPage)) {
          this.pending = false;
          this.remember();
        }
      }
      this.frames.set(port, candidate);
      this.select();
      if (sample.changed && candidate && this.player === candidate) {
        const playback = this.read();
        if (playback) this.link?.changed(playback);
      }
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
    this.cancelSettle();
    for (const port of this.frames.keys()) port.disconnect();
    this.frames.clear();
    await this.link?.close();
  }
}
