# Publication du jeu planifiée depuis l'admin (lot publication-jeu) — fiche

Depuis l'admin (**Menu → Jeu**), planifier la sortie d'une version du jeu (dépôt `Nowyyy/Z-Survival`, mécanisme « Publication » du lot 9m du jeu)
**à la même minute** qu'une publication programmée du site. Rien ne change pour les visiteurs. Bilan : `Docs/lots/lot-publication-jeu.md`.

## Contrat avec le dépôt du jeu
- **Appel** : `POST https://api.github.com/repos/Nowyyy/Z-Survival/dispatches`, `{"event_type":"publier-version","client_payload":{"version":"v0.9",
  "pr":123,"sha":"<hash validé>","heure":"2026-12-05T19:00:00+01:00","essai":false,"id":"<identifiant unique>"}}` ; `heure` : heure de Paris avec son décalage.
- **Quand** : **H − 30 min** (le mécanisme refuse moins de 10 min et plus de 5 h avant). **Essai à blanc** (`essai: true`, rien n'est publié) : tout de suite,
  avec l'heure prévue si elle est saisie, sinon maintenant + 30 min ; le mécanisme ne contrôle que l'heure et dit si elle serait acceptée.
- **Doublons** : un `id` déjà reçu est ignoré par le mécanisme ; après une réponse incertaine, le serveur cherche d'abord l'exécution par son nom.
- **Suivi** : exécution `Publication <version> <id>` dans `…/actions/runs?event=repository_dispatch` (puis `workflow_dispatch`), étapes `…/runs/{id}/jobs`,
  compte rendu = commentaire du mécanisme sur la PR. **Annulation** : `POST …/actions/runs/{id}/cancel`.

## Jeton du jeu et tâche planifiée (le propriétaire, une fois ; jamais dans le dépôt, le navigateur ni les journaux)
1. GitHub → photo → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. **Token name** `Z-Survival publication` ; **Expiration** au choix ; **Repository access** : *Only select repositories* → **Nowyyy/Z-Survival** seulement.
3. **Repository permissions** : **Contents** *Read and write*, **Actions** *Read and write*, **Pull requests** *Read-only* (**Metadata** *Read-only* : automatique).
   **Generate token**, copier `github_pat_…` (montré une seule fois).
4. Console Google Cloud, projet `z-survival-website` → Cloud Shell (**>_**) → coller cette ligne, Entrée, puis coller le jeton (rien ne s'affiche : normal) :
   `bash <(curl -fsSL https://raw.githubusercontent.com/Nowyyy/Z-Survival-Website/main/serveur/deploiement/installer-gcp.sh) --publication-jeu`
5. Le script vérifie le jeton (dépôt et exécutions lisibles), le range dans **Secret Manager** (`github-jeton-jeu`, europe-west3), donne au seul compte
   `serveur-site` le droit de le lire, le passe au serveur (`GITHUB_JETON_JEU`, avec `TACHE_AUDIENCE` et `TACHE_COMPTE`), crée le compte `planificateur-site`
   (aucun rôle) et la tâche **Cloud Scheduler** `publication-jeu` (europe-west3, chaque minute, `POST …/api/tache/publication-jeu`, jeton OIDC de ce compte,
   sans nouvel essai), puis la déclenche une fois pour vérifier. Relançable ; même ligne pour un nouveau jeton (expiration).

## Déclenchement et précision
- **Site** : la bascule programmée de l'accueil (`contenus/accueil.json`) est appliquée par le navigateur du visiteur à l'ouverture de la page : à la seconde
  près pour toute page ouverte après l'heure, si elle est programmée ≥ 15 min avant (republication GitHub Pages 20 à 45 s + cache). Aucun redéploiement à l'heure.
  Seule programmation du site aujourd'hui (articles et sections : « Idées » du bilan).
- **Jeu** : Cloud Run s'endort (0 instance, processeur facturé pendant les requêtes) : la tâche Cloud Scheduler le réveille chaque minute ; le serveur vérifie
  le jeton OIDC (clés de Google, audience = adresse du service, compte `planificateur-site`), envoie à la première minute ≥ H − 30 **une seule fois**
  (verrou SQL), « trop tard » après H − 11, puis suit l'exécution. Le mécanisme du jeu fait la bascule à l'heure dite.

## Gestes dans l'admin (Menu → Jeu)
1. Saisir **version**, **Pull Request** → « Lire la Pull Request » (hash de tête pré-rempli : le comparer au hash de l'agent du jeu).
2. **Liée à** : choisir la bascule programmée de l'accueil (son heure est reprise) ; ou, dans **Accueil**, « Reprendre l'heure de la sortie du jeu ».
3. **Essai à blanc** → résultat et compte rendu sous « Essais à blanc ». 4. **Planifier la sortie…** → récapitulatif (version, PR, hash, heure de Paris
   et UTC, envoi, liaison) à confirmer. Refus : heure passée, à moins de 40 min, heure inexistante ou double au changement d'heure, deuxième sortie.

## États
Brouillon → **Planifié** → **Envoyé** (H − 30) → **En cours** (le mécanisme attend l'heure) → **Publié** ; ou **Échoué** (étape, raison, lien vers l'exécution ;
aussi « aucune exécution trouvée » 10 min après l'envoi) ; ou **Annulé**. Essai : Envoyé → En cours → **Essai réussi** / **Essai échoué**. « Jeton absent » :
la rubrique le dit, rien n'est envoyé, le site n'est pas concerné. État relu dans GitHub (aucun lien entrant), toutes les 5 à 15 s tant que l'écran est ouvert.

## Annulation et repli
**Annuler** : avant l'envoi, la planification est retirée (aucun appel au jeu) ; après l'envoi et avant l'heure, l'exécution du mécanisme est annulée ; après
l'heure : impossible depuis l'admin. **Repli** : GitHub → `Nowyyy/Z-Survival` → **Actions → « Publication » → « Run workflow »**, mêmes valeurs.
