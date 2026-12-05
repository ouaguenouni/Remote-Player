import test from "node:test";
import assert from "node:assert/strict";
import { inventory, nextStep, readInventory, readOffer, sourceFor } from "../extension/sharing.js";
import { derivePair, seal, unseal } from "../extension/keys.js";

const one = "11111111-1111-4111-8111-111111111111";
const two = "22222222-2222-4222-8222-222222222222";

test("une proposition Web reprend l’adresse exacte et une proposition de fichier transmet son seul nom", () => {
  const url = "https://video.example/saison/2?episode=3&lang=fr#debut";
  const media = sourceFor({ title: "L’épisode", url });
  assert.deepEqual(readOffer({ ...media, id: one, tabId: 7 }), { id: one, kind: "web", url, title: "L’épisode" });
  assert.equal(sourceFor({ url, pendingUrl: "https://video.example/suivant" }), null);
  const local = sourceFor({ url: "file:///Users/Alice/films/%C3%89pisode%201.mp4", title: "/Users/Alice/films/Épisode 1.mp4" });
  assert.deepEqual(local, { kind: "file", title: "Épisode 1.mp4" });
  assert.deepEqual(readOffer({ ...local, id: two, url: "file:///autre/chemin" }), { id: two, ...local });
});

test("l’acceptation ne peut ouvrir qu’une adresse Web ordinaire associée à une invitation valide", () => {
  for (const url of ["chrome://settings", "javascript:void(0)", "https://user:pass@video.example/video",
    "file:///tmp/film", "data:text/html,hi", "blob:https://example.org/1", "https://example.org/" + "a".repeat(65536)]) {
    assert.equal(readOffer({ id: one, kind: "web", url, title: "Vidéo" }), null);
  }
  assert.equal(readOffer({ id: "manual", kind: "web", url: "https://example.org" }), null);
  assert.equal(readOffer({ id: one, kind: "web", url: "https://example.org", title: "" }).title, "example.org");
});

test("chaque partage annonce uniquement son identifiant et son propre état", () => {
  const state = inventory([
    { id: one, tabId: 3, stage: "offered", sourceUrl: "file:///privé" },
    { id: two, tabId: 8, stage: "active", role: "guest" },
    { id: "manual", tabId: 1, stage: "active" }
  ]);
  assert.deepEqual(state, { offered: [one], accepted: [], refused: [], active: [two] });
  assert.ok(readInventory(state).active.has(two));
  assert.equal(readInventory({ ...state, refused: [one] }), null);
  assert.equal(readInventory({ ...state, accepted: ["manual"] }), null);
  assert.equal(readInventory({ ...state, offered: null }), null);
});

test("l’accord du destinataire et la confirmation de la source portent sur la même invitation", () => {
  const peer = entries => readInventory(inventory(entries));
  const offer = { id: one, role: "host", stage: "offered" };
  const consent = { id: one, role: "guest", stage: "accepted" };
  const host = { ...offer, stage: "active" };
  const guest = { ...consent, stage: "active" };
  assert.equal(nextStep(offer, peer([{ ...consent, id: two }])), null);
  assert.equal(nextStep(offer, peer([consent])), "connect");
  assert.equal(nextStep(consent, peer([offer])), null);
  assert.equal(nextStep(consent, peer([])), "withdrawn");
  assert.equal(nextStep(consent, peer([host])), "connect");
  assert.equal(nextStep({ ...consent, stage: "refused" }, peer([host])), "forget");
  assert.equal(nextStep(host, peer([consent])), null);
  assert.equal(nextStep(guest, peer([host])), null);
  assert.equal(nextStep(guest, peer([{ ...host, id: two }])), "ended");
  assert.equal(nextStep({ ...guest, id: "manual" }, peer([])), null);
});

async function identity() {
  const pair = await crypto.subtle.generateKey("X25519", false, ["deriveBits"]);
  const raw = await crypto.subtle.exportKey("raw", pair.publicKey);
  return { code: "RP1-" + Buffer.from(raw).toString("base64url"), privateKey: pair.privateKey };
}

test("les invitations, la vidéo manuelle, Manez et chaque vidéo partagée ont leurs propres clés", async () => {
  const [a, b] = await Promise.all([identity(), identity()]);
  const scopes = ["video", "manez", "invitations", one, two];
  const sender = await Promise.all(scopes.map(scope => derivePair(a, b.code, scope)));
  const receiver = await Promise.all(scopes.map(scope => derivePair(b, a.code, scope)));
  assert.equal(new Set(sender.map(keys => keys.sendTopic)).size, scopes.length);
  for (const [index, keys] of sender.entries()) {
    assert.equal(keys.sendTopic, receiver[index].receiveTopic);
    const packet = await seal(keys.sendKey, { id: scopes[index] });
    for (const [other, peer] of receiver.entries()) {
      assert.deepEqual(await unseal(peer.receiveKey, packet), index === other ? { id: scopes[index] } : null);
    }
  }
  assert.equal((await derivePair(a, b.code)).sendTopic, sender[0].sendTopic);
});
