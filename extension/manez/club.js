"use strict";
const rules = globalThis.ManezRules;
const $ = id => document.getElementById(id);
const ideas = [
  "Un téléphone sonne", "Un alibi tombe", "Quelqu’un ment",
  "Une porte claque", "Un flashback commence", "Une lettre arrive",
  "Un verre se brise", "Une voiture démarre", "Le courant se coupe",
  "Quelqu’un s’excuse", "Une photo refait surface", "Un nom est murmuré",
  "Un train passe", "Un chien aboie", "Deux regards se croisent",
  "Une clé disparaît", "Un voisin intervient", "Un café refroidit"
];
const labels = { open: "À cocher", pending: "En attente", confirmed: "Validée" };
const votes = { yes: "Oui", no: "Non", void: "Annuler" };
const mz = amount => amount.toLocaleString("fr-FR") + " Mz";
const signedMz = amount => (amount > 0 ? "+" : "") + mz(amount);
const percent = new Intl.NumberFormat("fr-FR", { style: "percent", maximumFractionDigits: 1 });
const decimal = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const phases = {
  connecting: ["Connexion au relais", "Le jeu se connecte au relais."],
  waiting: ["En attente du partenaire", "Ton partenaire peut rejoindre la partie avec le bouton Manez de Remote Player."],
  syncing: ["La table se synchronise", "Les grilles et les soldes arrivent."],
  retrying: ["Relais indisponible", "Manez Club réessaie automatiquement. La prime est en pause."],
  incompatible: ["Versions différentes", "Rechargez la même version de Remote Player sur les deux ordinateurs pour reprendre la table."],
  online: ["À deux à la table", "Votre partie et vos soldes sont enregistrés pour le prochain épisode."]
};

let table = null;
let tab = "bingo";
let panelPort = null;
let ownBoard = true;
let busy = false;
let polling = false;
let actionVersion = 0;
let sampledAt = performance.now();
let lastReceipt = "";
let formBoard = 0;
let choosingCell = false;
let editTarget = null;
let order = null;
let cancelId = null;
const rendered = new Map();
const emptyGame = rules.newGame();
const side = () => table?.side || "a";
const game = () => table?.game || emptyGame;
const playable = () => !busy && Boolean(table?.game) && !table.pending && ["online", "local"].includes(table.phase);

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== null && text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(text, className, handler, enabled = true) {
  const node = element("button", text, className);
  node.type = "button";
  node.disabled = !enabled;
  node.addEventListener("click", handler);
  return node;
}
function pressed(id, value) { $(id).setAttribute("aria-pressed", String(value)); }
function changed(key, value) {
  const signature = JSON.stringify(value);
  if (rendered.get(key) === signature) return false;
  rendered.set(key, signature);
  return true;
}
function tell(message, error = false) {
  const target = error && document.querySelector("dialog[open] .form-error") || $("feedback");
  target.textContent = message;
  target.classList.toggle("error", error);
  target.hidden = !message;
}
function badge(id, count) {
  $(id).hidden = count === 0;
  $(id).textContent = String(count);
}
function openDialog(id) {
  const modal = $(id);
  const warning = modal.querySelector(".form-error");
  if (warning) warning.hidden = true;
  modal.showModal();
}

async function call(op, fields = {}) {
  const reply = await chrome.runtime.sendMessage({ op, ...fields });
  if (!reply?.ok) throw new Error(reply?.error || "Impossible de joindre Manez Club.");
  return reply.value;
}
function receive(value) {
  const sameRoom = value.room === table?.room && value.side === table?.side;
  if (!sameRoom) {
    ownBoard = true;
    choosingCell = false;
    lastReceipt = "";
    $("feedback").hidden = true;
    $("bet-history").open = false;
    document.querySelector("dialog[open]")?.close();
  }
  const confirmed = sameRoom && table?.pending && !value.pending;
  table = value;
  sampledAt = performance.now();
  if (table?.error) {
    const receipt = table.room + "/" + table.receipt;
    if (lastReceipt !== receipt) tell(table.error, true);
    lastReceipt = receipt;
  } else if (confirmed) tell("Action enregistrée pour votre duo.");
}

async function submit(command) {
  if (!playable()) return false;
  const player = side();
  const before = game();
  actionVersion++;
  busy = true;
  render();
  try {
    receive(await call("play", { room: table.room, side: player, command }));
    let message = {
      board: "Ta grille est prête.", claim: "Case envoyée à ton partenaire.",
      review: command.approve ? "Case validée." : "Case refusée. Elle pourra être recochée.",
      proposeEdit: "Modification envoyée à ton partenaire.",
      reviewEdit: command.approve ? "Modification acceptée. La nouvelle scène est à cocher." : "Modification refusée. La case garde son texte.",
      newMarket: "Pari créé. Ta mise d’ouverture est placée sur Oui.", stake: "Mise enregistrée sur " + votes[command.outcome] + ".",
      cancelBet: "Pari annulé. Les portefeuilles ont été remboursés.",
      marketVote: "Verdict enregistré.", withdrawMarket: "Secret retiré.",
      accept: "Pari accepté. Les deux mises sont en jeu.",
      dismiss: "Proposition close. La mise a été rendue.", vote: "Verdict enregistré."
    }[command.type];
    if (table?.pending) message = command.type === "proposeEdit" ? "Proposition envoyée. Ton partenaire devra la valider." : "Action envoyée. Confirmation en cours…";
    else if (command.type === "review") {
      const owner = rules.other(player);
      const earned = game().balances[owner] - before.balances[owner];
      if (earned > 0) message += " Ton partenaire gagne " + mz(earned) + ".";
    } else if (command.type === "stake") {
      const wasEmpty = !before.bets.find(bet => bet.id === command.id)?.first;
      if (wasEmpty && game().bets.find(bet => bet.id === command.id)?.first === player) {
        message += " Première mise, " + signedMz(rules.FIRST_STAKE_BONUS) + " crédité.";
      }
    }
    tell(message);
    return true;
  } catch (error) {
    tell(error.message, true);
    return false;
  } finally { busy = false; render(); }
}

function clock() {
  const data = game();
  let elapsed = data.elapsed;
  if (table) {
    elapsed = table.elapsed;
    if (["online", "local"].includes(table.phase)) elapsed += performance.now() - sampledAt;
  }
  elapsed = Math.max(0, Math.min(rules.PERIOD, elapsed));
  const seconds = Math.ceil((rules.PERIOD - elapsed) / 1000);
  $("countdown").textContent = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  $("progress").value = elapsed;
  const amount = rules.grant(data.period);
  $("grant").textContent = signedMz(amount);
  $("rate").textContent = "Cours ×" + (amount / 5).toLocaleString("fr-FR", { minimumFractionDigits: 2 });
}

function account() {
  const local = table?.phase === "local";
  const data = game();
  $("balance").textContent = table?.game ? data.balances[side()].toLocaleString("fr-FR") : "—";
  $("wallet-title").textContent = local ? "Portefeuille du joueur " + (side() === "a" ? "1" : "2") : "Ton portefeuille";
  $("period-label").textContent = local ? "Toutes les 5 min de jeu" : "Toutes les 5 min à deux";
  $("local-tools").hidden = !local;
  $("live-note").hidden = local || !table;
  $("mode-label").textContent = local ? "Partie locale" : table ? phases[table.phase][0] : "Ouverture…";
  $("mode-label").closest(".session-box").classList.toggle("online", table?.phase === "online");
  if (table && !local) $("live-note").textContent = table.pending ? "Ton action attend la confirmation du duo." : phases[table.phase][1];
  for (const player of ["a", "b"]) {
    pressed("role-" + player, side() === player);
    $("role-" + player).disabled = busy;
  }
  const ledger = table?.game ? data.ledger[side()] : [];
  if (changed("ledger", ledger)) {
    $("ledger").replaceChildren(...ledger.map(entry => {
      const row = element("li", null, "ledger-row");
      row.append(element("span", entry.label), element("strong", signedMz(entry.amount)));
      return row;
    }));
  }
  clock();
}

function reviews() {
  const owner = rules.other(side());
  const board = game().boards[owner];
  const waiting = (board?.cells || []).map((cell, index) => ({ ...cell, index })).filter(cell => cell.proposedLabel || cell.status === "pending");
  badge("bingo-badge", waiting.length);
  if (!changed("reviews", [owner, board?.id, waiting, playable(), table?.cellEdits])) return;
  $("reviews").replaceChildren(...waiting.map(cell => {
    const item = element("div", null, "review");
    const controls = element("div", null, "controls");
    const type = cell.proposedLabel ? "reviewEdit" : "review";
    const review = approve => submit({ type, owner, board: board.id, cell: cell.index, attempt: cell.attempt, approve });
    if (cell.proposedLabel) {
      item.append(element("small", "Modification de la case " + (cell.index + 1)),
        element("p", "Texte actuel · " + cell.label, "review-current"), element("strong", "Proposition · " + cell.proposedLabel));
      if (cell.status !== "open") item.append(element("p", "Si tu acceptes, ton partenaire devra recocher cette case.", "hint"));
    } else item.append(element("small", "Ton partenaire a coché"), element("strong", cell.label));
    const enabled = playable() && (!cell.proposedLabel || table.cellEdits === true);
    controls.append(button(cell.proposedLabel ? "Accepter la modification" : "Valider", "primary", () => review(true), enabled),
      button("Refuser", "minor", () => review(false), enabled));
    item.append(controls);
    return item;
  }));
}

function bingo() {
  const owner = ownBoard ? side() : rules.other(side());
  const board = game().boards[owner];
  pressed("mine", ownBoard);
  pressed("theirs", !ownBoard);
  const editing = choosingCell && ownBoard && Boolean(board) && table?.cellEdits === true;
  $("edit-cell").hidden = $("new-board").hidden = !ownBoard || !board;
  $("edit-cell").disabled = !playable() || !table?.cellEdits || (!editing && board?.cells.every(cell => cell.proposedLabel));
  pressed("edit-cell", editing);
  const olderVersion = ownBoard && board && playable() && !table.cellEdits;
  $("edit-prompt").hidden = !editing && !olderVersion;
  if (changed("edit-prompt", Boolean(olderVersion))) {
    $("edit-prompt").textContent = olderVersion ? "Pour modifier une case, rechargez Remote Player 1.3.0 sur les deux ordinateurs." : "Choisis la case à modifier.";
  }
  $("new-board").disabled = !playable();
  $("first-board").hidden = !ownBoard;
  $("first-board").disabled = !playable();
  $("empty-grid").hidden = Boolean(board);
  $("empty-grid-text").textContent = ownBoard ? "Quelles scènes attends-tu dans cet épisode ?" : "Ton partenaire prépare encore sa grille.";
  $("grid").hidden = $("board-key").hidden = !board;
  const wins = rules.completed(board);
  $("wins").hidden = !wins.length;
  $("wins").textContent = wins.map(i => rules.lineNames[i]).join(" · ") + " (" + signedMz(wins.length * rules.LINE_REWARD) + ")";
  if (!changed("grid", [owner, ownBoard, editing, board, playable()])) return;
  const winning = new Set(wins.flatMap(i => rules.lines[i]));
  $("grid").replaceChildren(...(board?.cells || []).map((cell, index) => {
    const target = { owner, board: board.id, cell: index, attempt: cell.attempt };
    const activate = editing ? () => openCellEdit(target, cell) : () => submit({ type: "claim", ...target });
    const enabled = ownBoard && !cell.proposedLabel && (editing || cell.status === "open") && playable();
    const node = button("", "tile " + cell.status + (winning.has(index) ? " win" : ""), activate, enabled);
    const description = editing ? "Modifier la case " + (index + 1) + " · " + cell.label : cell.label + " · " + labels[cell.status];
    node.setAttribute("aria-label", description + (cell.proposedLabel ? " · Modification en attente · " + cell.proposedLabel : ""));
    node.title = node.getAttribute("aria-label");
    const mark = element("span", null, "tile-mark " + cell.status);
    mark.setAttribute("aria-hidden", "true");
    node.append(mark, element("span", cell.label));
    if (cell.proposedLabel) node.append(element("small", "Modification en attente · " + cell.proposedLabel));
    return node;
  }));
}

function cancellationLabel(bet) {
  if (!bet.cancelledBy) return "Annulé à deux";
  return bet.cancelledBy === side() ? "Annulé par toi" : "Annulé par ton partenaire";
}

function legacyBetCard(bet) {
  const own = bet.author === side();
  const card = element("article", null, "bet-card" + (rules.liveBet(bet) ? "" : " closed"));
  const meta = element("div", null, "bet-meta");
  const titles = {
    offered: own ? "Ta proposition" : "À toi de répondre", active: "Pari en jeu",
    settled: bet.winner === side() ? "Pari gagné" : "Pari perdu",
    void: cancellationLabel(bet), withdrawn: "Proposition retirée", declined: "Proposition refusée"
  };
  meta.append(element("span", titles[bet.status] + " · Mise fixe"), element("b", mz(bet.stake) + " chacun"));
  card.append(meta, element("h3", bet.title));
  const controls = element("div", null, "controls");
  const act = (label, type, style, allowed = true) => button(label, style, () => submit({ type, id: bet.id }), playable() && allowed);
  if (bet.status === "offered") {
    if (!own) controls.append(act("Accepter de miser " + mz(bet.stake), "accept", "primary", game().balances[side()] >= bet.stake),
      act("Refuser", "dismiss", "minor"));
    card.append(element("p", own ? "Tu mises sur « oui ». Ton partenaire peut miser sur « non »."
      : game().balances[side()] < bet.stake ? "Ton solde ne couvre pas cette mise." : "Tu prends le côté « non » si tu acceptes."));
  } else if (bet.status === "active") {
    const mine = bet.votes[side()], theirs = bet.votes[rules.other(side())];
    card.append(element("p", "Tu as misé sur « " + (own ? "oui" : "non") + " ». La scène a-t-elle eu lieu ?"));
    for (const [value, label] of Object.entries(votes)) {
      const control = button(label, "minor", () => submit({ type: "vote", id: bet.id, vote: value }), playable());
      control.setAttribute("aria-pressed", String(mine === value));
      controls.append(control);
    }
    let verdict = "Deux verdicts identiques libèrent les mises.";
    if (mine && theirs && mine !== theirs) verdict = "Vos verdicts diffèrent. Vous pouvez changer votre choix ou annuler à deux.";
    else if (mine) verdict = "Ton verdict est enregistré. Ton partenaire doit aussi se prononcer.";
    else if (theirs) verdict = "Ton partenaire a choisi « " + votes[theirs] + " ». À toi de te prononcer.";
    card.append(element("p", verdict));
  } else if (bet.status === "settled") {
    card.append(element("p", (bet.winner === side() ? "Tu remportes " : "Ton partenaire remporte ") + mz(bet.stake * 2) + ", mises comprises."));
  } else card.append(element("p", "Les mises réservées ont été rendues."));
  if (controls.childElementCount) card.append(controls);
  return card;
}

function verdictControls(market) {
  const section = element("details", null, "verdict");
  section.id = ["verdict", table?.room || "local", side(), market.id].join("-");
  section.dataset.status = market.status;
  const previous = $(section.id);
  section.open = previous?.dataset.status === market.status ? previous.open : market.status === "locked";
  section.append(element("summary", market.status === "locked" ? "Verdict à confirmer" : "Donner le verdict"));
  const mine = market.votes[side()], theirs = market.votes[rules.other(side())];
  let hint = "Le premier verdict ferme les mises. Deux réponses identiques règlent le secret.";
  if (mine && theirs && mine !== theirs) hint = "Vos verdicts diffèrent. Vous pouvez les modifier ou annuler à deux.";
  else if (theirs) hint = "Ton partenaire a choisi « " + votes[theirs] + " ». Quel est ton verdict ?";
  else if (mine) hint = "Ton verdict est « " + votes[mine] + " ». Ton partenaire doit aussi confirmer.";
  section.append(element("p", hint));
  const controls = element("div", null, "controls");
  for (const [value, label] of Object.entries(votes)) {
    const text = value === "void" ? "Annuler à deux" : "Résultat " + label;
    const choose = () => submit({ type: "marketVote", id: market.id, vote: value });
    const node = button(text, "minor", choose, playable());
    node.setAttribute("aria-pressed", String(mine === value));
    controls.append(node);
  }
  section.append(controls);
  return section;
}

function marketCard(market) {
  const player = side();
  const card = element("article", null, "bet-card market" + (rules.liveBet(market) ? "" : " closed"));
  const state = { open: "Mises ouvertes", locked: "Mises closes", settled: "Résultat · " + votes[market.outcome], void: cancellationLabel(market), withdrawn: "Secret retiré" };
  const book = rules.marketQuote(market, "yes");
  const meta = element("div", null, "bet-meta");
  meta.append(element("span", state[market.status]), element("b", mz(book.pot) + " misés"));
  card.append(meta, element("h3", market.title));
  if (market.status === "withdrawn") return card;
  if (market.status === "void") {
    const { gross, bonus } = rules.refundFor(market, player);
    card.append(element("p", "Tes mises remboursées · " + mz(gross) + (bonus ? ". Prime reprise · " + mz(bonus) : "") + "."));
    return card;
  }
  const sides = element("div", null, "market-sides");
  for (const outcome of ["yes", "no"]) {
    const quote = rules.marketQuote(market, outcome);
    const label = votes[outcome];
    const canStake = market.status === "open" && playable() && game().balances[player] > 0;
    const node = button("", "market-side " + outcome, () => openOrder(market, outcome), canStake);
    node.setAttribute("aria-label", (market.status === "open" ? "Miser sur " : "Cote ") + label + " · " + percent.format(quote.chance));
    node.append(element("b", label + " " + percent.format(quote.chance)), element("small", mz(quote.backed) + " · cote ×" + decimal.format(quote.odds)));
    sides.append(node);
  }
  const split = element("progress", null, "split");
  split.max = 1;
  split.value = book.chance;
  split.setAttribute("aria-label", "Probabilité de Oui d’après les mises");
  card.append(sides, split);
  if (!market.first) {
    card.append(element("p", "Première mise disponible · " + signedMz(rules.FIRST_STAKE_BONUS) + "."));
    return card;
  }
  const position = market.stakes[player];
  card.append(element("p", "Tes mises · Oui " + mz(position.yes) + " / Non " + mz(position.no), "position"));
  const first = market.openingStake ? "Ouverture sur Oui · " + mz(market.openingStake) + ". Prime " : "Première mise · ";
  card.append(element("p", first + signedMz(rules.FIRST_STAKE_BONUS) + (market.first === player ? " pour toi." : " pour ton partenaire.")));
  if (market.status === "settled") {
    const paid = market.payouts?.[player] ?? rules.marketPayout(market, player, market.outcome);
    const net = paid - rules.invested(market, player) + (market.first === player ? rules.FIRST_STAKE_BONUS : 0);
    card.append(element("p", "Tu reçois " + mz(paid) + ". Bilan du secret " + signedMz(net) + ".", "result"));
  } else card.append(verdictControls(market));
  return card;
}

function openOrder(market, outcome) {
  order = { id: market.id, outcome };
  rendered.delete("order");
  $("stake-title").textContent = "Miser sur " + votes[outcome];
  $("stake-secret").textContent = market.title;
  $("stake").value = Math.min(10, game().balances[side()]);
  openDialog("stake-dialog");
  updateOrder();
}

function updateOrder() {
  if (!$("stake-dialog").open || !order) return;
  const market = game().bets.find(item => item.id === order.id);
  const amount = $("stake").valueAsNumber;
  const balance = game().balances[side()];
  if (!changed("order", [order, market, amount, balance, playable()])) return;
  const open = market?.status === "open";
  const valid = open && Number.isSafeInteger(amount) && amount > 0 && amount <= balance;
  $("stake").max = String(balance);
  $("stake-hint").textContent = mz(balance) + " disponibles.";
  $("stake-submit").disabled = !valid || !playable();
  $("stake-bonus").hidden = !valid || Boolean(market.first);
  if (!valid) {
    $("stake-quote").textContent = open ? "Saisis une mise entière dans la limite de ton solde." : "Les mises sont closes pour ce secret.";
    $("stake-return").textContent = "";
    return;
  }
  const { outcome } = order;
  const quote = rules.marketQuote(market, outcome, amount);
  $("stake-quote").textContent = "Après ta mise · " + votes[outcome] + " " + percent.format(quote.chance) + " · cote ×" + decimal.format(quote.odds);
  const payout = rules.marketPayout(market, side(), outcome, amount);
  $("stake-return").textContent = "Si " + votes[outcome] + " gagne, versement estimé de " + mz(payout) + " pour ta position, mises comprises.";
}

function updateOpening() {
  if (!$("bet-dialog").open) return;
  const input = $("opening-amount");
  const amount = input.valueAsNumber;
  const balance = game().balances[side()];
  if (!changed("opening", [amount, balance, playable()])) return;
  input.max = String(Math.min(balance, Number.MAX_SAFE_INTEGER - 2));
  const valid = Number.isSafeInteger(amount) && amount >= rules.MIN_OPENING_STAKE && amount <= Number(input.max);
  $("opening-submit").disabled = !playable() || !valid;
  $("opening-hint").textContent = mz(balance) + " disponibles · ouverture dès " + mz(rules.MIN_OPENING_STAKE) + ".";
  if (!valid) {
    $("opening-purchase").textContent = balance < rules.MIN_OPENING_STAKE ? "Ton solde est insuffisant pour ouvrir un pari." : "Choisis une mise entière dans la limite de ton solde.";
    $("opening-balance").textContent = "";
    return;
  }
  const quote = rules.marketQuote(null, "yes", amount);
  $("opening-purchase").textContent = "Achat sur Oui de " + mz(amount) + " · " + percent.format(quote.chance) + " (×" + decimal.format(quote.odds) + ").";
  $("opening-balance").textContent = "Avec la prime de " + signedMz(rules.FIRST_STAKE_BONUS) + ", ton solde passera à " + mz(balance - amount + rules.FIRST_STAKE_BONUS) + ".";
}

function openCancellation(bet) {
  cancelId = bet.id;
  $("cancel-secret").textContent = bet.title;
  openDialog("cancel-dialog");
  updateCancellation();
}

function updateCancellation() {
  if (!$("cancel-dialog").open) return;
  const bet = game().bets.find(item => item.id === cancelId);
  if (!changed("cancel", [bet, side(), playable()])) return;
  const live = bet && rules.liveBet(bet) && bet.author === side();
  $("cancel-submit").disabled = !live || !playable();
  if (!live) {
    $("cancel-detail").textContent = "Ce pari est déjà clos.";
    $("cancel-own").textContent = $("cancel-other").textContent = "—";
    $("cancel-bonus").hidden = true;
    return;
  }
  const own = rules.refundFor(bet, side());
  const peer = rules.refundFor(bet, rules.other(side()));
  $("cancel-detail").textContent = bet.openingStake
    ? "Toutes les mises seront remboursées, dont les " + mz(bet.openingStake) + " de ton achat initial sur Oui."
    : "Toutes les mises de ce pari seront remboursées.";
  $("cancel-own").textContent = signedMz(own.net);
  $("cancel-other").textContent = signedMz(peer.net);
  $("cancel-bonus").hidden = !own.bonus && !peer.bonus;
  $("cancel-bonus").textContent = "La prime de " + mz(rules.FIRST_STAKE_BONUS) + " est déduite " + (own.bonus ? "de ton remboursement." : "du remboursement de ton partenaire.");
}

function render() {
  account();
  reviews();
  $("bingo").hidden = tab !== "bingo";
  $("bets").hidden = tab !== "bets";
  pressed("tab-bingo", tab === "bingo");
  pressed("tab-bets", tab === "bets");
  const data = game();
  badge("bet-badge", data.bets.filter(bet => (bet.status === "offered" && bet.author !== side()) || (["locked", "active"].includes(bet.status) && !bet.votes[side()])).length);
  if (tab === "bingo") bingo();
  else {
    $("new-bet").disabled = !playable();
    if (changed("bets", [table?.room, side(), data.bets, data.balances[side()], playable()])) {
      const current = [], past = [];
      for (const bet of data.bets) {
        const card = bet.kind === "market" ? marketCard(bet) : legacyBetCard(bet);
        if (!rules.liveBet(bet)) {
          past.push(card);
          continue;
        }
        if (bet.author === side()) {
          card.append(button("Annuler le pari", "underlink cancel-bet", () => openCancellation(bet), playable()));
        }
        current.push(card);
      }
      if (!current.length) current.push(element("p", "Aucun pari en cours.", "empty"));
      $("bet-list").replaceChildren(...current);
      $("past-bets").replaceChildren(...past);
      $("bet-history").hidden = past.length === 0;
      $("bet-history-count").textContent = String(past.length);
    }
  }
  updateOrder();
  updateOpening();
  updateCancellation();
  updateCellEdit();
}

function openCellEdit(target, cell) {
  editTarget = target;
  choosingCell = false;
  bingo();
  $("edit-title").textContent = "Modifier la case " + (target.cell + 1);
  $("edit-label").value = cell.label;
  openDialog("edit-dialog");
  updateCellEdit();
  $("edit-label").focus();
  $("edit-label").select();
}

function updateCellEdit() {
  if (!$("edit-dialog").open || !editTarget) return;
  const board = game().boards[editTarget.owner];
  const cell = board?.cells[editTarget.cell];
  const current = board?.id === editTarget.board && cell?.attempt === editTarget.attempt && !cell.proposedLabel;
  const text = $("edit-label").value.trim();
  $("edit-submit").disabled = !current || !playable() || !table?.cellEdits || !text || text === cell.label;
  if (!current) $("edit-hint").textContent = "Cette case a changé. Rouvre-la pour proposer une modification.";
  else $("edit-hint").textContent = cell.status === "open" ? "Ton partenaire pourra accepter ou refuser le nouveau texte."
    : "Si ton partenaire accepte, tu devras recocher cette case. Tu gardes tes Mz déjà gagnés.";
}

$("edit-cell").onclick = () => { choosingCell = !choosingCell; bingo(); };
$("edit-label").oninput = updateCellEdit;
$("edit-dialog").onclose = () => {
  editTarget = null;
  if (document.activeElement === document.body && tab === "bingo" && !$("edit-cell").hidden) $("edit-cell").focus();
};
$("edit-form").onsubmit = async event => {
  event.preventDefault();
  if (editTarget && await submit({ type: "proposeEdit", ...editTarget, label: $("edit-label").value })) $("edit-dialog").close();
};

function openBoard() {
  choosingCell = false;
  bingo();
  formBoard = game().boards[side()]?.id || 0;
  $("board-title").textContent = formBoard ? "Nouvelle grille" : "Créer ma grille";
  $("board-save").textContent = formBoard ? "Remplacer ma grille" : "Créer ma grille";
  $("board-hint").textContent = formBoard ? "La nouvelle grille remplace tes neuf cases et leurs demandes en cours. Tu gardes tes gains." : "Choisis neuf scènes que tu penses voir dans l’épisode.";
  $("fields").replaceChildren(...ideas.slice(0, 9).map((idea, i) => {
    const label = element("label");
    const input = element("input");
    input.required = true;
    input.maxLength = 60;
    input.placeholder = idea;
    input.setAttribute("aria-label", "Case " + (i + 1));
    label.append(element("span", String(i + 1)), input);
    return label;
  }));
  openDialog("board-dialog");
}
$("new-board").onclick = $("first-board").onclick = openBoard;
$("suggest").onclick = () => {
  const pool = ideas.slice();
  for (const input of $("fields").querySelectorAll("input")) {
    input.value = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
  }
};
$("board-form").onsubmit = async event => {
  event.preventDefault();
  const values = Array.from($("fields").querySelectorAll("input"), input => input.value);
  if (await submit({ type: "board", previous: formBoard, labels: values })) $("board-dialog").close();
};
$("new-bet").onclick = () => {
  $("bet-form").reset();
  const input = $("opening-amount");
  input.min = String(rules.MIN_OPENING_STAKE);
  input.value = Math.max(rules.MIN_OPENING_STAKE, Math.min(rules.DEFAULT_OPENING_STAKE, game().balances[side()]));
  openDialog("bet-dialog");
  updateOpening();
};
$("opening-amount").oninput = updateOpening;
$("bet-form").onsubmit = async event => {
  event.preventDefault();
  if (await submit({ type: "newMarket", title: $("prediction").value, amount: $("opening-amount").valueAsNumber })) $("bet-dialog").close();
};
$("cancel-form").onsubmit = async event => {
  event.preventDefault();
  if (await submit({ type: "cancelBet", id: cancelId })) $("cancel-dialog").close();
};
$("stake").oninput = updateOrder;
$("stake-dialog").onclose = () => { order = null; };
$("stake-form").onsubmit = async event => {
  event.preventDefault();
  if (order && await submit({ type: "stake", id: order.id, outcome: order.outcome, amount: $("stake").valueAsNumber })) $("stake-dialog").close();
};
for (const node of document.querySelectorAll("[data-close]")) node.onclick = () => node.closest("dialog").close();
for (const player of ["a", "b"]) $("role-" + player).onclick = async () => {
  if (busy || table?.phase !== "local" || player === side()) return;
  actionVersion++;
  busy = true;
  render();
  try {
    receive(await call("role", { room: table.room, side: side(), player }));
    tell("");
  } catch (error) { tell(error.message, true); }
  finally { busy = false; render(); }
};
for (const page of ["bingo", "bets"]) $("tab-" + page).onclick = () => {
  choosingCell = false;
  tab = page;
  tell("");
  render();
  chrome.storage.local.set({ "manez:view": tab }).catch(error => tell(error.message, true));
};
$("mine").onclick = () => { ownBoard = true; render(); };
$("theirs").onclick = () => { ownBoard = false; choosingCell = false; render(); };

async function update() {
  if (document.hidden || busy || polling) return;
  polling = true;
  const version = actionVersion;
  try {
    const opening = !panelPort;
    if (opening) {
      panelPort = chrome.runtime.connect({ name: "manez-panel" });
      panelPort.onDisconnect.addListener(() => { panelPort = null; });
    }
    const value = await call(opening ? "open" : "status");
    if (actionVersion === version) receive(value);
  } catch (error) { tell(error.message, true); }
  finally { polling = false; render(); }
}
window.addEventListener("pagehide", () => { panelPort?.disconnect(); panelPort = null; });
document.addEventListener("visibilitychange", () => { if (!document.hidden) update(); });
async function openClub() {
  const layout = document.querySelector("main");
  layout.hidden = true;
  try {
    const saved = await chrome.storage.local.get("manez:view");
    if (saved["manez:view"] === "bets") tab = "bets";
    await update();
  } catch (error) { tell(error.message, true); }
  layout.hidden = false;
  setInterval(update, 1000);
}
openClub();
