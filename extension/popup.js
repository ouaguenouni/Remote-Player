const $ = id => document.getElementById(id);
const manezButton = $("open-manez");
let model = null;
let tabId = null;
let windowId = null;
let editing = false;
let busy = false;
let refreshing = false;

async function call(op, fields = {}) {
  const reply = await chrome.runtime.sendMessage({ op, ...fields });
  if (!reply?.ok) throw new Error(reply?.error || "Impossible de joindre l’extension.");
  return reply.value;
}

function showError(message) {
  $("error").textContent = message;
  $("error").hidden = !message;
}

function setText(id, value) {
  if ($(id).textContent !== value) $(id).textContent = value;
}

function describe(s) {
  if (!s) return ["Prêts pour la séance ?", "Ouvrez la même vidéo sur vos deux ordinateurs, puis connectez chacun votre onglet."];
  if (s.tabId !== tabId) return ["Séance dans un autre onglet", "La synchronisation suit l’onglet que tu as connecté."];
  if (s.phase === "retrying") return ["Relais indisponible", "Nouvel essai automatique dans quelques secondes."];
  if (s.phase === "connecting") return ["Connexion en cours…", "Ton ordinateur se connecte au relais."];
  if (s.following) return ["Changement de vidéo", "Cet onglet rejoint la vidéo de ton partenaire."];
  if (!s.ready) return ["À la recherche du lecteur", "Ouvre la vidéo dans cet onglet. Si le site affiche un aperçu, clique dessus pour charger le lecteur."];
  if (s.phase === "waiting") return ["En attente de l’autre", "L’autre ordinateur doit aussi connecter son onglet vidéo."];
  if (s.blocked) return ["Un clic pour démarrer", "Clique sur « Rejoindre la lecture » ou sur Lecture dans ta vidéo."];
  if (s.peerBlocked) return ["Lecture à autoriser", "L’autre lecteur attend un clic pour démarrer la vidéo."];
  if (!s.peerReady) return ["Les ordinateurs sont reliés", "L’autre ordinateur cherche encore son lecteur vidéo."];
  return ["Lecture à deux", s.followsPlaylist ? "Si l’un de vous change de vidéo, cet onglet suit la playlist." : "Utilisez les commandes de la vidéo. Vous pouvez fermer cette fenêtre."];
}

function indicator(side, ready, blocked, waiting) {
  $(side + "-dot").className = blocked ? "attention" : ready ? "ready" : "";
  setText(side + "-state", blocked ? "Clic requis" : ready ? "Détecté" : waiting ? "En attente" : "Recherche…");
}

const rendered = new Map();
function renderList(id, items, build) {
  const signature = JSON.stringify(items);
  if (rendered.get(id) === signature) return;
  rendered.set(id, signature);
  $(id).replaceChildren(...items.map(build));
}

function control(label, className, op, fields) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  button.onclick = () => act(button, () => call(op, { tabId, expectedPeer: model.peerCode, ...fields }));
  return button;
}

function invitation(item) {
  const card = document.createElement("article");
  card.className = "invitation";
  const name = document.createElement("strong");
  name.textContent = item.title;
  const source = document.createElement("small");
  if (item.kind === "web") {
    source.textContent = new URL(item.url).host + (item.canAccept ? (item.follow ? " · Cet onglet suivra aussi les prochaines vidéos." : "") : " · Reconnexion au partenaire…");
    source.title = item.url;
  } else source.textContent = "Fichier local · Accepte depuis l’onglet où ta copie est ouverte.";
  const actions = document.createElement("div");
  actions.className = "invite-actions";
  const accept = control("Accepter", "primary", "accept", { id: item.id });
  accept.disabled = !item.canAccept;
  actions.append(accept, control("Refuser", "text-button", "refuse", { id: item.id }));
  card.append(name, source, actions);
  return card;
}

function render() {
  const pairView = editing || !model.peerCode;
  $("loading").hidden = true;
  $("settings").hidden = !model.peerCode;
  setText("settings", editing ? "Retour" : "Appairage");
  $("pairing").hidden = !pairView;
  $("watch").hidden = pairView;
  $("forget").hidden = !model.peerCode;
  const sharing = Boolean($("propose") && Array.isArray(model.incoming));
  if ($("invite-section")) {
    $("invite-section").hidden = pairView || !model.incoming?.length;
    $("other-shares").hidden = pairView || !model.otherTabs?.length;
    $("notice").hidden = pairView || !model.notice;
    setText("notice", model.notice || "");
  }
  if (pairView) {
    $("own").value = model.ownCode;
    setText("save", model.peerCode ? "Enregistrer l’appairage" : "Appairer les ordinateurs");
    return;
  }
  const s = model.session;
  let [title, description] = describe(s);
  if (sharing) {
    renderList("invite-list", model.incoming, invitation);
    renderList("share-list", model.otherTabs, item => control(
      item.title + (item.pending ? " · En attente" : ""), "text-button share-tab", "focus", { tabId: item.tabId }));
    if (model.accepting) {
      title = "Connexion au partage";
      description = "L’onglet de ton partenaire confirme la vidéo.";
    } else if (model.pending) {
      title = "Partage proposé";
      description = model.signalPhase === "online" ? "Ton partenaire peut accepter l’invitation dans Remote Player."
        : "L’invitation sera transmise quand ton partenaire sera connecté.";
    } else if (!s) {
      title = "Regarder à deux";
      description = model.file ? "Ton partenaire pourra accepter depuis sa propre copie du fichier."
        : model.available ? "Ton partenaire pourra ouvrir cette vidéo et te rejoindre au même passage."
        : model.canConnect ? "Tu peux connecter cette page manuellement."
        : "Ouvre la page de la vidéo pour proposer un partage.";
    } else if (s.role !== "manual" && s.phase === "waiting") {
      description = "Le lecteur de ton partenaire rejoint ce partage.";
    }
    $("propose").hidden = Boolean(s || model.accepting);
    $("propose").disabled = !model.pending && !model.available;
    setText("propose", model.pending ? "Annuler la proposition" : "Proposer un partage");
    $("propose").classList.toggle("secondary", Boolean(model.pending));
    $("session-button").hidden = !s && (Boolean(model.pending) || model.accepting || !model.manualFree || !model.canConnect);
  }
  setText("session-title", title);
  setText("description", description);
  $("players").hidden = !s;
  if (s) {
    indicator("local", s.ready, s.blocked, false);
    indicator("peer", s.peerReady, s.peerBlocked, s.phase !== "online");
  }
  setText("session-button", s ? "Quitter la séance" : "Connecter cet onglet");
  $("session-button").className = s ? "primary secondary" : sharing ? "text-button manual" : "primary";
  if (sharing && s && s.role !== "manual") setText("session-button", "Quitter ce partage");
}

async function refresh() {
  model = await call("status", { tabId });
  render();
}

async function act(button, work) {
  if (busy) return;
  busy = true;
  button.disabled = true;
  showError("");
  try {
    await work();
    await refresh();
  } catch (error) {
    showError(error.message);
  } finally {
    button.disabled = false;
    busy = false;
  }
}

$("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("own").value);
    setText("copy", "Copiée !");
    setTimeout(() => setText("copy", "Copier"), 1800);
  } catch {
    $("own").focus();
    $("own").select();
    showError("Ta clé est sélectionnée. Utilise la commande Copier de ton clavier.");
  }
});
$("settings").addEventListener("click", () => {
  editing = !editing;
  if (editing) $("peer").value = model.peerCode || "";
  showError("");
  render();
});
$("pair-form").addEventListener("submit", event => {
  event.preventDefault();
  act($("save"), async () => {
    await call("pair", { code: $("peer").value });
    editing = false;
  });
});
$("forget").addEventListener("click", () => act($("forget"), async () => {
  await call("forget");
  $("peer").value = "";
  editing = false;
}));
$("session-button").addEventListener("click", () => act($("session-button"), () =>
  model.session ? call("stop", { tabId, id: model.session.id, expectedPeer: model.peerCode }) : call("start", { tabId, expectedPeer: model.peerCode })));
$("propose")?.addEventListener("click", () => act($("propose"), () =>
  call(model.pending ? "cancelOffer" : "offer", { tabId, id: model.pending, expectedPeer: model.peerCode })));
manezButton?.addEventListener("click", async () => {
  try {
    if (!chrome.sidePanel?.open) throw new Error("Recharge Remote Player dans chrome://extensions après ta séance pour ouvrir Manez.");
    await chrome.sidePanel.open({ windowId });
    window.close();
  } catch (error) { showError(error.message); }
});

try {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id;
  windowId = tab?.windowId;
  if (manezButton) manezButton.disabled = !Number.isInteger(windowId);
  await refresh();
  setInterval(async () => {
    if (busy || editing || refreshing || !model?.peerCode) return;
    refreshing = true;
    try { await refresh(); } catch (error) { showError(error.message); }
    finally { refreshing = false; }
  }, 900);
} catch (error) {
  $("loading").hidden = true;
  showError(error.message);
}
