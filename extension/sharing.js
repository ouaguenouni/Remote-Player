const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const isShareId = id => typeof id === "string" && uuid.test(id);

export function webAddress(value) {
  // Leave room for the title, envelope and encryption in a 64 KiB invitation packet.
  if (typeof value !== "string" || value.length > 64_000) return null;
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password
        || new TextEncoder().encode(JSON.stringify(url.href)).byteLength > 64_000) return null;
    return url;
  } catch { return null; }
}

function title(value) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").trim().slice(0, 160) : "";
}

export function sourceFor(tab) {
  if (!tab?.url || (tab.pendingUrl && tab.pendingUrl !== tab.url)) return null;
  if (tab.url.startsWith("file:")) {
    let name = new URL(tab.url).pathname.split("/").pop();
    try { name = decodeURIComponent(name); } catch { /* Use the visible filename. */ }
    return { kind: "file", title: title(name) || "Vidéo locale" };
  }
  const address = webAddress(tab.url);
  return address && { kind: "web", url: address.href, title: title(tab.title) || address.host };
}

// Only these public fields leave the sender's browser. A local file has no URL on the wire.
export function readOffer(data) {
  if (!isShareId(data?.id)) return null;
  if (data.kind === "file") return { id: data.id, kind: "file", title: title(data.title) || "Vidéo locale" };
  const address = data.kind === "web" && webAddress(data.url);
  return address ? { id: data.id, kind: "web", title: title(data.title) || address.host, url: address.href,
    ...(data.follow === 1 && { follow: 1 }) } : null;
}

export function inventory(entries) {
  const state = { offered: [], accepted: [], refused: [], active: [] };
  for (const entry of entries) if (entry.id !== "manual") state[entry.stage].push(entry.id);
  return state;
}

export function readInventory(data) {
  if (!data || typeof data !== "object") return null;
  const state = {};
  const seen = new Set();
  for (const key of ["offered", "accepted", "refused", "active"]) {
    if (!Array.isArray(data[key])) return null;
    for (const id of data[key]) {
      if (!isShareId(id) || seen.has(id)) return null;
      seen.add(id);
    }
    state[key] = new Set(data[key]);
  }
  return state;
}

// Only a locally accepted invitation can open a guest tab. The source must still confirm it.
export function nextStep(entry, peer) {
  const { id, stage } = entry;
  if (id === "manual") return null;
  if (stage === "offered") {
    if (peer.accepted.has(id)) return "connect";
    if (peer.refused.has(id)) return "refused";
  } else if (stage === "accepted") {
    if (peer.active.has(id)) return "connect";
    if (!peer.offered.has(id)) return "withdrawn";
  } else if (stage === "refused") {
    if (!peer.offered.has(id)) return "forget";
  } else if (stage === "active" && !peer.active.has(id)) {
    if (entry.role !== "host" || !peer.accepted.has(id)) return "ended";
  }
  return null;
}
