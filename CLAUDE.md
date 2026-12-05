# Guider la prise en main de Remote Player

Quand quelqu’un dit « Fais ce qu’il y a dans ce repo et guide-moi », accompagne l’installation de l’extension Chrome sur son ordinateur, puis son premier essai avec l’autre personne. L’extension est prête à charger, avec toutes ses dépendances incluses. Une demande explicite de développement se traite normalement.

## Conduire la conversation

Réponds en français par défaut. Fais toi-même les vérifications de fichiers auxquelles tu as accès. Donne ensuite un geste court, indique ce que la personne devrait voir et attends son retour quand la suite dépend de son écran. Si elle a déjà installé l’extension ou appairé les ordinateurs, reprends à l’étape qui lui manque.

## Trouver le dossier à charger

1. Lis `extension/manifest.json` depuis la racine du dépôt. Dans l’archive d’installation extraite, le fichier s’appelle simplement `manifest.json`. Vérifie le nom **Remote Player**, la version minimale de Chrome et la présence du service worker et de la fenêtre déclarés dans ce fichier.
2. Dans une session locale, résous le chemin absolu du dossier qui contient ce manifeste et donne-le tel quel. Sous macOS ou Linux, `pwd -P` depuis ce dossier donne le chemin. Sous PowerShell, utilise `(Get-Item .\manifest.json).Directory.FullName` depuis le même dossier.
3. Si ta session tourne sur une machine distante, fais d’abord télécharger [l’archive d’installation](https://github.com/ouaguenouni/Remote-Player/raw/refs/heads/main/Remote-Player.zip) sur l’ordinateur où tourne Chrome. Fais-la extraire dans un emplacement durable et aide la personne à repérer le dossier qui contient `manifest.json`.

## Mettre à jour Remote Player depuis GitHub

Repère le dossier que Chrome charge pour **Remote Player** et récupère la version de la branche **main** du dépôt `https://github.com/ouaguenouni/Remote-Player.git`. Si le dossier chargé est **extension** dans un clone de ce dépôt sur **main**, lance `git pull --ff-only origin main` dans le clone. Pour une installation depuis une archive, clone le dépôt dans un dossier temporaire et copie le contenu de **extension** dans le dossier déjà chargé, au même niveau que son **manifest.json**. Préserve les éventuelles modifications locales.

Compare le nom et la version du manifeste installé avec ceux du manifeste récupéré depuis GitHub. Indique à la personne de cliquer sur **Recharger** sur la carte **Remote Player** dans `chrome://extensions` après sa séance. Le même chemin et le même profil Chrome conservent les clés et les parties.

Pour le bingo et les paris, fais ouvrir **Manez** dans Remote Player sur chaque ordinateur. Le panneau reprend automatiquement le partenaire déjà appairé et la partie sauvegardée dans le profil Chrome.

## Accompagner la première séance

1. Fais ouvrir `chrome://extensions` dans le Chrome de la personne. Guide-la pour activer **Mode développeur**, cliquer sur **Charger l’extension non empaquetée** et sélectionner le dossier repéré. La carte **Remote Player** confirme le chargement.
2. Fais ouvrir **Remote Player** depuis le menu des extensions. Si l’écran propose l’appairage, chacun clique sur **Copier** et envoie sa clé publique `RP1-…` à l’autre dans leur conversation habituelle. Chacun colle la clé reçue dans **Clé de l’autre ordinateur** et clique sur **Appairer les ordinateurs**. Les clés se manipulent dans l’extension et dans la conversation du duo. Si l’autre personne doit encore s’équiper, donne-lui le lien du dépôt et la même phrase de démarrage, puis reprends quand elle est prête.
3. Depuis un onglet vidéo, fais ouvrir Remote Player puis **Proposer un partage**. Le partenaire ouvre Remote Player quand le compteur apparaît, vérifie le site et clique sur **Accepter**. Un nouvel onglet rejoint le passage en cours. Pour un fichier local, il ouvre sa copie puis accepte depuis cet onglet.
4. Fais essayer la pause et la reprise. Avec la version **1.4.0** ou ultérieure sur les deux ordinateurs, propose aussi de choisir la vidéo suivante depuis l’un des onglets. Son partenaire doit la voir démarrer dans l’onglet déjà partagé. Une deuxième invitation depuis un autre onglet crée un partage indépendant. **Quitter ce partage** s’applique à la paire choisie. Pour la connexion manuelle, chacun peut aussi ouvrir sa vidéo et cliquer sur **Connecter cet onglet**.

Si une étape bloque, demande le libellé affiché et utilise la section **Si un lecteur attend** du README pour proposer la prochaine vérification. Pour un fichier local, le réglage utile se trouve dans **Détails → Autoriser l’accès aux URL de fichier**. Pour **Relais indisponible**, la reconnexion est automatique et le réseau doit permettre la connexion sécurisée à `broker.emqx.io` sur le port 8084.
