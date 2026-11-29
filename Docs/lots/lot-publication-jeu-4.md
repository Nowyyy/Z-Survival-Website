# Lot publication-jeu-4 — Réveils ponctuels (Cloud Tasks) au lieu d'un appel par minute

## Base
Branche `lot-publication-jeu-4`, partie de `main` à `1ea311d` (lot publication-jeu-3). Demande du propriétaire : la publication du jeu sera ponctuelle
(environ une sortie toutes les deux semaines) ; la tâche Cloud Scheduler qui réveillait le serveur **chaque minute** (~43 000 appels par mois, gratuits
mais inutiles au repos) est remplacée par des **réveils programmés seulement quand il y a quelque chose à faire**. Rien ne change pour les visiteurs ni dans
les gestes de l'admin. Réponse du propriétaire aux questions : « comme tu penses être le mieux » → veille quotidienne retenue, file en europe-west3
(europe-west1 en repli).

## Ce qui a été fait
- **A — Relevé et plan** : seul appel régulier du serveur = la tâche Cloud Scheduler `publication-jeu` ; le passage de la tâche est idempotent (un réveil en
  trop ne fait rien, un réveil manqué est rattrapé) ; un jeton OIDC de Cloud Tasks a la même forme que celui de Cloud Scheduler : route inchangée.
- **B — Serveur** :
  - `serveur/src/reveils.js` : création d'une tâche Cloud Tasks (API REST, jeton d'accès lu sur le serveur de métadonnées de Google, aucune clé ni
    dépendance) qui appellera `POST /api/tache/publication-jeu` avec un jeton OIDC de `planificateur-site` ; nom fixé par la minute visée (préfixe haché) :
    deux demandes pour la même minute → une tâche ; jamais de suppression ;
  - `prochainReveil()` / `assurerReveil()` (`publication-jeu.js`) : **aucun réveil au repos** ; sortie planifiée → H − 30, ou dans 24 h si c'est plus
    loin (veille quotidienne) ; demande envoyée ou en cours, essai, envoi incertain, site à retenir → dans une minute ; un réveil déjà prévu plus tôt suffit
    (il recalcule la suite) ; migration `006_reveils.sql` (réveils programmés, pour ne pas recréer la même tâche et pour l'affichage) ;
  - recalcul après chaque action de la rubrique Jeu, à chaque lecture de la rubrique, à la fin de chaque réveil (`prochain_reveil` dans la réponse) et
    après un réglage de l'accueil (la sortie liée suit tout de suite, comme avant) ; jamais bloquant (Cloud Tasks en panne : journalisé, rattrapé ensuite) ;
  - `installer-gcp.sh --publication-jeu` : active Cloud Tasks, crée ou règle la file `publication-jeu` (3 essais par réveil), donne à `serveur-site`
    seulement `roles/cloudtasks.enqueuer` sur la file et `roles/iam.serviceAccountUser` sur `planificateur-site` (toujours sans aucun rôle), passe
    `FILE_REVEILS` au serveur, **supprime l'ancienne tâche Cloud Scheduler**, puis essaie un réveil.
- **C — Admin** : « Prochain réveil du serveur : … » (Paris et UTC) ou « Aucun réveil prévu : rien n'est planifié, le serveur dort » ; alerte si les réveils
  ne sont pas configurés ou ne peuvent pas être programmés. Banc : Cloud Tasks et métadonnées simulés, réveils des 3 prochaines minutes exécutés à leur heure.
- **D — Documentation** : fiche, `Docs/ref/admin.md`, `Docs/ref/serveur.md`, `CLAUDE.md`, récapitulatif, ce bilan.

## Coût
Au repos : **0 appel**. Par sortie : ~30 à 50 appels (veilles quotidiennes, H − 30, une minute pendant l'attente de l'heure). Cloud Tasks : 1 million
d'opérations gratuites par mois ; Cloud Scheduler n'est plus utilisé.

## Tests
- `serveur` : **158 / 158** (9 nouveaux : aucun réveil au repos, réveil à H − 30 pas recréé à chaque lecture, contenu de la tâche (adresse, méthode, jeton
  OIDC, nom), veilles quotidiennes jusqu'à H − 30, chaîne d'une minute après l'envoi puis arrêt (31 réveils), accueil reprogrammé (sortie retardée : le
  réveil prévu plus tôt suffit ; avancée : nouveau réveil tout de suite), essai, annulation (l'ancien réveil ne fait rien), même minute → une tâche, Cloud
  Tasks en panne puis rattrapé, jeton d'accès gardé en mémoire, aucun jeton renvoyé ni journalisé, file absente).
- Bout en bout `verifier-publication-jeu.mjs` : **53 / 53** (7 nouveaux : aucun réveil au repos, réveil de l'essai puis plus rien, réveil à H − 30 signé
  par `planificateur-site` programmé au passage du réveil précédent, affichage du prochain réveil, plus rien après l'annulation, jeton absent).
- Non-régression : `verifier-actus` 248, `verifier-ordinateur` 138, `verifier-accueil-admin` 56, `verifier-retour` 48, `verifier-armes-admin` 36,
  `verifier-bandeau` 29. Pages publiques : aucun fichier changé.

## Points ouverts
- Le script n'a pas pu être essayé depuis la session de l'agent (aucun accès à Google Cloud) : son premier passage dira si la file se crée en europe-west3
  (sinon europe-west1, automatiquement) et si le réveil d'essai aboutit.
- Une programmation de l'accueil changée **directement sur GitHub** (pas depuis l'admin) n'est vue qu'au réveil suivant (veille quotidienne ou H − 30).
- Si Cloud Tasks refuse un réveil, l'admin l'affiche ; il est reprogrammé à la lecture suivante de la rubrique ou au réveil suivant.

## À faire par moi
1. **Recoller la ligne dans Cloud Shell** (projet `z-survival-website`), une fois :
   `bash <(curl -fsSL https://raw.githubusercontent.com/Nowyyy/Z-Survival-Website/main/serveur/deploiement/installer-gcp.sh) --publication-jeu`
   - jeton déjà rangé : **Entrée seule** le garde ; sinon, coller le jeton (pas à pas : `Docs/ref/publication-jeu.md`) ;
   - attendre « File « publication-jeu » prête », « Ancienne tâche Cloud Scheduler … supprimée » (si vous l'aviez lancée avant) et « Le réveil d'essai a
     joint le serveur ».
2. Vérifier dans **Admin → Jeu** : « Aucun réveil prévu : rien n'est planifié, le serveur dort ».
3. Fusion : faite par l'agent comme le prévoit `CLAUDE.md`.
