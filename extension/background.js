import { getIdentity, derivePair } from "./keys.js";
import { DuoLink } from "./link.js";
import { VideoTab } from "./video-tab.js";
import { PeerLink } from "./peer-link.js";
import { sourceFor, inventory, readInventory, readOffer, nextStep } from "./sharing.js";

const wakeAlarm = "remote-player-session";
const popupUrl = chrome.runtime.getURL("popup.html");
const players = new Map();
const inbox = new Map();
const notices = new Map();
let peerCode = null;
let entries = [];
let signal = null;
let remoteState = null;
let remoteSession = "";
let lastBadge;
const byId = id => entries.find(item => item.id === id);
const forTab = tabId => Number.isInteger(tabId) && entries.find(item => item.tabId === tabId);
const replace = entry => [...entries.filter(item => item.id !== entry.id), entry];

async function badge() {
  const count = [...inbox.keys()].filter(id => !byId(id)).length;
  if (count === lastBadge) return;
  await chrome.action.setBadgeText({ text: count ? String(count) : "" });
  await chrome.action.setTitle({ title: count ? "Remote Player · " + count + " invitation" + (count > 1 ? "s" : "") : "Remote Player" });
  lastBadge = count;
}

async function save(next) {
  // Manez uses videoTab to know whether at least one viewing session is active.
  const videoTab = next.find(item => item.stage === "active")?.tabId ?? null;
  await chrome.storage.session.set({ videoShares: { peerCode, entries: next }, videoTab });
  entries = next;
  await badge().catch(console.error);
}

async function publish() {
  if (!signal?.peer) return;
  await signal.send("state", inventory(entries));
  for (const item of entries) {
    if (item.stage === "offered") await signal.send("action", { id: item.id, ...item.media, follow: 1 });
  }
}

async function openVideo(item, loading = false) {
  if (players.has(item.tabId)) throw new Error("Cet onglet participe déjà à un partage.");
  const keys = await derivePair(await getIdentity(), peerCode, item.id === "manual" ? "video" : item.id);
  const tab = await chrome.tabs.get(item.tabId);
  const target = new VideoTab(item.tabId, { side: keys.side, role: item.role, page: tab.url, initialPage: item.initialPage,
    saved: item.playlist, persist: playlist => enqueue(async () => {
      const current = byId(item.id);
      if (target.closed || players.get(item.tabId) !== target || current?.stage !== "active") return;
      const tab = await tabInfo(item.tabId);
      await save(replace({ ...current, playlist, title: tab?.title || current.title }));
    }).catch(console.error) });
  players.set(item.tabId, target);
  try {
    if (loading) target.inject().catch(() => {}); // The navigation listener also attaches after commit.
    else await target.inject();
    target.link = new DuoLink(keys, target, item.role);
    if (target.pending) target.observe();
  } catch {
    players.delete(item.tabId);
    await target.close();
    throw new Error("Vérifie que Chrome autorise Remote Player à accéder à cet onglet.");
  }
}

async function closeVideo(tabId) {
  const target = players.get(tabId);
  players.delete(tabId);
  await target?.close();
}

async function activate(item, loading = false) {
  const binding = { id: item.id, role: item.role, tabId: item.tabId, title: item.media?.title || item.title,
    ...(item.media?.url && { initialPage: item.media.url }), stage: "active" };
  await openVideo(binding, loading);
  try { await save(replace(binding)); }
  catch (error) { await closeVideo(binding.tabId); throw error; }
}

async function remove(item) {
  await save(entries.filter(entry => entry.id !== item.id));
  if (item.stage === "active") await closeVideo(item.tabId);
}

async function claimGuestTab(answer) {
  if (answer.media.kind === "file") {
    const tab = await chrome.tabs.get(answer.tabId);
    if ((tab.pendingUrl || tab.url) !== answer.sourceUrl) throw new Error("La copie locale a changé d’onglet.");
    return answer;
  }

  // Reserve the new tab before navigating. Retries reuse it and cannot open the video twice.
  if (!Number.isInteger(answer.tabId)) {
    const targetWindow = await chrome.windows.get(answer.windowId).catch(() => null);
    const tab = await chrome.tabs.create({ url: "about:blank", active: true, ...(targetWindow && { windowId: targetWindow.id }) });
    answer = { ...answer, tabId: tab.id };
    try { await save(replace(answer)); }
    catch (error) { await chrome.tabs.remove(tab.id).catch(() => {}); throw error; }
  }
  const tab = await chrome.tabs.get(answer.tabId);
  if (!answer.navigating || (!tab.pendingUrl && (!tab.url || tab.url === "about:blank"))) {
    answer = { ...answer, navigating: true };
    await save(replace(answer));
    await chrome.tabs.update(answer.tabId, { url: answer.media.url });
  }
  return answer;
}

async function reconcile(state) {
  let changed = false;
  for (const entry of [...entries]) {
    const step = nextStep(entry, state);
    if (!step) continue;
    if (step === "connect") {
      try {
        if (entry.role === "host") {
          const tab = await chrome.tabs.get(entry.tabId);
          if ((tab.pendingUrl || tab.url) !== entry.sourceUrl) throw new Error("La page proposée a changé.");
          await activate(entry);
        } else {
          const answer = await claimGuestTab(entry);
          await activate(answer, answer.media.kind === "web");
          notices.delete(entry.replyTabId);
        }
      } catch (error) {
        notices.set(entry.replyTabId ?? entry.tabId, "Partage interrompu. " + error.message);
        await remove(entry);
      }
    } else {
      if (step === "refused") notices.set(entry.tabId, "Ton partenaire a refusé la proposition.");
      if (step === "withdrawn") notices.set(entry.replyTabId, "La proposition a été retirée.");
      if (step === "ended") notices.set(entry.tabId, "Ton partenaire a quitté ce partage.");
      await remove(entry);
    }
    changed = true;
  }
  if (changed) await publish();
}

function liveInbox() {
  return signal?.phase === "online" && signal.peer && remoteSession === signal.session + signal.peer.id && remoteState;
}

async function receive(source, kind, data) {
  if (source !== signal || !source.peer) return;
  const session = source.session + source.peer.id;
  if (remoteSession !== session) {
    remoteSession = session;
    remoteState = null;
    inbox.clear();
    await badge();
  }
  if (kind === "presence") return publish();
  if (kind === "state") {
    const state = readInventory(data);
    if (!state) return;
    remoteState = state;
    for (const id of inbox.keys()) if (!state.offered.has(id)) inbox.delete(id);
    await reconcile(state);
  } else if (kind === "action") {
    const offer = readOffer(data);
    if (offer && remoteState?.offered.has(offer.id) && !inbox.has(offer.id)) inbox.set(offer.id, offer);
  }
  await badge();
}

async function listen() {
  if (!peerCode || signal) return;
  const keys = await derivePair(await getIdentity(), peerCode, "invitations");
  signal = new PeerLink(keys, (source, kind, data) => enqueue(() => receive(source, kind, data)), { version: 1, prefix: "rp-invite-" });
  await chrome.alarms.create(wakeAlarm, { periodInMinutes: 0.5 });
}

async function changePair(code) {
  if (code === peerCode) return;
  if (code) await derivePair(await getIdentity(), code);
  const previous = signal;
  signal = null;
  await previous?.close();
  for (const tabId of players.keys()) await closeVideo(tabId);
  inbox.clear();
  notices.clear();
  remoteState = null;
  remoteSession = "";
  if (code) await chrome.storage.local.set({ peerCode: code });
  else await chrome.storage.local.remove("peerCode");
  peerCode = code;
  await save([]);
  if (code) await listen();
  else await chrome.alarms.clear(wakeAlarm);
}

async function restore() {
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  ({ peerCode = null } = await chrome.storage.local.get("peerCode"));
  const { videoShares, videoTab } = await chrome.storage.session.get(["videoShares", "videoTab"]);
  if (peerCode && videoShares?.peerCode === peerCode) entries = videoShares.entries;
  else if (peerCode && !videoShares && Number.isInteger(videoTab)) {
    entries = [{ id: "manual", stage: "active", role: "manual", tabId: videoTab, title: "Connexion manuelle" }];
  }
  const restored = [];
  for (const entry of entries) {
    try {
      if (Number.isInteger(entry.tabId)) {
        const tab = await chrome.tabs.get(entry.tabId);
        if (entry.stage === "offered" && (tab.pendingUrl || tab.url) !== entry.sourceUrl) continue;
        if (entry.stage === "active") await openVideo(entry, true);
      }
      restored.push(entry);
    } catch { /* The tab was closed while the worker was asleep. */ }
  }
  await chrome.action.setBadgeBackgroundColor({ color: "#362c65" });
  await save(restored);
  if (peerCode) await listen();
  else await chrome.alarms.clear(wakeAlarm);
}

let operations = restore();
function enqueue(work) {
  const result = operations.catch(() => {}).then(() => work());
  operations = result.catch(() => {});
  return result;
}

chrome.runtime.onStartup.addListener(() => enqueue(listen).catch(console.error));
chrome.runtime.onConnect.addListener(port => {
  if (port.name === "manez-panel") return;
  const video = players.get(port.sender?.tab?.id);
  if (port.name === "remote-player-video" && video) video.attach(port);
  else port.disconnect();
});
function navigation(details, committed) {
  const video = players.get(details.tabId);
  if (!video || details.documentLifecycle !== "active") return;
  if (details.frameId === 0) {
    const qualifiers = details.transitionQualifiers || [];
    video.pageChanged(details.url, { committed, documentId: details.documentId,
      redirect: qualifiers.includes("server_redirect") || qualifiers.includes("client_redirect"),
      userNavigation: details.transitionType === "typed" || details.transitionType === "link" || qualifiers.includes("forward_back") });
  } else {
    for (const port of video.frames.keys()) {
      if (port.sender.frameId !== details.frameId) continue;
      if (committed && port.sender.documentId !== details.documentId) { video.frames.delete(port); port.disconnect(); }
      else port.postMessage({ type: "probe" });
    }
  }
  if (committed) video.inject(details.documentId).catch(() => {});
}
chrome.webNavigation.onCommitted.addListener(details => navigation(details, true));
chrome.webNavigation.onHistoryStateUpdated.addListener(details => navigation(details, false));
chrome.webNavigation.onReferenceFragmentUpdated.addListener(details => navigation(details, false));
chrome.webNavigation.onBeforeNavigate.addListener(details => {
  const video = players.get(details.tabId);
  if (video && details.frameId === 0 && details.documentLifecycle === "active") video.departing = details.url;
});
chrome.webNavigation.onErrorOccurred.addListener(details => {
  const video = players.get(details.tabId);
  if (video && details.frameId === 0 && video.departing === details.url) {
    video.departing = null;
    if (video.pending && video.track.page === details.url) video.followNotice = "La page de la nouvelle vidéo n’a pas pu se charger.";
    video.observe();
  }
});

async function dropTab(tabId, url) {
  const entry = forTab(tabId);
  if (!entry || (url !== undefined && (entry.stage !== "offered" || url === entry.sourceUrl))) return;
  if (url !== undefined) notices.set(tabId, "La page a changé. Tu peux proposer cette vidéo.");
  await remove(entry);
  await publish();
}
chrome.tabs.onRemoved.addListener(tabId => {
  notices.delete(tabId);
  enqueue(() => dropTab(tabId)).catch(console.error);
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.url && forTab(tabId)?.stage === "offered") enqueue(() => dropTab(tabId, change.url)).catch(console.error);
});
chrome.tabs.onReplaced.addListener((added, removed) => {
  enqueue(async () => {
    const entry = forTab(removed);
    if (!entry) return;
    const tab = await chrome.tabs.get(added).catch(() => null);
    if (!tab || (entry.stage === "offered" && tab.url !== entry.sourceUrl)) return dropTab(removed);
    const updated = { ...entry, tabId: added };
    if (entry.stage === "active") { await closeVideo(removed); await openVideo(updated, true); }
    await save(replace(updated));
  }).catch(console.error);
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name !== wakeAlarm) return;
  enqueue(async () => {
    await listen();
    for (const video of players.values()) if (!video.frames.size) await video.inject().catch(() => {});
  }).catch(console.error);
});

async function tabInfo(tabId) {
  return Number.isInteger(tabId) ? chrome.tabs.get(tabId).catch(() => null) : null;
}

function viewSession(entry) {
  if (entry?.stage !== "active") return null;
  const video = players.get(entry.tabId);
  return { id: entry.id, tabId: entry.tabId, role: entry.role, title: entry.title, phase: video?.link?.phase || "connecting",
    ready: Boolean(video?.read()), following: Boolean(video?.pending), followsPlaylist: Boolean(video?.page && video?.link?.peer?.follow),
    blocked: Boolean(video?.blocked()),
    peerReady: Boolean(video?.link?.peer?.ready), peerBlocked: Boolean(video?.link?.peer?.blocked) };
}

async function status(tabId) {
  const tab = await tabInfo(tabId);
  const media = sourceFor(tab);
  const current = Number.isInteger(tabId) ? forTab(tabId) : entries.find(item => item.stage === "active");
  return {
    ownCode: (await getIdentity()).code, peerCode, session: viewSession(current),
    available: Boolean(media), canConnect: /^(?:https?|file):/.test(tab?.url || ""), manualFree: !byId("manual"), file: media?.kind === "file",
    pending: current?.stage === "offered" ? current.id : null, accepting: current?.stage === "accepted", signalPhase: signal?.phase,
    incoming: [...inbox.values()].filter(item => !byId(item.id)).map(item => ({ ...item,
      canAccept: Boolean(liveInbox()) && (item.kind === "web" || (media?.kind === "file" && !current)) })),
    otherTabs: entries.filter(item => item.tabId !== tabId && ["offered", "active"].includes(item.stage))
      .map(item => ({ tabId: item.tabId, title: item.title || item.media.title, pending: item.stage === "offered" })),
    notice: players.get(tabId)?.followNotice || notices.get(tabId) || ""
  };
}

async function handle(message) {
  const { op, tabId } = message;
  if (op === "status") return status(tabId);
  if (op === "pair" || op === "forget") {
    if (op === "pair" && !String(message.code || "").trim()) throw new Error("Colle la clé de ton partenaire.");
    await changePair(op === "pair" ? String(message.code).trim() : null);
    return;
  }
  if (!peerCode) throw new Error("Appaire d’abord les deux ordinateurs.");
  if (message.expectedPeer && message.expectedPeer !== peerCode) throw new Error("Le partenaire a changé. Vérifie l’appairage.");
  if (op === "start" || op === "offer") {
    const tab = await tabInfo(tabId);
    const media = sourceFor(tab);
    if (!media && (op === "offer" || !/^(?:https?|file):/.test(tab?.url || ""))) {
      throw new Error("Ouvre la page de la vidéo. Pour un fichier local, autorise l’accès aux URL de fichier.");
    }
    const current = forTab(tabId);
    if (current) {
      if ((op === "offer" && current.stage === "offered") || (op === "start" && current.stage === "active")) return;
      throw new Error("Cet onglet a déjà un partage.");
    }
    notices.delete(tabId);
    if (op === "start") {
      if (byId("manual")) throw new Error("Utilise Proposer un partage pour connecter un autre onglet.");
      await activate({ id: "manual", role: "manual", tabId, media, title: media?.title || tab.title || "Connexion manuelle" });
    } else {
      await listen();
      await save([...entries, { id: crypto.randomUUID(), stage: "offered", role: "host", tabId, sourceUrl: tab.url, media }]);
    }
  } else if (op === "accept" || op === "refuse") {
    const offer = inbox.get(message.id);
    if (!offer || (op === "accept" && !liveInbox()) || byId(message.id)) throw new Error("Cette invitation a déjà changé. Rouvre Remote Player.");
    const reply = { id: offer.id, role: "guest", stage: "refused" };
    if (op === "accept") {
      const tab = await tabInfo(tabId);
      if (!tab) throw new Error("Rouvre Remote Player dans la fenêtre où tu veux regarder.");
      Object.assign(reply, { stage: "accepted", media: offer, windowId: tab.windowId, replyTabId: tabId });
      if (offer.kind === "file") {
        if (sourceFor(tab)?.kind !== "file" || forTab(tabId)) throw new Error("Ouvre ta copie locale dans un onglet disponible, puis accepte depuis cet onglet.");
        Object.assign(reply, { tabId, sourceUrl: tab.url });
      }
      notices.set(tabId, "Invitation acceptée. Connexion à l’onglet de ton partenaire…");
    }
    await save(replace(reply));
  } else if (op === "stop" || op === "cancelOffer") {
    const item = Number.isInteger(tabId) ? forTab(tabId) : byId("manual");
    if (!item || (message.id && item.id !== message.id) || item.stage !== (op === "stop" ? "active" : "offered")) return;
    await remove(item);
    notices.delete(tabId);
  } else if (op === "focus") {
    if (!forTab(tabId)) throw new Error("Cet onglet a déjà été fermé.");
    const tab = await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } else throw new Error("Action inconnue.");
  await publish();
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== popupUrl) return;
  enqueue(() => handle(message)).then(value => respond({ ok: true, value }), error => respond({ ok: false, error: error.message }));
  return true;
});
