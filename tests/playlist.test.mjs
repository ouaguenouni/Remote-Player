import test from "node:test";
import assert from "node:assert/strict";
import { observation, changeBetween, readChange, atDestination, newerTrack, trackId } from "../extension/playlist.js";

// Service workers do not expose window.localStorage.
delete globalThis.localStorage;
const { VideoTab } = await import("../extension/video-tab.js");
const { DuoLink } = await import("../extension/link.js");

const page = "https://series.example/playlist";
const second = page + "?episode=2#soir";
const media = id => "https://cdn.example/" + id + ".webm";
const playback = { paused: false, position: 2, rate: 1 };
const sample = (url, source = media(1), other = {}) => ({ url, source, ready: true, count: 1, slot: 0, ...other });
const step = (kind, fields = {}) => ({ step: 1, side: "b", page, kind, ...fields });

test("les nouvelles pages, cadres, entrées de playlist, lecteurs et sources ont des destinations distinctes", () => {
  const first = observation(page, sample(page), false);
  const next = observation(second, sample(second, media(2)), false);
  assert.deepEqual(changeBetween(first, next), { kind: "page", page: second });
  const frame = "https://player.example/episode/3";
  assert.equal(changeBetween(first, observation(page, sample(frame), true)).kind, "frame");
  const source = changeBetween(first, observation(page, sample(page, media(2)), false));
  assert.equal(source.kind, "source");
  assert.ok(atDestination(source, { ...first, source: media(2) }));
  const named = changeBetween(first, { ...first, item: "Épisode bleu", source: null });
  assert.equal(named.kind, "item");
  assert.ok(atDestination(named, { ...first, item: "Épisode bleu" }));
  assert.equal(atDestination(named, first), false);
  const slot = changeBetween({ ...first, slot: 0 }, { ...first, slot: 1, source: null });
  assert.equal(slot.kind, "slot");
  assert.ok(atDestination(slot, { ...first, slot: 1 }));
  assert.equal(changeBetween(first, first), null);
  assert.equal(changeBetween(first, { ...first, page: page + "?t=12#t=12" }), null);
  assert.equal(changeBetween(first, { ...first, page: page + "#episode-2" }).kind, "page");
  assert.equal(atDestination({ ...named, source: media(1) }, { ...first, item: "Épisode rouge" }), false);
});

test("seuls les liens Web utilisables passent sur le canal et les adresses de flux signées restent locales", () => {
  for (const url of ["file:///tmp/privé.mp4", "blob:https://series.example/abc", "data:text/html,test",
    "javascript:void(0)", "chrome://extensions", "https://name:password@series.example/v"]) {
    assert.equal(readChange(step("page", { page: url })), null);
    assert.equal(readChange(step("source", { value: url })), null);
    assert.equal(readChange(step("frame", { frame: url })), null);
    assert.equal(observation(url, sample(url), false), null);
  }
  assert.equal(observation(page, sample(second), false), null);
  assert.equal(observation(page, sample(page + "?access_token=secret"), true).frame, null);
  assert.equal(observation(page, sample(page, media(1), { ready: false }), false), null);
  for (const value of [media(1) + "?token=private", media(1) + "?X-Amz-Signature=private", "blob:https://series.example/x"]) {
    assert.equal(observation(page, sample(page, value), false).source, null);
    assert.equal(readChange(step("source", { value })), null);
  }
  assert.equal(readChange(step("source", { value: "https://cdn.example/play?id=2" })).value, "https://cdn.example/play?id=2");
  assert.equal(readChange(step("page", { page: second, tabId: 456, source: "private" })).tabId, undefined);
  for (const change of [step("other"), step("page", { side: "guest" }), step("page", { step: Infinity }),
    step("item", { value: " " }), step("slot", { value: -1 }), step("page", { page: page + "a".repeat(65536) })]) {
    assert.equal(readChange(change), null);
  }
});

function port(frameId, documentId) {
  const sent = [];
  let message, disconnected;
  return { sent, sender: { frameId, documentId }, postMessage: value => sent.push(value),
    disconnect() { disconnected?.(); }, onMessage: { addListener(fn) { message = fn; } },
    onDisconnect: { addListener(fn) { disconnected = fn; } },
    report(video, changed = false) { message({ video, id: 1, score: 100, playback, changed }); } };
}
function tab(id, initial = page, saved) {
  const stored = [], published = [];
  const video = new VideoTab(id, { side: "a", role: "manual", page: initial, saved, persist: state => stored.push(state) });
  video.link = { playerChanged() {}, changed() {}, presence() {}, close() {}, trackChanged() { published.push(video.track); } };
  return { video, stored, published };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 420));

test("une navigation attend un vrai lecteur et ne publie ni la page intermédiaire ni des messages de l’ancien document", async t => {
  const { video, published, stored } = tab(4);
  t.after(() => video.close());
  const first = port(0, "one");
  video.attach(first);
  first.report(sample(page));
  assert.equal(video.track, null); // Manually paired initial URLs may be different.
  video.pageChanged("https://series.example/compte", { committed: true, documentId: "account" });
  first.report(sample(page), true);
  assert.equal(video.read(), null);
  video.pageChanged(second, { committed: true, documentId: "two" });
  assert.equal(published.length, 0);
  const next = port(0, "two");
  video.attach(next);
  next.report(sample(second, media(2)), true);
  next.report(sample(second, media(2)));
  assert.equal(video.read(), null);
  await settle();
  assert.equal(published.length, 1);
  assert.equal(published[0].page, second);
  assert.equal(video.read().position, 2);
  assert.equal(stored.at(-1).track.step, 1);
  const restored = tab(4, second, stored.at(-1));
  t.after(() => restored.video.close());
  const reopened = port(0, "two");
  restored.video.attach(reopened);
  reopened.report(sample(second, media(2)));
  assert.deepEqual(restored.video.track, published[0]);
  assert.equal(restored.published.length, 0);
});

test("le partenaire réutilise exactement son onglet, ignore les répétitions et reprend une navigation enregistrée", async t => {
  const calls = [];
  const previous = globalThis.chrome;
  globalThis.chrome = { tabs: { async get() { return { url: page }; }, async update(tabId, options) { calls.push([tabId, options]); } } };
  t.after(() => { if (previous) globalThis.chrome = previous; else delete globalThis.chrome; });
  const { video, stored, published } = tab(12);
  t.after(() => video.close());
  const first = port(0, "one");
  video.attach(first);
  first.report(sample(page));
  const change = readChange(step("page", { page: second }));
  assert.ok(video.follow(change));
  first.report(sample(page), true);
  video.apply(playback, 0, false);
  assert.equal(first.sent.some(m => m.type === "apply"), false);
  assert.equal(video.follow(change), false);
  await Promise.resolve();
  assert.deepEqual(calls, [[12, { url: second }]]);
  const recovery = tab(12, second, stored.at(-1));
  t.after(() => recovery.video.close());
  const next = port(0, "two");
  recovery.video.attach(next);
  next.report(sample(second, media(2)));
  assert.equal(recovery.video.pending, false);
  assert.equal(recovery.published.length, 0);
  video.pageChanged(second, { committed: true, documentId: "two" });
  const current = port(0, "two");
  video.attach(current);
  current.report(sample(second, media(2)));
  assert.equal(video.pending, false);
  assert.equal(published.length, 0);
  assert.equal(calls.length, 1);
  video.apply(playback, 0, false);
  assert.equal(current.sent.at(-1).type, "apply");
});

test("un passage automatique reçu en retard ne ramène pas un joueur qui a déjà choisi la vidéo suivante", async t => {
  const { video, published } = tab(9);
  t.after(() => video.close());
  const first = port(0, "one");
  video.attach(first);
  first.report(sample(page));
  video.pageChanged(second, { committed: true, documentId: "two" });
  const middle = port(0, "two");
  video.attach(middle);
  middle.report(sample(second, media(2)));
  const third = page + "?episode=3";
  video.pageChanged(third, { committed: true, documentId: "three" });
  const last = port(0, "three");
  video.attach(last);
  last.report(sample(third, media(3)));
  assert.equal(video.follow(readChange(step("page", { page: second }))), false);
  await settle();
  assert.equal(published.length, 1);
  assert.equal(published[0].step, 2);
  assert.equal(published[0].page, third);
  assert.equal(video.pending, false);
});

test("un changement de source à charger ne reçoit pas la position du film précédent", async t => {
  const { video, published } = tab(10);
  t.after(() => video.close());
  const p = port(0, "one");
  video.attach(p);
  p.report(sample(page));
  p.report(sample(page, media(2), { ready: false }));
  video.apply({ paused: true, position: 1000, rate: 1 }, 0, false);
  assert.equal(p.sent.some(m => m.type === "apply"), false);
  await settle();
  assert.equal(published[0].value, media(2));
  video.apply(playback, 0, false);
  assert.equal(p.sent.at(-1).playback.position, 2);
});

test("une playlist peut annoncer la nouvelle adresse avant de remplacer son lecteur sans transmettre l’ancien minutage", async t => {
  const { video, published } = tab(10);
  t.after(() => video.close());
  const p = port(0, "spa");
  video.attach(p);
  p.report(sample(page));
  video.pageChanged(second);
  p.report(sample(second));
  await settle();
  assert.equal(published.length, 1);
  assert.equal(video.read().position, null);
  video.apply(playback, 0, false);
  assert.equal(p.sent.some(m => m.type === "apply"), false);
  p.report(sample(second, media(2)));
  assert.equal(published.length, 1);
  assert.equal(video.read().position, 2);
  assert.equal(video.track.kind, "page");
});

test("sur deux copies locales la lecture reste disponible et aucun chemin de fichier ne devient un changement de vidéo", () => {
  const local = "file:///Users/example/episode-1.webm";
  const { video, published } = tab(5, local);
  const p = port(0, "local");
  video.attach(p);
  p.report(sample(local, local));
  assert.equal(video.read().position, 2);
  video.apply(playback, 0, false);
  assert.equal(p.sent.at(-1).type, "apply");
  assert.equal(video.track, null);
  assert.deepEqual(published, []);
});

test("les choix simultanés convergent et un ancien instant de lecture ne s’applique pas au nouvel épisode", () => {
  const left = readChange(step("page", { side: "a" })), right = readChange(step("page", { page: second }));
  assert.equal(newerTrack(left, right), false);
  assert.equal(newerTrack(right, left), true);
  assert.equal(newerTrack({ ...left, step: 2 }, right), true);
  const sent = [], applied = [];
  const id = crypto.randomUUID(), peerId = crypto.randomUUID();
  const media = { track: left, read: () => playback, blocked: () => false,
    follow(t) { this.track = t; }, apply: v => applied.push(v) };
  const link = Object.assign(Object.create(DuoLink.prototype), {
    media, keys: { side: "a" }, id, retired: new Set(), peer: { id: peerId, sequence: 0, follow: true },
    revision: 45, author: id, send(kind, fields) { sent.push({ kind, fields }); },
    waitTimes: new Map([[peerId, 20]]), heardHello: new Set()
  });
  const msg = { from: peerId, to: id, seq: 1, kind: "track", selection: right };
  link.receive(msg);
  assert.equal(media.track.page, second);
  assert.equal(link.author, peerId);
  const state = { from: peerId, to: id, seq: 2, kind: "state", playback, revision: 55, author: peerId, track: trackId(left) };
  link.receive(state);
  assert.equal(applied.length, 0);
  link.receive({ ...state, seq: 3, revision: 0, track: trackId(right) });
  assert.equal(applied.length, 1);
  link.receive({ ...msg, seq: 4, selection: left });
  assert.equal(media.track.page, second);
  link.receive({ ...msg, seq: 5, kind: "presence", track: "0", ready: true });
  assert.ok(sent.some(m => m.kind === "track" && m.fields.selection.page === second));
  link.peer.follow = false;
  link.receive({ ...msg, seq: 6, selection: { ...right, step: 3 } });
  assert.equal(media.track.step, 1);
});
