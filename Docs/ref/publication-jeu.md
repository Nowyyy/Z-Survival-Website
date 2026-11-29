# Publication du jeu planifiée depuis l'admin (lot publication-jeu) — fiche

**But** : depuis l'admin (**Menu → Jeu**), planifier la sortie d'une version du jeu (dépôt `Nowyyy/Z-Survival`, mécanisme « Publication » du lot
9m du jeu) pour qu'elle tombe **à la même minute** qu'une publication planifiée du site. Rien ne change pour les visiteurs. **État : plan (partie A).**

## Contrat avec le dépôt du jeu
- **Appel** : `POST https://api.github.com/repos/Nowyyy/Z-Survival/dispatches`, `{"event_type":"publier-version","client_payload":{"version":"v0.9",
  "pr":123,"sha":"<hash validé>","heure":"2026-12-05T19:00:00+01:00","essai":false,"id":"<identifiant unique>"}}` ; `heure` à l'heure de Paris avec son décalage.
- **Quand** : **H − 30 min** (le mécanisme refuse moins de 10 min et plus de 5 h avant l'heure). **Essai à blanc** (`essai: true`, rien n'est publié) : part tout
  de suite, avec l'heure prévue si elle est saisie, sinon maintenant + 30 min ; le mécanisme ne contrôle alors que l'heure et dit si elle serait acceptée.
- **Doublons** : un `id` déjà reçu est ignoré par le mécanisme (« Demande déjà reçue »). Après une réponse incertaine, l'exécution est d'abord cherchée par son nom.
- **Suivi** : exécution nommée `Publication <version> <id>`, cherchée dans `GET /repos/Nowyyy/Z-Survival/actions/runs?event=repository_dispatch` (puis
  `workflow_dispatch`), étapes par `…/runs/{id}/jobs` ; compte rendu du mécanisme en commentaire sur la Pull Request. **Annulation** : `POST …/runs/{id}/cancel`.

## Jeton du jeu (le propriétaire, une fois ; jamais dans le dépôt, le navigateur ni les journaux)
1. GitHub → photo → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Nom `Z-Survival publication` ; expiration de votre choix ; **Repository access** : *Only select repositories* → **Nowyyy/Z-Survival** seulement.
3. **Repository permissions** : **Contents** *Read and write* (exigé par l'appel), **Actions** *Read and write* (suivi, annulation),
   **Pull requests** *Read*, **Metadata** *Read* (automatique). **Generate token**, copier `github_pat_…` (montré une seule fois).
4. Cloud Shell (projet `z-survival-website`) : `bash <(curl -fsSL https://raw.githubusercontent.com/Nowyyy/Z-Survival-Website/main/serveur/deploiement/installer-gcp.sh) --publication-jeu`,
   puis coller le jeton (rien ne s'affiche : normal). Le script le vérifie auprès de GitHub, le range dans Secret Manager (`github-jeton-jeu`,
   europe-west3), donne au seul compte `serveur-site` le droit de le lire, l'ajoute au service (`GITHUB_JETON_JEU`) et crée la tâche planifiée ci-dessous.

## Relevé (partie A)
- **Ce que le site planifie aujourd'hui** : une seule chose, la **bascule de version de l'accueil** (lot 5b) : `contenus/accueil.json` (`bascule: {version, le}`),
  écrit par le serveur dans le dépôt (commit « Z-Survival admin », GitHub Pages republie en 20 à 45 s). **Aucun serveur n'agit à l'heure dite** : le
  navigateur du visiteur compare l'heure à son horloge **à l'ouverture de la page** → précis à la seconde pour toute page ouverte après l'heure (une page
  déjà ouverte change au prochain chargement), à condition de programmer ≥ 15 min avant (republication + cache de GitHub Pages). Pas de redéploiement à l'heure.
  Rien d'autre ne se programme : ni les **articles** (publiés tout de suite), ni l'apparition d'une section (`SECTION_ARMES_ACTIVE`, réglage du code). Le serveur n'a **aucune tâche planifiée** (Cloud Run : 0 instance, processeur facturé seulement pendant les requêtes → aucun minuteur possible en arrière-plan).
- **Admin** : jeton signé HMAC (2 h) dans `Authorization: Bearer`, aucun cookie → **pas de CSRF possible**, pas de jeton CSRF ; CORS limité à
  `https://zsurvival-game.com` (403 sinon) ; 5 essais / 15 min. **Secrets** : Secret Manager → variables d'environnement de Cloud Run (`--update-secrets`,
  gardés aux redéploiements), masqués dans le journal (`valeursSecretes`). **Déploiement** : `serveur.yml` (push sur `main` touchant `serveur/`, 1 à 2 min),
  `pages.yml` (admin et site). **Tests** : `npm test` dans `serveur/` (node:test, SQLite en fichier, GitHub simulé), bancs Chromium `outils/admin/verifier-*.mjs`. - **Jeu** : la branche `dev` (lue le 29/11/2026, `d96f101`) **n'a pas encore** le mécanisme (seulement `pages.yml`, `tests.yml`) ni de branche `lot-9m`.

## Plan
- **B — Serveur** : migration `004_publications_jeu.sql` (planifications : identifiant unique, version, PR, hash, heure Paris et UTC, essai, état, verrou
  d'envoi, exécution, étape et raison d'échec ; une table d'événements) ; **une seule publication planifiée à la fois** (index unique partiel) ; module
  `src/publication-jeu.js` ; routes `/api/admin/jeu/…` (protégées comme les autres) : lire la PR (hash de tête), essai à blanc, planifier (refus : heure passée,
  à moins de 40 min, déjà une en attente ; heure inexistante ou double au changement d'heure), annuler, état. **Déclencheur** : tâche **Cloud Scheduler**
  `publication-jeu` (europe-west3, **chaque minute**, gratuite : 3 tâches offertes) qui appelle `POST /api/tache/publication-jeu` avec un jeton OIDC de
  Google (compte `planificateur-site`, sans aucun droit), vérifié par le serveur (clés publiques de Google, `node:crypto`, aucune dépendance) : envoi à la
  première minute ≥ H − 30 (verrou SQL : une seule fois), « échoué : trop tard » après H − 11, suivi de l'exécution ensuite. Une seule tâche, jamais d'adresse ouverte. Sans jeton : « jeton absent », sans erreur. Tests à horloge simulée (été, hiver).
- **C — Admin** : rubrique **Jeu** du menu (même style) : champs, hash pré-rempli depuis la PR (à confirmer), date et heure de Paris + UTC ; **liaison**
  avec **toute publication programmée que l'admin sait faire** (liste extensible ; aujourd'hui la bascule de l'accueil) : reprendre son heure ici, ou l'heure
  du jeu dans Accueil, alerte si elles divergent. Programmer un article ou une section : **Idées** (n'existe pas encore) ;
  essai à blanc ; états ; Annuler ; récapitulatif à confirmer. Essai de bout en bout contre un **double local** du mécanisme (banc `outils/admin/banc.mjs`). **D — Bilan** `Docs/lots/lot-publication-jeu.md`, renvois (`CLAUDE.md`, `Docs/ref/admin.md`, `Docs/ref/serveur.md`).

## États et gestes
Brouillon → **Planifié** → **Envoyé** (H − 30) → **En cours** (le mécanisme attend l'heure) → **Publié** ; ou **Échoué** (étape, raison, lien) ; ou **Annulé**.
**Annuler** : avant l'envoi, retire la planification ; après l'envoi et avant l'heure, annule l'exécution ; après l'heure, impossible (voir le jeu). **Repli** : GitHub → `Nowyyy/Z-Survival` → **Actions → « Publication » → « Run workflow »**, mêmes valeurs (suivi par l'admin via `workflow_dispatch`).
