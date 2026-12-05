const text = new TextEncoder();
const decoder = new TextDecoder();
const prefix = "RP1-";
let identityPromise;

function encode(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function loadIdentity() {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("remote-player", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("keys");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    const stored = await new Promise((resolve, reject) => {
      const request = db.transaction("keys").objectStore("keys").get("identity");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (stored) return stored;

    const pair = await crypto.subtle.generateKey("X25519", false, ["deriveBits"]);
    const code = prefix + encode(await crypto.subtle.exportKey("raw", pair.publicKey));
    const identity = { code, privateKey: pair.privateKey };
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("keys", "readwrite");
      transaction.objectStore("keys").add(identity, "identity");
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
    });
    return identity;
  } finally {
    db.close();
  }
}

export function getIdentity() {
  identityPromise ??= loadIdentity().catch(error => {
    identityPromise = undefined;
    throw error;
  });
  return identityPromise;
}

export async function derivePair(identity, input) {
  const code = String(input).trim();
  if (code === identity.code) throw new Error("C’est ta propre clé. Colle celle de l’autre ordinateur.");
  if (!/^RP1-[A-Za-z0-9_-]{43}$/.test(code)) throw new Error("Colle la clé publique complète, avec son préfixe RP1-.");
  const raw = Uint8Array.from(atob(code.slice(prefix.length).replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));
  if (prefix + encode(raw) !== code) throw new Error("Cette clé est incomplète ou incorrecte.");
  let secret;
  try {
    const other = await crypto.subtle.importKey("raw", raw, "X25519", false, []);
    secret = await crypto.subtle.deriveBits({ name: "X25519", public: other }, identity.privateKey, 256);
  } catch {
    throw new Error("Cette clé publique est invalide. Recopie-la depuis l’autre ordinateur.");
  }
  const material = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey", "deriveBits"]);
  const codes = [identity.code, code].sort();
  const salt = text.encode(["Remote Player 1", ...codes].join("\n"));
  const derive = label => ({ name: "HKDF", hash: "SHA-256", salt, info: text.encode(label) });
  const [sendSide, receiveSide] = codes[0] === identity.code ? ["a", "b"] : ["b", "a"];
  const keyFor = (side, usage) => crypto.subtle.deriveKey(derive("commands/" + side), material,
    { name: "AES-GCM", length: 256 }, false, [usage]);
  const [room, sendKey, receiveKey] = await Promise.all([
    crypto.subtle.deriveBits(derive("room"), material, 192),
    keyFor(sendSide, "encrypt"), keyFor(receiveSide, "decrypt")
  ]);
  const topic = "remote-player/v1/" + encode(room) + "/";
  return { sendTopic: topic + sendSide, receiveTopic: topic + receiveSide, sendKey, receiveKey };
}

export async function seal(key, message) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, text.encode(JSON.stringify(message)));
  const packet = new Uint8Array(iv.length + encrypted.byteLength);
  packet.set(iv);
  packet.set(new Uint8Array(encrypted), iv.length);
  return packet;
}

export async function unseal(key, packet) {
  if (packet.byteLength < 29 || packet.byteLength > 4096) return null;
  try {
    const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv: packet.subarray(0, 12) }, key, packet.subarray(12));
    return JSON.parse(decoder.decode(bytes));
  } catch {
    return null;
  }
}
