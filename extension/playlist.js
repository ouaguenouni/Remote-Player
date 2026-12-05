import { webAddress } from "./sharing.js";

const address = value => webAddress(value)?.href || null;
const itemLabel = value => typeof value === "string" && value.trim().length <= 180 ? value.trim() || null : null;
const slotNumber = value => Number.isSafeInteger(value) && value >= 0 && value < 256;

function pageKey(value) {
  const url = webAddress(value);
  if (!url) return null;
  for (const key of ["t", "start", "time_continue"]) {
    if (/^(?:[\d.:hms]+)$/i.test(url.searchParams.get(key) || "")) url.searchParams.delete(key);
  }
  if (/^#t=(?:npt:)?[\d.:,hms]+$/i.test(url.hash)) url.hash = "";
  return url.href;
}

export function samePage(a, b) {
  if (a === b) return true;
  const key = pageKey(a);
  return key !== null && key === pageKey(b);
}

// A media URL can be a private, signed stream. Prefer the site's own playlist;
// only portable HTTP sources with ordinary selection parameters are shared.
function sourceAddress(value) {
  const url = webAddress(value);
  if (!url || [...url.searchParams.keys()].some(key => !/^(?:id|v|video|episode|part|track|index|format|quality)$/i.test(key))) return null;
  url.hash = "";
  return url.href;
}

function frameAddress(value) {
  const url = webAddress(value);
  if (!url || [...url.searchParams.keys()].some(key => /token|signature|credential|^auth|^jwt$|^sig$|^policy$|^key-pair-id$|^x-(?:amz|goog)-/i.test(key))) return null;
  return url.href;
}

export function observation(page, sample, embedded, includeLoading = false) {
  const url = address(page);
  if (!url || !sample || (!sample.ready && !includeLoading)) return null;
  const frame = embedded ? frameAddress(sample.url) : null;
  if (!embedded && address(sample.url) !== url) return null;
  return { page: url, frame, source: sourceAddress(sample.source), item: itemLabel(sample.item),
    slot: sample.count > 1 && slotNumber(sample.slot) ? sample.slot : null };
}

export function changeBetween(before, after) {
  if (!samePage(before.page, after.page)) return { kind: "page", page: after.page };
  const location = { page: after.page, frame: after.frame };
  if (after.frame && !samePage(before.frame, after.frame)) return { ...location, kind: "frame" };
  if (after.item && before.item !== after.item) return { ...location, kind: "item", value: after.item, source: after.source };
  if (after.slot !== null && before.slot !== null && before.slot !== after.slot) return { ...location, kind: "slot", value: after.slot, source: after.source };
  if (after.source && before.source !== after.source && !(after.item && after.item === before.item)) {
    return { ...location, kind: "source", value: after.source };
  }
  return null;
}

export function readChange(raw) {
  if (!Number.isSafeInteger(raw?.step) || raw.step < 1 || raw.step >= Number.MAX_SAFE_INTEGER
      || (raw.side !== "a" && raw.side !== "b")) return null;
  const page = address(raw.page);
  if (!page) return null;
  const change = { step: raw.step, side: raw.side, page, kind: raw.kind };
  if (raw.kind !== "page") {
    change.frame = frameAddress(raw.frame);
    if (raw.frame != null && !change.frame) return null;
    switch (raw.kind) {
      case "frame": if (!change.frame) return null; break;
      case "source":
        change.value = sourceAddress(raw.value);
        if (!change.value) return null;
        break;
      case "item":
      case "slot":
        change.value = raw.kind === "item" ? itemLabel(raw.value) : raw.value;
        if (raw.kind === "item" ? !change.value : !slotNumber(change.value)) return null;
        change.source = sourceAddress(raw.source);
        break;
      default: return null;
    }
  }
  return new TextEncoder().encode(JSON.stringify(change)).length <= 64_000 ? change : null;
}

export const trackId = change => change ? change.step + "/" + change.side : "0";
export const newerTrack = (a, b) => !b || a.step > b.step || (a.step === b.step && a.side > b.side);

export function atDestination(change, seen, redirectedPage = null, fallback = false) {
  if (!seen || (!samePage(seen.page, change.page) && !samePage(seen.page, redirectedPage))) return false;
  if (change.frame && !samePage(seen.frame, change.frame)) return false;
  switch (change.kind) {
    case "page": return true;
    case "frame": return true;
    case "item": return seen.item === change.value || Boolean((!seen.item || fallback) && change.source && seen.source === change.source);
    case "slot": return seen.slot === change.value || Boolean((seen.slot === null || fallback) && change.source && seen.source === change.source);
    case "source": return seen.source === change.value;
    default: return false;
  }
}
