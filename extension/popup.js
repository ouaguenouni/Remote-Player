const $ = id => document.getElementById(id);
let model = null;
let tabId = null;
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
  if (!s.ready) return ["À la recherche du lecteur", "Ouvre la vidéo dans cet onglet. Si le site affiche un aperçu, clique dessus pour charger le lecteur."];
  if (s.phase === "waiting") return ["En attente de l’autre", "L’autre ordinateur doit aussi connecter son onglet vidéo."];
  if (s.blocked) return ["Un clic pour démarrer", "Clique sur « Rejoindre la lecture » ou sur Lecture dans ta vidéo."];
  if (s.peerBlocked) return ["Lecture à autoriser", "L’autre lecteur attend un clic pour démarrer la vidéo."];
  if (!s.peerReady) return ["Les ordinateurs sont reliés", "L’autre ordinateur cherche encore son lecteur vidéo."];
  return ["Lecture à deux", "Utilisez les commandes de la vidéo. Vous pouvez fermer cette fenêtre."];
}

function indicator(side, ready, blocked, waiting) {
  $(side + "-dot").className = blocked ? "attention" : ready ? "ready" : "";
  setText(side + "-state", blocked ? "Clic requis" : ready ? "Détecté" : waiting ? "En attente" : "Recherche…");
}

function render() {
  const pairView = editing || !model.peerCode;
  $("loading").hidden = true;
  $("settings").hidden = !model.peerCode;
  setText("settings", editing ? "Retour" : "Appairage");
  $("pairing").hidden = !pairView;
  $("watch").hidden = pairView;
  $("forget").hidden = !model.peerCode;
  if (pairView) {
    $("own").value = model.ownCode;
    setText("save", model.peerCode ? "Enregistrer l’appairage" : "Appairer les ordinateurs");
    return;
  }
  const s = model.session;
  const [title, description] = describe(s);
  setText("session-title", title);
  setText("description", description);
  $("players").hidden = !s;
  if (s) {
    indicator("local", s.ready, s.blocked, false);
    indicator("peer", s.peerReady, s.peerBlocked, s.phase !== "online");
  }
  setText("session-button", s ? "Quitter la séance" : "Connecter cet onglet");
  $("session-button").classList.toggle("secondary", Boolean(s));
}

async function refresh() {
  model = await call("status");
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
  model.session ? call("stop") : call("start", { tabId })));

try {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id;
  await refresh();
  setInterval(async () => {
    if (busy || editing || refreshing || !model?.session) return;
    refreshing = true;
    try { await refresh(); } catch (error) { showError(error.message); }
    finally { refreshing = false; }
  }, 900);
} catch (error) {
  $("loading").hidden = true;
  showError(error.message);
}
