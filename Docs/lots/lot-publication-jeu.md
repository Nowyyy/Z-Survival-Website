# Lot publication-jeu — Publication du jeu planifiée depuis l'admin

## Base
Branche `lot-publication-jeu`, partie de `main` à `7d9de50` (29/11/2026). Dépôt du jeu lu en lecture seule (branche `dev`, `d96f101`, copie hors du
dépôt) : le mécanisme « Publication » du lot 9m du jeu **n'y est pas encore** (ni workflow, ni branche `lot-9m`). Fiche : `Docs/ref/publication-jeu.md`.

## Ce qui a été fait
- **A — Relevé et plan** : la seule publication programmée du site est le changement de version de l'accueil (`contenus/accueil.json`), appliqué par le
  navigateur du visiteur (à la seconde, aucun redéploiement à l'heure) ; le serveur n'avait aucune tâche planifiée ; admin protégée par jeton signé
  (pas de cookie, donc pas de CSRF possible). Réponses du propriétaire intégrées (liaison, Cloud Scheduler OIDC, essai, doublons, fusion).
- **B — Serveur** : migration `004_publications_jeu.sql` (demandes, une seule sortie en attente, un brouillon, journal des événements) ;
  `serveur/src/publication-jeu.js` (heure de Paris sans ambiguïté, envoi `repository_dispatch` à H − 30 min **une seule fois** par verrou SQL, envoi
  incertain → recherche de l'exécution par son nom avant tout renvoi, « trop tard » après H − 11, suivi des exécutions et des étapes, compte rendu de
  la PR, annulation avant / après l'envoi) ; `serveur/src/oidc.js` (jeton OIDC de Google vérifié sans dépendance) ; routes `/api/admin/jeu…` (protégées
  comme les autres) et `/api/tache/publication-jeu` (tâche Cloud Scheduler seulement) ; `installer-gcp.sh --publication-jeu` (jeton, Secret Manager,
  droits, tâche) ; `Docs/ref/serveur.md`.
- **C — Admin** : rubrique **Jeu** du menu (version, Pull Request et hash lu sur sa tête, date et heure de Paris avec l'UTC et l'heure d'envoi, liaison
  avec le changement programmé de l'accueil, brouillon, essai à blanc, états lus dans GitHub et rafraîchis, annulation, récapitulatif à confirmer,
  « Jeton absent » sans erreur) ; dans **Accueil**, « Reprendre l'heure de la sortie du jeu » ; mise en page téléphone puis ordinateur.
- **D — Documentation** : fiche, `Docs/ref/admin.md` (section 13), `CLAUDE.md`, récapitulatif, ce bilan.

## Contrat
**Conforme** : appel, `event_type`, `client_payload` (version, pr, sha, heure de Paris avec décalage, essai, id unique), H − 30 min, essai immédiat (heure
prévue sinon maintenant + 30 min), recherche par `run-name` (`repository_dispatch` puis `workflow_dispatch`), étapes, annulation, jeton à grain fin rangé
dans Secret Manager et lu par le serveur seulement. **Hypothèses à confirmer au premier vrai essai** : le commentaire de compte rendu sur la PR contient
l'`id` de la demande (c'est ainsi qu'il est retrouvé) ; le nom de l'exécution est exactement `Publication <version> <id>`.

## Essai à blanc
**Pas d'essai réel** : le mécanisme du jeu n'est pas sur sa branche par défaut et le jeton du jeu n'est pas rangé. Essai de bout en bout depuis l'admin
contre un **double local** (`serveur/tests/jeu-simule.js`, branché dans le banc `outils/admin/banc.mjs`) qui répond comme le contrat : envoi (`essai: true`,
heure affichée = heure envoyée), suivi Envoyé → En cours → **Essai réussi**, compte rendu « heure acceptée au vrai déclenchement », lien vers l'exécution.
Aucun appel au vrai dépôt du jeu pendant le lot (lecture seule par `git`).

## Tests
- `serveur` : **130 / 130** (21 nouveaux : heures d'hiver et d'été, heure inexistante ou double, planification et refus, envoi unique à H − 30 avec deux
  passages simultanés, envoi incertain, perdu ou coupé, trop tard, exécution introuvable, échec avec étape, annulation avant / après l'envoi / après l'heure,
  essai, brouillon, liaison et écart, routes protégées et CORS, jeton OIDC refusé (audience, compte, émetteur, expiré, mauvaise clé), « jeton absent »,
  aucun secret dans les réponses ni le journal, clés de Google imposées en production).
- Admin : `verifier-publication-jeu.mjs` **37 / 37** ; non-régression : `verifier-actus` 248, `verifier-ordinateur` 138, `verifier-accueil-admin` 56,
  `verifier-retour` 48, `verifier-armes-admin` 36, `verifier-bandeau` 29, tous verts (listes du menu mises à jour avec « Jeu »).
- Pages publiques : **aucun fichier changé** hors `admin/`, `serveur/`, `outils/admin/` et `Docs/`.

## Points ouverts
- Le premier **essai réel** se fera quand le lot 9m du jeu sera fusionné et le jeton rangé.
- Une page du site déjà ouverte à l'heure change au prochain chargement (règle existante de l'accueil) ; l'heure du site est celle de l'appareil du visiteur.
- Si GitHub ne répond pas entre H − 30 et H − 11, la sortie passe en « Échoué » (repli : lancer « Publication » à la main dans GitHub).
- La tâche réveille le serveur chaque minute (environ 43 000 appels par mois) : dans les quotas gratuits de Cloud Run, Turso et Cloud Scheduler.
- Tag `lot-…` non créé : son envoi est refusé par l'environnement de l'agent (déjà noté au récapitulatif).

## Idées
- Programmer un **article** à une heure (par exemple une « Incoming Transmission » qui annonce la version) : n'existe pas encore ; il s'ajouterait à la
  liste « Liée à » (`publicationsSite()` de `serveur/src/app.js`).
- Programmer l'**apparition d'une section** (interrupteur dans `contenus/` plutôt que dans `js/donnees.js`).
- Faire changer une page déjà ouverte à l'heure dite ; annonce Discord automatique de la sortie du jeu ; bouton « envoyer maintenant » en cas d'urgence.

## À faire par moi
1. **Créer le jeton du jeu et le ranger** (une fois ; même chose à son expiration) :
   1. GitHub → photo de profil → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
   2. **Token name** : `Z-Survival publication` ; **Expiration** : votre choix ; **Repository access** : *Only select repositories* → **Nowyyy/Z-Survival**.
   3. **Repository permissions** : **Contents** → *Read and write* ; **Actions** → *Read and write* ; **Pull requests** → *Read-only* (Metadata :
      automatique). **Generate token**, copier le jeton `github_pat_…`.
   4. Console Google Cloud (projet `z-survival-website`) → **>_** (Cloud Shell) → coller cette ligne, Entrée, puis coller le jeton (rien ne s'affiche) :
      `bash <(curl -fsSL https://raw.githubusercontent.com/Nowyyy/Z-Survival-Website/main/serveur/deploiement/installer-gcp.sh) --publication-jeu`
   5. Le script range le jeton dans Secret Manager (`github-jeton-jeu`), donne au compte `serveur-site` le droit de le lire, le passe au serveur, **crée
      la tâche Cloud Scheduler** `publication-jeu` et son compte `planificateur-site` (aucun droit), puis l'essaie une fois (« La tâche a joint le serveur »).
      Je ne peux pas la créer moi-même (aucun accès à Google Cloud depuis ma session). Ensuite, **Admin → Jeu** n'affiche plus « Jeton absent ».
2. **Fusion** : faite par l'agent comme le prévoit `CLAUDE.md` (Pull Request vers `main`, déploiement du serveur et du site vérifiés).
3. **Quand l'agent du jeu dit « PRÊT À PLANIFIER »** : programmer d'abord le changement de l'accueil (Admin → Accueil), puis **Admin → Jeu** :
   version, Pull Request (« Lire la Pull Request », comparer le hash), **Essai à blanc** et lire son compte rendu, puis **Liée à** : l'accueil programmé
   et **Planifier la sortie…** (au moins 40 minutes avant ; vérifier le récapitulatif).
