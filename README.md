# Remote Player

Une extension Chrome pour regarder une vidéo à deux. Un clic propose la vidéo au partenaire appairé. Quand l’un lance la lecture, met en pause ou déplace le curseur, le lecteur de l’autre suit.

## Se faire guider par Claude Code

Sur chaque ordinateur, ouvrez le dossier local de **Remote Player** dans Claude Code. Vous pouvez commencer avec cette phrase.

> Fais ce qu’il y a dans ce repo et guide-moi.

Claude vous indique le dossier exact à sélectionner dans Chrome, vous accompagne pour l’échange des clés et vous fait essayer la pause et la reprise à deux. Le guide de Claude est dans [CLAUDE.md](CLAUDE.md).

Depuis un dossier vide, cette demande permet aussi à Claude Code de récupérer le projet sur votre ordinateur.

> Récupère https://github.com/ouaguenouni/Remote-Player.git dans ce dossier, lis son fichier CLAUDE.md et guide-moi pour installer Remote Player.

## Installer sur les deux ordinateurs

1. Utilisez Chrome 133 ou une version plus récente sur ordinateur.
2. Dans une copie du dépôt, le dossier **extension** est prêt à charger. Vous pouvez aussi [télécharger l’extension](https://github.com/ouaguenouni/Remote-Player/raw/refs/heads/main/Remote-Player.zip) et extraire l’archive dans un dossier que vous garderez.
3. Ouvrez `chrome://extensions`, activez **Mode développeur**, puis cliquez sur **Charger l’extension non empaquetée**. Sélectionnez le dossier qui contient **manifest.json**.
4. Dans le menu des extensions de Chrome, épinglez **Remote Player** pour retrouver son bouton près de la barre d’adresse. [Installation locale dans Chrome](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)

## Appairer une seule fois

Ouvrez Remote Player et cliquez chacun sur **Copier** à côté de votre clé publique. Échangez ces clés dans votre conversation habituelle. Chacun colle la clé reçue dans **Clé de l’autre ordinateur**, puis clique sur **Appairer les ordinateurs**. Chaque profil Chrome conserve sa clé privée et l’appairage après redémarrage.

## Mettre à jour depuis GitHub

Sur l’ordinateur où Chrome est installé, ouvrez Claude Code et collez cette demande.

> Mets à jour Remote Player depuis https://github.com/ouaguenouni/Remote-Player, branche main. Utilise le dossier déjà chargé dans Chrome pour conserver mon appairage et mes Mz. Vérifie la version installée et laisse-moi recharger l’extension après mon épisode.

Si Chrome charge **extension** depuis un clone sur **main**, lancez `git pull --ff-only origin main` dans ce clone. Pour une installation depuis un dossier extrait, clonez le dépôt GitHub dans un autre dossier, puis copiez le contenu de **extension** à côté du **manifest.json** déjà chargé. Après la séance, ouvrez `chrome://extensions` et cliquez sur **Recharger** sur la carte **Remote Player**. La version **1.4.0** ajoute le suivi des changements de vidéo dans un onglet partagé.

Depuis la version **1.5.0**, le menu en haut à droite de Remote Player et de Manez propose **Auto**, **Clair** et **Sombre**. **Auto** suit l’apparence de votre appareil. Le choix s’applique aux deux fenêtres et reste enregistré dans votre profil Chrome.

## Regarder ensemble

1. Dans l’onglet de la vidéo, ouvrez Remote Player et cliquez sur **Proposer un partage**. Vous pouvez déjà lancer la vidéo ou vous placer au passage voulu.
2. Sur l’autre ordinateur, un compteur apparaît sur l’icône de Remote Player. Ouvrez l’extension pour voir le titre et le site. **Accepter** ouvre la même adresse dans un nouvel onglet et synchronise la lecture avec l’onglet source. **Refuser** écarte l’invitation.
3. Dans un onglet partagé, laissez la playlist passer à l’épisode suivant ou choisissez une autre vidéo. L’onglet du partenaire rejoint la nouvelle vidéo et reprend la lecture au même passage. Chacun peut choisir la suite. Cette fonction demande la version **1.4.0** ou ultérieure sur les deux ordinateurs.
4. Proposez une deuxième vidéo depuis un autre onglet. Chaque paire suit sa propre playlist, sa lecture, ses pauses et sa position. **Autres onglets partagés** permet de passer d’une séance à l’autre.
5. **Annuler la proposition** retire une invitation en attente. **Quitter ce partage** ou fermer son onglet arrête la synchronisation de cette paire. Les propositions restent disponibles pendant la session Chrome tant que l’onglet source garde l’adresse proposée.

Pour un fichier local, chacun ouvre sa propre copie. Le partenaire accepte depuis l’onglet de son fichier. Pour synchroniser manuellement deux pages dont les adresses diffèrent, cliquez chacun sur **Connecter cet onglet**. Cette connexion manuelle peut coexister avec les partages sur invitation.

Sur une page Web qui garde la même adresse, Remote Player peut suivre l’entrée active d’une playlist, le lecteur sélectionné, une nouvelle page de lecteur intégré ou une source vidéo Web partageable. Si le site garde le changement entièrement à l’intérieur d’un lecteur propriétaire, choisissez le même épisode sur les deux appareils. Pour passer à un autre fichier local, chacun ouvre sa copie dans l’onglet connecté.

## Manez

Ouvrez **Remote Player → Manez** depuis l’onglet vidéo. Le bingo et les paris s’ouvrent dans un panneau latéral. Sur deux ordinateurs déjà appairés, ouvrez chacun le panneau pour retrouver votre duo. Sur un seul ordinateur non appairé, **Joueur 1** et **Joueur 2** permettent de partager une partie locale.

Chaque joueur commence avec **100 Mz**. Chacun peut créer une grille de neuf scènes. Le partenaire valide les cases cochées. Chaque ligne, colonne ou diagonale validée rapporte **25 Mz**. Dans **Secrets**, ouvrir un pari place toute la mise initiale sur **Oui**. Les mises modifient les cotes. La première mise rapporte **1 Mz** et deux verdicts identiques règlent le pari. Jusqu’au verdict final, le créateur peut l’annuler pour rendre les mises et reprendre la prime.

Les paris en cours et les verdicts à confirmer restent visibles dans **Secrets**. Dépliez **Ancien paris** pour retrouver les résultats et les annulations, du plus récent au plus ancien.

Dans **Bingo → Ma grille**, cliquez sur **Modifier une case**, choisissez la case et proposez son nouveau texte. Votre partenaire voit les deux textes et peut accepter ou refuser. Un refus conserve la case et son état. Après acceptation, la nouvelle scène est à cocher. Les Mz déjà gagnés restent acquis et chaque alignement rapporte une seule fois par grille. Cette fonction est disponible depuis la version **1.3.0**.

Chaque profil Chrome conserve les portefeuilles, les grilles, les validations et les paris entre deux épisodes. Chaque duo retrouve sa propre sauvegarde. Lorsque vous jouez sur le même ordinateur, la partie locale a sa propre sauvegarde. Les parties de l’ancienne extension **Manez Club — Démo** se consultent dans celle-ci. La prime de séance tombe toutes les cinq minutes de présence à deux et continue pendant la lecture connectée si vous refermez le panneau. Le jeu du duo utilise un canal chiffré distinct sur le même relais que la vidéo.

## Si un lecteur attend

- **À la recherche du lecteur.** Lancez le lecteur si le site affiche d’abord une vignette. Si la page contient plusieurs vidéos, cliquez dans celle que vous voulez piloter. Vérifiez aussi l’accès au site dans les détails de l’extension.
- **Un clic pour démarrer.** Cliquez sur **Rejoindre la lecture** dans la page ou sur le bouton Lecture du lecteur. Chrome peut demander une première interaction pour autoriser le son. [Règles de lecture automatique de Chrome](https://developer.chrome.com/blog/autoplay)
- **Fichier local.** Dans `chrome://extensions`, ouvrez **Détails** pour Remote Player et activez **Autoriser l’accès aux URL de fichier**. Ouvrez ensuite la vidéo dans un onglet Chrome.
- **En attente de l’autre.** Vérifiez que les deux navigateurs sont ouverts et que chacun a enregistré la clé de l’autre. Pour les invitations, installez la version 1.2.0 ou ultérieure sur les deux ordinateurs. Si le relais est indisponible, l’extension retente automatiquement la connexion.

L’extension pilote les lecteurs qui exposent une vidéo HTML à Chrome, y compris les lecteurs intégrés dans une iframe accessible. La compatibilité avec un format dépend des codecs de Chrome et du lecteur utilisé par le site. Un lecteur propriétaire peut limiter les commandes disponibles. Sur un direct à durée indéfinie, la synchronisation porte sur la lecture et la pause. Pour caler les scènes d’un film, utilisez le même montage avec les mêmes coupures publicitaires.

## Ce qui circule entre les appareils

Les deux installations dérivent un secret commun à partir de leurs clés X25519. Les commandes et les messages de présence sont chiffrés sur l’appareil avec AES-GCM et des clés dérivées par HKDF. Chaque connexion utilise un nouvel identifiant de séance. En cliquant sur **Proposer un partage**, vous envoyez au partenaire le titre et l’adresse complète de la page Web, paramètres et fragment compris. Pendant le partage, les changements de vidéo transmettent l’adresse du nouvel épisode et, selon le lecteur, l’entrée de playlist, le numéro du lecteur ou l’adresse Web du lecteur intégré ou du média. Pour un fichier local, l’invitation contient son nom. Chaque partage dispose de son propre canal chiffré. Le site fournit la vidéo directement à chaque navigateur avec les accès de son utilisateur.

L’extension utilise le relais MQTT public de test d’EMQX, par WebSocket sécurisé sur le port 8084. Les deux ordinateurs établissent une connexion sortante. Le relais voit les adresses IP, les horaires, le canal de routage et des messages chiffrés. Sa disponibilité conditionne la synchronisation. [Relais public EMQX](https://www.emqx.com/en/mqtt/public-mqtt5-broker)

Le client MQTT.js 5.17.0 est inclus dans `extension/vendor` avec sa licence MIT (dossier `vendor` dans l’archive). [MQTT.js](https://github.com/mqttjs/MQTT.js)
