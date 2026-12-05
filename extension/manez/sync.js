import "./game.js";

// Side A commits both players' moves. Side B keeps one numbered request on disk until A acknowledges it.
export function applyRequest(record, request) {
  if (!Number.isSafeInteger(request?.seq) || request.seq !== record.ack + 1) return record;
  try {
    const game = globalThis.ManezRules.play(record.game, "b", request.command);
    return { ...record, game, ack: request.seq, error: "" };
  } catch (error) {
    return { ...record, ack: request.seq, error: error.message };
  }
}

export function acceptSnapshot(record, snapshot) {
  if (!Number.isSafeInteger(snapshot?.game?.revision) || !Number.isSafeInteger(snapshot.ack)
      || snapshot.game.revision < (record.game?.revision ?? 0) || snapshot.ack < record.ack) return null;
  const pending = record.pending && record.pending.seq > snapshot.ack ? record.pending : null;
  return { game: snapshot.game, ack: snapshot.ack, error: String(snapshot.error || ""), pending };
}
