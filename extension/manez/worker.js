import "./game.js";
import { applyRequest, acceptSnapshot } from "./sync.js";
import { getIdentity, derivePair } from "../keys.js";
import { ClubLink } from "./link.js";

const rules = globalThis.ManezRules;
const panelURL = chrome.runtime.getURL("manez/club.html");
const localKey = "manez:local";
const joinedKey = "manez:joined";
const wakeAlarm = "manez-table";
const panels = new Set();
let table = null;
let local = null;
let localSeen = null;
let localElapsed = 0;

async function saveLocal(record) {
  await chrome.storage.local.set({ [localKey]: record });
  local = record;
}

// Only count time observed while the local game is open. Flush actions immediately.
async function localClock(flush = false) {
  if (!local) {
    const stored = await chrome.storage.local.get(localKey);
    local = stored[localKey] || { game: rules.newGame(), side: "a" };
  }
  const now = performance.now();
  const gap = localSeen === null ? 0 : Math.floor(now - localSeen);
  if (gap > 0 && gap < 15_000) localElapsed += gap;
  localSeen = now;
  if (localElapsed && (flush || localElapsed >= 10_000 || local.game.elapsed + localElapsed >= rules.PERIOD)) {
    await saveLocal({ ...local, game: rules.advance(local.game, localElapsed) });
    localElapsed = 0;
  }
}

// The room and its acknowledgement are committed before the peer sees any change.
async function save(record) {
  await chrome.storage.local.set({ [table.room]: record });
  table.record = record;
}

function snapshot() {
  const { record, link } = table;
  if (!link.peer) return;
  const lead = Math.max(0, Math.round(performance.now() - link.peer.seen));
  return link.send("state", { game: record.game, ack: record.ack, error: record.error, lead });
}

async function receive(link, kind, data) {
  if (table?.link !== link || !link.peer) return;
  const { record } = table;
  if (table.side === "a") {
    if (kind === "presence") {
      if (data >= 1) await save({ ...record, game: rules.advance(record.game, data) });
      await snapshot();
    } else if (kind === "action") {
      const next = applyRequest(record, data);
      if (next !== record) await save(next);
      await snapshot();
    }
  } else if (kind === "state") {
    const next = acceptSnapshot(record, data);
    if (!next) return;
    await save(next);
    table.syncedPeer = link.session + link.peer.id;
    table.sampleAt = performance.now() - Math.min(20_000, Math.max(0, Number(data.lead) || 0));
    if (next.pending) await link.send("action", next.pending);
  } else if (kind === "presence" && record.pending) {
    await link.send("action", record.pending);
  }
}

async function membership(openPanel = false) {
  const [{ peerCode }, session] = await Promise.all([
    chrome.storage.local.get("peerCode"), chrome.storage.session.get([joinedKey, "videoTab"])
  ]);
  const watching = Number.isInteger(session.videoTab) && session[joinedKey] === peerCode;
  const join = Boolean(peerCode && (openPanel || panels.size || watching));
  if (localSeen !== null && (join || !panels.size)) {
    await localClock(true);
    localSeen = null;
  }
  if (table && (!join || table.peerCode !== peerCode)) {
    const previous = table;
    table = null;
    await previous.link.close();
  }
  if (!join) {
    if (session[joinedKey]) {
      await chrome.storage.session.remove(joinedKey);
      await chrome.alarms.clear(wakeAlarm);
    }
    return;
  }
  if (table) return;
  const keys = await derivePair(await getIdentity(), peerCode, "manez");
  const room = "manez:duo:" + keys.roomId;
  const stored = await chrome.storage.local.get(room);
  const record = stored[room] || { game: keys.side === "a" ? rules.newGame() : null, ack: 0, pending: null, error: "" };
  if (!stored[room]) await chrome.storage.local.set({ [room]: record });
  await chrome.storage.session.set({ [joinedKey]: peerCode });
  await chrome.alarms.create(wakeAlarm, { periodInMinutes: 0.5 });
  const link = new ClubLink(keys, (source, kind, data) => enqueue(() => receive(source, kind, data)));
  table = { room, record, link, peerCode, side: keys.side, syncedPeer: null, sampleAt: 0 };
}

function phase() {
  const { link, side, syncedPeer } = table;
  if (link.phase === "online" && side === "b" && syncedPeer !== link.session + link.peer?.id) return "syncing";
  return link.phase;
}

async function status() {
  if (!table) {
    await localClock();
    return { room: localKey, side: local.side, phase: "local", cellEdits: true, game: local.game, elapsed: local.game.elapsed + localElapsed };
  }
  const { side, record, link } = table;
  const currentPhase = phase();
  const sample = side === "a" ? link.peer?.seen : table.sampleAt;
  const lead = currentPhase === "online" ? Math.min(20_000, Math.max(0, performance.now() - sample)) : 0;
  return { room: table.room, side, phase: currentPhase, game: record.game, cellEdits: link.peer?.presence?.cellEdits === true,
    pending: Boolean(record.pending), receipt: record.ack, error: side === "b" ? record.error : "",
    elapsed: (record.game?.elapsed || 0) + lead };
}

async function handle(message) {
  if (message.op === "open") await membership(true);
  else if (message.op !== "status") {
    if (message.room !== (table?.room || localKey)) throw new Error("La partie a changé. Vérifie le duo affiché.");
    if (!table) {
      await localClock(true);
      if (message.side !== local.side) throw new Error("Le joueur a changé. Vérifie le portefeuille affiché.");
      if (message.op === "role" && ["a", "b"].includes(message.player)) {
        await saveLocal({ ...local, side: message.player });
      } else if (message.op === "play") {
        await saveLocal({ ...local, game: rules.play(local.game, local.side, message.command) });
      } else throw new Error("Action locale inconnue.");
    } else {
      if (message.op !== "play" || phase() !== "online" || !table.record.game) throw new Error("Attends que vous soyez tous les deux à la table.");
      const { record, side, link } = table;
      if (record.pending) throw new Error("Ton action précédente attend sa confirmation.");
      if (["proposeEdit", "reviewEdit"].includes(message.command?.type) && link.peer?.presence?.cellEdits !== true) {
        throw new Error("Rechargez la version 1.3.0 de Remote Player sur les deux ordinateurs pour modifier une case.");
      }
      const game = rules.play(record.game, side, message.command);
      if (side === "a") {
        await save({ ...record, game });
        await snapshot();
      } else {
        const pending = { seq: record.ack + 1, command: message.command };
        await save({ ...record, pending });
        await link.send("action", pending);
      }
    }
  }
  return status();
}

let operations = membership();
function enqueue(work) {
  const result = operations.catch(() => {}).then(() => work());
  operations = result.catch(() => {});
  return result;
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== "manez-panel") return;
  if (port.sender?.id !== chrome.runtime.id || port.sender.url !== panelURL) { port.disconnect(); return; }
  panels.add(port);
  enqueue(membership).catch(console.error);
  port.onDisconnect.addListener(() => {
    panels.delete(port);
    enqueue(membership).catch(console.error);
  });
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== panelURL) return;
  enqueue(() => handle(message)).then(
    value => respond({ ok: true, value }),
    error => respond({ ok: false, error: error.message })
  );
  return true;
});

chrome.storage.onChanged.addListener((changes, area) => {
  if ((area === "local" && changes.peerCode) || (area === "session" && changes.videoTab)) {
    enqueue(membership).catch(console.error);
  }
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === wakeAlarm && !table) enqueue(membership).catch(console.error);
});
