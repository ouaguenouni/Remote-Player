# Remote Player

Une extension Chrome pour regarder une vidéo à deux. Chacun ouvre sa propre copie de la même vidéo. Quand l’un lance la lecture, met en pause ou déplace le curseur, le lecteur de l’autre suit.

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

## Regarder ensemble

1. Ouvrez la même version de la vidéo, chacun de votre côté. Vous pouvez utiliser deux adresses différentes ou deux copies locales du même fichier.
2. Dans l’onglet vidéo, ouvrez Remote Player et cliquez chacun sur **Connecter cet onglet**. La première personne peut déjà se placer au passage voulu. Le deuxième lecteur reprend la séance à cette position.
3. Lorsque la fenêtre indique **Lecture à deux**, fermez-la et utilisez les commandes habituelles du lecteur. Seul l’onglet connecté participe à la séance.
4. Pour arrêter, cliquez sur **Quitter la séance** ou fermez l’onglet connecté. Pour changer de partenaire, ouvrez **Appairage**.

## Si un lecteur attend

- **À la recherche du lecteur.** Lancez le lecteur si le site affiche d’abord une vignette. Si la page contient plusieurs vidéos, cliquez dans celle que vous voulez piloter. Vérifiez aussi l’accès au site dans les détails de l’extension.
- **Un clic pour démarrer.** Cliquez sur **Rejoindre la lecture** dans la page ou sur le bouton Lecture du lecteur. Chrome peut demander une première interaction pour autoriser le son. [Règles de lecture automatique de Chrome](https://developer.chrome.com/blog/autoplay)
- **Fichier local.** Dans `chrome://extensions`, ouvrez **Détails** pour Remote Player et activez **Autoriser l’accès aux URL de fichier**. Ouvrez ensuite la vidéo dans un onglet Chrome.
- **En attente de l’autre.** Vérifiez que vous avez chacun enregistré la clé de l’autre et connecté votre onglet. Si le relais est indisponible, l’extension retente automatiquement la connexion.

L’extension pilote les lecteurs qui exposent une vidéo HTML à Chrome, y compris les lecteurs intégrés dans une iframe accessible. La compatibilité avec un format dépend des codecs de Chrome et du lecteur utilisé par le site. Un lecteur propriétaire peut limiter les commandes disponibles. Sur un direct à durée indéfinie, la synchronisation porte sur la lecture et la pause. Pour caler les scènes d’un film, utilisez le même montage avec les mêmes coupures publicitaires.

## Ce qui circule entre les appareils

Les deux installations dérivent un secret commun à partir de leurs clés X25519. Les commandes et les messages de présence sont chiffrés sur l’appareil avec AES-GCM et des clés dérivées par HKDF. Chaque connexion utilise un nouvel identifiant de séance. La vidéo, son adresse, le titre de la page et la clé privée restent sur l’ordinateur.

L’extension utilise le relais MQTT public de test d’EMQX, par WebSocket sécurisé sur le port 8084. Les deux ordinateurs établissent une connexion sortante. Le relais voit les adresses IP, les horaires, le canal de routage et des messages chiffrés. Sa disponibilité conditionne la synchronisation. [Relais public EMQX](https://www.emqx.com/en/mqtt/public-mqtt5-broker)

Le client MQTT.js 5.17.0 est inclus dans `extension/vendor` avec sa licence MIT (dossier `vendor` dans l’archive). [MQTT.js](https://github.com/mqttjs/MQTT.js)
