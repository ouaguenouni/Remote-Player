import test from "node:test";
import assert from "node:assert/strict";
import "../extension/manez/game.js";
import { applyRequest, acceptSnapshot } from "../extension/manez/sync.js";

const { newGame, play, advance, PERIOD, grant, completed } = globalThis.ManezRules;
const labels = Array.from({ length: 9 }, (_, i) => "Scène " + (i + 1));
const board = { type: "board", labels, previous: 0 };
const offer = { type: "offer", title: "Le téléphone sonne", stake: 40 };
const vote = value => ({ type: "vote", id: 1, vote: value });
const cellAction = (type, cell, attempt, extra) => ({ type, cell, attempt, owner: "a", board: 1, ...extra });

test("seul le partenaire peut confirmer une demande encore en cours", () => {
  let game = play(newGame(), "a", board);
  const claim = cellAction("claim", 0, 0);
  const approve = cellAction("review", 0, 1, { approve: true });
  game = play(game, "a", claim);
  assert.throws(() => play(game, "a", approve));
  assert.throws(() => play(game, "b", claim));
  game = play(game, "b", { ...approve, approve: false });
  game = play(game, "a", { ...claim, attempt: 1 });
  assert.throws(() => play(game, "b", approve));
  game = play(game, "b", { ...approve, attempt: 2 });
  assert.throws(() => play(game, "b", { ...approve, attempt: 2 }));
  assert.deepEqual(game.balances, { a: 100, b: 100 });
});

test("les huit alignements paient chacun une fois, même si quatre arrivent ensemble", () => {
  let game = play(play(newGame(), "a", board), "b", board);
  for (const cell of [0, 1, 2, 3, 5, 6, 7, 8, 4]) {
    game = play(game, "a", cellAction("claim", cell, 0));
    const balance = game.balances.a;
    game = play(game, "b", cellAction("review", cell, 1, { approve: true }));
    if (cell === 4) assert.equal(game.balances.a - balance, 100);
  }
  assert.equal(completed(game.boards.a).length, 8);
  assert.deepEqual(game.balances, { a: 300, b: 100 });
  assert.equal(completed(game.boards.b).length, 0);
  game = play(game, "a", { ...board, previous: 1 });
  assert.equal(completed(game.boards.a).length, 0);
  assert.equal(game.balances.a, 300);
  assert.throws(() => play(game, "a", cellAction("claim", 1, 0)));
});

test("une grille conserve neuf scènes distinctes et un remplacement explicite", () => {
  for (const invalid of [[], Array(9).fill("a"), [...labels.slice(1), "  "], [...labels.slice(1), "x".repeat(61)]]) {
    assert.throws(() => play(newGame(), "a", { ...board, labels: invalid }));
  }
  assert.throws(() => play(play(newGame(), "a", board), "a", board));
});

test("chacun peut proposer une seule case de sa grille et seul le partenaire décide", () => {
  for (const owner of ["a", "b"]) {
    const partner = globalThis.ManezRules.other(owner);
    const original = play(play(newGame(), owner, board), partner, board);
    const propose = cellAction("proposeEdit", 4, 0, { owner, label: "  Le témoin revient  " });
    const review = cellAction("reviewEdit", 4, 1, { owner, approve: true });
    assert.throws(() => play(original, partner, propose));
    const waiting = play(original, owner, propose);
    const cell = waiting.boards[owner].cells[4];
    assert.equal(cell.label, labels[4]);
    assert.equal(cell.proposedLabel, "Le témoin revient");
    assert.throws(() => play(waiting, owner, review));
    assert.throws(() => play(waiting, partner, { ...review, approve: "oui" }));
    assert.throws(() => play(waiting, owner, { ...propose, attempt: 1 }));
    assert.throws(() => play(waiting, owner, cellAction("claim", 4, 1, { owner })));

    const declined = play(waiting, partner, { ...review, approve: false });
    assert.equal(declined.boards[owner].cells[4].label, labels[4]);
    assert.equal(declined.boards[owner].cells[4].proposedLabel, undefined);
    const second = play(declined, owner, { ...propose, attempt: 1, label: "La porte claque" });
    assert.throws(() => play(second, partner, review));
    const approved = play(second, partner, { ...review, attempt: 2 });
    const expected = [...labels];
    expected[4] = "La porte claque";
    assert.deepEqual(approved.boards[owner].cells.map(c => c.label), expected);
    assert.equal(approved.boards[owner].cells[4].status, "open");
    assert.equal(approved.boards[owner].cells[4].proposedLabel, undefined);
    assert.deepEqual(approved.boards[partner], original.boards[partner]);
    assert.deepEqual(approved.balances, original.balances);
    assert.throws(() => play(approved, partner, { ...review, attempt: 2 }));
  }
});

test("les modifications simultanées réservent les textes et restent attachées à leur case et à leur grille", () => {
  let game = play(newGame(), "a", board);
  const proposal = cellAction("proposeEdit", 0, 0, { label: "Première neige" });
  for (const label of [" ", labels[0], labels[8].toUpperCase(), "x".repeat(61)]) {
    assert.throws(() => play(game, "a", { ...proposal, label }));
  }
  for (const cell of [-1, 0.5, 9]) assert.throws(() => play(game, "a", { ...proposal, cell }));
  game = play(game, "a", proposal);
  assert.throws(() => play(game, "a", { ...proposal, cell: 1, label: " PREMIÈRE NEIGE " }));
  game = play(game, "a", { ...proposal, cell: 1, label: "Deuxième nuit" });
  game = play(game, "b", cellAction("reviewEdit", 1, 1, { approve: true }));
  assert.equal(game.boards.a.cells[1].label, "Deuxième nuit");
  assert.equal(game.boards.a.cells[0].proposedLabel, "Première neige");
  game = play(game, "a", { ...board, previous: 1 });
  const newProposal = { ...proposal, board: 2, label: "Autre épisode" };
  game = play(game, "a", newProposal);
  assert.throws(() => play(game, "b", cellAction("reviewEdit", 0, 1, { approve: true })));
  assert.equal(game.boards.a.cells[0].proposedLabel, "Autre épisode");
});

test("un refus conserve le cochage en attente et l’acceptation impose de recocher la nouvelle scène", () => {
  let game = play(newGame(), "a", board);
  game = play(game, "a", cellAction("claim", 0, 0));
  const proposal = cellAction("proposeEdit", 0, 1, { label: "Un train arrive" });
  game = play(game, "a", proposal);
  const markReview = cellAction("review", 0, 2, { approve: true });
  assert.throws(() => play(game, "b", { ...markReview, attempt: 1 }));
  assert.throws(() => play(game, "b", markReview));
  const editReview = cellAction("reviewEdit", 0, 2, { approve: false });
  const refused = play(game, "b", editReview);
  assert.equal(refused.boards.a.cells[0].status, "pending");
  assert.equal(play(refused, "b", markReview).boards.a.cells[0].status, "confirmed");
  const accepted = play(game, "b", { ...editReview, approve: true });
  assert.equal(accepted.boards.a.cells[0].status, "open");
  assert.throws(() => play(accepted, "b", markReview));
});

test("une case validée d’une ancienne grille peut rouvrir sans repayer les alignements déjà gagnés", () => {
  function confirm(game, index) {
    const { attempt } = game.boards.a.cells[index];
    const claimed = play(game, "a", cellAction("claim", index, attempt));
    return play(claimed, "b", cellAction("review", index, attempt + 1, { approve: true }));
  }
  let game = play(newGame(), "a", board);
  for (const i of [0, 1, 2, 4]) game = confirm(game, i);
  assert.equal(game.balances.a, 125);
  delete game.boards.a.rewardedLines; // Existing 1.2 boards stored only the marks.
  game = play(game, "a", cellAction("proposeEdit", 0, 1, { label: "Une panne" }));
  assert.deepEqual(completed(game.boards.a), [0]);
  const refused = play(game, "b", cellAction("reviewEdit", 0, 2, { approve: false }));
  assert.deepEqual(completed(refused.boards.a), [0]);
  game = play(game, "b", cellAction("reviewEdit", 0, 2, { approve: true }));
  assert.deepEqual(completed(game.boards.a), []);
  assert.equal(game.balances.a, 125);
  game = confirm(JSON.parse(JSON.stringify(game)), 0);
  assert.equal(game.balances.a, 125);
  game = confirm(game, 8);
  assert.deepEqual(completed(game.boards.a), [0, 6]);
  assert.equal(game.balances.a, 150);
});

test("le renvoi d’une modification ou de son verdict après reconnexion ne les applique qu’une fois", () => {
  const command = cellAction("proposeEdit", 7, 0, { owner: "b", label: "Quelqu’un appelle" });
  const request = { seq: 1, command };
  const start = { game: play(newGame(), "b", board), ack: 0, pending: null, error: "" };
  const proposed = applyRequest(start, request);
  assert.strictEqual(applyRequest(proposed, request), proposed);
  const peer = acceptSnapshot({ ...start, pending: request }, proposed);
  assert.equal(peer.pending, null);
  assert.equal(peer.game.boards.b.cells[7].proposedLabel, command.label);
  const decision = cellAction("reviewEdit", 7, 1, { owner: "b", approve: true });
  const settled = { ...proposed, game: play(proposed.game, "a", decision) };
  assert.equal(acceptSnapshot(peer, settled).game.boards.b.cells[7].label, command.label);
  assert.throws(() => play(settled.game, "a", decision));
  assert.equal(acceptSnapshot(settled, proposed), null);
});

test("une mise immobilisée ne peut pas être dépensée deux fois", () => {
  let game = play(newGame(), "a", offer);
  for (const stake of [0, -1, 3.5, 61, Infinity, NaN, "10"]) {
    assert.throws(() => play(game, "a", { ...offer, stake }));
  }
  assert.throws(() => play(game, "a", { type: "accept", id: 1 }));
  game = play(game, "b", { ...offer, stake: 70 });
  assert.throws(() => play(game, "b", { type: "accept", id: 1 }));
  assert.deepEqual(game.balances, { a: 60, b: 30 });
  game = play(game, "a", { type: "dismiss", id: 2 });
  assert.throws(() => play(game, "b", { type: "dismiss", id: 2 }));
  game = play(game, "b", { type: "accept", id: 1 });
  assert.deepEqual(game.balances, { a: 60, b: 60 });
  assert.throws(() => play(game, "b", { type: "accept", id: 1 }));
});

test("le pot attend deux verdicts compatibles et est versé une seule fois", () => {
  for (const value of ["yes", "no", "void"]) {
    let game = play(play(newGame(), "a", offer), "b", { type: "accept", id: 1 });
    game = play(game, "b", vote(value));
    game = play(game, "a", vote(value === "no" ? "yes" : "no"));
    assert.deepEqual(game.balances, { a: 60, b: 60 });
    game = play(game, "a", vote(value));
    const expected = { yes: { a: 140, b: 60 }, no: { a: 60, b: 140 }, void: { a: 100, b: 100 } };
    assert.deepEqual(game.balances, expected[value]);
    assert.throws(() => play(game, "b", vote(value)));
  }
});

test("un refus et un retrait rendent exactement la mise à son auteur", () => {
  for (const actor of ["a", "b"]) {
    const game = play(play(newGame(), "a", offer), actor, { type: "dismiss", id: 1 });
    assert.deepEqual(game.balances, { a: 100, b: 100 });
    assert.equal(game.bets[0].status, actor === "a" ? "withdrawn" : "declined");
  }
});

test("les primes cumulent le temps ensemble et appliquent le cours de chaque période", () => {
  let game = advance(newGame(), PERIOD - 1);
  assert.equal(game.balances.a, 100);
  const saved = JSON.parse(JSON.stringify(game));
  game = advance(saved, 2);
  assert.equal(game.elapsed, 1);
  assert.deepEqual(game.balances, { a: 105, b: 105 });
  assert.notEqual(grant(1), grant(0));
  game = advance(game, PERIOD);
  assert.deepEqual(game.balances, { a: 111, b: 111 });
  assert.equal(game.period, 2);
  assert.throws(() => advance(game, PERIOD + 1));
});

test("une mise renvoyée après un accusé de réception perdu est prélevée une seule fois", () => {
  const record = { game: newGame(), ack: 0, pending: null, error: "" };
  const request = { seq: 1, command: offer };
  const waiting = { ...record, pending: request };
  assert.deepEqual(acceptSnapshot(waiting, record).pending, request);
  const first = applyRequest(record, request);
  const restored = JSON.parse(JSON.stringify(first));
  assert.strictEqual(applyRequest(restored, request), restored);
  assert.strictEqual(applyRequest(restored, { seq: 4, command: offer }), restored);
  assert.equal(restored.game.bets.length, 1);
  assert.equal(restored.game.balances.b, 60);
  const confirmed = acceptSnapshot(waiting, restored);
  assert.equal(confirmed.pending, null);
  assert.equal(confirmed.ack, 1);
  assert.equal(acceptSnapshot(confirmed, record), null);
});

test("un refus simultané pour solde insuffisant libère la prochaine requête", () => {
  const initial = { game: newGame(), ack: 0, pending: null, error: "" };
  const proposed = applyRequest(initial, { seq: 1, command: offer });
  const request = { seq: 2, command: { ...offer, stake: 70 } };
  const rejected = applyRequest(proposed, request);
  assert.strictEqual(rejected.game, proposed.game);
  assert.match(rejected.error, /solde/);
  assert.strictEqual(applyRequest(rejected, request), rejected);
  const peer = acceptSnapshot({ ...proposed, pending: request }, rejected);
  assert.equal(peer.pending, null);
  assert.equal(peer.ack, 2);
  const next = applyRequest(rejected, { seq: 3, command: { ...offer, stake: 2 } });
  assert.equal(next.game.balances.b, 58);
  assert.equal(next.error, "");
});

const secret = { type: "newMarket", title: "Léa connaît-elle le secret ?", amount: 10 };
const stake = (outcome, amount, id = 1) => ({ type: "stake", id, outcome, amount });
const verdict = vote => ({ type: "marketVote", id: 1, vote });
const cancel = { type: "cancelBet", id: 1 };
const { marketQuote, marketPayout, refundFor } = globalThis.ManezRules;

test("le coût d’ouverture achète intégralement Oui et le créateur reçoit une seule prime", () => {
  const start = newGame();
  const placed = play(start, "b", secret);
  assert.equal(placed.bets[0].first, "b");
  assert.equal(placed.bets[0].openingStake, 10);
  assert.deepEqual(placed.bets[0].stakes, { a: { yes: 0, no: 0 }, b: { yes: 10, no: 0 } });
  assert.deepEqual(placed.balances, { a: 100, b: 91 });
  assert.deepEqual(marketQuote(placed.bets[0], "yes"), marketQuote(null, "yes", 10));
  assert.equal(marketQuote(placed.bets[0], "yes").chance, 11 / 12);
  assert.deepEqual(placed.ledger.b.map(e => e.amount), [1, -10, 100]);
  for (const invalid of [stake("no", 0), stake("maybe", 1), stake("yes", 1.5), stake("yes", 101), stake("yes", "2")]) {
    assert.throws(() => play(placed, "a", invalid));
  }
  const raised = play(placed, "b", stake("no", 7));
  assert.equal(raised.balances.b, 84);
  for (const outcome of ["yes", "no"]) {
    const closed = play(play(raised, "b", verdict(outcome)), "a", verdict(outcome));
    assert.deepEqual(closed.balances, { a: 100, b: 101 });
    assert.throws(() => play(closed, "a", verdict(outcome)));
  }
});

test("une création non financée ou envoyée sans coût ne laisse ni marché, ni débit, ni prime", () => {
  const start = newGame();
  for (const amount of [undefined, null, "10", 0, -2, 1, 2.5, 101, Infinity]) {
    assert.throws(() => play(start, "a", { ...secret, amount }));
    assert.deepEqual(start, newGame());
  }
  const minimum = play(start, "a", { ...secret, amount: 2 });
  assert.equal(minimum.balances.a, 99);
  const maximum = play(start, "a", { ...secret, amount: 100 });
  assert.equal(maximum.balances.a, 1);
  assert.throws(() => play(maximum, "a", { ...secret, amount: 2 }));
  const oldRequest = { seq: 1, command: { type: "newMarket", title: secret.title } };
  const reply = applyRequest({ game: start, ack: 0, pending: null, error: "" }, oldRequest);
  assert.match(reply.error, /mise d’ouverture/);
  assert.deepEqual(reply.game, start);
});

test("une mise adverse modifie la cote et augmente le gain du premier s’il a raison", () => {
  const first = play(newGame(), "a", secret);
  for (const amount of [1, 4, 10, 25, 100]) {
    const before = first.bets[0];
    const forecast = marketQuote(before, "no", amount);
    const opposed = play(first, "b", stake("no", amount));
    assert.deepEqual(marketQuote(opposed.bets[0], "no"), forecast);
    assert.ok(marketQuote(opposed.bets[0], "yes").chance < marketQuote(before, "yes").chance);
    const paid = marketPayout(opposed.bets[0], "a", "yes");
    const won = play(play(opposed, "a", verdict("yes")), "b", verdict("yes"));
    assert.ok(won.balances.a > 101);
    assert.equal(won.balances.a, 91 + paid);
    assert.equal(won.balances.b, 100 - amount);
    if (amount === 10) {
      assert.equal(forecast.chance, 0.5);
      assert.equal(won.balances.a, 111);
      assert.deepEqual(won.bets[0].payouts, { a: 20, b: 0 });
      const lost = play(play(opposed, "a", verdict("no")), "b", verdict("no"));
      assert.deepEqual(lost.balances, { a: 91, b: 110 });
    }
  }
});

test("le premier verdict fige les mises, les montants inégaux et les positions des deux côtés", () => {
  let game = play(newGame(), "a", { ...secret, amount: 4 });
  for (const [player, choice, amount] of [["b", "no", 18], ["a", "no", 2], ["b", "yes", 1]]) {
    const predicted = marketPayout(game.bets[0], player, choice, amount);
    game = play(game, player, stake(choice, amount));
    assert.equal(marketPayout(game.bets[0], player, choice), predicted);
  }
  const locked = play(game, "b", verdict("no"));
  assert.throws(() => play(locked, "a", stake("yes", 5)));
  assert.throws(() => play(locked, "a", { type: "withdrawMarket", id: 1 }));
  const disputed = play(locked, "a", verdict("yes"));
  assert.deepEqual(disputed.balances, game.balances);
  assert.equal(disputed.bets[0].status, "locked");
  const closed = play(disputed, "b", verdict("yes"));
  assert.equal(closed.bets[0].outcome, "yes");
  // The final pot including the two virtual Mz is 27, with 6 backing Yes.
  assert.deepEqual(closed.balances, { a: 95 + 18, b: 81 + 4 });
});

test("les deux voies d’annulation inversent chaque investissement, même après avoir dépensé la prime", () => {
  let game = play(newGame(), "a", { ...secret, amount: 100 });
  game = play(game, "b", stake("no", 8));
  game = play(game, "a", stake("no", 1));
  assert.equal(game.balances.a, 0);
  assert.deepEqual(refundFor(game.bets[0], "a"), { gross: 101, bonus: 1, net: 100 });
  assert.throws(() => play(game, "b", cancel));
  const saved = JSON.parse(JSON.stringify(play(game, "b", verdict("void"))));
  for (const command of [cancel, verdict("void")]) {
    const closed = play(saved, "a", command);
    assert.deepEqual(closed.balances, { a: 100, b: 100 });
    assert.deepEqual(closed.bets[0].payouts, { a: 101, b: 8 });
    assert.throws(() => play(closed, "a", cancel));
    assert.throws(() => play(closed, "b", verdict("void")));
    assert.throws(() => play(closed, "a", stake("yes", 5)));
  }
});

test("une issue sans mise réelle rembourse le duo et conserve une seule prime", () => {
  let game = play(newGame(), "b", { ...secret, amount: 3 });
  game = play(game, "a", stake("yes", 7));
  game = play(play(game, "a", verdict("no")), "b", verdict("no"));
  assert.deepEqual(game.balances, { a: 100, b: 101 });
});

test("un renvoi réseau ne rejoue ni l’achat d’ouverture, ni le bonus, ni le versement", () => {
  const start = { game: newGame(), ack: 0, pending: null, error: "" };
  const order = { seq: 1, command: secret };
  const first = applyRequest(start, order);
  assert.equal(first.game.bets.length, 1);
  assert.deepEqual(first.game.balances, { a: 100, b: 91 });
  assert.strictEqual(applyRequest(first, order), first);
  const game = play(play(first.game, "a", stake("no", 10)), "a", verdict("yes"));
  const settle = { seq: 2, command: verdict("yes") };
  const paid = applyRequest({ ...first, game }, settle);
  assert.deepEqual(paid.game.balances, { a: 90, b: 111 });
  assert.throws(() => play(paid.game, "b", cancel));
  const restored = JSON.parse(JSON.stringify(paid));
  assert.strictEqual(applyRequest(restored, order), restored);
  assert.strictEqual(applyRequest(restored, settle), restored);
  assert.deepEqual(acceptSnapshot({ ...first, pending: settle }, restored).game, paid.game);
});

test("les anciens paris restent réglables aux côtés des secrets", () => {
  let game = JSON.parse(JSON.stringify(play(newGame(), "a", offer)));
  game = play(game, "b", { ...secret, amount: 5 });
  assert.throws(() => play(game, "b", stake("no", 2, 1)));
  assert.throws(() => play(game, "b", { type: "accept", id: 2 }));
  game = play(game, "b", { type: "accept", id: 1 });
  game = play(play(game, "a", vote("yes")), "b", vote("yes"));
  assert.deepEqual(game.balances, { a: 140, b: 56 });
});

test("l’annulation après reconnexion préserve les autres paris et les primes de séance", () => {
  const created = applyRequest({ game: newGame(), ack: 0 }, { seq: 1, command: secret });
  let game = play(created.game, "a", stake("no", 15));
  game = play(game, "b", stake("yes", 3));
  game = play(game, "b", stake("no", 2));
  game = play(game, "a", { ...secret, amount: 12 });
  const otherMarket = structuredClone(game.bets[0]);
  game = advance(game, PERIOD);
  const request = { seq: 2, command: cancel };
  const first = applyRequest({ ...created, game }, request);
  assert.deepEqual(first.game.balances, { a: 94, b: 105 });
  assert.deepEqual(first.game.bets[0], otherMarket);
  const restored = JSON.parse(JSON.stringify(first));
  assert.strictEqual(applyRequest(restored, request), restored);
  assert.deepEqual(acceptSnapshot({ ...created, pending: request }, restored).game, first.game);
});

test("les paris des versions précédentes remboursent uniquement les montants réellement investis", () => {
  const saved = newGame();
  saved.nextBet = 2;
  saved.bets.push({ kind: "market", id: 1, title: secret.title, author: "a", first: null, status: "open",
    stakes: { a: { yes: 0, no: 0 }, b: { yes: 0, no: 0 } }, votes: { a: null, b: null } });
  assert.deepEqual(play(saved, "a", cancel).balances, { a: 100, b: 100 });
  const otherFirst = play(saved, "b", stake("no", 11));
  assert.deepEqual(refundFor(otherFirst.bets[0], "a"), { gross: 0, bonus: 0, net: 0 });
  assert.deepEqual(refundFor(otherFirst.bets[0], "b"), { gross: 11, bonus: 1, net: 10 });
  assert.deepEqual(play(otherFirst, "a", cancel).balances, { a: 100, b: 100 });
  const offered = play(newGame(), "a", offer);
  const active = play(offered, "b", { type: "accept", id: 1 });
  for (const old of [offered, active]) {
    const refunded = play(old, "a", cancel);
    assert.deepEqual(refunded.balances, { a: 100, b: 100 });
    assert.equal(refunded.bets[0].payouts.b, old === offered ? 0 : offer.stake);
    assert.throws(() => play(refunded, "a", cancel));
  }
});
