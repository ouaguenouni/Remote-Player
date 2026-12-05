import test from "node:test";
import assert from "node:assert/strict";

const panel = "chrome-extension://test/manez/club.html";

// Keep the disk between launches. Each worker gets fresh memory and session storage.
function storage(values = {}) {
  return {
    async get(keys) {
      const entries = [keys].flat().filter(key => key in values).map(key => [key, values[key]]);
      return structuredClone(Object.fromEntries(entries));
    },
    async set(entries) { Object.assign(values, structuredClone(entries)); },
    async remove(key) { delete values[key]; }
  };
}

async function startWorker(disk, launch) {
  let onMessage;
  const event = { addListener() {} };
  globalThis.chrome = {
    runtime: {
      id: "test", getURL: path => new URL("/" + path, panel).href, onConnect: event,
      onMessage: { addListener(listener) { onMessage = listener; } }
    },
    storage: { local: storage(disk), session: storage(), onChanged: event },
    alarms: { onAlarm: event }
  };
  await import("../extension/manez/worker.js?launch=" + launch);
  return async (op, fields = {}) => {
    const reply = await new Promise(resolve => onMessage({ op, ...fields }, { id: "test", url: panel }, resolve));
    if (!reply.ok) throw new Error(reply.error);
    return reply.value;
  };
}

test("les portefeuilles, cases en attente et paris locaux survivent à deux redémarrages", async t => {
  // Extension service workers have no window.localStorage.
  const webStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  delete globalThis.localStorage;
  t.after(() => {
    delete globalThis.chrome;
    if (webStorage) Object.defineProperty(globalThis, "localStorage", webStorage);
  });
  const disk = {};
  let send = await startWorker(disk, 1);
  const { room, side } = await send("open");
  const owner = { room, side };
  const labels = Array.from({ length: 9 }, (_, i) => "Scène " + i);
  await send("play", { ...owner, command: { type: "board", previous: 0, labels } });
  await send("play", { ...owner, command: { type: "claim", owner: side, board: 1, cell: 0, attempt: 0 } });
  await send("play", { ...owner, command: { type: "proposeEdit", owner: side, board: 1, cell: 1, attempt: 0, label: "Une surprise" } });
  await send("play", { ...owner, command: { type: "newMarket", title: "Léa reviendra ?", amount: 10 } });
  await send("role", { ...owner, player: "b" });

  send = await startWorker(disk, 2);
  const restored = await send("open");
  assert.equal(restored.room, room);
  assert.equal(restored.side, "b");
  assert.deepEqual(restored.game.balances, { a: 91, b: 100 });
  assert.equal(restored.game.boards.a.cells[0].status, "pending");
  assert.equal(restored.game.boards.a.cells[1].label, labels[1]);
  assert.equal(restored.game.boards.a.cells[1].proposedLabel, "Une surprise");
  assert.equal(restored.game.bets[0].stakes.a.yes, 10);
  const cancel = { type: "cancelBet", id: 1 };
  await assert.rejects(send("play", { ...owner, command: cancel }), /joueur a changé/);
  await assert.rejects(send("play", { room: "ancien duo", side: "b", command: cancel }), /partie a changé/);
  await send("play", { room, side: "b", command: { type: "review", owner: "a", board: 1, cell: 0, attempt: 1, approve: true } });
  await send("play", { room, side: "b", command: { type: "reviewEdit", owner: "a", board: 1, cell: 1, attempt: 1, approve: true } });
  await send("role", { room, side: "b", player: "a" });
  await send("play", { ...owner, command: cancel });

  send = await startWorker(disk, 3);
  const final = await send("open");
  assert.deepEqual(final.game.balances, { a: 100, b: 100 });
  assert.equal(final.game.boards.a.cells[0].status, "confirmed");
  assert.equal(final.game.boards.a.cells[1].label, "Une surprise");
  assert.equal(final.game.boards.a.cells[1].proposedLabel, undefined);
  assert.equal(final.game.bets[0].status, "void");
  await assert.rejects(send("play", { ...owner, command: cancel }), /déjà clos/);
});

test("les joueurs en version 1.2 restent connectés et seule une présence compatible annonce les modifications", async () => {
  const { PeerLink } = await import("../extension/peer-link.js");
  const sent = [], received = [];
  const link = Object.assign(Object.create(PeerLink.prototype), {
    version: 3, presenceData: { cellEdits: true }, session: crypto.randomUUID(), retired: new Set(),
    send(kind, data, to) { sent.push({ kind, data, to }); },
    onPacket(_link, kind) { received.push(kind); }
  });
  const legacy = crypto.randomUUID(), current = crypto.randomUUID();
  const message = { kind: "presence", version: 3, to: link.session, from: legacy, seq: 1, data: null };
  await link.receive(message);
  assert.equal(link.phase, "online");
  assert.equal(link.peer.presence, null);
  assert.deepEqual(sent[0], { kind: "presence", data: { cellEdits: true }, to: legacy });
  await link.receive({ ...message, kind: "action", seq: 2 });
  assert.deepEqual(received, ["presence", "action"]);
  await link.receive({ ...message, from: current, data: { cellEdits: true } });
  await link.receive({ ...message, seq: 3 });
  assert.equal(link.peer.id, current);
  assert.equal(link.peer.presence.cellEdits, true);
});
