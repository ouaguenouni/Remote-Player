import { getIdentity, derivePair } from "./keys.js";
import { DuoLink, validPlayback } from "./link.js";

let active = null;
let peerCode = null;
const wakeAlarm = "remote-player-session";
const popupUrl = chrome.runtime.getURL("popup.html");

class VideoTab {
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
      if (active !== this) return;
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
      if (active === this) this.select();
    });
  }

  inject(documentId) {
    const target = documentId ? { tabId: this.tabId, documentIds: [documentId] } : { tabId: this.tabId, allFrames: true };
    return chrome.scripting.executeScript({ target, files: ["player.js"], injectImmediately: true });
  }

  async close() {
    for (const port of this.frames.keys()) port.disconnect();
    this.frames.clear();
    await this.link?.close();
  }
}

async function stop() {
  const previous = active;
  active = null;
  await Promise.all([previous?.close(), chrome.storage.session.remove("videoTab"), chrome.alarms.clear(wakeAlarm)]);
}

async function start(tabId) {
  if (!peerCode) throw new Error("Échangez d’abord vos clés publiques.");
  if (active?.tabId === tabId) return;
  const tab = await chrome.tabs.get(tabId);
  if (!/^(https?|file):/.test(tab.url || "")) {
    throw new Error("Ouvre un onglet vidéo. Pour un fichier local, autorise aussi l’accès aux URL de fichier dans Chrome.");
  }
  const keys = await derivePair(await getIdentity(), peerCode);
  if (active) await stop();
  const target = new VideoTab(tabId);
  active = target;
  try {
    await target.inject();
    target.link = new DuoLink(keys, target);
    await chrome.storage.session.set({ videoTab: tabId });
    await chrome.alarms.create(wakeAlarm, { periodInMinutes: 0.5 });
  } catch {
    await stop();
    throw new Error("Chrome refuse l’accès à cet onglet. Vérifie l’accès au site dans les détails de l’extension.");
  }
}

async function restore() {
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  ({ peerCode = null } = await chrome.storage.local.get("peerCode"));
  const { videoTab } = await chrome.storage.session.get("videoTab");
  if (Number.isInteger(videoTab) && peerCode) {
    try { await start(videoTab); } catch { await stop(); }
  }
}

let operations = restore();
function enqueue(work) {
  const result = operations.catch(() => {}).then(work);
  operations = result.catch(() => {});
  return result;
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name === "remote-player-video" && active && port.sender?.tab?.id === active.tabId) active.attach(port);
  else port.disconnect();
});

chrome.webNavigation.onCommitted.addListener(details => {
  if (active?.tabId !== details.tabId || details.documentLifecycle !== "active") return;
  // Injection can race with a frame being removed, redirected or restricted by Chrome.
  active.inject(details.documentId).catch(() => {});
});
chrome.tabs.onRemoved.addListener(tabId => {
  if (active?.tabId === tabId) enqueue(() => active?.tabId === tabId && stop());
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === wakeAlarm) enqueue(() => {
    if (!active) return chrome.alarms.clear(wakeAlarm);
    if (!active.frames.size) return active.inject().catch(() => {});
  });
});

async function handle(message) {
  switch (message.op) {
    case "status":
      return {
        ownCode: (await getIdentity()).code, peerCode,
        session: active ? {
          tabId: active.tabId, phase: active.link?.phase || "connecting",
          ready: Boolean(active.player), blocked: active.blocked(),
          peerReady: Boolean(active.link?.peer?.ready), peerBlocked: Boolean(active.link?.peer?.blocked)
        } : null
      };
    case "pair": {
      const code = String(message.code || "").trim();
      await derivePair(await getIdentity(), code);
      if (code !== peerCode) {
        await stop();
        await chrome.storage.local.set({ peerCode: code });
        peerCode = code;
      }
      break;
    }
    case "forget":
      await stop();
      await chrome.storage.local.remove("peerCode");
      peerCode = null;
      break;
    case "start":
      await start(message.tabId);
      break;
    case "stop":
      await stop();
      break;
    default:
      throw new Error("Action inconnue.");
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url !== popupUrl) return;
  enqueue(() => handle(message)).then(
    value => respond({ ok: true, value }),
    error => respond({ ok: false, error: error.message })
  );
  return true;
});
