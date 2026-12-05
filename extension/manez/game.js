// A classic script so that the same rules run in the extension and the offline preview.
(() => {
  "use strict";
  const PERIOD = 5 * 60_000;
  const LINE_REWARD = 25;
  const FIRST_STAKE_BONUS = 1;
  const MIN_OPENING_STAKE = FIRST_STAKE_BONUS + 1;
  const DEFAULT_OPENING_STAKE = 10;
  const grants = [5, 6, 4, 7, 5, 4, 6];
  const lines = [
    [0, 1, 2], [3, 4, 5], [6, 7, 8],
    [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]
  ];
  const lineNames = ["Ligne 1", "Ligne 2", "Ligne 3", "Colonne 1", "Colonne 2", "Colonne 3", "Diagonale ↘", "Diagonale ↙"];
  const other = side => side === "a" ? "b" : "a";
  const labelKey = label => label.toLocaleLowerCase("fr");
  const grant = period => grants[period % grants.length];
  const completed = board => board ? lines.flatMap((cells, i) => cells.every(n => board.cells[n].status === "confirmed") ? [i] : []) : [];
  const liveBet = bet => ["offered", "active", "open", "locked"].includes(bet.status);

  function requireRule(condition, message) {
    if (!condition) throw new Error(message);
  }

  function phrase(value, max) {
    requireRule(typeof value === "string" && value.trim().length > 0 && value.trim().length <= max, "Vérifie le texte et sa longueur.");
    return value.trim();
  }

  function newGame() {
    return {
      revision: 0, period: 0, elapsed: 0, nextBet: 1,
      balances: { a: 100, b: 100 }, boards: { a: null, b: null }, bets: [],
      ledger: { a: [{ amount: 100, label: "Solde de départ" }], b: [{ amount: 100, label: "Solde de départ" }] }
    };
  }

  function credit(game, side, amount, label) {
    const balance = game.balances[side] + amount;
    requireRule(Number.isSafeInteger(balance) && balance >= 0, "Ton solde disponible ne couvre pas cette mise.");
    game.balances[side] = balance;
    game.ledger[side].unshift({ amount, label });
    game.ledger[side].length = Math.min(12, game.ledger[side].length);
  }

  // The caller supplies only measured time together, never a wall-clock catch-up.
  function advance(game, delta) {
    requireRule(Number.isFinite(delta) && delta >= 0 && delta <= PERIOD, "Durée de séance invalide.");
    const next = structuredClone(game);
    next.elapsed += Math.floor(delta);
    if (next.elapsed >= PERIOD) {
      const amount = grant(next.period);
      for (const side of ["a", "b"]) credit(next, side, amount, "Prime de séance");
      next.elapsed -= PERIOD;
      next.period++;
    }
    next.revision++;
    return next;
  }

  function makeBoard(game, side, action) {
    const previous = game.boards[side]?.id || 0;
    requireRule(action.previous === previous, "Ta grille a changé. Rouvre sa création.");
    requireRule(Array.isArray(action.labels) && action.labels.length === 9, "Il faut neuf scènes pour créer ta grille.");
    const labels = Array.from(action.labels, value => phrase(value, 60));
    requireRule(new Set(labels.map(labelKey)).size === 9, "Choisis neuf scènes différentes.");
    game.boards[side] = { id: previous + 1, cells: labels.map(label => ({ label, status: "open", attempt: 0 })) };
  }

  function locateCell(game, owner, action) {
    const board = game.boards[owner];
    requireRule(board && board.id === action.board && action.owner === owner, "Cette action appartient à une autre grille.");
    requireRule(Number.isInteger(action.cell) && action.cell >= 0 && action.cell < 9, "Case inconnue.");
    const cell = board.cells[action.cell];
    requireRule(cell.attempt === action.attempt, "Cette demande a déjà changé.");
    // Older boards paid every completed line before any cell could be reopened.
    board.rewardedLines ??= completed(board);
    return { board, cell };
  }

  function markCell(game, side, action) {
    const owner = action.type === "claim" ? side : other(side);
    const { board, cell } = locateCell(game, owner, action);
    requireRule(!cell.proposedLabel, "La modification de cette case attend une réponse.");
    if (action.type === "claim") {
      requireRule(cell.status === "open", "Cette case a déjà été cochée.");
      cell.status = "pending";
      cell.attempt++;
      return;
    }
    requireRule(cell.status === "pending" && typeof action.approve === "boolean", "Cette case n’attend plus de validation.");
    cell.status = action.approve ? "confirmed" : "open";
    const won = completed(board).filter(i => !board.rewardedLines.includes(i));
    if (won.length) {
      board.rewardedLines.push(...won);
      credit(game, owner, won.length * LINE_REWARD, won.map(i => lineNames[i]).join(" + "));
    }
  }

  function editCell(game, side, action) {
    const proposing = action.type === "proposeEdit";
    const { board, cell } = locateCell(game, proposing ? side : other(side), action);
    if (proposing) {
      requireRule(!cell.proposedLabel, "Cette case a déjà une modification en attente.");
      const label = phrase(action.label, 60);
      requireRule(label !== cell.label, "Le texte de la case est déjà identique.");
      const key = labelKey(label);
      const duplicate = board.cells.some(candidate => candidate !== cell && (
        labelKey(candidate.label) === key || (candidate.proposedLabel && labelKey(candidate.proposedLabel) === key)
      ));
      requireRule(!duplicate, "Cette scène figure déjà sur ta grille ou dans une proposition en attente.");
      cell.proposedLabel = label;
      cell.attempt++;
      return;
    }
    requireRule(cell.proposedLabel && typeof action.approve === "boolean", "Cette modification n’attend plus de réponse.");
    if (action.approve) {
      cell.label = cell.proposedLabel;
      cell.status = "open";
    }
    delete cell.proposedLabel;
  }

  function checkRoom(game) {
    requireRule(game.bets.filter(liveBet).length < 12, "Terminez un des douze secrets ou paris en cours pour en ouvrir un autre.");
  }

  function trimHistory(game, closed) {
    const previous = game.bets.filter(bet => bet !== closed && !liveBet(bet)).slice(0, 9);
    game.bets = [...game.bets.filter(liveBet), closed, ...previous];
  }

  function createMarket(game, side, action) {
    const title = phrase(action.title, 120);
    requireRule(Number.isSafeInteger(action.amount) && action.amount >= MIN_OPENING_STAKE,
      "Choisis une mise d’ouverture d’au moins " + MIN_OPENING_STAKE + " Mz sur Oui.");
    checkRoom(game);
    const market = {
      kind: "market", id: game.nextBet, title, author: side, first: null, openingStake: action.amount, status: "open",
      stakes: { a: { yes: 0, no: 0 }, b: { yes: 0, no: 0 } }, votes: { a: null, b: null }
    };
    placeStake(game, side, market, "yes", action.amount);
    game.nextBet++;
    game.bets.unshift(market);
  }

  const invested = (market, player) => market.stakes[player].yes + market.stakes[player].no;

  // One virtual Mz on each outcome gives an empty market a 50/50 quote.
  // Extra is a prospective stake. A null market previews the opening purchase.
  function marketQuote(market, outcome, extra = 0) {
    const backed = (market ? market.stakes.a[outcome] + market.stakes.b[outcome] : 0) + extra;
    const pot = (market ? invested(market, "a") + invested(market, "b") : 0) + extra;
    const chance = (backed + 1) / (pot + 2);
    return { backed, pot, chance, odds: 1 / chance };
  }

  function marketPayout(market, player, outcome, extra = 0) {
    const stake = invested(market, player) + extra;
    if (outcome === "void" || invested(market, other(player)) === 0) return stake;
    const { backed, pot } = marketQuote(market, outcome, extra);
    if (backed === 0) return stake;
    const winningStake = market.stakes[player][outcome] + extra;
    // Keep transfers in whole Mz and avoid floating-point rounding in the ledger.
    return Number(BigInt(winningStake) * BigInt(pot + 2) / BigInt(backed + 1));
  }

  function placeStake(game, side, market, outcome, amount) {
    requireRule(market.status === "open", "Les mises sont closes pour ce secret.");
    requireRule(outcome === "yes" || outcome === "no", "Choisis Oui ou Non.");
    requireRule(Number.isSafeInteger(amount) && amount > 0, "La mise doit être un nombre entier positif de Mz.");
    const { pot } = marketQuote(market, outcome);
    requireRule(amount <= Number.MAX_SAFE_INTEGER - 2 - pot, "Cette mise dépasse la capacité du marché.");
    const label = market.openingStake && !market.first ? "Ouverture sur Oui" : "Mise sur " + (outcome === "yes" ? "Oui" : "Non");
    credit(game, side, -amount, label + " · " + market.title);
    market.stakes[side][outcome] += amount;
    if (market.first === null) {
      market.first = side;
      credit(game, side, FIRST_STAKE_BONUS, "Première mise · " + market.title);
    }
  }

  function refundFor(bet, player) {
    let gross;
    if (bet.kind === "market") {
      // The opening purchase is already in the creator's Yes position.
      gross = invested(bet, player);
    } else {
      const funded = bet.author === player || bet.status === "active" || bet.status === "void";
      gross = bet.payouts?.[player] ?? (funded ? bet.stake : 0);
    }
    const bonus = bet.first === player ? FIRST_STAKE_BONUS : 0;
    return { gross, bonus, net: gross - bonus };
  }

  function refundBet(game, bet) {
    const payouts = {};
    for (const player of ["a", "b"]) {
      const { gross, bonus, net } = refundFor(bet, player);
      payouts[player] = gross;
      if (gross) {
        const label = bonus ? "Mises remboursées, prime déduite" : "Mises remboursées";
        credit(game, player, net, label + " · " + bet.title);
      }
    }
    bet.payouts = payouts;
    bet.outcome = "void";
    bet.status = "void";
  }

  function cancelBet(game, side, id) {
    const bet = game.bets.find(item => item.id === id);
    requireRule(bet && liveBet(bet), "Ce pari est déjà clos ou indisponible.");
    requireRule(bet.author === side, "Seul le créateur peut annuler directement ce pari.");
    refundBet(game, bet);
    bet.cancelledBy = side;
    trimHistory(game, bet);
  }

  function updateMarket(game, side, action) {
    const market = game.bets.find(item => item.id === action.id);
    requireRule(market?.kind === "market" && liveBet(market), "Ce secret est déjà clos ou indisponible.");
    if (action.type === "stake") {
      placeStake(game, side, market, action.outcome, action.amount);
      return;
    }
    if (action.type === "withdrawMarket") {
      requireRule(market.author === side && !market.first, "Seul l’auteur peut retirer un secret encore sans mise.");
      market.status = "withdrawn";
    } else {
      requireRule(market.first && ["yes", "no", "void"].includes(action.vote), "Le verdict nécessite une première mise et un résultat valide.");
      market.status = "locked";
      market.votes[side] = action.vote;
      if (market.votes[other(side)] !== action.vote) return;
      if (action.vote === "void") refundBet(game, market);
      else {
        market.outcome = action.vote;
        market.status = "settled";
        market.payouts = {};
        for (const player of ["a", "b"]) {
          const payout = marketPayout(market, player, action.vote);
          market.payouts[player] = payout;
          if (payout) credit(game, player, payout, "Secret réglé · " + market.title);
        }
      }
    }
    trimHistory(game, market);
  }

  // Existing fixed-stake bets and queued requests keep their original contract.
  function offer(game, side, action) {
    const title = phrase(action.title, 120);
    requireRule(Number.isSafeInteger(action.stake) && action.stake > 0, "La mise doit être un nombre entier positif.");
    checkRoom(game);
    credit(game, side, -action.stake, "Mise réservée · " + title);
    game.bets.unshift({ id: game.nextBet++, title, stake: action.stake, author: side, status: "offered", votes: { a: null, b: null } });
  }

  function updateBet(game, side, action) {
    const bet = game.bets.find(item => item.id === action.id);
    requireRule(bet && bet.kind !== "market" && liveBet(bet), "Ce pari est déjà clos ou indisponible.");
    if (action.type === "vote") {
      requireRule(bet.status === "active" && ["yes", "no", "void"].includes(action.vote), "Le pari doit être accepté avant le verdict.");
      bet.votes[side] = action.vote;
      if (bet.votes[other(side)] !== action.vote) return;
      if (action.vote === "void") {
        refundBet(game, bet);
      } else {
        bet.status = "settled";
        bet.winner = action.vote === "yes" ? bet.author : other(bet.author);
        credit(game, bet.winner, 2 * bet.stake, "Pari gagné · " + bet.title);
      }
    } else {
      requireRule(bet.status === "offered", "La proposition a déjà reçu une réponse.");
      if (action.type === "accept") {
        requireRule(side !== bet.author, "C’est à ton partenaire d’accepter.");
        credit(game, side, -bet.stake, "Mise acceptée · " + bet.title);
        bet.status = "active";
      } else {
        bet.status = side === bet.author ? "withdrawn" : "declined";
        credit(game, bet.author, bet.stake, "Mise rendue · " + bet.title);
      }
    }
    if (!liveBet(bet)) trimHistory(game, bet);
  }

  function play(game, side, action) {
    requireRule(side === "a" || side === "b", "Joueur inconnu.");
    const next = structuredClone(game);
    switch (action?.type) {
      case "board": makeBoard(next, side, action); break;
      case "claim":
      case "review": markCell(next, side, action); break;
      case "proposeEdit":
      case "reviewEdit": editCell(next, side, action); break;
      case "newMarket": createMarket(next, side, action); break;
      case "cancelBet": cancelBet(next, side, action.id); break;
      case "stake":
      case "marketVote":
      case "withdrawMarket": updateMarket(next, side, action); break;
      case "offer": offer(next, side, action); break;
      case "accept":
      case "dismiss":
      case "vote": updateBet(next, side, action); break;
      default: throw new Error("Action de jeu inconnue.");
    }
    next.revision++;
    return next;
  }

  globalThis.ManezRules = Object.freeze({
    PERIOD, LINE_REWARD, FIRST_STAKE_BONUS, MIN_OPENING_STAKE, DEFAULT_OPENING_STAKE, lines, lineNames, completed, other, grant,
    liveBet, invested, marketQuote, marketPayout, refundFor, newGame, advance, play
  });
})();
