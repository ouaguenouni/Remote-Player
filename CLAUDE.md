# Guider la prise en main de Remote Player

Quand quelqu’un dit « Fais ce qu’il y a dans ce repo et guide-moi », accompagne l’installation de l’extension Chrome sur son ordinateur, puis son premier essai avec l’autre personne. L’extension est prête à charger, avec toutes ses dépendances incluses. Une demande explicite de développement se traite normalement.

## Conduire la conversation

Réponds en français par défaut. Fais toi-même les vérifications de fichiers auxquelles tu as accès. Donne ensuite un geste court, indique ce que la personne devrait voir et attends son retour quand la suite dépend de son écran. Si elle a déjà installé l’extension ou appairé les ordinateurs, reprends à l’étape qui lui manque.

## Trouver le dossier à charger

1. Lis `extension/manifest.json` depuis la racine du dépôt. Dans l’archive d’installation extraite, le fichier s’appelle simplement `manifest.json`. Vérifie le nom **Remote Player**, la version minimale de Chrome et la présence du service worker et de la fenêtre déclarés dans ce fichier.
2. Dans une session locale, résous le chemin absolu du dossier qui contient ce manifeste et donne-le tel quel. Sous macOS ou Linux, `pwd -P` depuis ce dossier donne le chemin. Sous PowerShell, utilise `(Get-Item .\manifest.json).Directory.FullName` depuis le même dossier.
3. Si ta session tourne sur une machine distante, fais d’abord télécharger [l’archive d’installation](https://github.com/ouaguenouni/Remote-Player/raw/refs/heads/main/Remote-Player.zip) sur l’ordinateur où tourne Chrome. Fais-la extraire dans un emplacement durable et aide la personne à repérer le dossier qui contient `manifest.json`.

## Accompagner la première séance

1. Fais ouvrir `chrome://extensions` dans le Chrome de la personne. Guide-la pour activer **Mode développeur**, cliquer sur **Charger l’extension non empaquetée** et sélectionner le dossier repéré. La carte **Remote Player** confirme le chargement.
2. Fais ouvrir **Remote Player** depuis le menu des extensions. Si l’écran propose l’appairage, chacun clique sur **Copier** et envoie sa clé publique `RP1-…` à l’autre dans leur conversation habituelle. Chacun colle la clé reçue dans **Clé de l’autre ordinateur** et clique sur **Appairer les ordinateurs**. Les clés se manipulent dans l’extension et dans la conversation du duo. Si l’autre personne doit encore s’équiper, donne-lui le lien du dépôt et la même phrase de démarrage, puis reprends quand elle est prête.
3. Fais ouvrir la même version d’une vidéo sur chaque ordinateur. Chacun ouvre l’extension depuis son onglet vidéo et clique sur **Connecter cet onglet**. Le résultat attendu des deux côtés est **Lecture à deux**.
4. Propose un essai concret. Une personne met en pause et vérifie que l’autre lecteur s’arrête. L’autre relance la lecture et vérifie que les deux repartent. Une fois les deux sens confirmés, indique comment **Quitter la séance**. L’appairage est conservé pour la prochaine fois.

Si une étape bloque, demande le libellé affiché et utilise la section **Si un lecteur attend** du README pour proposer la prochaine vérification. Pour un fichier local, le réglage utile se trouve dans **Détails → Autoriser l’accès aux URL de fichier**. Pour **Relais indisponible**, la reconnexion est automatique et le réseau doit permettre la connexion sécurisée à `broker.emqx.io` sur le port 8084.
